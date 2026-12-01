'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const Database = require('better-sqlite3');
const { setTimeout: delay } = require('node:timers/promises');
const { fixture,event } = require('./conversation-logs-fixture');
const { ConversationPushStore } = require('../src/conversation-push-store');
const { ConversationJsonlStore } = require('../src/conversation-jsonl-store');
const { ConversationCleanupStore } = require('../src/conversation-cleanup-store');
const { ConversationRepairStore } = require('../src/conversation-repair-store');
const { ConversationCompactionService } = require('../src/services/conversation-compaction-service');
const { ConversationArchiveService } = require('../src/services/conversation-archive-service');
const { ConversationPushService } = require('../src/services/conversation-push-service');
const { AuthService } = require('../src/auth');
const { createApp } = require('../src/app');

function addFreePages(store) {
  store.db.exec('CREATE TABLE fixture_padding(body BLOB); INSERT INTO fixture_padding VALUES(zeroblob(8388608)); DROP TABLE fixture_padding');
  store.db.pragma('wal_checkpoint(TRUNCATE)');
}
function setup(t, options = {}) {
  const f = fixture(), push = new ConversationPushStore(f.store).initialize();
  new ConversationJsonlStore(push).initialize(); new ConversationCleanupStore(f.store).initialize(); new ConversationRepairStore(f.store).initialize();
  f.store.configure({...f.store.policy(),enabled:false,mode:'original',backgroundCheckEnabled:false});
  addFreePages(f.store);
  const service = new ConversationCompactionService(f.store,{settleMs:10,...options});
  t.after(async () => {await service.stop(); f.close();});
  return {...f,push,service};
}
function start(f) {return f.service.request({policy_version:f.store.policy().version,acknowledgeImpact:true});}
async function until(check) {
  const deadline = Date.now()+10000;
  while (!check()) {if (Date.now()>deadline) throw new Error('condition timeout'); await delay(20);}
}

test('manual vacuum reclaims a real freelist while preserving ciphertext, keys, policies, receipts and billing', async t => {
  const f = setup(t), db = f.store.db;
  f.store.configure({...f.store.policy(),enabled:true});
  f.push.configure({...f.push.policy(),enabled:true,source:'original',deleteAfterPush:true,
    webhook:{...f.push.policy().webhook,enabled:true,url:'https://receiver.example/logs'}});
  const delivered = event('delivered-before-vacuum',{policy_version:f.store.policy().version}); assert(f.store.ingest(delivered).accepted);
  const input = {filter:{search:delivered.id},destinations:['webhook']}, preview = f.push.preview(input);
  f.push.enqueue({...input,previewToken:preview.previewToken,batchId:crypto.randomUUID()});
  const sent = [], transport = {send:async(_policy,_destination,envelope)=>{
    sent.push(envelope.metadata.id);
    const body=Buffer.from(JSON.stringify(envelope));
    return {status:'sent',httpStatus:200,bytes:body.length,sha256:crypto.createHash('sha256').update(body).digest('hex')};
  }};
  const sender = new ConversationPushService(f.push,{transport});
  await sender.tick(); assert(f.push.cleanup.step().deleted); await sender.stop();
  assert.equal(db.prepare('SELECT COUNT(*) n FROM cl_push_receipts').get().n,1);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM cl_delivered_records').get().n,1);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM cl_push_storage_usage').get().n,1);
  f.push.configure({...f.push.policy(),enabled:false});
  const row = event('retained-after-vacuum',{policy_version:f.store.policy().version}); assert(f.store.ingest(row).accepted);
  f.store.configure({...f.store.policy(),enabled:false});
  const key = fs.readFileSync(path.join(f.store.directory,'archive.key'));
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name!='cl_compaction_state' ORDER BY name").all();
  const before = tables.map(({name}) => [name,db.prepare(`SELECT * FROM ${name}`).all()]);
  assert.equal(f.service.status().blocked,'');
  const requested = start(f); assert.equal(requested.active,true);
  await f.service.task;
  const result = f.service.status(); assert.equal(result.job.status,'done'); assert.equal(result.active,false);
  assert(result.job.before_bytes-result.job.after_bytes>7*1024**2);
  assert.equal(db.pragma('auto_vacuum',{simple:true}),2); assert.equal(db.pragma('quick_check',{simple:true}),'ok');
  assert.deepEqual(tables.map(({name}) => [name,db.prepare(`SELECT * FROM ${name}`).all()]),before);
  assert.deepEqual(fs.readFileSync(path.join(f.store.directory,'archive.key')),key);
  assert.equal(f.store.payload(row.id,'original','request').body.toString('base64'),row.request);
  assert.equal(f.store.policy().enabled,false); assert.equal(f.push.policy().enabled,false);
  f.push.configure({...f.push.policy(),enabled:true,automatic:true});
  f.store.configure({...f.store.policy(),enabled:true});
  const fresh = event('fresh-after-vacuum',{policy_version:f.store.policy().version});
  assert(f.store.ingest(fresh).accepted);
  const resumed = new ConversationPushService(f.push,{transport});
  await resumed.tick();await resumed.tick();await resumed.stop();
  assert.deepEqual(sent,[delivered.id,fresh.id]);
});

