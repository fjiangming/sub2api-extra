'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { fixture } = require('./pool-guard-fixture');
const { createApp } = require('../src/app');
const { AuthService } = require('../src/auth');
const { PoolGuardStore } = require('../src/pool-guard-store');
const { PoolGuardService } = require('../src/services/pool-guard/service');
const { groupSchema, globalSchema, guardOptions } = require('../src/services/pool-guard/settings');
const { PoolGuardSignals } = require('../src/services/pool-guard/signals');
const { readWallets, purchaseCostFromNotes } = require('../src/services/pool-guard/source');
const { quiet, score, DetectorClient } = require('../src/services/pool-guard/quality');
const { ConditionalWriter, GuardActions, readLeases, scopeFor } = require('../src/services/pool-guard/actions');
const { evaluate, readings } = require('../src/services/pool-guard/policy');
const { scanAlerts } = require('../src/services/pool-guard/alerts');
const { LatencyTelemetryStore } = require('../src/latency-telemetry-store');
const { describe } = require('../public/notification-channel-ui');

const setup = async (t, options) => {
  const f = await fixture(options);
  t.after(() => f.close());
  await f.service.scan();
  await f.settle();
  return f;
};
const tap = async f => { await f.service.scan(); await f.settle(); return f.service.report(); };
const report = (view, gid = '11') => view.reports.find(r => r.id === gid);
const alerts = (f, category) => f.store.events(f.source.scope()).filter(e => e.category === category);
const events = (f, category) => f.state.sent.filter(item => item.event.details.category === category);
const trace = (id, at, failed = false, overrides = {}) => ({
  requestId: String(id), metadata: { model: 'gpt-test', accountId: '1103' }, dropped: 0, firstMs: 800,
  end: { at: new Date(at).toISOString(), attributes: { resultVersion: 1, groupId: '11', userId:'2',
    wireStatusCode: failed ? 502 : 200, downstreamComplete: !failed,
    deliveryKind: failed ? 'http_error' : 'complete', outcome: failed ? 'error' : 'completed',
    upstreamAttemptCount: 1, ...overrides } }
});

test('Bark uses timezone, half-open boundaries, midnight, gaps, disabled settings and validation', () => {
  const schedule = { enabled:true, timezone:'Asia/Shanghai', periods:[
    {start:'22:00',end:'08:00',level:'passive'}, {start:'08:00',end:'18:00',level:'timeSensitive'} ] };
  const config = { level:'critical',levelSchedule:schedule };
  const at = h => describe(config, new Date('2026-12-30T' + h + ':00+08:00'));
  for (const [hour,expected] of [['00:00','静默收件'],['07:59','静默收件'],['08:00','时效性'],['18:00','重要警告'],['22:00','静默收件']]) {
    assert.ok(at(hour).endsWith(expected));
  }
  schedule.timezone='UTC';
  assert.ok(at('10:00').endsWith('静默收件'));
  schedule.timezone='bad';
  assert.throws(()=>at('01:00'),/时区/);
  schedule.timezone='UTC';
  schedule.periods[1].start='07:30';
  assert.throws(()=>at('01:00'),/重叠/);
  schedule.periods[1].start='18:00';
  assert.throws(()=>at('01:00'),/不能相同/);
  schedule.enabled=false;
  assert.equal(at('18:00'),'默认 重要警告');
  schedule.enabled=true; schedule.periods=Array(25).fill({});
  assert.throws(()=>at('11:00'),/24/);
});

test('defaults cannot spend, notify, or mutate; permissions and thresholds are strict', () => {
  const g = globalSchema.parse({}), p = groupSchema.parse({});
  assert.equal(g.frozen,true); assert.equal(g.execute || g.send || g.probe,false);
  assert.equal(g.autoDisableQuality, false);
  assert.deepEqual(g.channelIds,[]); assert.equal(p.mode,'advice');
  assert.equal(p.channelIds,null); assert.deepEqual(p.reserveIds,[]);
  assert.equal(g.oauth401EveryRequest, true); assert.equal(g.oauth401AccountIds, null);
  for (const values of [{reserveIds:['*']},{quota:{urgent:20}},{tuneIds:['3'],reserveIds:['3']},
    {recoverPercent:9},{probe:{quietStart:'10:00'}},{mode:'auto'},{model:'x',probe:{enabled:true}},
    {accountIds:['100']},{probe:{rounds:11}},{probe:{pelican:false,fingerprint:false}}]) {
    assert.equal(groupSchema.safeParse(values).success,false);
  }
  assert.equal(globalSchema.safeParse({execute:true,send:false}).success,false);
  assert.throws(()=>guardOptions({POOL_GUARD_WRITER_KEY:'secret'}));
  assert.throws(()=>guardOptions({POOL_GUARD_DETECTOR_URL:'http://remote.example',POOL_GUARD_DETECTOR_TOKEN:'a'.repeat(32),POOL_GUARD_SITE:'dev'}));
  assert.equal(guardOptions({POOL_GUARD_ALLOW_INTERNAL_HTTP:'true',POOL_GUARD_DETECTOR_URL:'http://degradation-detector:9873',
    POOL_GUARD_DETECTOR_TOKEN:'a'.repeat(32),POOL_GUARD_SITE:'dev'}).detectorUrl,'http://degradation-detector:9873');
  const oauthAll = guardOptions({POOL_GUARD_SITE:'dev',POOL_GUARD_WRITER_URL:'https://sub2api.invalid',
    POOL_GUARD_WRITER_KEY:'writer-only',POOL_GUARD_WRITER_OAUTH_ALL:'true'});
  assert.equal(oauthAll.oauthAll, true);
  assert.deepEqual(oauthAll.grants, []);
  assert.throws(()=>guardOptions({POOL_GUARD_ALLOW_INTERNAL_HTTP:'true',POOL_GUARD_DETECTOR_URL:'http://public.example',
    POOL_GUARD_DETECTOR_TOKEN:'a'.repeat(32),POOL_GUARD_SITE:'dev'}));
  assert.throws(()=>guardOptions({POOL_GUARD_DETECTOR_URL:'https://user:pass@remote.example',POOL_GUARD_DETECTOR_TOKEN:'a'.repeat(32),POOL_GUARD_SITE:'dev'}));
});

test('quality timeout is not capped at 300 seconds and evidence age is entered in minutes', () => {
  const probe = groupSchema.parse({ probe: { timeoutSeconds: 301, maxAgeMinutes: 0 } }).probe;
  assert.equal(probe.timeoutSeconds, 301);
  assert.equal(probe.maxAgeMinutes, 0);
  assert.equal(Object.hasOwn(probe, 'maxAgeHours'), false);
});

test('legacy quality evidence age is migrated from hours to minutes', async t => {
  const f = await setup(t);
  const cfg = f.cfg();
  const legacy = structuredClone(cfg.groups['11'] || groupSchema.parse({}));
  delete legacy.probe.maxAgeMinutes;
  legacy.probe.maxAgeHours = 2;
  f.store.db.prepare('UPDATE pg_settings SET config=? WHERE site=?')
    .run(JSON.stringify({ global:cfg.global, groups:{ '11':legacy } }), f.source.scope());
  const migrated = f.store.config(f.source.scope());
  assert.equal(migrated.groups['11'].probe.maxAgeMinutes, 120);
  assert.equal(Object.hasOwn(migrated.groups['11'].probe, 'maxAgeHours'), false);
});

