'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('./simulator.js');

function setup(id = 11) {
  const s = P.initial();
  const g = P.group(s,id);
  const get = id => P.account(g,id);
  const events = topic => s.events.filter(e => e.gid === id && (!topic || e.topic === topic));
  return { s, g, get, events };
}
const ids = rows => rows.map(x => x.a.id);
const approve = (s,g) => P.execute(s,g,'open',P.signature(g,P.decision(s,g).targets),'审核');

test('only OpenAI OAuth with a qualifying plan goes into the subscription set', () => {
  const base = { platform:'OpenAI', type:'oauth', plan:' Pro ' };
  assert.ok(P.isSub(base));
  for (const plan of [' Abnormal ', 'FREE', '', null, undefined]) assert.equal(P.isSub({ ...base,plan }),false);
  assert.equal(P.isSub({ ...base,type:'key' }),false);
  assert.equal(P.isSub({ ...base,platform:'Anthropic' }),false);
});

test('full subscription pool and one revoked account still leave a warm Key, without writes', () => {
  const { s,g,events } = setup(12);
  assert.deepEqual(P.ready(g).map(a=>a.id),[1203]);
  assert.equal(P.health(s,g).label,'订阅满载');
  assert.equal(P.metrics(g).own,0);
  assert.ok(P.metrics(g).key > 0);
  assert.equal(events('auth').length,1);
  P.step(s,180);
  assert.equal(events().filter(e=>e.write).length,0);
  assert.equal(P.account(g,1204).on,false);
});

test('exact account error works even after deactivation, without exposing free-text tail', () => {
  const { s,g,get,events } = setup();
  const a = get(1102);
  a.active = a.on = false;
  const reason = 'Token revoked (401): Encountered invalidated oauth token for user, failing request';
  assert.equal(P.markRevoked(s,g,a,{ source:'account',status:'error',reason,epoch:1 }),true);
  const [e] = events('auth');
  assert.equal(e.at,0);
  assert.match(e.detail,/P1/);
  assert.match(e.detail,/Token revoked/);
  assert.doesNotMatch(e.detail,/failing request/);
  assert.deepEqual(e.ids,[1102]);
  assert.equal(e.deliveries.length,2);
  assert.equal(P.markRevoked(s,g,a,'token_invalidated'),false);
  assert.equal(P.markRevoked(s,g,a,'token_revoked'),false);
  assert.equal(events('auth').length,1);
  assert.equal(P.health(s,g).label,'异常');
  assert.equal(P.blocked(a),'凭据撤销 401');
});

test('upstream revoked codes are not inferred from a user HTTP status, a Key or a substring', () => {
  const event = { platform:'OpenAI', type:'oauth', source:'upstream', http:401, code:'token_revoked' };
  assert.equal(P.authKind(event),'revoked');
  assert.equal(P.authKind({ ...event,code:'token_invalidated' }),'revoked');
  assert.equal(P.authKind({ ...event,code:'invalid_token' }),'unconfirmed');
  assert.equal(P.authKind({ ...event,code:'invalid_token',refreshCapable:true }),'temporary');
  assert.equal(P.authKind({ ...event,code:'',refreshMissing:true }),'permanent');
  assert.equal(P.authKind({ ...event,code:'',detail:'Unauthorized' }),'permanent');
  const reason = 'Token revoked (401): example';
  for (const extra of [{ type:'key' }, { source:'client' }, { http:403 }, { source:'account',status:'active',reason },
    { source:'account',status:'error',reason:'upstream text: ' + reason }, { platform:'Anthropic' }]) {
    assert.equal(P.authKind({ ...event,...extra }),'ignored');
  }
});

test('401 P1 ignores group sample thresholds, repeats until ACK, reauthorization is not re-enablement', () => {
  const { s,g,get,events } = setup();
  P.inject(s,g,'ok');
  g.p.n = 1000;
  s.settings.authRepeat = 1;
  const a = get(1101);
  assert.ok(P.markRevoked(s,g,a));
  assert.equal(events('auth').length,1);
  assert.equal(a.on,false);
  assert.equal(P.health(s,g).label,'样本不足');
  P.step(s,60);
  assert.equal(events('auth').length,2);
  assert.ok(P.acknowledge(s,g,a,1));
  P.step(s,120);
  assert.equal(events('auth').length,2);
  assert.equal(P.probeBlock(g,a),'凭据撤销 401');
  assert.ok(P.reverify(s,g,a,1));
  assert.equal(a.active,true);
  assert.equal(a.on,false);
  assert.equal(a.locked,true);
  assert.equal(P.score(s,g,a).points,null);
  assert.equal(a.credit,null);
  assert.equal(P.markRevoked(s,g,a,{ source:'upstream',http:401,code:'token_revoked',epoch:1 }),false);
  assert.equal(P.acknowledge(s,g,a,1),false);
  assert.equal(P.markRevoked(s,g,a,'token_invalidated'),true);
  assert.equal(events('auth')[0].epoch,2);
});