for (const guard of ['saving_enabled','push_enabled','processing_pending','push_pending','cleanup_pending','history_pending','readers_active','foreground_busy','no_reclaimable','disk_reserve']) {
  test('manual compaction rejects unsafe conditions: '+guard, t => {
    const f = setup(t);
    if (guard==='saving_enabled') f.store.configure({...f.store.policy(),enabled:true});
    if (guard==='push_enabled') f.push.configure({...f.push.policy(),enabled:true,webhook:{...f.push.policy().webhook,enabled:true,url:'https://receiver.example/logs'}});
    if (guard==='processing_pending') f.store.db.prepare("INSERT INTO cl_processing(record_id,next_at) VALUES('fixture',0)").run();
    if (guard==='push_pending') f.store.db.prepare("INSERT INTO cl_push_jsonl_files(id,target_hash,source,model,day,object_key,policy_version,archive_version,status,created_at,updated_at) VALUES('fixture','hash','original','model','2026-12-02','key',1,1,'open',0,0)").run();
    if (guard==='cleanup_pending') {
      f.store.configure({...f.store.policy(),enabled:true});
      const row=event('cleanup-block',{policy_version:f.store.policy().version});assert(f.store.ingest(row).accepted);
      f.store.configure({...f.store.policy(),enabled:false});
      f.store.db.prepare("INSERT INTO cl_push_cleanup_queue VALUES(?,0,'delivery_pending')").run(row.id);
    }
    if (guard==='history_pending') {
      f.store.db.prepare("INSERT INTO cl_push_storage_pricing(singleton,id,status,phase,filters_json,rates_json,policy_version,requested_at,updated_at,history_upper,usage_upper,pair_count) VALUES(1,'fixture','pending','history','{}','[]',1,0,0,0,0,0)").run();
    }
    if (guard==='readers_active') f.store.db.prepare('INSERT INTO cl_payload_leases(id,expires_at) VALUES(?,?)').run('fixture',Date.now()+60000);
    if (guard==='foreground_busy') f.service.canStart=()=>false;
    if (guard==='no_reclaimable') {f.store.db.exec('VACUUM');f.store.db.pragma('wal_checkpoint(TRUNCATE)');}
    if (guard==='disk_reserve') f.store.freeBytes=()=>0;
    assert.equal(f.service.status().blocked,guard);
    assert.throws(()=>start(f),error=>error.code==='COMPACTION_BLOCKED'); assert.equal(f.service.child,null);
  });
}

test('confirmation, policy version and single-flight checks are enforced on the server', async t => {
  const f = setup(t,{settleMs:50});
  assert.throws(()=>f.service.request({policy_version:f.store.policy().version}),e=>e.status===400);
  assert.throws(()=>f.service.request({policy_version:1,acknowledgeImpact:true}),e=>e.status===409);
  start(f); assert.throws(()=>start(f),e=>e.code==='COMPACTION_BUSY');
  assert.throws(()=>f.service.cancel('wrong-id'),e=>e.status===404);
  await f.service.task; assert.equal(f.service.status().job.status,'done');
});

test('changed saved policies during the settling window stop maintenance without changing the database', async t => {
  const f = setup(t,{settleMs:60}); start(f);
  const before = f.store.db.pragma('freelist_count',{simple:true});
  f.store.configure({...f.store.policy(),enabled:true});
  await f.service.task;
  assert.equal(f.service.status().job.error_code,'COMPACTION_CONDITIONS_CHANGED');
  assert.equal(f.store.db.pragma('freelist_count',{simple:true}),before);
  assert.equal(f.store.policy().enabled,true);
});

for (const mode of ['cancel','timeout','stop','disk']) test('an interrupted child rolls back its transaction and releases its writer lock: '+mode, async t => {
  const f = setup(t,{workerFile:path.join(__dirname,'conversation-compaction-worker-fixture.cjs'),timeoutMs:mode==='timeout'?800:10000});
  start(f); await until(()=>f.service.phase==='compacting');
  if (mode==='cancel') f.service.cancel(f.service.status().job.id);
  if (mode==='stop') await f.service.stop();
  if (mode==='disk') f.store.freeBytes=()=>-1;
  await f.service.task;
  assert.equal(f.service.busy,false); assert.equal(f.service.child,null);
  const result = f.service.status().job;
  assert.equal(result.status,['cancel','stop'].includes(mode)?'cancelled':'failed');
  assert(!result.error_code.includes('fixture_uncommitted'));
  if (mode==='timeout') assert.equal(result.error_code,'COMPACTION_TIMEOUT');
  if (mode==='disk') assert.equal(result.error_code,'COMPACTION_DISK_FULL');
  assert.equal(f.store.db.pragma('quick_check',{simple:true}),'ok');
  f.store.db.exec('BEGIN IMMEDIATE; ROLLBACK');
});