test('simultaneous abnormal groups pause expansion and notify configured channels once', () => {
  const global = globalSchema.parse({ enabled: true, send: true, channelIds: ['a'], maxAffectedGroups: 2 });
  const policy = groupSchema.parse({});
  const groups = [{ id: '11', name: 'Codex 主力' }, { id: '12', name: 'GPT 标准' }];
  const report = id => ({ id, enabled: true, cause: '服务故障', plan: null, gates: [], ready: 0, warmKeys: 0,
    coverage: { safe: 0, total: 0, unknown: 0, floor: 1 }, health: { failed: 1, total: 1, consecutive: 1 }, members: [] });
  const reports = groups.map(group => report(group.id));
  const first = scanAlerts({ groups, accounts: [], reports, global,
    policies: { '11': policy, '12': policy }, now: Date.now(), previous: {} });
  const alert = first.events.find(item => item.title === '同时异常，已暂停扩容');
  assert.ok(alert);
  assert.deepEqual(alert.channelIds, ['a']);
  assert.match(alert.message, /Codex 主力 #11/);
  const repeated = scanAlerts({ groups, accounts: [], reports, global,
    policies: { '11': policy, '12': policy }, now: Date.now() + 1000, previous: first.next });
  assert.equal(repeated.events.some(item => item.title === '同时异常，已暂停扩容'), false);
  const recovered = scanAlerts({ groups, accounts: [], reports: [reports[0]], global,
    policies: { '11': policy }, now: Date.now() + 2000, previous: first.next });
  assert.ok(recovered.events.some(item => item.title === '同时异常解除，恢复扩容评估'));
});

test('each monitored OAuth 401 creates an independent reminder, while non-OAuth and out-of-scope accounts are ignored', async t => {
  const f = await setup(t);
  await f.save({ send: true, channelIds: ['a'], oauth401AccountIds: ['1101'] });
  const item = (accountId, attemptId, requestId) => ({
    accountId, attemptId, requestId, at: f.iso(0), groupId: '11', model: 'gpt-test'
  });
  f.service.recordOAuth401([
    item('1101', '1', 'oauth-401-a'),
    item('1101', '2', 'oauth-401-a'),
    item('1102', '1', 'oauth-401-b'),
    item('1103', '1', 'key-401')
  ]);
  await f.settle();
  const reminders = f.store.events(f.source.scope()).filter(e => e.perRequest && e.category === 'revoked');
  assert.deepEqual(reminders.map(e => [e.requestId, e.attemptId]), [['oauth-401-a', '2'], ['oauth-401-a', '1']]);
  assert.equal(reminders.every(e => e.channelIds.includes('a')), true);
  assert.equal(events(f, 'revoked').filter(row => row.event.title.includes('OAuth 账号发生 401')).length, 2);

  // Turning off delivery keeps the audit event but produces no channel delivery.
  await f.save({ send: false });
  f.service.recordOAuth401([item('1101', '3', 'oauth-401-c')]);
  await f.settle();
  assert.ok(f.store.events(f.source.scope()).some(e => e.perRequest && e.requestId === 'oauth-401-c'));
  assert.equal(events(f, 'revoked').filter(row => row.event.requestId === 'oauth-401-c').length, 0);
});

test('read-only snapshot includes inactive, empty, unbound and revoked accounts and strips secrets', async t => {
  const f = await setup(t);
  const v = await f.service.report(null,true);
  assert.equal(v.accounts.length,12);
  assert.equal(v.reports.length,5);
  assert.equal(v.accounts.find(a=>a.id==='1501').groupIds.length,0);
  assert.equal(report(v,'14').ready,0); assert.equal(report(v,'15').enabled,false);
  assert.equal(v.accounts.find(a=>a.id==='1106').shared,true);
  const a=v.accounts.find(a=>a.id==='1101');
  assert.equal(a.plan,'plus'); assert.equal(a.quota['5h'].left,8);
  assert.equal(a.quota.credits,12.75); assert.equal(a.quota.cards,2);
  assert.equal(a.quota['7d'].resetAt,a.quota.at+7200000);
  assert.equal(report(v,'12').ready,1);
  assert.equal(alerts(f,'revoked').length,1);
  assert.equal(alerts(f,'revoked')[0].level,'P1');
  assert.equal(alerts(f,'quota')[0].level,'P2');
  assert.ok(f.state.queries[0].includes('REPEATABLE READ READ ONLY'));
  assert.doesNotMatch(JSON.stringify(v),/fake-key-private|fixture-supplier|HIDDEN-TAIL|not-public-secret|private-channel-config|access_token/);
  assert.deepEqual(f.state.sent,[]); assert.deepEqual(f.state.edits,[]);assert.deepEqual(f.state.probes,[]);
  const current = f.cfg();
  await assert.rejects(f.command('probe',{groupId:'11'}),/冻结/);
  await assert.rejects(f.save({reserveIds:['1106']},'11'),/独立/);
  await assert.rejects(f.save({reserveIds:['1103']},'11'),/关闭调度/);
  await assert.rejects(f.save({quotaIds:['1201']},'11'),/非本组/);
  await assert.rejects(f.save({channelIds:['off']}),/渠道/);
  await assert.rejects(f.save({probe:true}),/定向/);
  assert.equal(f.cfg().revision,current.revision);
});

test('OAuth account purchase cost is editable and lifetime user billing excludes administrator id 1', async t => {
  const f = await setup(t);
  await f.db.exec(`CREATE TABLE usage_logs(
    id bigint PRIMARY KEY, user_id bigint, account_id bigint, group_id bigint,
    actual_cost numeric, created_at timestamptz
  );
  INSERT INTO usage_logs VALUES
    (1,1,1101,11,99,'2025-01-01T00:00:00Z'),
    (2,2,1101,11,3,'2025-01-02T00:00:00Z'),
    (3,3,1101,11,4,'2026-12-30T00:00:00Z'),
    (4,2,1102,11,2,'2026-12-30T00:00:00Z');`);
  await f.service.scan();
  let account = (await f.service.report()).accounts.find(row => row.id === '1101');
  assert.equal(account.finance.charge, 7);
  assert.equal(account.finance.cost, 5);
  assert.equal(account.finance.costSource, 'account_notes');
  assert.equal(account.finance.profit, 2);
  assert.equal(account.finance.margin, 28.57);

  const changed = await f.service.setAccountCost({ ...f.guard(), accountId: '1101', cost: 4 }, 'tester');
  assert.equal(changed.finance.cost, 4);
  assert.equal(changed.finance.costSource, 'manual');
  assert.equal(changed.finance.charge, 7);
  assert.equal(changed.finance.profit, 3);
  assert.equal(changed.finance.margin, 42.86);
  account = (await f.service.report()).accounts.find(row => row.id === '1101');
  assert.deepEqual(account.finance, changed.finance);

  await f.db.exec("INSERT INTO usage_logs VALUES (5,1,1101,11,1000,'2026-12-31T00:00:00Z')");
  await f.service.scan();
  account = (await f.service.report()).accounts.find(row => row.id === '1101');
  assert.equal(account.finance.charge, 7);

  const cleared = await f.service.setAccountCost({ ...f.guard(), accountId: '1101', cost: null }, 'tester');
  assert.equal(cleared.finance.cost, 5);
  assert.equal(cleared.finance.costSource, 'account_notes');
  assert.equal(cleared.finance.profit, 2);
});

test('purchase cost notes accept a plain amount or an explicit cost label', () => {
  assert.equal(purchaseCostFromNotes('12.50'), 12.5);
  assert.equal(purchaseCostFromNotes('购买成本：¥8'), 8);
  assert.equal(purchaseCostFromNotes('cost = 6.25 USD'), 6.25);
  assert.equal(purchaseCostFromNotes('账号批次 2026-12'), null);
});

test('paid windows alert independently per group, escalate immediately, rearm after recovery and confirm fresh resets', async t=>{
  const f=await setup(t);
  await f.save({channelIds:['b']},'11');
  await f.save({send:true,channelIds:['a','c']});await f.settle();
  assert.deepEqual(events(f,'quota').map(x=>x.channels),[['b']]);
  assert.deepEqual(events(f,'revoked').map(x=>x.channels),[['a'],['c']]);
  assert.match(events(f,'quota')[0].event.message,/5h 剩余 8%/);
  assert.match(events(f,'quota')[0].event.message,/7d 剩余 72%/);
  assert.doesNotMatch(JSON.stringify(f.state.sent),/HIDDEN-TAIL|secret/);
  const write = async (left, weekly=70, extra={})=>{
    f.advance(15000);
    await f.update('1101',{...f.usage(),codex_5h_used_percent:100-left,codex_7d_used_percent:100-weekly,...extra});
    await tap(f);
  };
  await write(12);await write(17);await write(14);
  assert.equal(events(f,'quota').length,1);
  await write(5,3);
  assert.equal(events(f,'quota').length,2);
  assert.equal(events(f,'quota').at(-1).event.severity,'critical');
  assert.match(events(f,'quota').at(-1).event.title,/5h.*7d/);
  await write(0,4);
  assert.equal(events(f,'quota').length,3);
  await write(21);await write(15);
  assert.equal(events(f,'quota').length,4);
  const reset=f.iso(600000);
  await write(12,70,{codex_5h_reset_at:reset});
  assert.match(events(f,'quota').at(-1).event.title,/即将重置/);
  const count=events(f,'quota').length;
  f.advance(650000);await tap(f);
  assert.equal(events(f,'quota').length,count);
  await write(90,70,{codex_usage_updated_at:f.iso(0)});
  assert.match(events(f,'quota').at(-1).event.title,/已确认重置/);
  assert.equal(events(f,'quota').length,count+1);
  await f.save({channelIds:[]},'11');await write(1,70,{codex_usage_updated_at:f.iso(0)});
  assert.equal(events(f,'quota').length,count+1);
  assert.deepEqual(alerts(f,'quota')[0].channelIds,[]);
  assert.deepEqual(f.state.edits,[]);
});

test('unknown, stale, post-reset and invalid quota fields never become zero; an independent usable window still alerts',()=>{
  const now=Date.now(),g=globalSchema.parse({});
  const acct={quota:{at:now-1000,'5h':{left:0,resetAt:now-1},'7d':{left:5,resetAt:null}}};
  let r=readings(acct,g.quota,g,now);
  assert.equal(r.windows[0].stage,null);assert.equal(r.stage,2);
  acct.quota.at=now-3600001;
  r=readings(acct,g.quota,g,now);
  assert.equal(r.unknown,true);assert.equal(r.stage,0);
  acct.quota.at=now+1;
  assert.equal(readings(acct,g.quota,g,now).stage,0);
  acct.revoked=true;
  assert.equal(readings(acct,g.quota,g,now),null);
});

test('401 alerts persist across process restart, repeat independently of retries and ACK does not change the main account',async t=>{
  const f=await setup(t);
  await f.save({send:true,channelIds:['a'],repeatMinutes:1});await f.settle();
  f.service.signals.record([trace('retried',f.now(),false,{ groupId:'12',upstreamAttemptCount:2 })]);
  const v=await tap(f);
  assert.equal(report(v,'12').health.failed,0);
  assert.equal(events(f,'revoked').length,1);
  f.advance(61000);await tap(f);
  assert.equal(events(f,'revoked').length,2);
  const first=alerts(f,'revoked')[0];
  await f.command('ack',{event:first.id});
  f.advance(61000);await tap(f);
  assert.equal(events(f,'revoked').length,2);
  assert.ok(alerts(f,'revoked').filter(e=>e.cycle===first.cycle).every(e=>e.acknowledged));
  const stored=(await f.db.query('SELECT status,schedulable FROM accounts WHERE id=1201')).rows[0];
  assert.deepEqual(stored,{status:'error',schedulable:false});
  const guard=f.guard();
  await f.service.stop();f.store.close();
  const store=new PoolGuardStore(f.directory,{now:f.now}).initialize();
  const s=new PoolGuardService({config:f.config,source:f.source,store,provider:f.provider,now:f.now});
  const close=f.close;
  f.close=async()=>{await s.stop();store.close();await close();};
  f.advance(61000);await s.scan();await s.notifications.pending;
  assert.equal(events(f,'revoked').length,2);
  await f.db.query("UPDATE accounts SET status='active',error_message=NULL WHERE id=1201");
  await s.scan();
  await f.db.query("UPDATE accounts SET status='error',error_message='Token revoked (401): updated' WHERE id=1201");
  await s.scan();await s.notifications.pending;
  assert.equal(events(f,'revoked').length,3);
  await assert.rejects(s.command({...guard,kind:'ack',event:first.id},'admin'),/结束|关闭|确认/);
});

test('outbox rechecks selected IDs, retries only failed channels and fails closed on missing or malformed receipts',async t=>{
  const f=await setup(t);
  f.state.failed='b';
  f.state.lost='c';
  await f.save({send:true,channelIds:['a','b','c'],categories:['revoked']});await f.settle();
  let e=alerts(f,'revoked')[0];
  assert.deepEqual(e.deliveries.map(d=>d.status).sort(),['pending','sent','uncertain']);
  for (const time of [60000,120000]) { f.advance(time);await f.settle(); }
  e=alerts(f,'revoked')[0];
  assert.deepEqual(e.deliveries.map(d=>d.status).sort(),['failed','sent','uncertain']);
  f.state.failed=f.state.lost=null;
  f.state.channels.find(c=>c.id==='b').enabled=false;
  await f.command('retry',{event:e.id});await f.settle();
  assert.equal(f.state.attempts.filter(x=>x.channels[0]==='a').length,1);
  assert.equal(f.state.attempts.filter(x=>x.channels[0]==='b').length,3);
  assert.equal(f.state.attempts.filter(x=>x.channels[0]==='c').length,2);
  assert.equal(alerts(f,'revoked')[0].deliveries.find(d=>d.channel==='b').status,'skipped');
  f.state.channels.find(c=>c.id==='b').enabled=true;
  f.provider.dispatchNotification=async()=>({items:[]});
  await f.command('retry',{event:e.id});await f.settle();
  assert.equal(alerts(f,'revoked')[0].deliveries.find(d=>d.channel==='b').status,'failed');
  await f.save({channelIds:['a']});
  await f.command('retry',{event:e.id});await f.settle();
  assert.equal(alerts(f,'revoked')[0].deliveries.find(d=>d.channel==='b').status,'skipped');
  assert.deepEqual(f.state.edits,[]);
});

test('failure, recovery, source isolation, optimistic configuration revisions and frozen override',async t=>{
  const f=await setup(t);
  const old=f.guard();
  await f.save({send:true,channelIds:['b'],categories:['source']});await f.settle();
  await assert.rejects(f.service.save({...old,kind:'global',value:{}},'owner'),/配置或主站/);
  f.state.available=false;
  const v=await tap(f);
  assert.equal(v.current,false);assert.ok(v.error);assert.equal(v.accounts.length,12);
  await tap(f);
  assert.equal(events(f,'source').length,1);
  await f.command('freeze');
  f.state.available=true;
  await tap(f);
  assert.equal(events(f,'source').length,2);
  const prev=f.guard();
  f.config.databaseUrl='postgresql://other.example/test';
  const other=await f.service.report();
  assert.notEqual(other.scope,prev.scope);assert.equal(other.global.send,false);
  assert.equal(other.revision,0);assert.equal(other.global.frozen,true);
  await assert.rejects(f.service.command({...prev,kind:'freeze'},'admin'),/主站/);
});

test('http endpoints require real session and CSRF and never expose provider settings or fragile credential data', async t=>{
  const f=await setup(t), auth=new AuthService(f.config);t.after(()=>auth.close());
  const app=createApp({config:f.config,auth,database:{},poolGuard:f.service});
  const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const url=`http://127.0.0.1:${server.address().port}/api`;
  assert.equal((await fetch(url+'/pool-guard')).status,401);
  const login=await fetch(url+'/auth/login',{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({username:f.config.adminUser,password:f.config.adminPassword})});
  const session=await login.json(),headers={cookie:login.headers.get('set-cookie').split(';')[0],'content-type':'application/json'};
  for (const [method,path] of [['PUT','settings'],['POST','commands'],['POST','simulate'],['PUT','accounts/1101/cost']]) {
    assert.equal((await fetch(url+'/pool-guard/'+path,{method,headers,body:'{}'})).status,403);
  }
  const response=await fetch(url+'/pool-guard?directory=1',{headers});
  assert.equal(response.headers.get('cache-control'),'no-store');
  assert.doesNotMatch(await response.text(),/fake-key|secret|credentials|HIDDEN-TAIL|private-channel-config/);
  headers['x-csrf-token']=session.csrfToken;
  const send=(kind,value)=>fetch(url+'/pool-guard/settings',{method:'PUT',headers,body:JSON.stringify({...f.guard(),kind,value})});
  assert.equal((await send('global',{unexpected:true})).status,400);
  assert.equal((await send('global',{creditsLow:2})).status,200);
  const cost=await fetch(url+'/pool-guard/accounts/1101/cost',{method:'PUT',headers,
    body:JSON.stringify({...f.guard(),cost:12.5})});
  assert.equal(cost.status,200);
  assert.equal((await cost.json()).finance.cost,12.5);
});

test('terminal index counts final delivery once, including interrupted SSE 200; excludes clients, probes and dropped events',()=>{
  let now=1800000000000;
  const signals=new PoolGuardSignals({now:()=>now,exclude:['888']});
  const p=groupSchema.parse({model:'gpt-test'});
  now+=61000;
  const records=[
    trace('1',now-4000,false,{upstreamAttemptCount:2}),
    trace('1',now-4000,false,{upstreamAttemptCount:2}),
    trace('2',now-3000,true,{wireStatusCode:401}),
    trace('3',now-3000,true,{errorOwner:'client'}),
    trace('4',now-3000,true,{clientDisconnected:true}),
    trace('5',now-3000,true,{apiKeyId:'888'}),
    trace('6',now-3000,true,{userId:'1'}),
    trace('7',now-3000,true,{wireStatusCode:200,deliveryKind:'sse_error',errorWritten:true}),
    trace('8',now-2000,true,{wireStatusCode:429,errorOwner:'provider'}),
    trace('9',now-1000,true,{errorOwner:'platform'})
  ];
  signals.record(records);
  const current=()=>signals.snapshot(now,true).group('11',p);
  assert.deepEqual([current().total,current().failed,current().upstream,current().consecutive],[4,3,2,3]);
  assert.equal(current().fresh,true);
  assert.equal(current().accounts['1103'].p95,800);
  assert.equal(signals.snapshot(now,true).group('11',{...p,model:'other'}).total,0);
  signals.record([trace('dropped',now,false,{droppedEvents:2})]);
  assert.equal(current().fresh,false);assert.equal(current().unknown,1);
  now+=61000;
  assert.equal(current().total,0);
  now+=240000;
  assert.equal(current().total,0);assert.equal(signals.rows.size,0);
  const bounded=new PoolGuardSignals({now:()=>now,limit:2});
  now+=61000;
  bounded.record(['a','b','c'].map(id=>trace(id,now-500)));
  assert.equal(bounded.snapshot(now,true).group('11',p).complete,false);
});

test('telemetry observer runs only after commit and cannot interfere with diagnostic storage',async t=>{
  const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'guard-telemetry-'));
  let now=Date.now();
  const store=new LatencyTelemetryStore({dataDir:dir,latencyTelemetry:{token:'dummy',minFreeMb:0}},{now:()=>now});
  const signals=new PoolGuardSignals({now:()=>now});
  store.initialize();t.after(async()=>{store.close();await fs.rm(dir,{recursive:true,force:true});});
  store.onTerminals=rows=>{assert.equal(store.db.inTransaction,false);signals.record(rows);};
  now+=65000;
  const event=(sequence,name,attributes)=>({sequence,name,at:new Date(now-1000+sequence).toISOString(),elapsedMs:sequence,attributes,requestId:'req'});
  const terminal=trace('req',now,false).end.attributes;
  store.ingest({type:'events',events:[event(0,'request_start',{model:'gpt-test'}),event(1,'attempt_start',{accountId:'1103'}),
    event(2,'attempt_end',{outcome:'error'}),event(3,'request_end',terminal)]});
  assert.equal(signals.snapshot(now,true).group('11',groupSchema.parse({})).failed,0);
  assert.equal(signals.rows.size,1);
  store.onTerminals=()=>{throw new Error('unavailable');};
  assert.equal(store.ingest({type:'events',events:[{...event(0,'request_end',terminal),requestId:'other'}]}).accepted,1);
  assert.equal(store.find(['other']).length,1);
});

