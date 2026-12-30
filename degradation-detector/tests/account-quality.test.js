'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { EventEmitter } = require('node:events');
const Database = require('better-sqlite3');
const { AccountQuality, mac } = require('../src/account-quality');
const { accountQualityConfig } = require('../src/config');
const { publicAddress } = require('../src/review-http');

const at = Date.parse('2026-12-29T12:00:00Z');
const rule = { groupId:'10', accountId:'8', model:'gpt-test', methods:['pelican','fingerprint'],
  url:'https://supplier.invalid/service', expires:'2026-12-31T00:00:00Z', dailyBudget:12 };
const env = { POOL_GUARD_DETECTOR_TOKEN:'d'.repeat(48), POOL_GUARD_SITE:'lab', POOL_GUARD_DETECTOR_GRANTS:JSON.stringify([rule]) };
const job = (overrides={})=>({ id:randomUUID(),at,kind:'run',site:'lab',accountId:'8',groupId:'10',model:'gpt-test',
  version:'2026-12-28T23:00:00.000000Z',pelican:true,fingerprint:true,prompt:'生成指定题目 HTML',rounds:3,timeoutSeconds:60,...overrides });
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