test('401 below capacity floor triggers only allowlisted standby, even if request succeeded', () => {
  const { s,g,get,events } = setup();
  P.inject(s,g,'ok');
  Object.assign(g.p,{ mode:'auto',floor:3,n:1000,cold:[1105] });
  assert.ok(P.inject(s,g,'revoked',1101));
  assert.equal(get(1101).active,false);
  assert.deepEqual(g.leases.map(l=>l.id),[1105]);
  assert.equal(get(1104).on,false);
  assert.equal(events('auth')[0].at,60);
  const write = events('change').find(e=>e.write);
  assert.match(write.detail,/低于保底/);
  assert.equal(write.at,60);
  assert.equal(write.deliveries.length,2);
  assert.equal(P.release(s,g,g.leases[0],'人工撤回'),false);
});

test('per-group or per-topic 401 notification opt-out only affects deliveries, not safety', () => {
  for (const muted of ['group','topic','monitor']) {
    const { s,g,get,events } = setup();
    if (muted === 'group') g.p.authNotify = false;
    if (muted === 'topic') s.settings.topics = ['change','recovery'];
    if (muted === 'monitor') g.p.monitor = false;
    P.markRevoked(s,g,get(1102));
    assert.equal(events('auth')[0].deliveries.length,0);
    assert.equal(get(1102).on,false);
  }
});

test('temporary OAuth 401 uses cooldown, not the revoked path', () => {
  const { s,g,get,events } = setup();
  s.settings.warnTemp = true;
  P.inject(s,g,'temporary',1102);
  assert.equal(events('auth').length,0);
  assert.ok(events('incident').some(e=>e.ids.includes(1102) && e.deliveries.length));
  assert.equal(get(1102).auth,'temporary');
  assert.equal(get(1102).on,true);
  P.step(s,540);
  assert.equal(get(1102).auth,'ok');
  assert.equal(get(1102).active,true);
});

test('one lost OAuth does not clear a pre-existing group outage', () => {
  const { s,g,get,events } = setup();
  assert.equal(P.inject(s,g,'revoked',1101),true);
  assert.equal(g.condition,'burst');
  assert.equal(P.ready(g).length,0);
  assert.equal(P.metrics(g).rate,100);
  assert.equal(get(1101).on,false);
  assert.match(events('auth')[0].detail,/剩余可用 0/);
  assert.equal(P.inject(s,g,'revoked',1101),false);
});

test('eligibility first, then quality before price, with explicit exclusion reasons', () => {
  const { s,g } = setup();
  const d = P.decision(s,g);
  assert.deepEqual(ids(d.eligible),[1104,1105]);
  assert.ok(d.eligible[0].a.ratio > d.eligible[1].a.ratio);
  assert.deepEqual(ids(d.targets),[1104]);
  for (const [id,reason] of [[1106,'人工锁定'],[1107,'未授权'],[1108,'跨组共享'],[1109,'指纹候选不符'],[1110,'未授权']]) {
    assert.equal(d.rows.find(x=>x.a.id === id).reason,reason);
  }
  assert.equal(P.all(s).length - P.unique(s).length,1);
});

test('safety boundaries override explicit cold authorization', () => {
  const { s,g,get } = setup();
  const a = get(1104);
  g.p.cold = [1104];
  for (const bad of [{ active:false }, { auth:'revoked' }, { auth:'temporary' }, { locked:true }, { shared:true },
    { incompatible:true }, { expiry:-5 }, { balance:null }, { ratio:NaN }, { capacity:0 }, { sampled:-2000 },
    { balance:g.p.minBalance }, { ratio:g.p.maxRate + 0.01 }, { samples:2 }, { checked:-100000 },
    { reference:'old' }, { fp:'mismatch' }, { fp:'ranking' }, { promptVersion:0 }, { ttft:NaN }]) {
    const original = { ...a };
    Object.assign(a,bad);
    assert.deepEqual(ids(P.decision(s,g).targets),[],JSON.stringify(bad));
    Object.assign(a,original);
  }
  g.p.cold = [1110];
  assert.deepEqual(ids(P.decision(s,g).targets),[1110]);
  get(1110).left7 = g.p.reserve;
  assert.equal(P.decision(s,g).targets.length,0);
});