test('verified supplier mapping refuses duplicate history, stale snapshots, active mismatches and missing conversion',async()=>{
  const now=Date.now(),iso=n=>new Date(now+n).toISOString();
  const row={accountId:'12',providerId:'a',keyId:'key',scope:'history',validFrom:iso(-120000),validTo:null};
  const wallet={id:'a',available:42,complete:true,currency:'USD',capturedAt:iso(-60000)};
  const mock=(rows,items)=>({integrationToken:'mock',getRequestErrorMappings:async()=>({source:'verified_mapping_history',items:rows}),
    getFinancialBalances:async()=>({items})});
  assert.equal((await readWallets(mock([row],[wallet]),now)).get('12').available,42);
  for(const [rows,items] of [[[row,row],[wallet]],[[row],[wallet,wallet]],[[{...row,scope:'current_unverified'}],[wallet]],
    [[{...row,validTo:iso(-1000)}],[wallet]],[[row],[{...wallet,complete:false}]],[[row],[{...wallet,capturedAt:iso(-4000000)}]],
    [[row],[{...wallet,capturedAt:iso(1000)}]]]) {
    assert.equal((await readWallets(mock(rows,items),now)).size,0);
  }
});

test('quality ranking honors cooldown, blocked accounts, distinct wallets, quality evidence, lock and independent whitelists',async t=>{
  const f=await setup(t);
  const v=await tap(f);
  assert.ok(v.accounts.find(a=>a.id==='1104').wallet);
  const frame=structuredClone(f.service.current.get('11').frame);
  frame.policy=groupSchema.parse({model:'gpt-test',reserveIds:['1104','1105','1106'],probe:{ids:['1104','1105','1106']}});
  frame.quality={'1104':{valid:true,score:97},'1105':{valid:true,score:86},'1106':{valid:true,score:100}};
  Object.assign(frame.health,{total:20,failed:5,upstream:5,percent:25,complete:true,fresh:true});
  const first=frame.accounts.find(a=>a.id==='1104');first.rate=1.2;
  const best=()=>evaluate(frame).plan?.id;
  assert.equal(best(),'1104');
  frame.policy.lockedIds=['1104'];assert.equal(best(),'1105');frame.policy.lockedIds=[];
  for (const patch of [{blockedUntil:f.now()+1000},{direct:false},{wallet:null},{status:'error'},
    {rate:1.21},{wallet:{...first.wallet,available:10}},{wallet:{...first.wallet,currency:'CNY'}},
    {wallet:frame.accounts.find(a=>a.id==='1103').wallet},{models:['not-supported']}]) {
    const saved={...first};Object.assign(first,patch);assert.equal(best(),'1105');Object.assign(first,saved);
  }
  frame.quality['1104'].valid=false;assert.equal(best(),'1105');
  frame.policy.probe.ids=[];assert.equal(best(),undefined);
  frame.policy.reserveIds=[];frame.policy.probe.ids=['1104','1105'];assert.equal(best(),undefined);
});

