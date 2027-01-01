'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { EventEmitter } = require('node:events');
const Database = require('better-sqlite3');
const { AccountQuality, mac, jobSchema } = require('../src/account-quality');
const { accountQualityConfig } = require('../src/config');
const { publicAddress } = require('../src/review-http');

const at = Date.parse('2026-12-29T12:00:00Z');
const rule = { groupId:'10', accountId:'8', model:'gpt-test', methods:['pelican','fingerprint'],
  url:'https://supplier.invalid/service', expires:'2026-12-31T00:00:00Z', dailyBudget:12 };
const env = { POOL_GUARD_DETECTOR_TOKEN:'d'.repeat(48), POOL_GUARD_SITE:'lab', POOL_GUARD_DETECTOR_GRANTS:JSON.stringify([rule]) };
const job = (overrides={})=>({ id:randomUUID(),at,kind:'run',site:'lab',accountId:'8',groupId:'10',model:'gpt-test',
  accountType:'apikey',platform:'openai',version:'2026-12-28T23:00:00.000000Z',pelican:true,fingerprint:true,prompt:'生成指定题目 HTML',rounds:3,timeoutSeconds:60,...overrides });
function setup(t) {
  const db=new Database(':memory:');
  const state={queries:0, generated:0, releases:0, workers:0, calls:[], verdict:'normal', hash:'library-1', outputs:3,
    row:{key:'not-for-client',url:rule.url,mapping:{'gpt-test':'gpt-test'},mapped:'gpt-test'}};
  const runtime={
    store:{db},config:{accountQuality:accountQualityConfig(env)},
    providerStore:{configuration:()=>({providers:{manxue:{enabled:true,api_url:'https://review.invalid/tasks'}}}),throttled:()=>false},
    groupMetrics:{pool:{async query(sql,args){
      assert.match(sql,/a\.status='active'/);
      assert.match(sql,/a\.proxy_id IS NULL/);
      assert.match(sql,/a\.parent_account_id IS NULL/);
      assert.match(sql,/a\.updated_at=\$4/);
      assert.deepEqual(args.slice(0,3),['8','10','gpt-test']);
      state.queries++;
      return {rows:state.row?[state.row]:[]};
    }}},
    fingerprintData:{status:()=>({active:{hash:state.hash},sdk_version:'1.0'}),
      acquire:async()=>({directory:'local-reference',hash:state.hash,sdk_version:'1.0',release:async()=>{state.releases++;}})}
  };
  const runner=new AccountQuality(runtime,{now:()=>at,sleep:async()=>{},resolve:async url=>{
    if (state.private || !['supplier.invalid','review.invalid'].includes(url.hostname)) throw new Error('not allowed');
  }, generate:async input=>{
    state.generated++;
    assert.equal(input.key,'not-for-client');
    assert.equal(input.snapshot.target_url,'https://supplier.invalid/service/v1');
    assert.equal(input.snapshot.prompt,'生成指定题目 HTML');
    assert.equal(input.config.recoveryRetries,0);
    return {html:state.html || '<svg>test</svg>',first_token_ms:564,duration_ms:3200,input_tokens:20,output_tokens:400};
  }, json:async (url,options)=>{
    state.calls.push({url,options});
    assert.doesNotMatch(JSON.stringify(options),/not-for-client|supplier.invalid/);
    assert.match(url,/^https:\/\/review.invalid\/tasks/);
    if (options.method==='POST') {
      assert.equal(options.body.benchmark,'html');
      return {id:'remote',status:'pending'};
    }
    return {id:'remote',status:'succeeded',benchmark:'html',assessment:{quality:state.verdict}};
  },worker:async (input,signal,onMessage)=>{
    state.workers++;
    assert.equal(input.target_url,'https://supplier.invalid/service/v1');
    assert.equal(input.key,'not-for-client');assert.equal(input.directory,'local-reference');
    assert.equal(input.requestLimit,input.rounds*3);assert.equal(input.strict,true);assert.equal(input.parallel,1);
    for(let round=1;round<=input.rounds;round++) {
      onMessage({type:'round',result:{round,analysis:{decision:'scored',used_outputs:state.outputs,
        prediction:state.mismatch?'gpt-other':'gpt-test',results:[{model:'gpt-test'}]}}});
    }
  }});
  t.after(async()=>{await runner.close();db.close();});
  async function call(body,signature=mac(env.POOL_GUARD_DETECTOR_TOKEN,body)) {
    const res=Object.assign(new EventEmitter(),{code:200,set(){},status(n){this.code=n;return this;},json(data){this.data=data;}});
    await runner.handle({get:()=>signature,body},res);
    assert.doesNotMatch(JSON.stringify(res.data),/not-for-client|supplier.invalid|private-error|<svg>/);
    return res;
  }
  return {db,state,runtime,runner,call};
}