test('review is inert until confirmation; signatures bind policy, quality and account versions', () => {
  for (const change of ['policy','quality','revision','freeze','monitor','notification','rerank']) {
    const { s,g,get } = setup();
    const signature = P.signature(g,P.decision(s,g).targets);
    if (change === 'policy') g.policyVersion++;
    if (change === 'quality') g.q.version++;
    if (change === 'revision') get(1104).revision++;
    if (change === 'freeze') s.frozen = true;
    if (change === 'monitor') g.p.monitor = false;
    if (change === 'notification') s.settings.topics = ['auth'];
    if (change === 'rerank') get(1104).fp = 'mismatch';
    assert.equal(P.execute(s,g,'open',signature,'审核'),false,change);
    assert.equal(g.leases.length,0);
  }
  const { s,g,events } = setup();
  assert.equal(events('change').length,0);
  const sig = P.signature(g,P.decision(s,g).targets);
  assert.equal(P.execute(s,g,'open',sig,'审核'),true);
  assert.equal(P.execute(s,g,'open',sig,'审核'),false);
  assert.deepEqual(events('change')[0].ids,[1104]);
  assert.equal(events('change')[0].evidence.find(e=>e.id===1107).reason,'未授权');
});

test('when no candidate qualifies the controller escalates instead of broadening scope', () => {
  const { s,g,events } = setup();
  Object.assign(g.p,{ mode:'auto',cold:[1106,1108,1109] });
  P.step(s,180);
  assert.equal(g.leases.length,0);
  assert.equal(events('incident').filter(e=>e.title==='无合规冷备').length,1);
  assert.equal(events().some(e=>e.write),false);
});

test('global rolling write cap is independent from the bounded UI log', () => {
  const { s,g } = setup();
  s.settings.maxChanges = 1;
  g.p.batch = 2;
  assert.ok(approve(s,g));
  assert.equal(g.leases.length,1);
  for (let i=0;i<310;i++) P.emit(s,g,'config','info','演示配置','',{silent:true});
  assert.equal(s.events.length,300);
  assert.equal(P.room(s),0);
  P.step(s,60);
  assert.equal(P.room(s),1);
});

test('service recovery under standby is not primary recovery; roll back only after stable evidence', () => {
  const { s,g,get,events } = setup();
  g.p.mode = 'auto';
  P.evaluate(s,g);
  P.step(s,240);
  assert.equal(P.health(s,g).label,'兜底中');
  assert.ok(events('change').some(e=>e.title==='变更后指标达标'));
  assert.equal(g.stable,null);
  assert.equal(g.leases.length,1);
  assert.equal(P.release(s,g,g.leases[0],'撤回'),false);
  P.inject(s,g,'ok');
  assert.equal(get(1104).on,true);
  P.step(s,60);
  assert.equal(g.leases.length,0);
  assert.equal(get(1104).on,false);
  assert.equal(events('recovery').filter(e=>e.write).length,1);
});

test('Key-only group can use quality-ranked standby; no blind expiry if primary stays down', () => {
  const { s,g,events } = setup(32);
  const tripped = P.account(g,3210);
  assert.equal(P.check(s,g,tripped,'adjust').reason,'主站熔断冷却');
  assert.equal(P.ready(g).includes(tripped),false);
  assert.equal(P.probeBlock(g,tripped),'主站熔断冷却');
  g.p.lease = 120;
  P.inject(s,g,'vendor');
  P.step(s,180);
  assert.deepEqual(g.leases.map(x=>x.id),[3204]);
  assert.equal(P.metrics(g).own,0);
  assert.ok(P.metrics(g).key > 0);
  assert.ok(events('change').some(e=>e.title==='托管到期复核'));
  assert.equal(P.release(s,g,g.leases[0],'撤回'),false);
});

test('do not roll back a concurrent human edit, revoked scope, in-flight work or insufficient data', () => {
  for (const block of ['manual','cold','adjust','inflight','freeze','stale','noQuota','lowSamples']) {
    const { s,g,get } = setup();
    g.p.tune = true;
    assert.ok(approve(s,g));
    P.inject(s,g,'ok');
    const a = get(1104);
    assert.equal(a.priority,31);
    if (block === 'manual') a.revision++;
    if (block === 'cold') g.p.cold = [];
    if (block === 'adjust') g.p.adjust = [];
    if (block === 'inflight') a.inflight = 1;
    if (block === 'freeze') s.frozen = true;
    if (block === 'stale') P.inject(s,g,'stale');
    if (block === 'noQuota') for (const x of P.primaryReady(g)) x.sampled = null;
    if (block === 'lowSamples') g.p.n = 1000;
    assert.equal(P.release(s,g,g.leases[0],'撤回'),false,block);
    assert.equal(a.on,true);
  }
});