test('model-vetted quality uses strict fingerprint samples and times, exact budget and quiet hours',()=>{
  const now=Date.parse('2026-12-30T01:00:00+08:00');
  const setting=groupSchema.parse({}).probe;
  assert.equal(quiet({...setting,quietStart:'22:00',quietEnd:'06:00'},now),true);
  assert.equal(quiet({...setting,quietStart:'22:00',quietEnd:'01:00'},now),false);
  const rows=[0,1,2].map(i=>({id:String(i),at:now-i*60000,result:{stamp:'x',
    fingerprint:{pass:true,rounds:[{valid:true,verdict:'candidate_match'}]},
    pelican:{verdict:'normal',firstMs:1000,outputTokens:200,duration:3000}}}));
  assert.equal(score(rows.slice(0,1),setting,null,now).valid,false);
  assert.ok(score(rows,setting,null,now).score>80);
  rows[2].result.stamp='y';assert.equal(score(rows,setting,null,now).valid,false);
  rows[0].result.fingerprint.rounds[0].valid=false;
  assert.equal(score(rows,setting,null,now).failed,true);
  assert.equal(score(rows,setting,null,now+86400001).valid,false);
  const minuteSetting = groupSchema.parse({ probe:{ maxAgeMinutes:2, minPelican:1 } }).probe;
  const evidence = { id:'minute-age', at:now-2*60000,
    result:{stamp:'minute-stamp',fingerprint:{pass:true,rounds:[{valid:true,verdict:'candidate_match'}]},
      pelican:{verdict:'normal',firstMs:1000,outputTokens:200,duration:3000}} };
  assert.notEqual(score([evidence],minuteSetting,null,now).reason,'质量证据过期');
  assert.equal(score([{...evidence,at:now-2*60000-1}],minuteSetting,null,now).reason,'质量证据过期');
});