test('account quality is absent by default; grants are exact, time limited, TLS only, and require independent credentials',()=>{
  assert.equal(accountQualityConfig({}),null);
  assert.throws(()=>accountQualityConfig({...env,POOL_GUARD_SITE:''}));
  assert.throws(()=>accountQualityConfig({...env,POOL_GUARD_DETECTOR_TOKEN:'weak'}));
  for(const patch of [{url:'http://supplier.invalid'},{url:'https://user:pass@supplier.invalid'},
    {url:'https://supplier.invalid:8080'},{expires:''},{accountId:'*'},{methods:[]},{dailyBudget:0}]) {
    assert.throws(()=>accountQualityConfig({...env,POOL_GUARD_DETECTOR_GRANTS:JSON.stringify([{...rule,...patch}])}));
  }
  assert.equal(publicAddress('127.0.0.1'),false);
});

test('account quality accepts task timeouts longer than five minutes', () => {
  assert.equal(jobSchema.safeParse(job({ timeoutSeconds: 301 })).success, true);
});

test('OAuth grants omit URLs and require a separate Provider Monitor token', () => {
  const oauth = { accountId: '8', groupId: '10', model: 'gpt-test', type: 'oauth', platform: 'openai',
    methods: ['pelican', 'fingerprint'], expires: '2026-12-31T00:00:00Z', dailyBudget: 12 };
  const configured = accountQualityConfig({
    ...env,
    POOL_GUARD_DETECTOR_GRANTS: JSON.stringify([oauth]),
    POOL_GUARD_PROVIDER_MONITOR_TOKEN: 'p'.repeat(48)
  });
  assert.equal(configured.rules[0].type, 'oauth');
  assert.equal(configured.rules[0].url, undefined);
  assert.equal(configured.providerMonitor.url, 'http://provider-monitor:9871');
  assert.equal(configured.providerMonitor.token, 'p'.repeat(48));
  assert.throws(() => accountQualityConfig({
    ...env,
    POOL_GUARD_DETECTOR_GRANTS: JSON.stringify([{ ...oauth, url: 'https://not-allowed.example' }]),
    POOL_GUARD_PROVIDER_MONITOR_TOKEN: 'p'.repeat(48)
  }));
  assert.throws(() => accountQualityConfig({
    ...env,
    POOL_GUARD_DETECTOR_GRANTS: JSON.stringify([oauth])
  }));
});

test('OAuth-wide mode accepts an empty grant list and uses a bounded runtime budget', () => {
  const configured = accountQualityConfig({
    ...env,
    POOL_GUARD_DETECTOR_GRANTS: '[]',
    POOL_GUARD_DETECTOR_OAUTH_ALL: 'true',
    POOL_GUARD_DETECTOR_OAUTH_DAILY_BUDGET: '37',
    POOL_GUARD_PROVIDER_MONITOR_TOKEN: 'p'.repeat(48)
  });
  assert.deepEqual(configured.rules, []);
  assert.equal(configured.oauthAll, true);
  assert.equal(configured.oauthDailyBudget, 37);
  assert.equal(configured.providerMonitor.token, 'p'.repeat(48));
  const withoutGrantVariable = { ...env,
    POOL_GUARD_DETECTOR_OAUTH_ALL: 'true',
    POOL_GUARD_PROVIDER_MONITOR_TOKEN: 'p'.repeat(48)
  };
  delete withoutGrantVariable.POOL_GUARD_DETECTOR_GRANTS;
  assert.equal(accountQualityConfig(withoutGrantVariable).rules.length, 0);
  assert.throws(() => accountQualityConfig({
    ...env, POOL_GUARD_DETECTOR_GRANTS: '[]', POOL_GUARD_DETECTOR_OAUTH_ALL: 'false'
  }));
});