test('cancelling before the child starts never starts a vacuum and restart never replays a heavy job', async t => {
  const f = setup(t,{settleMs:60}); start(f); f.service.cancel(f.service.status().job.id); await f.service.task;
  assert.equal(f.service.status().job.status,'cancelled'); assert.equal(f.service.child,null);
  f.store.db.prepare("UPDATE cl_compaction_state SET status='running',after_bytes=0").run();
  const restarted = new ConversationCompactionService(f.store);t.after(()=>restarted.stop());
  assert.equal(restarted.status().job.status,'interrupted'); assert.equal(restarted.busy,false); assert.equal(restarted.child,null);
});

test('the archive processing child honors the same maintenance priority gate', t => {
  const f = setup(t); let allowed = true;
  const archive = new ConversationArchiveService(f.store,{canWork:()=>allowed});
  assert(archive.processor.canWork());allowed=false;assert.equal(archive.processor.canWork(),false);
});

test('an unregistered SQLite reader prevents the checkpoint and leaves existing data intact', async t => {
  const f=setup(t,{settleMs:60}), reader=new Database(f.store.file,{readonly:true});
  try {
    start(f);reader.exec('BEGIN');reader.prepare('SELECT * FROM cl_compaction_state').all();
    await f.service.task;
    assert.equal(f.service.status().job.error_code,'COMPACTION_READERS');
    reader.exec('ROLLBACK');assert.equal(f.store.db.pragma('quick_check',{simple:true}),'ok');
  } finally {reader.close();}
});

test('a competing writer cannot block the main event loop for the normal SQLite timeout', t => {
  const f=setup(t), writer=new Database(f.store.file);
  try {
    writer.exec('BEGIN IMMEDIATE');const began=Date.now();
    assert.throws(()=>start(f),e=>e.code==='COMPACTION_BUSY'&&e.status===503);
    assert(Date.now()-began<1000);assert.equal(f.service.busy,false);writer.exec('ROLLBACK');
  } finally {writer.close();}
});

test('cancelling a real VACUUM leaves either a committed compact database or an intact original', async t => {
  const f=setup(t);
  f.store.db.exec('CREATE TABLE fixture_retained(id INTEGER PRIMARY KEY,body BLOB); INSERT INTO fixture_retained VALUES(17,zeroblob(50331648))');
  addFreePages(f.store);
  start(f);await until(()=>f.service.phase==='compacting'||!f.service.busy);
  if(f.service.busy)f.service.cancel(f.service.status().job.id);
  await f.service.task;
  assert(['done','cancelled'].includes(f.service.status().job.status));
  assert.equal(f.store.db.pragma('quick_check',{simple:true}),'ok');
  assert.deepEqual(f.store.db.prepare('SELECT id,length(body) bytes FROM fixture_retained').get(),{id:17,bytes:50331648});
  assert.equal(f.service.child,null);
});

test('admin APIs require authentication, CSRF and explicit acknowledgment, remain responsive and block maintenance writes', async t => {
  const f = setup(t,{settleMs:1000}), auth = new AuthService(f.config);
  const app = createApp({config:f.config,auth,database:{},conversations:f.store,conversationCompaction:f.service,messages:f.messages});
  const server = app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
  t.after(async()=>{await f.service.stop();auth.close();await new Promise(resolve=>server.close(resolve));});
  const base='http://127.0.0.1:'+server.address().port, endpoint=base+'/api/conversation-logs/compaction';
  assert.equal((await fetch(endpoint)).status,401);
  const login=await fetch(base+'/api/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username:f.config.adminUser,password:f.config.adminPassword})});
  const session=await login.json(),headers={cookie:login.headers.get('set-cookie').split(';')[0],'content-type':'application/json'};
  const body=JSON.stringify({policy_version:f.store.policy().version,acknowledgeImpact:true});
  assert.equal((await fetch(endpoint,{method:'POST',headers,body})).status,403);headers['x-csrf-token']=session.csrfToken;
  assert.equal((await fetch(endpoint,{method:'POST',headers,body:'{}'})).status,400);
  const response=await fetch(endpoint,{method:'POST',headers,body});assert.equal(response.status,202);const job=(await response.json()).job;
  assert.equal((await fetch(base+'/healthz')).status,200);
  assert.equal((await fetch(endpoint,{headers})).status,200);
  assert.equal((await fetch(base+'/api/conversation-logs/status',{headers})).status,503);
  assert.equal((await fetch(base+'/api/conversation-logs/records',{headers})).status,503);
  assert.equal((await fetch(base+'/api/conversation-logs/collector-policy',{headers:{authorization:'Bearer '+f.token}})).status,200);
  assert.equal((await fetch(base+'/api/conversation-logs/policy',{method:'PUT',headers,body:JSON.stringify({...f.store.policy(),enabled:true})})).status,503);
  assert.equal((await fetch(base+'/api/conversation-logs/ingest',{method:'POST',headers:{...headers,authorization:'Bearer '+f.token},body:'{}'})).status,503);
  assert.equal((await fetch(endpoint+'/'+job.id+'/cancel',{method:'POST',headers,body:'{}'})).status,200);
  await f.service.task; assert.equal(f.store.policy().enabled,false);
});