test('quality rotation reserves only explicitly selected accounts; freeze and changed prompts invalidate evidence',async t=>{
  const f=await setup(t,{withWrites:true});
  await f.save({frozen:false,probe:true});
  await f.save({model:'gpt-test',probe:{enabled:true,ids:['1104','1105'],minPelican:1,intervalMinutes:5}},'11');
  await f.service.scan(true);await f.settle();
  assert.deepEqual(f.state.probes.map(p=>p.aid),['1104']);
  await f.service.scan(true);await f.settle();assert.equal(f.state.probes.length,1);
  f.advance(300001);
  await f.service.scan(true);await f.settle();
  assert.deepEqual(f.state.probes.map(p=>p.aid),['1104','1105']);
  const v=await tap(f);
  assert.equal(v.status.spent,20);
  assert.equal(report(v).members.find(m=>m.id==='1104').quality.valid,true);
  assert.equal(report(v).qualified,0);
  await f.save({prompt:'这是已变更的全局检测题目'});
  assert.equal(report(await tap(f)).members.find(m=>m.id==='1104').quality,null);
  await f.command('freeze');await f.service.scan(true);await f.settle();
  assert.equal(f.state.probes.length,2);
  assert.deepEqual(f.state.edits,[]);
});

test('quality rotation ignores deprecated per-group and global budgets', async t => {
  const f = await setup(t, { withWrites: true });
  await f.save({ frozen: false, probe: true, probeBudget: 1 });
  await f.save({ model: 'gpt-test', probe: { enabled: true, ids: ['1101', '1102'], minPelican: 1,
    dailyBudget: 1, intervalMinutes: 5 } }, '11');
  await f.service.scan(true); await f.settle();
  f.advance(300001);
  await f.service.scan(true); await f.settle();
  assert.equal(f.state.probes.length, 2);
  assert.equal((await tap(f)).status.spent, 20);
});

test('change actions ignore deprecated minute and daily caps but keep group cooldown', async t => {
  const f = await setup(t);
  await f.save({ cooldownSeconds: 30 }, '11');
  const site = f.source.scope(), at = f.now() - 40000;
  for (let index = 0; index < 40; index++) {
    f.store.db.prepare('INSERT INTO pg_action VALUES(?,?,?,?,?,\'applied\',?)')
      .run(`old-action-${index}`, site, '11', String(9000 + index), at, '{}');
  }
  assert.equal(f.store.actionGate(site, f.cfg(), '11', { kind: 'enable', id: '1104' }), null);
});

test('failed quality evidence blocks admission but does not automatically close an already schedulable account', async t => {
  const f = await setup(t, { withWrites: true });
  await f.save({ send: true, channelIds: ['a'], probe: true, frozen: false, execute: true });
  await f.save({ mode: 'auto', model: 'gpt-test', tuneIds: ['1101'],
    probe: { enabled: true, ids: ['1101'], minPelican: 1 } }, '11');
  await f.command('confirmChannels');
  await f.settle();
  f.state.bad = '1101';
  await f.command('probe', { groupId: '11' });
  await f.settle();
  const current = await tap(f);
  const member = report(current, '11').members.find(m => m.id === '1101');
  assert.equal(member.quality.failed, true);
  assert.equal(member.schedulable, true);
  assert.equal(f.state.edits.length, 0);
  assert.deepEqual((await f.db.query('SELECT schedulable FROM accounts WHERE id=1101')).rows, [{ schedulable: true }]);
});

test('verified failed quality evidence can automatically close an enabled account when configured', async t => {
  const f = await setup(t, { withWrites: true });
  await f.save({ send: true, channelIds: ['a'], probe: true, frozen: false, execute: true,
    autoDisableQuality: true });
  await f.save({ mode: 'auto', model: 'gpt-test', tuneIds: ['1101'],
    probe: { enabled: true, ids: ['1101'], minPelican: 1 } }, '11');
  await f.command('confirmChannels');
  await f.settle();
  f.state.bad = '1101';
  await f.command('probe', { groupId: '11' });
  await f.settle();
  await f.service.scan(true);
  await f.settle();
  const current = await tap(f);
  const member = report(current, '11').members.find(m => m.id === '1101');
  assert.equal(member.schedulable, false);
  assert.deepEqual((await f.db.query('SELECT schedulable FROM accounts WHERE id=1101')).rows,
    [{ schedulable: false }]);
  assert.equal(f.state.edits.length, 1);
  assert.equal(f.state.edits[0].kind, 'disable');
  assert.equal(f.state.edits[0].from, true);
  assert.equal(f.state.edits[0].to, false);
});

test('an unverified low quality score cannot trigger automatic close', () => {
  const global = globalSchema.parse({ autoDisableQuality: true, enabled: true });
  const policy = groupSchema.parse({ enabled: true, mode: 'auto', model: 'gpt-test', minQuality: 80,
    probe: { enabled: true, ids: ['1101'] } });
  const account = { id: '1101', type: 'oauth', oauth: true, status: 'active', ownerUnavailable: false,
    expiresAt: null, concurrency: 1, blockedUntil: null, models: [], unknownModels: false, rate: 1,
    priority: 1, schedulable: true, shadow: false, direct: true, shared: false, groupIds: ['11'],
    quota: null, revoked: false };
  const result = evaluate({ group: { id: '11', status: 'active' }, accounts: [account], global, policy,
    now: Date.now(), health: { accounts: {}, complete: true, fresh: true, total: 0, failed: 0,
      consecutive: 0, percent: 0, upstream: true },
    quality: { '1101': { valid: true, verified: false, score: 1 } }, leases: {}, before: {} });
  assert.equal(result.plan, null);
});

test('automatic quality close for a shared OAuth account is one account action for every group', async t => {
  const f = await setup(t, { withWrites: true, sharedOAuth: true });
  await f.db.query('UPDATE accounts SET schedulable=true WHERE id=1601');
  await f.service.scan();
  await f.settle();
  await f.save({ send: true, channelIds: ['a'], probe: true, frozen: false, execute: true,
    autoDisableQuality: true, maxAffectedGroups: 10 });
  const probe = { enabled: true, ids: ['1601'], minPelican: 1, intervalMinutes: 5 };
  await f.save({ mode: 'auto', model: 'gpt-test', minQuality: 1, probe }, '11');
  await f.save({ mode: 'auto', model: 'gpt-test', minQuality: 1, probe }, '12');
  await f.command('confirmChannels');
  await f.settle();
  f.state.bad = '1601';
  await f.command('probe', { groupId: '11' });
  await f.settle();
  await f.service.scan(true);
  await f.settle();
  const current = await tap(f);
  assert.deepEqual((await f.db.query('SELECT schedulable FROM accounts WHERE id=1601')).rows,
    [{ schedulable: false }]);
  assert.equal(f.state.edits.length, 1);
  assert.equal(f.state.edits[0].kind, 'disable');
  assert.equal(f.state.edits[0].scope, 'account');
  assert.deepEqual(f.state.edits[0].affectedGroupIds, ['11', '12']);
  assert.equal(report(current, '11').members.find(m => m.id === '1601').lease.scope, 'account');
  assert.equal(report(current, '12').members.find(m => m.id === '1601').lease.scope, 'account');
});