test('a human disabling managed standby is a conflict, not another cold candidate', () => {
  const { s,g,get } = setup();
  assert.ok(approve(s,g));
  const a = get(1104);
  a.on = false;
  a.revision++;
  assert.equal(P.check(s,g,a).reason,'托管变更待核对');
  assert.equal(P.release(s,g,g.leases[0],'撤回'),false);
  assert.equal(P.release(s,g,{ ...g.leases[0] },'撤回'),false);
  P.step(s,180);
  assert.deepEqual(ids(P.decision(s,g).targets),[1105]);
  assert.equal(a.on,false);
});

test('revocation of an open OAuth reserve ends its lease and can never reopen that account', () => {
  const { s,g,get } = setup();
  g.p.cold = [1110];
  assert.ok(approve(s,g));
  const staleLease = g.leases[0];
  assert.ok(P.markRevoked(s,g,get(1110)));
  assert.equal(P.release(s,g,staleLease,'撤回'),false);
  assert.equal(g.leases.length,0);
  assert.equal(get(1110).on,false);
  assert.equal(P.decision(s,g).targets.length,0);
});

test('tuning improves the highest quality eligible same-pool peer, then restores it once', () => {
  const { s,g,get } = setup(32);
  Object.assign(g.p,{ tune:true,lease:120,stable:30 });
  assert.equal(P.tuning(s,g).a.id,3202);
  P.evaluate(s,g);
  assert.equal(get(3202).priority,5);
  assert.equal(get(3201).priority,8);
  P.step(s,240);
  assert.equal(g.leases.length,0);
  assert.equal(get(3202).priority,10);
  assert.equal(P.tuning(s,g),null);
});

test('no signal, no evidence, no action: client errors, invalid requests, low sample, lost feed', () => {
  for (const kind of ['client','invalid','quiet','stale']) {
    const { s,g,events } = setup(32);
    P.inject(s,g,kind);
    assert.equal(events().some(e=>e.write || e.topic==='auth'),false,kind);
    if (kind === 'quiet') assert.equal(P.metrics(g).n,1);
    if (kind === 'stale') assert.equal(P.health(s,g).label,'数据缺失');
    if (['client','invalid'].includes(kind)) assert.ok(P.metrics(g).invalid > 0);
  }
});

test('watch, paused monitoring and freeze never grant a write; freeze also blocks manual probes', () => {
  for (const guard of ['freeze','watch','paused']) {
    const { s,g } = setup();
    g.p.mode = guard === 'watch' ? 'watch' : 'auto';
    s.frozen = guard === 'freeze';
    g.p.monitor = guard !== 'paused';
    P.inject(s,g,'empty');
    assert.equal(g.leases.length,0);
    assert.equal(approve(s,g),false);
    if (guard !== 'watch') assert.ok(P.probe(s,g).error);
  }
});
test('quota, reset and credit alerts do not spend reset cards or coerce missing snapshots', () => {
  const { s,g,get,events } = setup();
  const a = get(1101);
  for (const reason of ['5h 余量低','积分不足','重置卡将到期','窗口即将重置']) {
    assert.ok(P.warnings(s,g,a).includes(reason));
  }
  const cards = a.cards;
  a.reset5 = 5;
  P.step(s,5);
  assert.equal(a.left5,100);
  assert.equal(a.cards,cards);
  assert.equal(events('quota')[0].title,'订阅窗口重置');
  a.sampled = null;
  assert.deepEqual(P.warnings(s,g,a),['快照过期']);
  const b = P.group(s,12);
  assert.deepEqual(P.warnings(s,b,P.account(b,1211)),['快照过期']);
});

test('quality scope is independent from standby scope and excludes protected or unsupported targets', () => {
  const { s,g,get } = setup();
  g.q.scope = [1106,1108,1107,1104];
  assert.deepEqual(P.probeTargets(g).map(a=>a.id),[1104,1107]);
  assert.equal(P.probe(s,g).aid,1104);
  assert.equal(P.probe(s,g).aid,1107);
  assert.equal(P.probe(s,g).aid,1104);
  assert.equal(P.check(s,g,get(1107)).reason,'未授权');
  assert.equal(P.probeBlock(P.group(s,12),P.account(P.group(s,12),1201)),'无定向通道');
  assert.ok(P.probe(s,P.group(s,31)).error);
});

