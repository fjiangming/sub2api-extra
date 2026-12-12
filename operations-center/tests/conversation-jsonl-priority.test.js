'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture, event } = require('./conversation-logs-fixture');
const { ConversationPushStore } = require('../src/conversation-push-store');
const { ConversationPushService } = require('../src/services/conversation-push-service');

function setup(t, queueLimit = 10000) {
  let now = Date.parse('2026-12-10T10:00:00+08:00'), seq = 0;
  const f = fixture({ now: () => now });
  const archive = f.store, db = archive.db;
  archive.configure({ ...archive.policy(), capacity: 120, mode: 'original', retention: 5, backgroundCheckEnabled: false });
  const push = new ConversationPushStore(archive, { now: () => now }).initialize(), p = push.policy();
  push.configure({ ...p, enabled: true, source: 'original', automatic: true, deleteAfterPush: true, queueLimit,
    s3: { ...p.s3, enabled: true, format: 'jsonl', endpoint: 'https://storage.example', bucket: 'test-priority',
      accessKeyId: 'fictional', secretAccessKey: 'fictional', jsonl: { ...p.s3.jsonl, streamingUpload: true, flushMinutes: 0 } } });
  const service = new ConversationPushService(push), store = service.jsonl.store;
  t.after(async () => { await service.stop(); f.close(); });
  function add(model, { legacy = false, scan = true, at = now } = {}) {
    const row = event('priority-' + seq++, { at, model, policy_version: archive.policy().version });
    assert(archive.ingest(row).accepted);
    if (legacy) db.prepare('DELETE FROM cl_jsonl_original_sizes WHERE record_id=?').run(row.id);
    if (scan) push.scanAutomatic();
    now++;
    return row.id;
  }
  const job = id => db.prepare('SELECT * FROM cl_push_jobs WHERE record_id=?').get(id);
  function seed(model) {
    const id = add(model);
    assert(store.assignOne());
    return store.get(job(id).jsonl_file_id);
  }
  function pressure(ratio) {
    const quotaBytes = 120 * 1024 ** 3 * ratio;
    archive.storageUsage = () => ({ quotaBytes, physicalBytes: quotaBytes });
    now += 6000;
  }
  return { archive, db, push, service, store, add, seed, job, pressure, advance: ms => { now += ms; } };
}

test('automatic jobs can complete a compatible old volume first without changing its existing members or sealing other tails', t => {
  const f = setup(t);
  const a = f.seed('A'), b = f.seed('B');
  const old = f.db.prepare('SELECT * FROM cl_push_jsonl_members WHERE file_id=?').get(b.id);
  f.store.maxFileBytes = 3 * b.bytes;
  const slow = f.add('A'), early = f.add('B', { legacy: true }), late = f.add('B');
  f.pressure(.98);
  assert(f.store.assignOne()); assert.equal(f.job(early).jsonl_file_id, b.id);
  assert.equal(f.job(slow).status, 'pending');
  assert.equal(f.store.sealDue(), 0);
  assert(f.store.assignOne()); assert.equal(f.job(late).jsonl_file_id, b.id);
  assert.equal(f.store.get(b.id).status, 'pending');
  assert.equal(f.store.get(b.id).bytes, f.store.maxFileBytes);
  assert.equal(f.store.get(a.id).status, 'open');
  assert.deepEqual(f.db.prepare('SELECT * FROM cl_push_jsonl_members WHERE file_id=? AND ordinal=0').get(b.id), old);
  assert(f.store.assignOne()); assert.equal(f.job(slow).status, 'buffered');
  assert.equal(f.push.policy().s3.jsonl.maxFileBytes, 10000000000);
});

test('a large freelist does not hide a nearly full physical archive from the scheduler', t => {
  const f = setup(t), file = f.seed('A');
  const first = f.add('B'), same = f.add('A', { legacy: true });
  f.archive.storageUsage = () => ({ physicalBytes: 118.76*1024**3, quotaBytes: 55.3*1024**3 });
  f.advance(2500);
  assert(f.store.assignOne());
  assert.equal(f.store.priority.period, 10);
  assert.equal(f.job(same).jsonl_file_id, file.id);
  assert.equal(f.job(first).status, 'pending');
  assert.equal(f.store.get(file.id).sealed_at, 0);
});

test('pressure retains an oldest-job share and a real 10 GB tail never seals because of pressure', t => {
  for (const [ratio, period] of [[.59,1],[.60,2],[.75,4],[.85,8],[.95,10]]) {
    const f = setup(t), file = f.seed('large');
    const first = f.add('other');
    for (let n=0;n<12;n++) f.add('large');
    f.pressure(ratio);
    for (let n=1;n<period;n++) { assert(f.store.assignOne()); assert.equal(f.job(first).status,'pending'); }
    assert(f.store.assignOne()); assert.equal(f.job(first).status,'buffered');
    assert.equal(f.store.sealDue(),0); assert.equal(f.store.get(file.id).sealed_at,0);
  }
});