test('OAuth-wide mode revalidates a newly added account against the live database', async t => {
  const db = new Database(':memory:');
  t.after(() => db.close());
  const oauthEnv = {
    ...env,
    POOL_GUARD_DETECTOR_GRANTS: '[]',
    POOL_GUARD_DETECTOR_OAUTH_ALL: 'true',
    POOL_GUARD_PROVIDER_MONITOR_TOKEN: 'p'.repeat(48)
  };
  const queries = [];
  const runtime = {
    store: { db }, config: { accountQuality: accountQualityConfig(oauthEnv) },
    groupMetrics: { pool: { query: async (sql, args) => {
      queries.push({ sql, args });
      assert.match(sql, /a\.type='oauth'/);
      assert.doesNotMatch(sql, /account_groups x WHERE x\.account_id=a\.id AND x\.group_id<>ag\.group_id/);
      return { rows: [{ id: '8', version: job().version, platform: 'openai', expires_at: null,
        mapping: { 'gpt-test': 'gpt-test' } }] };
    } } },
    providerStore: { configuration: () => ({ providers: {} }), throttled: () => false },
    fingerprintData: { status: () => ({ active: { hash: 'library-hash' }, sdk_version: '1.0.0' }) }
  };
  const runner = new AccountQuality(runtime, { now: () => at, oauthProbe: { configured: () => true } });
  t.after(async () => runner.close());
  const target = await runner.target(job({ kind: 'inspect', accountType: 'oauth', pelican: false, fingerprint: true }));
  assert.equal(target.grant.accountId, '8');
  assert.equal(target.grant.dailyBudget, 60);
  assert.equal(queries.length, 1);
  assert.deepEqual(queries[0].args, ['8', '10', job().version, 'openai']);
});

test('OAuth quality uses the Provider Monitor proxy instead of reading credentials or target URLs', async t => {
  const db = new Database(':memory:');
  t.after(() => db.close());
  const oauthRule = { accountId: '8', groupId: '10', model: 'gpt-test', type: 'oauth', platform: 'openai',
    methods: ['pelican', 'fingerprint'], expires: '2026-12-31T00:00:00Z', dailyBudget: 30 };
  const oauthEnv = { ...env, POOL_GUARD_DETECTOR_GRANTS: JSON.stringify([oauthRule]),
    POOL_GUARD_PROVIDER_MONITOR_TOKEN: 'p'.repeat(48) };
  const calls = [];
  const runtime = {
    store: { db }, config: { accountQuality: accountQualityConfig(oauthEnv) },
    providerStore: { configuration: () => ({ providers: { manxue: { enabled: true, api_url: 'https://review.invalid/tasks' } } }),
      throttled: () => false },
    groupMetrics: { pool: { query: async () => { throw new Error('OAuth quality must not query credentials'); } } },
    fingerprintData: {
      status: () => ({ active: { hash: 'library-hash' }, sdk_version: '1.0.0' }),
      acquire: async () => ({ directory: 'not-used', hash: 'library-hash', sdk_version: '1.0.0', release: async () => {} })
    }
  };
  const oauthProbe = {
    configured: () => true,
    probe: async input => {
      calls.push(input);
      return { responseText: '1 2 3 4 5 6 7 8 9 10', firstTokenMs: 25, durationMs: 120 };
    }
  };
  const sdk = {
    generateChallenges: count => Array.from({ length: count }, (_, index) => ({
      id: `challenge-${index}`, expected_count: 10, prompt: `challenge ${index}`
    })),
    loadDetector: async () => ({ analyze: outputs => {
      assert.equal(outputs.length, 3);
      return { decision: 'scored', used_outputs: 3, prediction: 'gpt-test',
        results: [{ model: 'gpt-test' }] };
    } })
  };
  const runner = new AccountQuality(runtime, {
    oauthProbe, fingerprintSdk: sdk, now: () => at, sleep: async () => {},
    resolve: async url => assert.equal(url.hostname, 'review.invalid'),
    json: async (url, options) => options.method === 'POST'
      ? { id: 'review-run', status: 'succeeded', benchmark: 'html', assessment: { quality: 'normal' } }
      : { id: 'review-run', status: 'succeeded', benchmark: 'html', assessment: { quality: 'normal' } }
  });
  t.after(() => runner.close());
  const base = job({ accountType: 'oauth', platform: 'openai', pelican: true, fingerprint: true,
    version: '2026-12-30T00:00:00.000Z', timeoutSeconds: 60 });
  const result = await runner.execute(base, AbortSignal.timeout(10000));
  assert.equal(result.pelican.verdict, 'normal');
  assert.equal(result.fingerprint.pass, true);
  assert.equal(result.fingerprint.rounds.length, 3);
  assert.equal(calls.length, 10, 'one Pelican sample and three Fingerpoint samples per round');
  assert.ok(calls.every(call => call.accountId === '8' && call.groupId === '10' && call.platform === 'openai'));
  assert.equal(db.prepare('SELECT sum(cost) n FROM account_quality_spend').get().n, 10);
});