test('mismatch excludes the best reserve; partial rankings and timeouts are never automatic proof', () => {
  const { s,g,get } = setup();
  const a = get(1104);
  g.q.scope = [1104];
  assert.equal(P.probe(s,g,'mismatch').fp,'候选不符');
  assert.deepEqual(ids(P.decision(s,g).targets),[1105]);
  g.q.samples = 2;
  assert.equal(P.probe(s,g).fp,'仅排名');
  assert.equal(P.score(s,g,a).reason,'指纹未验证');
  g.q.strict = true;
  assert.ok(P.probe(s,g).error);
  g.q.samples = 3;
  P.probe(s,g);
  assert.equal(P.score(s,g,a).reason,'');
  const before = P.score(s,g,a).points;
  P.probe(s,g,'timeout');
  assert.equal(P.score(s,g,a).points,before);
  assert.equal(P.score(s,g,a).reason,'检测待复核');
  assert.equal(P.check(s,g,get(1105)).reason,'指纹未验证');
  assert.deepEqual(ids(P.decision(s,g).targets),[]);
  g.q.scope = [1105];
  P.probe(s,g);
  assert.deepEqual(ids(P.decision(s,g).targets),[1105]);
});

test('changing the global question or reference invalidates automatic evidence, not history', () => {
  const { s,g,get } = setup();
  const a = get(1104);
  g.q.scope = [1104];
  const old = P.probe(s,g);
  s.settings.promptVersion++;
  assert.equal(P.score(s,g,a).reason,'鹈鹕未验证');
  P.probe(s,g);
  assert.equal(P.score(s,g,a).reason,'鹈鹕样本不足');
  P.probe(s,g);
  P.probe(s,g);
  assert.equal(P.score(s,g,a).reason,'');
  s.settings.ref = 'fp-next';
  assert.equal(P.score(s,g,a).reason,'指纹未验证');
  assert.equal(P.decision(s,g).targets.length,0);
  P.probe(s,g);
  assert.deepEqual(ids(P.decision(s,g).targets),[1104]);
  assert.notEqual(old.ref,s.settings.ref);
  assert.equal(old.promptVersion,1);
});

test('weights are normalized and disabled methods do not silently pass with no evidence', () => {
  const { s,g,get } = setup();
  const a = get(1105);
  const score = P.score(s,g,a).points;
  g.q.pelicanWeight = 0;
  assert.ok(P.score(s,g,a).points > score);
  g.q.pelican = g.q.fp = false;
  assert.equal(P.score(s,g,a).reason,'未设检测方法');
  assert.equal(P.cost(g),0);
  assert.ok(P.probe(s,g).error);
});

test('scheduled probes share budget with manual runs, enforce version check and reset by local day', () => {
  const { s,g } = setup();
  Object.assign(g.q,{ enabled:true,every:1,budget:20 });
  assert.equal(P.cost(g),10);
  assert.ok(P.probe(s,g,'normal','手动',0).error);
  assert.equal(g.q.spent,0);
  g.nextCheck = 5;
  assert.equal(P.probe(s,g).aid,1101);
  P.step(s,65);
  assert.equal(s.runs.length,2);
  assert.equal(s.runs[0].aid,1103);
  assert.equal(g.q.spent,20);
  assert.ok(P.probe(s,g).error);
  s.time = 12000;
  assert.ok(P.probe(s,g).aid);
  assert.equal(g.q.spent,10);
});

test('muted alerts, immutable change receipts and synthetic failed delivery use independent controls', () => {
  const { s,g } = setup();
  const first = P.emit(s,g,'incident','danger','同一次故障','');
  assert.equal(first.deliveries.length,2);
  assert.equal(P.emit(s,g,'incident','danger','同一次故障','').limited,true);
  s.failedChannel = 'demo-bark';
  const demo = P.emit(s,g,'test','info','故障演练','');
  assert.deepEqual(demo.deliveries.map(d=>d.ok),[false,true]);
  assert.equal(P.emit(s,g,'test','info','故障演练','',{silent:true}).deliveries.length,0);
  assert.ok(approve(s,g));
  const action = s.events[0];
  const snapshot = P.copy(action.evidence);
  g.accounts[3].perf = 0;
  assert.deepEqual(action.evidence,snapshot);
  assert.equal(s.writes.length,1);
});

test('simulations mutate neither live state nor captured input; a recovered primary can reclaim standby', () => {
  const { s,g } = setup();
  const trace = P.record(s,g,'start');
  const saved = P.copy({s,trace});
  const trial = P.project(trace,{ ...g.p,mode:'auto' },'empty','sim');
  assert.equal(trial.points.length,121);
  assert.deepEqual(trial.changes.map(e=>e.ids),[[1104],[1104]]);
  assert.equal(trial.max,1);
  assert.equal(trial.points.at(-1).count,0);
  assert.deepEqual({s,trace},saved);
  const without = P.project(trace,{ ...g.p,mode:'auto',cold:[] },'empty','sim');
  assert.equal(without.changes.length,0);
  assert.ok(without.points.some(p=>p.rate===100));
});