test('shared OAuth cold-backup writes are one account action projected to all groups', async t => {
  const f = await setup(t, { withWrites: true, sharedOAuth: true });
  await f.save({ send: true, channelIds: ['a'], probe: true, frozen: false, execute: true, maxAffectedGroups: 10 });
  await f.command('confirmChannels');
  await f.settle();
  const probe = { enabled: true, ids: ['1601'], minPelican: 1, intervalMinutes: 5 };
  await f.save({ mode: 'auto', model: 'gpt-test', minQuality: 1, windowSeconds: 30, reserveIds: ['1601'], probe }, '11');
  await f.save({ mode: 'auto', model: 'gpt-test', minQuality: 1, windowSeconds: 30, reserveIds: ['1601'], probe }, '12');
  await f.command('probe', { groupId: '11' });
  await f.settle();
  const afterProbe = await tap(f);
  assert.equal(report(afterProbe, '11').members.find(m => m.id === '1601').quality.valid, true);
  assert.equal(report(afterProbe, '12').members.find(m => m.id === '1601').quality.valid, true);

  f.advance(35000);
  const failures = Array.from({ length: 20 }, (_, index) => {
    const item = trace('shared-failure-' + index, f.now() - 5000 + index, true, { groupId: '11' });
    return { ...item, metadata: { model: 'gpt-test', accountId: '1601' } };
  });
  f.service.signals.record(failures);
  const current = await tap(f);
  const proposed = report(current, '11');
  assert.ok(proposed.plan, JSON.stringify(proposed));
  assert.equal(proposed.plan.id, '1601');
  assert.equal(proposed.plan.scope, 'account');
  assert.deepEqual(proposed.plan.affectedGroupIds, ['11', '12']);
  assert.equal(report(current, '12').plan, null);
  assert.ok(proposed.proposal, JSON.stringify(proposed));
  await f.command('approve', { groupId: '11', proposal: proposed.proposal });
  await f.settle();
  assert.equal(f.state.edits.length, 1);
  assert.equal(f.state.edits[0].scope, 'account');
  assert.deepEqual(f.state.edits[0].affectedGroupIds, ['11', '12']);
  assert.deepEqual((await f.db.query('SELECT schedulable FROM accounts WHERE id=1601')).rows, [{ schedulable: true }]);
  const after = await tap(f);
  assert.equal(report(after, '11').members.find(m => m.id === '1601').lease.scope, 'account');
  assert.equal(report(after, '12').members.find(m => m.id === '1601').lease.scope, 'account');
});

async function armed(f, mode='review') {
  await f.save({send:true,channelIds:['a'],probe:true,frozen:false,execute:true,maxAffectedGroups:3});
  await f.save({mode,model:'gpt-test',reserveIds:['1104','1105'],probe:{ids:['1104','1105'],minPelican:1}},'11');
  await f.command('confirmChannels');await f.settle();
  await f.command('probe',{groupId:'11'});await f.settle();f.advance(35000);await f.service.scan();
  await f.command('probe',{groupId:'11'});await f.settle();f.advance(35000);
  f.service.signals.record([1,2,3,4].map(i=>trace('failure-'+i,f.now()-5000+i,true)));
  await tap(f);return tap(f);
}

test('simulation and historical replay are no-side-effect comparisons; review tickets are rechecked and use guarded single-account writes',async t=>{
  const f=await setup(t,{withWrites:true});
  const r=report(await armed(f));
  assert.ok(r.proposal,JSON.stringify(r.gates));
  assert.equal(r.plan.id,'1104');
  const previous=f.store.events(f.source.scope()).length;
  const policy={...f.cfg().groups['11'],reserveIds:['1105']};
  for (const scenario of ['replay','current','failure','capacity','revoked']) {
    const simulation=f.service.simulate({...f.guard(),scenario,groupId:'11',policy});
    assert.ok(simulation.results.length);
    if (scenario==='current') {
      assert.equal(simulation.results[0].before.plan.id,'1104');
      assert.equal(simulation.results[0].after.plan.id,'1105');
    }
    assert.doesNotMatch(JSON.stringify(simulation),/not-public-secret|fake-key|HIDDEN-TAIL/);
  }
  assert.equal(f.store.events(f.source.scope()).length,previous);
  assert.equal(f.state.edits.length,0);
  await assert.rejects(f.command('approve',{groupId:'11',proposal:randomUUID()}),/建议/);
  await f.command('approve',{groupId:'11',proposal:r.proposal});await f.settle();
  assert.equal(f.state.edits.length,1);assert.equal(f.state.edits[0].aid,'1104');
  assert.equal(report(await tap(f)).cold,1);
  await assert.rejects(f.command('approve',{groupId:'11',proposal:r.proposal}),/建议/);
  assert.equal(f.state.edits.length,1);
  assert.ok(events(f,'action').some(e=>e.event.title.includes('启用冷备')));
  await f.db.query('UPDATE accounts SET schedulable=false WHERE id=1104');
  const conflict=report(await tap(f)).members.find(m=>m.id==='1104').lease;
  assert.ok(conflict.conflict);
  await f.command('release',{groupId:'11',accountId:'1104',actionId:conflict.actionId});
  assert.ok(f.cfg().groups['11'].lockedIds.includes('1104'));
  assert.equal(f.state.edits.length,1);
});

test('automatic mode will not write with a changed detector, broken notifications or freezes; uncertain write only once',async t=>{
  const f=await setup(t,{withWrites:true});
  const r=report(await armed(f,'auto'));assert.ok(r.proposal);
  f.state.stamp='b'.repeat(64);
  await f.service.scan(true);await f.service.actions.pending?.catch(()=>{});await f.settle();
  assert.equal(f.state.edits.length,0);
  f.state.stamp='a'.repeat(64);
  f.state.directory=false;
  await f.service.scan(true);await f.service.actions.pending?.catch(()=>{});
  assert.equal(f.state.edits.length,0);
  f.state.directory=true;
  await f.settle();await f.command('confirmChannels');await f.settle();
  f.state.reject=true;
  await f.service.scan(true);await f.service.actions.pending?.catch(()=>{});await f.settle();
  assert.equal(f.state.edits.length,1);
  await f.service.scan(true);await f.settle();
  assert.equal(f.state.edits.length,1);
  assert.ok(report(await tap(f)).gates.some(reason=>reason.includes('待核对')));
  await f.command('freeze');await f.service.scan(true);await f.settle();
  assert.equal(f.state.edits.length,1);
});

test('detector client signs a scoped request without account secrets; writer pins the host, uses an idempotency key, never falls back to PUT',async()=>{
  const now=Date.now(), id=randomUUID(), account={ id:'553',type:'apikey',platform:'openai',version:'2026-12-30T01:30:00.000000Z',
    priority:50,schedulable:false,key:'SECRET-NOT-FOR-BROWSER' };
  const options={site:'test',detectorUrl:'https://detector.invalid',detectorToken:'k'.repeat(40),
    writerUrl:'https://admin.invalid',writerKey:'scoped-admin',grants:[{groupId:'2',accountId:'553',model:'gpt-test',
      fields:['schedulable'],expires:new Date(now+600000).toISOString()}]};
  const detector=new DetectorClient(options,{request:async(url,init)=>{
    assert.equal(url,options.detectorUrl+'/api/integrations/account-quality');
    assert.equal(init.redirect,'error');
    assert.doesNotMatch(init.body,/SECRET|scoped-admin/);
    assert.equal(init.headers['x-pool-guard-signature'],require('node:crypto').createHmac('sha256',options.detectorToken).update(init.body).digest('hex'));
    return Response.json({ id,accountId:account.id,version:account.version,stamp:'a'.repeat(64),library:'v1' });
  }});
  await detector.requestJob('inspect',id,account,'2',globalSchema.parse({}),groupSchema.parse({model:'gpt-test'}),AbortSignal.timeout(10000));
  const config={poolGuard:options,sub2apiBaseUrl:'https://wrong.invalid'};
  let calls=0;
  const writer=new ConditionalWriter(config,{request:async(url,init)=>{
    calls++;
    assert.equal(init.method,'POST');assert.equal(init.redirect,'error');
    assert.equal(url,options.writerUrl+'/api/v1/admin/accounts/553/conditional-update');
    assert.equal(init.headers['x-api-key'],'scoped-admin');assert.equal(init.headers['Idempotency-Key'],id);
    const body=JSON.parse(init.body);
    assert.equal(body.schedulable,true);assert.equal(body.expected_schedulable,false);
    assert.equal(body.expected_updated_at,account.version);assert.equal(body.expected_priority,50);
    assert.equal(Object.hasOwn(body,'priority'),false);assert.doesNotMatch(init.body,/SECRET/);
    return Response.json({data:{action_id:id,id:account.id,priority:50,schedulable:true,updated_at:'2026-12-30T01:31:00.123Z'}});
  }});
  const action={gid:'2',aid:'553',actionId:id,kind:'enable',to:true};
  await assert.rejects(writer.change(action,account,'gpt-test'));
  config.sub2apiBaseUrl=options.writerUrl;
  await assert.rejects(writer.change({...action,kind:'tune'},account,'gpt-test'));
  assert.equal(await writer.change(action,account,'gpt-test'),'2026-12-30T01:31:00.123000Z');
  assert.equal(calls,1);
});