test('a full page of delayed jobs stays bounded, manual jobs keep their place and reduced pressure restores FIFO', t => {
  const f = setup(t);
  const file = f.seed('A');
  for (let i = 0; i < 256; i++) f.add('A', { scan: false });
  for (let i = 0; i < 6; i++) f.push.scanAutomatic();
  const deferred = f.db.prepare("UPDATE cl_push_jobs SET next_at=? WHERE status='pending'").run(f.push.now()+60000);
  assert.equal(deferred.changes, 256);
  f.advance(100);
  const first = f.add('B'), second = f.add('C'), manual = f.add('A');
  f.db.prepare("UPDATE cl_push_jobs SET batch_id='legacy' WHERE record_id=?").run(manual);
  const preferred = f.add('A'), tail = f.add('A');
  f.pressure(.96);
  assert(f.store.assignOne());
  assert.equal(f.store.priority.plan.seen, 256);
  assert.equal(f.job(first).status, 'buffered');
  assert(f.store.assignOne());
  assert.equal(f.job(preferred).jsonl_file_id, file.id);
  assert.equal(f.job(manual).status, 'pending');
  f.pressure(.5);
  assert(f.store.assignOne());
  assert.equal(f.job(second).status, 'buffered');
  assert.equal(f.job(tail).status, 'pending');
  assert.equal(f.store.priority.arrival(), undefined);
  assert.equal(f.db.prepare("SELECT COUNT(*) FROM cl_push_jobs WHERE status='pending' AND next_at>?").pluck().get(f.push.now()), 256);
});

test('a scarce slot admits a priority arrival without jumping the cursor or duplicating a later scan', async t => {
  const f = setup(t, 100);
  f.seed('A');
  for (let i=0;i<100;i++) f.add(i===99?'A':'B',{scan:false});
  f.push.scanAutomatic(); f.push.scanAutomatic();
  const first = f.add('C',{scan:false}), preferred = f.add('A',{scan:false});
  const cursor = () => f.db.prepare('SELECT row_id FROM cl_push_cursor').pluck().get();
  const before = cursor();
  f.pressure(.9); assert(f.store.assignOne());
  await f.service.tick();
  assert.equal(cursor(), before); assert.equal(f.job(preferred).status,'pending'); assert(!f.job(first));
  assert.equal(f.push.pendingCount(),100);
  assert(f.store.assignOne()); assert(f.store.assignOne()); f.push.scanAutomatic();
  assert.equal(cursor(),before+2); assert(f.job(first));
  assert.equal(f.db.prepare('SELECT COUNT(*) FROM cl_push_jobs WHERE record_id=?').pluck().get(preferred),1);
});

test('a stale ranking cannot claim a delayed record or append to an already sealed manifest', t => {
  const f=setup(t), file=f.seed('A');
  const first=f.add('B'), second=f.add('B');
  f.add('A'); const delayed=f.add('A'), other=f.add('A');
  f.pressure(.96); assert(f.store.assignOne());
  f.db.prepare('UPDATE cl_push_jobs SET next_at=? WHERE record_id=?').run(f.push.now()+60000,delayed);
  f.store.seal(file.id);
  assert(f.store.assignOne()); assert(f.store.assignOne());
  assert.equal(f.job(first).status,'buffered'); assert.equal(f.job(second).status,'buffered');
  assert.equal(f.job(delayed).status,'pending'); assert.equal(f.job(other).status,'pending');
  assert.equal(f.store.get(file.id).records,2);
});

test('one rollover scan groups multiple models, unscanned arrivals and delayed retries by destination and local date', t => {
  const f=setup(t), a=f.seed('A'), b=f.seed('B'), c=f.seed('C');
  const id=f.add('A');
  f.db.prepare('UPDATE cl_push_jobs SET next_at=? WHERE record_id=?').run(f.push.now()+2*86400000,id);
  f.add('B',{scan:false}); f.advance(86400000);
  let pending=0,unscanned=0;
  const prepare=f.db.prepare.bind(f.db);
  f.db.prepare=sql=>{
    if(sql.includes('SELECT DISTINCT m.model FROM cl_push_jobs'))pending++;
    if(sql.includes('UNION SELECT m.model FROM cl_push_arrivals'))unscanned++;
    return prepare(sql);
  };
  try { assert.equal(f.store.sealDue(),1); } finally { f.db.prepare=prepare; }
  assert.equal(pending,1); assert.equal(unscanned,1);
  assert.equal(f.store.get(a.id).status,'open'); assert.equal(f.store.get(b.id).status,'open');
  assert.equal(f.store.get(c.id).status,'pending');
});