test('replay uses the actual injected buckets, independent of new policy or a later live mutation', () => {
  const { s,g } = setup(32);
  P.inject(s,g,'empty');
  const trace = s.traces[0];
  assert.equal(trace.frames.length,12);
  const captured = P.copy(trace);
  g.series.at(-1).bad = 12345;
  g.accounts[3].locked = true;
  const a = P.project(trace,null,null,'history');
  const b = P.project(trace,{ ...trace.g.p,mode:'watch' },null,'history');
  assert.equal(a.points.length,13);
  assert.equal(a.changes.length,1);
  assert.equal(b.changes.length,0);
  assert.deepEqual(a.points.map(x=>x.rate),b.points.map(x=>x.rate));
  assert.equal(a.points.at(-1).bad,P.sum(trace.frames.map(f=>f.bucket)).bad);
  assert.deepEqual(trace,captured);
});

test('coverage reports weak backups even when requests are succeeding', () => {
  const { s } = setup();
  assert.ok(P.gaps(s,P.group(s,12)).some(x=>x.includes('余额不足')));
  assert.ok(P.gaps(s,P.group(s,31)).some(x=>x.includes('无合规冷备')));
  assert.ok(P.gaps(s,P.group(s,41)).some(x=>x.includes('采集窗口不完整')));
  assert.deepEqual(P.gaps(s,P.group(s,32)),[]);
});

test('across every example group, an empty allowlist never opens a disabled account', () => {
  const s = P.initial();
  for (const g of s.groups) {
    Object.assign(g.p,{ mode:'auto',cold:[],adjust:[],tune:true });
    P.inject(s,g,'empty');
  }
  assert.equal(s.writes.length,0);
  assert.equal(s.groups.reduce((n,g)=>n+g.leases.length,0),0);
});