test('OAuth-only writer mode covers every independent OAuth account without granting Key accounts', () => {
  const config = {
    poolGuard: {
      site: 'test', writerUrl: 'https://admin.invalid', writerKey: 'scoped-admin', grants: [], oauthAll: true
    },
    sub2apiBaseUrl: 'https://admin.invalid'
  };
  const writer = new ConditionalWriter(config);
  const oauth = { id: '553', type: 'oauth', shadow: false, groupIds: ['2'] };
  assert.equal(writer.configured(), true);
  assert.equal(writer.allowed('2', '553', 'gpt-test', 'enable', oauth), true);
  assert.equal(writer.allowed('2', '553', 'gpt-test', 'tune', oauth), true);
  assert.equal(writer.allowed('3', '553', 'gpt-test', 'enable', oauth), false);
  assert.equal(writer.allowed('2', '553', 'gpt-test', 'enable', { ...oauth, type: 'apikey' }), false);
  assert.equal(writer.allowed('2', '553', 'gpt-test', 'enable', { ...oauth, shadow: true }), false);
  assert.equal(writer.allowed('2', '553', 'gpt-test', 'enable', { ...oauth, shared: true }), false);
  const shared = { ...oauth, shared: true, groupIds: ['2', '3'] };
  assert.equal(writer.allowed('2', '553', 'gpt-test', 'enable', shared, 'account'), true);
  assert.equal(writer.allowed('3', '553', 'gpt-test', 'restore', shared, 'account'), true);
  assert.equal(writer.allowed('2', '553', 'gpt-test', 'tune', shared, 'account'), false);
  assert.equal(writer.allowed('4', '553', 'gpt-test', 'enable', shared, 'account'), false);
});

test('shared OAuth schedulable proposals are account-scoped and deduplicated across groups', () => {
  const shared = { id: '553', type: 'oauth', shadow: false, shared: true, groupIds: ['2', '3'] };
  assert.equal(scopeFor(shared, 'enable'), 'account');
  assert.equal(scopeFor(shared, 'restore'), 'account');
  assert.equal(scopeFor(shared, 'tune'), 'group');

  const calls = [];
  const actions = new GuardActions({
    store: { actionGate: () => null },
    writer: { allowed: (...args) => { calls.push(args); return true; } },
    detector: { configured: () => true }, notifications: {}, now: () => 1000,
    isCurrent: () => true, latest: () => null, probing: () => false
  });
  const base = { now: 1, revision: 1, global: { frozen: false, execute: true },
    policy: { mode: 'auto', model: 'gpt-test' }, accounts: [shared], leases: {}, quality: {},
    group: { id: '2' } };
  const first = { id: '2', plan: { kind: 'enable', id: '553', from: false, to: true }, gates: [] };
  actions.prepare('site', { global: {}, groups: {} }, base, first, false, true);
  assert.equal(first.plan.scope, 'account');
  assert.deepEqual(first.plan.affectedGroupIds, ['2', '3']);
  assert.ok(first.proposal);
  assert.equal(calls.at(-1).at(-1), 'account');

  const second = { id: '3', plan: { kind: 'enable', id: '553', from: false, to: true }, gates: [] };
  actions.prepare('site', { global: {}, groups: {} }, { ...base, group: { id: '3' } }, second, false, true);
  assert.equal(second.plan, null);
  assert.match(second.gates.join(' '), /全局调度建议/);
});

test('account-scoped lease is projected to every bound group and conflicts on membership drift', () => {
  const row = { actionId: 'action-1', aid: '553', gid: '2', status: 'applied', kind: 'enable', from: false, to: true,
    scope: 'account', affectedGroupIds: ['2', '3'], model: 'gpt-test', version: '2026-12-30T01:30:00.000000Z',
    control: '', observed: true, at: 1000 };
  const account = { id: '553', type: 'oauth', shadow: false, shared: true, groupIds: ['2', '3'],
    version: row.version, schedulable: true, priority: 20, platform: 'openai', status: 'active', name: 'shared',
    direct: true, concurrency: 5, rate: 1, expiresAt: null, unknownModels: false, models: [], lastUsed: 0 };
  row.control = require('node:crypto').createHash('sha256').update(JSON.stringify([
    account.platform, account.type, account.status, account.name, account.direct, account.concurrency,
    account.priority, account.schedulable, account.rate, account.expiresAt, account.unknownModels,
    [...account.models].sort(), account.groupIds
  ])).digest('hex');
  const store = { activeActions: () => [row], actionStatus() {}, append() {} };
  const leases = readLeases(store, 'site', { accounts: [account] }, { global: globalSchema.parse({}) }, 2000);
  assert.equal(leases['2']['553'].scope, 'account');
  assert.equal(leases['3']['553'].scope, 'account');
  assert.equal(leases['3']['553'].conflict, false);
  account.groupIds = ['2'];
  const drifted = readLeases(store, 'site', { accounts: [account] }, { global: globalSchema.parse({}) }, 2000);
  assert.equal(drifted['3']['553'].conflict, true);
});

test('detector client preserves the safe OAuth revoked code without exposing probe details', async () => {
  const account = { id: '553', type: 'oauth', platform: 'openai', version: '2026-12-30T01:30:00.000000Z' };
  const options = { site: 'test', detectorUrl: 'https://detector.invalid', detectorToken: 'k'.repeat(40) };
  const detector = new DetectorClient(options, { request: async () => Response.json({
    error: 'QUALITY_UNVERIFIED', code: 'OAUTH_TOKEN_REVOKED', message: 'OAuth 账号收到上游 401，Token 可能已撤销'
  }, { status: 409 }) });
  await assert.rejects(
    detector.requestJob('run', randomUUID(), account, '2', globalSchema.parse({}),
      groupSchema.parse({ model: 'gpt-test', probe: { pelican: true, fingerprint: false } }), AbortSignal.timeout(10000)),
    error => error.code === 'OAUTH_TOKEN_REVOKED' && /OAuth 账号/.test(error.message)
  );
});

test('batch group save updates multiple groups atomically, works when polling is paused, and preserves unrelated settings', async t => {
  const f = await setup(t);
  await f.save({ quota: { low5h: 19, low7d: 18, urgent: 6, floor: 2, leadMinutes: 20, reset: true }, channelIds: ['b'] }, '11');
  const beforeRev = f.cfg().revision;
  const g11 = { ...f.cfg().groups['11'], model: 'gpt-test', probe: { ...f.cfg().groups['11'].probe, enabled: true, ids: ['1101'], maxAgeMinutes: 0, timeoutSeconds: 600 } };
  const g12 = { ...(f.cfg().groups['12'] || groupSchema.parse({})), model: 'gpt-test', probe: { ...groupSchema.parse({}).probe, enabled: true, ids: ['1201'], maxAgeMinutes: 0, timeoutSeconds: 600 } };
  const saved = await f.service.save({ ...f.guard(), kind: 'groups', items: [
    { groupId: '11', value: g11 },
    { groupId: '12', value: g12 }
  ] }, 'tester');
  assert.equal(saved.revision, beforeRev + 1);
  assert.equal(f.cfg().groups['11'].quota.low5h, 19);
  assert.deepEqual(f.cfg().groups['11'].channelIds, ['b']);
  assert.deepEqual(f.cfg().groups['11'].probe.ids, ['1101']);
  assert.deepEqual(f.cfg().groups['12'].probe.ids, ['1201']);

  // Pausing global collection still allows saving group settings and updating OAuth purchase cost.
  await f.save({ enabled: false });
  const updated11 = { ...f.cfg().groups['11'], probe: { ...f.cfg().groups['11'].probe, intervalMinutes: 15 } };
  await f.service.save({ ...f.guard(), kind: 'group', groupId: '11', value: updated11 }, 'tester');
  assert.equal(f.cfg().groups['11'].probe.intervalMinutes, 15);
  const cost = await f.service.setAccountCost({ ...f.guard(), accountId: '1101', cost: 9.5 }, 'tester');
  assert.equal(cost.finance.cost, 9.5);
  assert.equal(cost.finance.costSource, 'manual');
  const cleared = await f.service.setAccountCost({ ...f.guard(), accountId: '1101', cost: null }, 'tester');
  assert.equal(cleared.finance.cost, 5);
  assert.equal(cleared.finance.costSource, 'account_notes');
});