test('OAuth 401 from the proxy fails quality closed and retains the machine-readable code', async t => {
  const db = new Database(':memory:');
  t.after(() => db.close());
  const oauthRule = { accountId: '8', groupId: '10', model: 'gpt-test', type: 'oauth', platform: 'openai',
    methods: ['pelican'], expires: '2026-12-31T00:00:00Z', dailyBudget: 10 };
  const runtime = {
    store: { db }, config: { accountQuality: accountQualityConfig({ ...env,
      POOL_GUARD_DETECTOR_GRANTS: JSON.stringify([oauthRule]), POOL_GUARD_PROVIDER_MONITOR_TOKEN: 'p'.repeat(48) }) },
    providerStore: { configuration: () => ({ providers: { manxue: { enabled: true, api_url: 'https://review.invalid/tasks' } } }), throttled: () => false },
    groupMetrics: { pool: { query: async () => { throw new Error('must not query'); } } },
    fingerprintData: { status: () => ({}), acquire: async () => { throw new Error('not used'); } }
  };
  const runner = new AccountQuality(runtime, { now: () => at, sleep: async () => {},
    oauthProbe: { configured: () => true, probe: async () => {
      const error = new Error('OAuth 账号收到上游 401，Token 可能已撤销'); error.code = 'OAUTH_TOKEN_REVOKED'; throw error;
    } }, resolve: async () => {}, json: async () => ({}) });
  t.after(() => runner.close());
  await assert.rejects(runner.execute(job({ accountType: 'oauth', platform: 'openai', fingerprint: false,
    version: '2026-12-30T00:00:00.000Z' }), AbortSignal.timeout(10000)), error => error.code === 'OAUTH_TOKEN_REVOKED');
});

test('invalid signatures, sites, TTLs, hidden account edits, user URLs, methods and model mismatches do not run probes',async t=>{
  const {state,runtime,call}=setup(t);
  assert.equal((await call(job(),'not-signed')).code,401);
  assert.equal((await call(job(),'0'.repeat(64))).code,401);
  for (const patch of [{site:'other'},{at:at-31000},{accountId:'77'},{groupId:'22'},{model:'other'},
    {url:'https://other.invalid'},{api_key:'override'},{rounds:0},{requestedBy:'admin'}]) {
    assert.notEqual((await call(job(patch))).code,200);
  }
  assert.equal(state.queries,0);
  const grant=runtime.config.accountQuality.rules[0];
  grant.methods=['pelican'];
  assert.equal((await call(job())).code,409);
  grant.methods=rule.methods;
  for(const patch of [{url:'https://other.invalid'},{key:''},{mapped:'other'}]) {
    const old=state.row;state.row={...old,...patch};
    assert.equal((await call(job())).code,409);state.row=old;
  }
  state.private=true;
  assert.equal((await call(job())).code,409);
  assert.equal(state.generated,0);assert.equal(state.workers,0);
});

test('one signing job targets the original URL/key, uses centralized strict matches, single-use spend and sanitized HTML classification',async t=>{
  const {state,call,db}=setup(t);
  const run=job();
  const res=await call(run);
  assert.equal(res.code,200);
  assert.equal(res.data.pelican.verdict,'normal');
  assert.equal(res.data.fingerprint.rounds.length,3);
  assert.equal(res.data.fingerprint.pass,true);
  assert.equal(res.data.library,'1.0:library-1');
  assert.equal(state.releases,1);
  assert.equal(state.calls.length,2);
  assert.equal(db.prepare('SELECT sum(cost) n FROM account_quality_spend').get().n,10);
  assert.equal((await call(run)).code,409);
  assert.equal((await call(job())).code,409);
  assert.equal((await call(job({fingerprint:false}))).code,200);
  assert.equal(state.generated,2);assert.equal(state.workers,1);
  const verification=await call(job({kind:'inspect'}));
  assert.equal(verification.data.stamp,res.data.stamp);
  state.hash='library-2';
  assert.notEqual((await call(job({kind:'inspect'}))).data.stamp,res.data.stamp);
  state.hash='library-1';state.row.key='different';
  assert.notEqual((await call(job({kind:'inspect'}))).data.stamp,res.data.stamp);
  assert.equal(state.workers,1);
});