test('quota samples in the initial feed use the configured windows and original operations channel IDs', () => {
  const { s,g,events } = setup();
  const e = events('quota')[0];
  assert.equal(e.severity,'P2');
  assert.equal(e.title,'5h 剩余 8% · 低额');
  assert.match(e.detail,/#1101 .*OAuth pro .*5h ≤ 15%/);
  assert.match(e.detail,/7d 剩余 72%/);
  assert.match(e.detail,/12-29 21:00/);
  assert.deepEqual(e.deliveries.map(c=>c.id),s.settings.channels);
  assert.equal(P.alerts.summary(s,g).safe,1);
  assert.equal(P.alerts.summary(s,g).total,2);
  assert.ok(s.events.some(r=>r.gid===12 && r.severity==='P1' && r.title.includes('7d 剩余 11%')));
  assert.equal(P.scanQuota(s,g).length,0);
});

test('same API projection does not retain credentials, configuration or unrelated provider fields', async () => {
  const A = P.alerts;
  const items = await A.readCatalog(async path=>{
    assert.equal(path,'/api/settings/notification-channels');
    return {items:A.fixtures.map(c=>({...c,credentials:{token:'unavailable'},config:{url:'unavailable'},credentialFields:['test']}))};
  });
  assert.deepEqual(items,A.fixtures);
  assert.notEqual(items[0],A.fixtures[0]);
  await assert.rejects(()=>A.readCatalog(async()=>({items:null})));
  assert.throws(()=>A.catalog([items[0],items[0]]));
  assert.throws(()=>A.catalog([{id:'',name:'test'}]));
  assert.equal(A.catalog([{id:1,name:'Demo',type:'bark',enabled:'false'}])[0].enabled,false);
});

test('custom channels are bound by ID even for two Bark channels or a rename; a stale ID is never replaced', () => {
  const { s,g } = setup();
  g.quota.channelIds = ['demo-bark-night','demo-bark-night','missing','demo-email'];
  const one = P.simulateQuota(s,g,1101,'current');
  assert.deepEqual(one.deliveries.map(x=>x.id),['demo-bark-night']);
  assert.equal(one.skipped.length,2);
  const target = s.catalog.find(c=>c.id==='demo-bark-night');
  target.name = '夜间值班';
  const two = P.simulateQuota(s,g,1101,'week');
  assert.match(two.deliveries[0].name,/夜间值班/);
  assert.doesNotMatch(one.deliveries[0].name,/夜间值班/);
  target.enabled = false;
  assert.equal(P.simulateQuota(s,g,1101,'week').deliveries.length,0);
  s.catalog = s.catalog.filter(c=>c!==target);
  s.catalog.push({ ...target,id:'replacement',enabled:true });
  assert.equal(P.simulateQuota(s,g,1101,'week').deliveries.length,0);
  g.quota.channelIds = [];
  assert.equal(P.simulateQuota(s,g,1101,'week').deliveries.length,0);
  g.quota.channelIds = null;
  assert.equal(P.simulateQuota(s,g,1101,'week').deliveries.length,2);
});

test('disabled or unavailable notification directory blocks outbound and simulated scheduling, not monitoring', () => {
  const { s,g } = setup();
  s.catalogError = true;
  assert.match(P.decision(s,g).stop,/通知未就绪/);
  assert.match(P.simulateQuota(s,g,1101,'current').reason,/读取失败/);
  s.catalogError = false;
  for (const c of s.catalog) c.enabled = false;
  assert.match(P.decision(s,g).stop,/通知未就绪/);
  assert.equal(approve(s,g),false);
  assert.equal(P.simulateQuota(s,g,1101,'empty').deliveries.length,0);
  assert.ok(P.alerts.summary(s,g).items.some(x=>x.stage));
  assert.equal(s.writes.length,0);
});

test('remaining quota is inclusive on both windows, grouped per sample, with independent escalation and rearming', () => {
  const { s,g,get } = setup();
  const a = get(1102);
  g.quota.minSafe = 0;
  a.left5 = a.left7 = 15.1;
  assert.equal(P.scanQuota(s,g).length,0);
  a.left5 = a.left7 = 15;
  const [low,...rest] = P.scanQuota(s,g);
  assert.equal(rest.length,0);
  assert.equal(low.severity,'P2');
  assert.match(low.title,/5h 剩余 15% · 7d 剩余 15%/);
  a.left7 = 5;
  assert.equal(P.scanQuota(s,g)[0].severity,'P1');
  a.left5 = 5;
  assert.equal(P.scanQuota(s,g)[0].deliveries.length,2);
  a.left5 = 0;
  const empty = P.scanQuota(s,g)[0];
  assert.match(empty.title,/已耗尽/);
  assert.equal(empty.severity,'P1');
  a.left5 = 19.9;
  assert.equal(P.scanQuota(s,g).length,0);
  a.left5 = 0;
  assert.equal(P.scanQuota(s,g).length,0);
  a.left5 = 20;
  assert.equal(P.scanQuota(s,g).length,0);
  a.left5 = 15;
  assert.equal(P.scanQuota(s,g)[0].deliveries.length,2);
});

test('a new verified period resets only its own latch and never spends a card', () => {
  const { s,g,get } = setup();
  const a = get(1101);
  const cards = a.cards;
  a.left7 = 4;
  P.scanQuota(s,g);
  a.reset5 += 5;
  assert.deepEqual(P.scanQuota(s,g),[]);
  s.time = a.reset5;
  a.reset5 += 18000;
  a.left5 = 100;
  const reset = P.scanQuota(s,g);
  assert.equal(reset.length,1);
  assert.match(reset[0].detail,/5h 已确认重置/);
  assert.equal(reset[0].level,'good');
  assert.equal(a.cards,cards);
  assert.deepEqual(P.scanQuota(s,g),[]);
  g.quota.reset = false;
  a.left5 = 10;
  assert.equal(P.scanQuota(s,g).length,1);
  s.time = a.reset5;
  a.reset5 += 18000;
  a.left5 = 100;
  a.sampled = s.time;
  assert.deepEqual(P.scanQuota(s,g),[]);
});

test('group overrides and explicit account scope apply only to the selected paid subscriptions', () => {
  const { s,g,get } = setup();
  Object.assign(g.quota,{local:true,low5:44,low7:60,critical:7,scope:[1102,1103],channelIds:['demo-wecom']});
  const entries = P.scanQuota(s,g);
  assert.equal(entries.length,1);
  assert.deepEqual(entries[0].ids,[1102]);
  assert.equal(entries[0].severity,'P1');
  assert.match(entries[0].detail,/5h ≤ 44%、7d ≤ 60%/);
  assert.deepEqual(entries[0].deliveries.map(c=>c.id),['demo-wecom']);
  assert.equal(P.alerts.summary(s,g).items.length,1);
  assert.equal(P.alerts.rules(s,P.group(s,12)).low5,15);
  assert.equal(P.simulateQuota(s,g,1101,'hour'),null);
  assert.equal(P.simulateQuota(s,g,1103,'hour'),null);
  assert.equal(P.simulateQuota(s,P.group(s,12),1210,'hour'),null);
  assert.equal(P.simulateQuota(s,P.group(s,12),1212,'hour'),null);
  assert.ok(P.warnings(s,g,get(1102)).includes('7d 余量低'));
  assert.deepEqual(P.alerts.summary(s,P.group(s,32)).items,[]);
  assert.equal(P.isSub(P.account(P.group(s,21),2101)),false);
  assert.ok(P.alerts.isPlan(P.account(P.group(s,21),2101)));
});

test('invalid, future, partial and stale samples do not become invented zeroes or cause a group false alarm', () => {
  const { s,g,get } = setup();
  const a = get(1102);
  for (const x of [null,undefined,NaN,-1,Infinity,101]) {
    a.left5 = x;
    assert.equal(P.alerts.summary(s,g).unknown,1);
    assert.deepEqual(P.scanQuota(s,g),[]);
  }
  a.left5 = 0;
  for (const t of [null,5,-2000]) {
    a.sampled = t;
    assert.equal(P.simulateQuota(s,g,a.id,'empty'),null);
    assert.deepEqual(P.scanQuota(s,g),[]);
  }
  a.sampled = s.time;
  a.left7 = null;
  const e = P.scanQuota(s,g)[0];
  assert.equal(e.stage,3);
  assert.match(e.detail,/7d 剩余 未知/);
  g.condition = 'stale';
  assert.equal(P.simulateQuota(s,g,a.id,'current'),null);
  assert.deepEqual(P.scanQuota(s,g),[]);
});

test('a group capacity deficit is independently raised once and never broadens the cold allowlist', () => {
  const { s,g,get } = setup();
  const cold = [...g.p.cold];
  g.quota.minSafe = 2;
  const event = P.scanQuota(s,g)[0];
  assert.equal(event.title,'分组订阅余量不足');
  assert.equal(event.severity,'P1');
  assert.deepEqual(P.scanQuota(s,g),[]);
  get(1101).left5 = 65;
  assert.deepEqual(P.scanQuota(s,g),[]);
  get(1101).left5 = 15;
  const newLow = P.scanQuota(s,g);
  assert.equal(newLow.length,1);
  assert.equal(newLow[0].severity,'P1');
  assert.match(newLow[0].detail,/低于保底 2/);
  assert.deepEqual(g.p.cold,cold);
  assert.equal(s.writes.length,0);
});

test('quota preview and dry delivery preserve live state, incident latches and the 401 path', () => {
  const { s,g,get,events } = setup();
  const before = P.copy(g);
  for (const scenario of ['current','hour','week','critical','empty','reset']) {
    const item = P.alerts.preview(s,g,1101,scenario);
    const event = P.simulateQuota(s,g,1101,scenario);
    assert.equal(event.detail,item.detail);
    assert.equal(event.simulation,true);
    assert.equal(event.deliveries.length,2);
  }
  assert.deepEqual(g,before);
  assert.equal(s.writes.length,0);
  g.quota.enabled = false;
  g.quota.channelIds = ['demo-wecom'];
  assert.match(P.simulateQuota(s,g,1101,'week').reason,/仅记录/);
  g.quota.enabled = true;
  s.settings.topics = s.settings.topics.filter(t=>t!=='quota');
  assert.equal(P.simulateQuota(s,g,1101,'critical').deliveries.length,0);
  assert.ok(P.markRevoked(s,g,get(1101)));
  assert.deepEqual(events('auth')[0].deliveries.map(d=>d.id),s.settings.channels);
});

test('upcoming resets have one notice per window and respect the group reset switch', () => {
  const { s,g,get } = setup();
  const a = get(1102);
  a.reset5 = 1800;
  a.reset7 = 1805;
  const upcoming = P.scanQuota(s,g);
  assert.equal(upcoming.length,1);
  assert.equal(upcoming[0].phase,'soon');
  assert.match(upcoming[0].detail,/5h 距重置 ≤ 30 分钟/);
  assert.deepEqual(P.scanQuota(s,g),[]);
  s.time += 5;
  assert.match(P.scanQuota(s,g)[0].detail,/7d 距重置/);
  g.quota.reset = false;
  for (const scenario of ['reset','soon']) {
    const receipt = P.simulateQuota(s,g,1102,scenario);
    assert.match(receipt.reason,/重置通知已关闭/);
    assert.equal(receipt.deliveries.length,0);
  }
  assert.equal(P.simulateQuota(s,g,1102,'hour').deliveries.length,2);
});

test('the clock uses group IDs for threshold and subscription credits; unselected subscriptions cannot leak to global recipients', () => {
  const { s,g,get,events } = setup();
  Object.assign(g.quota,{channelIds:['demo-wecom'],scope:[1102]});
  g.condition = 'ok';
  get(1102).left5 = 15.001;
  get(1102).credit = 3;
  get(1110).left5 = 2;
  get(1110).credit = 1;
  const before = s.seq;
  P.step(s,10);
  const newEvents = events('quota').filter(e=>e.id>=before);
  assert.equal(newEvents.length,2);
  assert.ok(newEvents.some(e=>e.title.includes('积分不足')));
  assert.ok(newEvents.some(e=>e.title.includes('5h 剩余')));
  for (const event of newEvents) {
    assert.deepEqual(event.ids,[1102]);
    assert.deepEqual(event.deliveries.map(d=>d.id),['demo-wecom']);
  }
});