test('maxAgeMinutes=0 disables time expiration and long timeoutSeconds jobs survive 330s prune', async t => {
  const now = Date.parse('2026-12-30T01:00:00+08:00');
  const noExpiry = groupSchema.parse({ probe: { maxAgeMinutes: 0, minPelican: 1 } }).probe;
  const oldEvidence = {
    id: 'old-ok', at: now - 10 * 86400000,
    result: { stamp: 's', fingerprint: { pass: true, rounds: [{ valid: true, verdict: 'candidate_match' }] },
      pelican: { verdict: 'normal', firstMs: 900, outputTokens: 200, duration: 2000 } }
  };
  assert.equal(score([oldEvidence], noExpiry, null, now).valid, true);

  const f = await setup(t, { withWrites: true });
  await f.save({ model: 'gpt-test', probe: { ids: ['1101'], timeoutSeconds: 600 } }, '11');
  const site = f.source.scope();
  f.store.startJob(site, f.cfg(), { id: randomUUID(), gid: '11', aid: '1101', at: f.now(), cost: 10, profile: 'p' });
  f.advance(400000);
  f.store.prune(site);
  assert.equal(f.store.jobs(site)[0].result, null, '600s job must not be killed by 330s stale threshold');
  f.advance(300000);
  f.store.prune(site);
  assert.equal(f.store.jobs(site)[0].result.failed, true);
});

test('cross-group OAuth inspect uses the evidence origin group so group-bound stamps verify', async t => {
  const f = await setup(t, { withWrites: true, sharedOAuth: true });
  await f.db.query('UPDATE accounts SET schedulable=true WHERE id=1601');
  await f.service.scan();
  await f.settle();
  const seenInspectGroups = [];
  f.detector.requestJob = async (kind, id, account, gid, _global, p) => {
    if (kind === 'inspect') seenInspectGroups.push(gid);
    const stamp = require('node:crypto').createHash('sha256').update(`${gid}:${account.id}`).digest('hex');
    const result = { id, accountId: account.id, version: account.version, stamp, library: 'fixture-library' };
    if (kind === 'run') {
      if (p.probe.fingerprint) result.fingerprint = { pass: false, rounds: [{ valid: true, verdict: 'candidate_differs', candidate: 'other' }] };
      if (p.probe.pelican) result.pelican = { verdict: 'normal', inputTokens: 50, outputTokens: 1800, duration: 8000, firstMs: 440 };
    }
    return result;
  };
  await f.save({ send: true, channelIds: ['a'], probe: true, frozen: false, execute: true, autoDisableQuality: true, maxAffectedGroups: 10 });
  const probe = { enabled: true, ids: ['1601'], minPelican: 1, intervalMinutes: 5 };
  // Group 11 is advice-only while Group 12 is auto; Group 11 probes 1601 and Group 12 projects & disables it.
  await f.save({ mode: 'advice', model: 'gpt-test', minQuality: 1, probe }, '11');
  await f.save({ mode: 'auto', model: 'gpt-test', minQuality: 1, probe }, '12');
  await f.command('confirmChannels');
  await f.settle();
  await f.command('probe', { groupId: '11' });
  await f.settle();
  await f.service.scan(true);
  await f.settle();
  assert.deepEqual(seenInspectGroups, ['11']);
  assert.equal(f.state.edits.length, 1);
  assert.equal(f.state.edits[0].kind, 'disable');
  assert.deepEqual((await f.db.query('SELECT schedulable FROM accounts WHERE id=1601')).rows, [{ schedulable: false }]);
});

test('high-volume per-request 401 alerts cannot push non-401 audit events out of the event view', async t => {
  const f = await setup(t);
  await f.save({ send: false, creditsLow: 12 });
  const site = f.source.scope();
  for (let index = 0; index < 260; index++) {
    f.store.append(site, { category: 'revoked', level: 'P1', title: 'OAuth 账号发生 401',
      message: 'burst ' + index, perRequest: true, requestId: 'req-' + index });
  }
  const list = f.store.events(site);
  assert.ok(list.some(item => item.category === 'config' && item.title === '保障策略已更新'));
});

test('probeDiagnostics reports global blockers, cooldown, skip reasons, and ready state accurately', async t => {
  const f = await setup(t, { withWrites: true });
  await f.save({ model: 'gpt-test', probe: { enabled: true, ids: ['1104', '1105'], minPelican: 1, intervalMinutes: 15 } }, '11');
  let view = await tap(f);
  assert.ok(view.status.probeDiagnostics.globalBlockers.some(line => /变更冻结/.test(line)));
  assert.ok(view.status.probeDiagnostics.globalBlockers.some(line => /允许质量巡检/.test(line)));
  assert.equal(view.status.probeDiagnostics.groups['11'].state, 'ready');
  assert.equal(view.status.probeDiagnostics.groups['11'].nextAccountId, '1104');

  await f.save({ frozen: false, probe: true });
  view = await tap(f);
  assert.deepEqual(view.status.probeDiagnostics.globalBlockers, []);
  await f.service.scan(true);
  await f.settle();
  view = await tap(f);
  assert.equal(view.status.probeDiagnostics.groups['11'].state, 'cooldown');
  assert.ok(view.status.probeDiagnostics.groups['11'].nextAt > f.now());

  await f.save({ model: 'non-existent-model', lockedIds: ['1104'],
    probe: { enabled: true, ids: ['1104', '1105'], minPelican: 1, intervalMinutes: 15 } }, '11');
  view = await tap(f);
  assert.equal(view.status.probeDiagnostics.groups['11'].state, 'no_eligible');
  assert.match(view.status.probeDiagnostics.groups['11'].reason, /人工锁定 1 个/);
  assert.match(view.status.probeDiagnostics.groups['11'].reason, /模型不匹配 1 个/);
});

test('changing probe profile or cancelling a job clears stale cooldown; scan(false) never drops concurrent scan(true)', async t => {
  const f = await setup(t, { withWrites: true });
  await f.save({ frozen: false, probe: true });
  await f.save({ model: 'gpt-test', probe: { enabled: true, ids: ['1104', '1105'], minPelican: 1, intervalMinutes: 30 } }, '11');
  await f.service.scan(true);
  await f.settle();
  assert.equal(f.state.probes.length, 1);

  // Changing rounds changes the probe profile, so auto-probing must trigger immediately without waiting 30 minutes.
  await f.save({ model: 'gpt-test', probe: { enabled: true, ids: ['1104', '1105'], minPelican: 1, rounds: 2, intervalMinutes: 30 } }, '11');
  // Simulate a foreground scan(false) overlapping with a scheduled scan(true).
  const fg = f.service.scan(false);
  const bg = f.service.scan(true);
  await Promise.all([fg, bg]);
  await f.settle();
  assert.equal(f.state.probes.length, 2);

  // A cancelled job must not impose a 30-minute cooldown on the group.
  const site = f.source.scope();
  f.store.startJob(site, f.cfg(), { id: randomUUID(), gid: '12', aid: '1202', at: f.now(), cost: 10,
    profile: require('../src/services/pool-guard/quality').profile(f.cfg().global,
      groupSchema.parse({ model: 'gpt-test', probe: { enabled: true, ids: ['1202'], minPelican: 1, intervalMinutes: 30 } })) });
  const cancelledId = f.store.jobs(site).find(job => job.gid === '12').id;
  f.store.finishJob(site, cancelledId, { failed: true, reason: '巡检已中止' });
  await f.save({ model: 'gpt-test', probe: { enabled: true, ids: ['1202'], minPelican: 1, intervalMinutes: 30 } }, '12');
  await f.service.scan(true);
  await f.settle();
  assert.ok(f.state.probes.some(probe => probe.gid === '12' && probe.aid === '1202'));

  // Saving an active auto-probe config schedules a 500ms quick follow-up instead of waiting pollSeconds.
  const scheduled = [];
  const originalSchedule = f.service.schedule.bind(f.service);
  f.service.schedule = ms => { scheduled.push(ms); };
  try {
    await f.save({ model: 'gpt-test', probe: { enabled: true, ids: ['1202'], minPelican: 1, intervalMinutes: 10 } }, '12');
  } finally {
    f.service.schedule = originalSchedule;
  }
  assert.equal(scheduled.at(-1), 500);
});