test('one missing sample, another candidate, unknown HTML verdict and echoed credentials all fail closed',async t=>{
  const {state,call}=setup(t);
  state.outputs=2;
  assert.equal((await call(job({pelican:false,rounds:1}))).data.fingerprint.pass,false);
  state.outputs=3;state.mismatch=true;
  assert.equal((await call(job({pelican:false,rounds:1}))).data.fingerprint.pass,false);
  state.verdict='unknown';
  assert.equal((await call(job({fingerprint:false}))).code,409);
  const count=state.calls.length;
  state.html='<html>not-for-client</html>';
  assert.equal((await call(job({fingerprint:false}))).code,409);
  assert.equal(state.calls.length,count);
});

test('OAuth daily budget can be disabled with 0, over-budget returns explicit code, and long timeout forwards timeoutSeconds', async t => {
  const unlimited = accountQualityConfig({
    ...env, POOL_GUARD_DETECTOR_GRANTS: '[]', POOL_GUARD_DETECTOR_OAUTH_ALL: 'true',
    POOL_GUARD_DETECTOR_OAUTH_DAILY_BUDGET: '0', POOL_GUARD_PROVIDER_MONITOR_TOKEN: 'p'.repeat(48)
  });
  assert.equal(unlimited.oauthDailyBudget, 0);

  const db = new Database(':memory:');
  t.after(() => db.close());
  const oauthRule = { accountId: '8', groupId: '10', model: 'gpt-test', type: 'oauth', platform: 'openai',
    methods: ['pelican'], expires: '2026-12-31T00:00:00Z', dailyBudget: 1 };
  const calls = [];
  const runtime = {
    store: { db },
    config: { accountQuality: accountQualityConfig({ ...env,
      POOL_GUARD_DETECTOR_GRANTS: JSON.stringify([oauthRule]),
      POOL_GUARD_PROVIDER_MONITOR_TOKEN: 'p'.repeat(48) }) },
    providerStore: { configuration: () => ({ providers: { manxue: { enabled: true, api_url: 'https://review.invalid/tasks' } } }),
      throttled: () => false },
    groupMetrics: { pool: { query: async () => ({ rows: [] }) } },
    fingerprintData: { status: () => ({}) }
  };
  const runner = new AccountQuality(runtime, {
    now: () => at, sleep: async () => {}, resolve: async () => {},
    json: async () => ({ id: 'r1', status: 'succeeded', benchmark: 'html', assessment: { quality: 'normal' } }),
    oauthProbe: { configured: () => true, probe: async (input, _signal, options) => {
      calls.push({ input, options });
      return { responseText: '<html>ok</html>', firstTokenMs: 10, durationMs: 20 };
    } }
  });
  t.after(() => runner.close());

  const first = job({ accountType: 'oauth', platform: 'openai', pelican: true, fingerprint: false,
    version: '2026-12-30T00:00:00.000Z', timeoutSeconds: 600 });
  const res1 = Object.assign(new EventEmitter(), { code: 200, set(){}, status(n){this.code=n;return this;}, json(d){this.data=d;} });
  await runner.handle({ get: () => mac(env.POOL_GUARD_DETECTOR_TOKEN, first), body: first }, res1);
  assert.equal(res1.code, 200);
  assert.equal(calls[0].input.timeoutSeconds, 600);
  assert.equal(calls[0].options.timeoutMs, 600000);

  const second = job({ accountType: 'oauth', platform: 'openai', pelican: true, fingerprint: false,
    version: '2026-12-30T00:00:00.000Z', timeoutSeconds: 60 });
  const res2 = Object.assign(new EventEmitter(), { code: 200, set(){}, status(n){this.code=n;return this;}, json(d){this.data=d;} });
  await runner.handle({ get: () => mac(env.POOL_GUARD_DETECTOR_TOKEN, second), body: second }, res2);
  assert.equal(res2.code, 409);
  assert.equal(res2.data.code, 'QUALITY_DAILY_BUDGET_EXCEEDED');
});
