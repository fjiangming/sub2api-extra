'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const Database = require('better-sqlite3');
const { EventEmitter } = require('node:events');
const { fixture, event, rawRequest, rawResponse } = require('./conversation-logs-fixture');
const { s3Receiver } = require('./conversation-s3-fixture');
const { ConversationLogStore, bodyDigest } = require('../src/conversation-log-store');
const { ConversationPushStore } = require('../src/conversation-push-store');
const { ConversationPushService } = require('../src/services/conversation-push-service');
const { ConversationPushSupervisor } = require('../src/services/conversation-push-supervisor');
const { ConversationPushTransport } = require('../src/services/conversation-push-transport');
const { ConversationReadService } = require('../src/services/conversation-read-service');
const { holdPayloads } = require('../src/services/conversation-local-retention');
const { ArchiveReclaimer, slicePages } = require('../src/services/conversation-reclaim-worker');

function setup(t, options = {}) {
  let now = Date.now();
  const f = fixture({ now: () => now });
  f.store.configure({ ...f.store.policy(), mode: 'original', retention: 0 });
  f.push = new ConversationPushStore(f.store, { now: () => now }).initialize();
  f.push.configure({ ...f.push.policy(), enabled: true, source: 'original', deleteAfterPush: true,
    webhook: { enabled: true, url: 'https://receiver.example/logs', token: '' }, ...options });
  f.service = new ConversationPushService(f.push, { transport: { send: async () => ({ status: 'sent', httpStatus: 200 }) } });
  f.advance = (ms = 30001) => { now += ms; };
  f.enqueue = (row, destinations = ['webhook']) => {
    f.store.ingest(row);
    const input = { filter: { search: row.id }, destinations }, preview = f.push.preview(input);
    return f.push.enqueue({ ...input, previewToken: preview.previewToken, batchId: crypto.randomUUID() });
  };
  t.after(async () => { await f.worker?.stop(); await f.service.stop(); f.store.close(); f.close(); });
  return f;
}
const exists = (f, row) => Boolean(f.store.db.prepare('SELECT 1 FROM cl_records WHERE id=?').get(row.id));
const until = async predicate => {
  const deadline = Date.now() + 15000;
  while (!predicate()) { assert(Date.now() < deadline, 'cleanup worker timed out'); await new Promise(resolve => setTimeout(resolve, 50)); }
};
async function deliveredRows(f, count, extra = {}) {
  const rows = [];
  for (let n = 0; n < count; n++) {
    const row = event('batch-delivered-' + n, extra); rows.push(row);
    f.enqueue(row); await f.service.tick();
  }
  return rows;
}
function enqueueReceived(f, seed, destinations = ['webhook'], extra = {}) {
  const row = event(seed, { at: f.push.now(), policy_version: f.store.policy().version, ...extra });
  if (row.capture_version === 2) row.body_sha256 = bodyDigest({ request: Buffer.from(row.request, 'base64'),
    response: Buffer.from(row.response, 'base64'), frames: row.frames.map(frame => ({ ...frame, body: Buffer.from(frame.body, 'base64') })) });
  assert(f.store.receive(row).accepted);
  const input = { filter: { search: row.id }, destinations }, preview = f.push.preview(input);
  f.push.enqueue({ ...input, previewToken: preview.previewToken, batchId: crypto.randomUUID() });
  return row;
}

test('cleanup is explicit, legacy policies stay off and older clients preserve the saved setting', t => {
  const f = setup(t, { deleteAfterPush: false });
  const old = { ...f.push.policy() }; delete old.deleteAfterPush;
  f.push.db.prepare('UPDATE cl_push_policies SET body=? WHERE version=?').run(f.store.seal(old, 'push-policy:' + old.version), old.version);
  assert.equal(f.push.policy().deleteAfterPush, false);
  f.push.configure({ ...f.push.policy(), deleteAfterPush: true });
  const client = { ...f.push.policy() }; delete client.deleteAfterPush;
  f.push.configure(client); assert.equal(f.push.policy().deleteAfterPush, true);
  assert.throws(() => f.push.configure({ ...f.push.policy(), deleteAfterPush: 'true' }));
});

test('confirmed delivery deletes both encrypted copies and indexes but retains bounded content-free receipts and idempotency', async t => {
  const f = setup(t); f.store.configure({ ...f.store.policy(), mode: 'dual' });
  const row = event('clean-confirmed'), batch = f.enqueue(row);
  assert(f.store.db.prepare('SELECT original,masked FROM cl_records WHERE id=?').get(row.id).masked);
  await f.service.tick(); assert(exists(f, row));
  assert.equal(f.push.cleanup.step().deleted, true); assert(!exists(f, row));
  for (const table of ['cl_record_metadata', 'cl_processing', 'cl_push_arrivals', 'cl_push_cleanup_queue']) {
    const key = table === 'cl_record_metadata' ? 'id' : 'record_id';
    assert.equal(f.store.db.prepare(`SELECT COUNT(*) n FROM ${table} WHERE ${key}=?`).get(row.id).n, 0);
  }
  const history = f.push.list(); assert.equal(history.total, 1); assert.equal(history.items[0].status, 'sent');
  assert(history.items[0].local_deleted_at); assert.equal(history.items[0].user_id, null);
  assert.equal(f.push.batch(batch.id).counts[0].count, 1);
  const receipt = JSON.stringify(f.store.db.prepare('SELECT * FROM cl_push_receipts').all());
  assert(!receipt.includes(rawRequest)); assert(!receipt.includes(rawResponse)); assert(!receipt.includes('alice@example.com'));
  const replay = f.store.ingest(row); assert(replay.accepted && replay.duplicate); assert(!exists(f, row));
  assert.throws(() => f.store.ingest({ ...row, request: Buffer.from('changed').toString('base64') }), { code: 'CONVERSATION_ID_CONFLICT' });
});

test('disabled cleanup and unsuccessful or uncertain HTTP receipts preserve the complete archive', async t => {
  for (const result of [{ status: 'failed', httpStatus: 503, retryable: true }, { status: 'sent', httpStatus: 0 }]) {
    const f = setup(t), row = event('keep-' + result.httpStatus); f.enqueue(row);
    f.service.transport.send = async () => result;
    const before = f.store.db.prepare('SELECT original FROM cl_records WHERE id=?').get(row.id).original;
    await f.service.tick(); assert.equal(f.push.cleanup.step().deleted, false);
    assert.deepEqual(f.store.db.prepare('SELECT original FROM cl_records WHERE id=?').get(row.id).original, before);
  }
  const f = setup(t, { deleteAfterPush: false }), row = event('disabled-cleanup'); f.enqueue(row); await f.service.tick();
  assert.equal(f.push.cleanup.step().deleted, false); assert(exists(f, row));
});

test('all destinations must finish and a failed or cancelled sibling prevents premature deletion', async t => {
  const f = setup(t);
  f.push.configure({ ...f.push.policy(), s3: { ...f.push.policy().s3, enabled: true, format: 'json', endpoint: 'https://s3.example/', bucket: 'test-bucket', accessKeyId: 'fictional', secretAccessKey: 'fictional' } });
  const row = event('two-destinations'); f.enqueue(row, ['webhook', 's3']);
  await f.service.tick(); assert.equal(f.push.cleanup.step().deleted, false); assert(exists(f, row));
  f.service.transport.send = async () => ({ status: 'failed', httpStatus: 403 }); await f.service.tick();
  f.advance(); assert.equal(f.push.cleanup.step().deleted, false); assert(exists(f, row));
  const failed = f.push.list({ status: 'failed' }).items[0]; f.push.retry(failed.id);
  f.service.transport.send = async () => ({ status: 'sent', httpStatus: 200 }); await f.service.tick();
  f.advance(); assert(f.push.cleanup.step().deleted); assert(!exists(f, row));
  assert.equal(f.push.list({ status: 'sent' }).total, 2);
});

test('changed content and newly enabled targets are preserved until the current version is delivered', async t => {
  const f = setup(t), row = event('changed-copy'); f.enqueue(row); await f.service.tick();
  f.store.db.prepare('UPDATE cl_records SET fingerprint=? WHERE id=?').run('new-fingerprint', row.id);
  assert.equal(f.push.cleanup.step().reason, 'content_changed'); assert(exists(f, row));
  const g = setup(t), other = event('new-target'); g.enqueue(other); await g.service.tick();
  g.push.configure({ ...g.push.policy(), s3: { ...g.push.policy().s3, enabled: true, endpoint: 'https://s3.example/', bucket: 'test-bucket', accessKeyId: 'fictional', secretAccessKey: 'fictional' } });
  assert.equal(g.push.cleanup.step().reason, 'content_changed'); assert(exists(g, other));
});

test('cancelled sibling jobs and unfinished processing retain the record', async t => {
  const f = setup(t);
  f.push.configure({ ...f.push.policy(), s3: { ...f.push.policy().s3, enabled: true, format: 'json', endpoint: 'https://s3.example/', bucket: 'test-bucket', accessKeyId: 'fictional', secretAccessKey: 'fictional' } });
  const row = event('cancelled-sibling'), batch = f.enqueue(row, ['webhook', 's3']); await f.service.tick();
  f.push.cancelBatch(batch.id); assert.equal(f.push.cleanup.step().reason, 'delivery_pending'); assert(exists(f, row));
  const g = setup(t), pending = event('processing-hold'); g.enqueue(pending); await g.service.tick();
  g.store.db.prepare('UPDATE cl_records SET processing_pending=1 WHERE id=?').run(pending.id);
  assert.equal(g.push.cleanup.step().reason, 'processing'); assert(exists(g, pending));
});

for (const mode of ['original', 'dual']) test('paused checks release an already delivered pending original captured in ' + mode + ' mode', async t => {
  const f = setup(t); f.store.configure({ ...f.store.policy(), mode });
  const row = enqueueReceived(f, 'paused-cleanup-' + mode, ['webhook'], { capture_version: 2 });
  const original = f.store.db.prepare('SELECT original FROM cl_records WHERE id=?').get(row.id).original;
  let sends = 0;
  f.service.transport.send = async () => { sends++; return { status: 'sent', httpStatus: 200 }; };
  await f.service.tick();
  assert.equal(f.push.cleanup.step().reason, 'processing');
  assert.deepEqual(f.store.db.prepare('SELECT original FROM cl_records WHERE id=?').get(row.id).original, original);
  f.store.configure({ ...f.store.policy(), enabled: false, mode: 'original', backgroundCheckEnabled: false });
  f.advance();
  assert.equal(f.push.cleanup.batch({ maxMs: 1000 }).deleted, 1);
  assert(!exists(f, row)); assert.equal(f.store.policy().enabled, false); assert.equal(f.store.policy().backgroundCheckEnabled, false);
  for (const table of ['cl_processing', 'cl_push_jobs', 'cl_push_cleanup_queue']) {
    assert.equal(f.store.db.prepare(`SELECT COUNT(*) n FROM ${table} WHERE record_id=?`).get(row.id).n, 0);
  }
  assert.equal(f.push.cleanup.status().deleted, 1); assert.equal(f.push.list({ status: 'sent' }).total, 1);
  assert.equal(f.store.db.prepare('SELECT body_sha256 FROM cl_delivered_records WHERE id=?').get(row.id).body_sha256, row.body_sha256);
  assert.equal(f.store.processPending(row.id), false);
  f.service.maintain(); await f.service.tick(); assert.equal(sends, 1);
  f.store.configure({ ...f.store.policy(), enabled: true });
  assert(f.store.receive(row).duplicate); assert(!exists(f, row));
});

test('paused cleanup resumes old deferred rows after restart without resetting the queue or sending again', async t => {
  const f = setup(t), row = enqueueReceived(f, 'paused-cleanup-restart');
  await f.service.tick(); assert.equal(f.push.cleanup.step().reason, 'processing');
  f.store.configure({ ...f.store.policy(), enabled: false, backgroundCheckEnabled: false });
  const key = fs.readFileSync(f.store.directory + '/archive.key');
  await f.service.stop(); f.store.close(); f.advance(3 * 86400000);
  f.store = new ConversationLogStore(f.directory, { now: f.push.now }).initialize();
  f.push = new ConversationPushStore(f.store, { now: f.push.now }).initialize();
  let sends = 0;
  f.service = new ConversationPushService(f.push, { transport: { send: async () => { sends++; throw new Error('must not resend'); } } });
  assert.deepEqual(fs.readFileSync(f.store.directory + '/archive.key'), key);
  assert.equal(f.store.detail(row.id).processing_pending, 1);
  assert.equal(f.store.db.prepare('SELECT reason FROM cl_push_cleanup_queue WHERE record_id=?').get(row.id).reason, 'processing');
  f.service.maintain(); await f.service.tick();
  assert(!exists(f, row)); assert.equal(sends, 0);
  assert.equal(f.push.list({ status: 'sent' }).total, 1); assert.equal(f.store.hasPending(), false);
});

test('legacy original receipts without an explicit delivery source can release paused pending data', async t => {
  const f = setup(t), row = enqueueReceived(f, 'paused-legacy-receipt'); await f.service.tick();
  f.store.db.prepare("UPDATE cl_push_jobs SET envelope_version=1,delivery_source='',delivery_version='',delivery_metadata=NULL WHERE record_id=?").run(row.id);
  f.store.configure({ ...f.store.policy(), backgroundCheckEnabled: false });
  assert(f.push.cleanup.step().deleted); assert(!exists(f, row)); assert.equal(f.store.hasPending(), false);
  const receipt = f.store.db.prepare('SELECT source,delivery_source,envelope_version FROM cl_push_receipts').get();
  assert.deepEqual(receipt, { source: 'original', delivery_source: '', envelope_version: 1 });
});

test('checks may stay disabled across later captures without stranding old or newly skipped records', async t => {
  const f = setup(t), first = enqueueReceived(f, 'long-paused-old');
  f.store.configure({ ...f.store.policy(), backgroundCheckEnabled: false });
  await f.service.tick(); assert(f.push.cleanup.step().deleted); assert(!exists(f, first));
  for (let n = 0; n < 3; n++) {
    f.advance(86400000);
    const row = enqueueReceived(f, 'long-paused-new-' + n);
    assert.equal(f.store.detail(row.id).processing_pending, 0);
    assert.equal(f.store.detail(row.id).processing_error, 'PROCESSING_DISABLED');
    await f.service.tick(); assert(f.push.cleanup.step().deleted); assert(!exists(f, row));
  }
  assert.equal(f.store.policy().backgroundCheckEnabled, false); assert.equal(f.store.hasPending(), false);
  assert.equal(f.push.list({ status: 'sent' }).total, 4);
  assert.equal(f.store.db.prepare('SELECT COUNT(*) n FROM cl_push_cleanup_queue').get().n, 0);
});

for (const guard of ['checks_resumed', 'legacy_checks_enabled', 'masked_source', 'masked_delivery', 'missing_original']) {
  test('pending cleanup preserves inspection-dependent data with checks paused: ' + guard, async t => {
    const f = setup(t, guard === 'masked_source' ? { source: 'masked' } : {});
    const row = enqueueReceived(f, 'paused-dependent-' + guard); await f.service.tick();
    f.store.configure({ ...f.store.policy(), backgroundCheckEnabled: false });
    if (guard === 'checks_resumed') f.store.configure({ ...f.store.policy(), backgroundCheckEnabled: true });
    if (guard === 'legacy_checks_enabled') {
      const policy = { ...f.store.policy() }; delete policy.backgroundCheckEnabled;
      f.store.db.prepare('UPDATE cl_policies SET body=? WHERE version=?').run(f.store.seal(policy, 'policy:' + policy.version), policy.version);
    }
    if (guard === 'masked_delivery') {
      const saved = f.store.db.prepare('SELECT fingerprint,processed_at,processing_policy_version FROM cl_record_metadata WHERE id=?').get(row.id);
      f.store.db.prepare("UPDATE cl_push_jobs SET delivery_source='masked',delivery_version=? WHERE record_id=?").run(f.push.version(saved, 'masked'), row.id);
    }
    if (guard === 'missing_original') f.store.db.prepare('UPDATE cl_records SET original=NULL WHERE id=?').run(row.id);
    assert.equal(f.push.cleanup.step().reason, 'processing'); assert(exists(f, row));
    assert(f.store.hasPending()); assert.equal(f.store.db.prepare('SELECT COUNT(*) n FROM cl_push_receipts').get().n, 0);
  });
}

for (const guard of ['pending', 'failed', 'cancelled', 'uncertain_http', 'rejected_http', 'changed_target', 'changed_content', 'changed_delivery_version', 'new_target', 'cleanup_off', 'push_off']) {
  test('paused original cleanup still requires unchanged confirmed delivery: ' + guard, async t => {
    const f = setup(t), row = enqueueReceived(f, 'paused-delivery-' + guard); await f.service.tick();
    f.store.configure({ ...f.store.policy(), backgroundCheckEnabled: false });
    const original = f.store.db.prepare('SELECT original FROM cl_records WHERE id=?').get(row.id).original;
    if (['pending', 'failed', 'cancelled'].includes(guard)) f.store.db.prepare('UPDATE cl_push_jobs SET status=? WHERE record_id=?').run(guard, row.id);
    if (['uncertain_http', 'rejected_http'].includes(guard)) f.store.db.prepare('UPDATE cl_push_jobs SET http_status=? WHERE record_id=?').run(guard === 'uncertain_http' ? 0 : 503, row.id);
    if (guard === 'changed_target') f.push.configure({ ...f.push.policy(), webhook: { ...f.push.policy().webhook, url: 'https://other.example/logs' } });
    if (guard === 'changed_content') f.store.db.prepare('UPDATE cl_records SET fingerprint=? WHERE id=?').run('changed-fingerprint', row.id);
    if (guard === 'changed_delivery_version') f.store.db.prepare('UPDATE cl_push_jobs SET delivery_version=? WHERE record_id=?').run('stale-version', row.id);
    if (guard === 'new_target') f.push.configure({ ...f.push.policy(), s3: { ...f.push.policy().s3, enabled: true, endpoint: 'https://s3.example/', bucket: 'test-bucket', accessKeyId: 'fictional', secretAccessKey: 'fictional' } });
    if (guard === 'cleanup_off') f.push.configure({ ...f.push.policy(), deleteAfterPush: false });
    if (guard === 'push_off') f.push.configure({ ...f.push.policy(), enabled: false });
    assert.equal(f.push.cleanup.step().deleted, false); assert(exists(f, row));
    assert.deepEqual(f.store.db.prepare('SELECT original FROM cl_records WHERE id=?').get(row.id).original, original);
    assert(f.store.hasPending()); assert.equal(f.store.db.prepare('SELECT COUNT(*) n FROM cl_push_receipts').get().n, 0);
  });
}

test('paused checks do not bypass a configured custom sibling or an unfinished manual batch', async t => {
  const f = setup(t);
  f.push.configure({ ...f.push.policy(), platforms: [{ id: 'archive_two', type: 'webhook', name: 'Second archive', enabled: true, url: 'https://second.example/logs', token: '' }] });
  const row = enqueueReceived(f, 'paused-custom-sibling', ['webhook', 'archive_two']);
  await f.service.tick(); f.store.configure({ ...f.store.policy(), backgroundCheckEnabled: false });
  assert.equal(f.push.cleanup.step().reason, 'delivery_pending'); assert(exists(f, row));
  await f.service.tick(); f.advance(); assert(f.push.cleanup.step().deleted); assert(!exists(f, row));
  assert.equal(f.push.list({ status: 'sent' }).total, 2);

  const g = setup(t), rows = ['one', 'two'].map(seed => event('paused-batch-' + seed, { policy_version: g.store.policy().version }));
  for (const next of rows) assert(g.store.receive(next).accepted);
  const input = { filter: {}, destinations: ['webhook'] }, preview = g.push.preview(input);
  g.push.enqueue({ ...input, previewToken: preview.previewToken, batchId: crypto.randomUUID() });
  await g.service.tick(); g.store.configure({ ...g.store.policy(), backgroundCheckEnabled: false });
  assert.equal(g.push.cleanup.step().reason, 'delivery_pending'); assert(rows.every(next => exists(g, next)));
  await g.service.tick(); g.advance(); assert.equal(g.push.cleanup.batch({ maxMs: 1000 }).deleted, 2);
});

test('paused cleanup yields to worker priority, payload readers and a live processing claim', async t => {
  const f = setup(t), row = enqueueReceived(f, 'paused-reader-guard'); await f.service.tick();
  assert.equal(f.store.claimPending(), row.id);
  f.store.configure({ ...f.store.policy(), enabled: false, backgroundCheckEnabled: false });
  f.service.canCleanup = () => false; f.service.maintain(); assert(exists(f, row));
  f.service.canCleanup = () => true;
  const release = holdPayloads(f.store.db, f.push.now); t.after(release);
  assert.equal(f.push.cleanup.step().reason, 'reading'); assert(exists(f, row)); release();
  assert.equal(f.push.cleanup.step().reason, 'processing'); assert(exists(f, row));
  f.advance(); assert(f.push.cleanup.step().deleted); assert(!exists(f, row));
  assert.equal(f.store.processPending(row.id), false);
});

test('a late inspection result cannot resurrect an original deleted after its processing claim expired', async t => {
  const f = setup(t), row = enqueueReceived(f, 'paused-expired-processor'); await f.service.tick();
  assert.equal(f.store.claimPending(), row.id);
  const token = f.store.db.prepare('SELECT token FROM cl_processing WHERE record_id=?').get(row.id).token;
  const result = f.store.processPending(row.id, { beforeCommit: () => {
    f.store.configure({ ...f.store.policy(), enabled: false, backgroundCheckEnabled: false });
    f.advance(); assert(f.push.cleanup.step().deleted);
  } });
  assert.equal(result, false); assert(!exists(f, row)); assert.equal(f.store.hasPending(), false);
  assert.equal(f.store.failPending(row.id, 'REDACTION_MEMORY_PRESSURE', token), false);
  assert.equal(f.push.list({ status: 'sent' }).total, 1);
});

test('paused cleanup rolls back the pending task and receipts together on deletion failure', async t => {
  const f = setup(t), row = enqueueReceived(f, 'paused-delete-retry'); await f.service.tick();
  f.store.configure({ ...f.store.policy(), backgroundCheckEnabled: false });
  f.store.db.exec("CREATE TRIGGER fixture_paused_refuse BEFORE DELETE ON cl_records BEGIN SELECT RAISE(ABORT,'paused deletion'); END;");
  assert.throws(() => f.push.cleanup.batch({ maxMs: 1000 }), /paused deletion/);
  assert(exists(f, row)); assert(f.store.hasPending()); assert.equal(f.push.cleanup.status().deleted, 0);
  assert.equal(f.store.db.prepare('SELECT COUNT(*) n FROM cl_push_receipts').get().n, 0);
  assert.equal(f.store.db.prepare('SELECT COUNT(*) n FROM cl_delivered_records').get().n, 0);
  f.store.db.exec('DROP TRIGGER fixture_paused_refuse');
  assert(f.push.cleanup.step().deleted); assert.equal(f.push.cleanup.status().deleted, 1);
});

test('paused pending originals still require a complete JSONL receipt before cleanup', async t => {
  let lose = true;
  const receiver = await s3Receiver({ beforeRequest: (entry, res) => {
    if (lose && entry.method === 'POST' && entry.query.has('uploadId')) { lose = false; res.end = () => { res.destroy(); return res; }; }
  } }); t.after(() => receiver.close());
  const f = setup(t);
  f.push.configure({ ...f.push.policy(), webhook: { ...f.push.policy().webhook, enabled: false }, allowPrivateNetwork: true, retrySeconds: 5,
    s3: { ...f.push.policy().s3, enabled: true, endpoint: receiver.url, bucket: 'test-bucket', prefix: '', accessKeyId: 'fictional', secretAccessKey: 'fictional' } });
  const row = enqueueReceived(f, 'paused-jsonl-receipt', ['s3'], { capture_version: 2 });
  f.store.configure({ ...f.store.policy(), enabled: false, backgroundCheckEnabled: false });
  await f.service.stop(); f.service = new ConversationPushService(f.push, { transport: new ConversationPushTransport() });
  await f.service.jsonl.tick();
  assert.equal(receiver.completed.length, 1); assert.equal(f.push.cleanup.step().deleted, false); assert(exists(f, row));
  assert.equal(f.store.detail(row.id).processing_pending, 1);
  for (let n = 0; n < 3 && f.push.list().items[0].status !== 'sent'; n++) { f.advance(); await f.service.jsonl.tick(); }
  assert.equal(f.push.list().items[0].status, 'sent');
  const file = f.service.jsonl.store.list().files[0];
  for (const corrupted of [{ status: 'streaming' }, { sha256: '' }, { uploaded_bytes: file.bytes - 1 }]) {
    const [key, value] = Object.entries(corrupted)[0];
    f.store.db.prepare(`UPDATE cl_push_jsonl_files SET ${key}=? WHERE id=?`).run(value, file.id);
    assert.equal(f.push.cleanup.step().reason, 'delivery_pending'); assert(exists(f, row));
    f.store.db.prepare(`UPDATE cl_push_jsonl_files SET ${key}=? WHERE id=?`).run(file[key], file.id); f.advance();
  }
  f.store.db.prepare("UPDATE cl_push_cleanup_queue SET next_at=0,reason='processing' WHERE record_id=?").run(row.id);
  const requests = receiver.requests.length;
  let permitted = false;
  f.worker = new ConversationPushSupervisor(f.push, { canCleanup: () => permitted }); f.worker.start();
  await until(() => f.worker.ready);
  await new Promise(resolve => setTimeout(resolve, 1300)); assert(exists(f, row));
  permitted = true; await until(() => !exists(f, row));
  assert.equal(f.store.hasPending(), false);
  const receipt = f.store.db.prepare('SELECT object_key,sha256 FROM cl_push_receipts').get();
  assert.match(receipt.object_key, /\.jsonl$/); assert.match(receipt.sha256, /^[a-f0-9]{64}$/);
  await f.service.jsonl.tick(); assert.equal(receiver.requests.length, requests); assert.equal(f.push.cleanup.status().deleted, 1);
});

test('an old completion cannot delete a different record reinserted under the same ID', async t => {
  const f = setup(t), first = event('reused-id'); f.enqueue(first);
  const job = f.push.claim({ single: true }); assert(job);
  f.store.db.prepare('DELETE FROM cl_records WHERE id=?').run(first.id);
  const next = { ...first, request: Buffer.from('{"input":"replacement"}').toString('base64') };
  assert(f.store.ingest(next).accepted); assert.equal(f.push.finish(job, { status: 'sent', httpStatus: 200 }), 0);
  assert.equal(f.push.cleanup.step().deleted, false); assert(exists(f, next));
  assert.equal(f.store.payload(next.id, 'original', 'request').body.toString(), '{"input":"replacement"}');
});

test('delivery evidence expires in bounded batches and the same-timestamp marker cap cannot grow indefinitely', t => {
  const f = setup(t), at = Date.now();
  const insert = f.store.db.prepare('INSERT INTO cl_delivered_records VALUES(?,?,?,?)');
  f.store.db.transaction(() => { for (let n = 0; n < 100005; n++) insert.run(String(n).padStart(32, '0'), 'fingerprint', 'digest', at); })();
  f.push.cleanup.prune(); assert.equal(f.store.db.prepare('SELECT COUNT(*) n FROM cl_delivered_records').get().n, 100000);
  assert(!f.store.db.prepare('SELECT 1 FROM cl_delivered_records WHERE id=?').get('0'.repeat(32)));
  f.advance(31 * 86400000); f.push.cleanup.prune();
  assert.equal(f.store.db.prepare('SELECT COUNT(*) n FROM cl_delivered_records').get().n, 99744);
});

test('queued body reads and exports hold archive leases until completion or cancellation', async t => {
  for (const target of ['/export', '/records/0123456789abcdef/payload?source=original']) {
    const f = setup(t), row = event('lease-' + target); f.enqueue(row); await f.service.tick();
    const read = new ConversationReadService(f.store); read.drain = () => {};
    const res = new EventEmitter(); res.status = () => res; res.json = () => res;
    read.proxy({}, res, () => {}, target);
    assert.equal(f.store.db.prepare('SELECT COUNT(*) n FROM cl_payload_leases').get().n, 1);
    assert.equal(f.push.cleanup.step().reason, 'reading'); assert(exists(f, row));
    res.emit('close'); assert.equal(f.store.db.prepare('SELECT COUNT(*) n FROM cl_payload_leases').get().n, 0);
    assert(f.push.cleanup.step().deleted); await read.stop();
  }
});

test('orphaned leases expire and confirmed historical jobs resume cleanup after database restart', async t => {
  const f = setup(t), row = event('restart-cleanup'); f.enqueue(row); await f.service.tick();
  f.store.db.prepare('DELETE FROM cl_push_cleanup_queue').run();
  f.store.db.prepare('INSERT INTO cl_payload_leases VALUES(?,?)').run('orphan', Date.now() + 1000);
  await f.service.stop(); f.store.close(); f.advance(2000);
  f.store = new ConversationLogStore(f.directory, { now: f.push.now }).initialize();
  f.push = new ConversationPushStore(f.store, { now: f.push.now }).initialize();
  f.service = new ConversationPushService(f.push);
  assert(f.push.cleanup.step().deleted); assert(!exists(f, row));
});

test('a local deletion failure rolls back receipts and retries without resending delivered data', async t => {
  const f = setup(t), row = event('local-retry'); f.enqueue(row); await f.service.tick();
  f.store.db.exec("CREATE TRIGGER fixture_refuse_delete BEFORE DELETE ON cl_records BEGIN SELECT RAISE(ABORT,'fixture'); END;");
  f.service.maintain(); assert.equal(f.service.cleanupError, 'LOCAL_CLEANUP_RETRY'); assert(exists(f, row));
  assert.equal(f.store.db.prepare('SELECT COUNT(*) n FROM cl_push_receipts').get().n, 0);
  assert.equal(f.push.list({ status: 'sent' }).total, 1);
  f.store.db.exec('DROP TRIGGER fixture_refuse_delete'); f.advance(); f.service.maintain();
  assert(!exists(f, row)); assert.equal(f.service.cleanupError, '');
});

test('background reclamation releases quota and physical pages without a full VACUUM', async t => {
  const f = setup(t), row = event('reclaim-pages', { request: Buffer.from(JSON.stringify({ input: 'x'.repeat(2 * 1024 ** 2) })).toString('base64') });
  f.enqueue(row); await f.service.tick(); f.store.db.pragma('wal_checkpoint(TRUNCATE)');
  const before = f.store.storageUsage(); assert(f.push.cleanup.step().deleted);
  f.push.cleanup.reclaim();
  const reusable = f.store.storageUsage(); assert(reusable.quotaBytes < before.quotaBytes);
  for (let n = 0; n < 32; n++) f.push.cleanup.reclaim();
  assert(f.store.storageUsage().physicalBytes < before.physicalBytes);
});

test('isolated reclaim bounds huge freelists, rechecks readers and recovers after a missing response', async t => {
  assert.equal(slicePages(1024,20076756),3);
  assert.equal(slicePages(1024,7),7);
  const f = setup(t), db = f.store.db;
  const row = event('child-reclaim', { request: Buffer.alloc(1024**2,65).toString('base64') });
  assert(f.store.ingest(row).accepted);
  db.prepare('DELETE FROM cl_records WHERE id=?').run(row.id);
  const free = () => db.pragma('freelist_count', { simple:true });
  const helper = new ArchiveReclaimer(f.store.file);
  f.service.reclaimer = helper;
  const release = holdPayloads(db, Date.now);
  const old = free();
  assert.equal(await helper.run(8, () => false), false);
  assert.equal(await helper.run(8, () => true), false);
  assert.equal(free(), old);
  release();
  assert(await helper.run(8, () => true));
  assert(free() < old);
  const first = helper.child.pid;
  helper.timeoutMs = 100;
  helper.child.send = () => true;
  const pending = helper.run(8, () => true);
  assert.equal(await helper.run(8, () => true), false);
  assert(f.store.ingest(event('ingest-during-stuck-reclaim')).accepted);
  assert.equal(await pending, false);
  assert.equal(helper.child, null);
  helper.timeoutMs = 1500;
  assert(await helper.run(8, () => true));
  assert.notEqual(helper.child.pid, first);
});

test('a pinned WAL reports contention and restores the original busy timeout', t => {
  const f = setup(t), db = f.store.db, timeout = db.pragma('busy_timeout',{simple:true});
  const reader = new Database(f.store.file, { readonly:true });
  try {
    reader.exec('BEGIN');
    reader.prepare('SELECT count(*) FROM cl_records').get();
    assert(f.store.ingest(event('pinned-wal')).accepted);
    assert.equal(f.push.cleanup.reclaim(), false);
    assert.equal(db.pragma('busy_timeout',{simple:true}), timeout);
  } finally { reader.close(); }
  assert.equal(f.push.cleanup.reclaim(), true);
});

test('physical shrinking runs in bounded slices during an active delivery', async t => {
  const f = setup(t), [sent] = await deliveredRows(f, 1, {
    request: Buffer.from(JSON.stringify({ input: 'x'.repeat(2 * 1024 ** 2) })).toString('base64')
  });
  const before = f.store.storageUsage().quotaBytes, calls = [], reclaim = f.push.cleanup.reclaim.bind(f.push.cleanup);
  f.push.cleanup.reclaim = options => { calls.push(options); reclaim(options); };
  f.service.maintain(); assert(!exists(f, sent));
  assert(f.store.storageUsage().quotaBytes < before);
  assert(f.store.db.pragma('freelist_count', { simple: true }) > 128);
  f.service.active = { controller: new AbortController() };
  f.service.reclaimIdleSince = f.push.now() - 60000;
  f.service.maintain(); assert.deepEqual(calls, [{ pages: 128 }]);
  f.advance(29800); f.service.maintain(); assert.equal(calls.length, 1);
  const usage = f.store.storageUsage(); f.push.archive.storageUsage = () => ({ ...usage, physicalBytes: 9 * 1024 ** 3 });
  f.advance(200); f.service.maintain(); assert.deepEqual(calls, [{ pages: 128 }, { pages: 1024 }]);
});

test('automatic arrivals and open JSONL tails allow bounded reclaim without a payload reader', t => {
  const f = setup(t, { automatic: true });
  f.push.configure({ ...f.push.policy(), webhook: { ...f.push.policy().webhook, enabled: false },
    s3: { ...f.push.policy().s3, enabled: true, endpoint: 'https://storage.example/', bucket: 'fictional-reclaim', accessKeyId: 'fictional', secretAccessKey: 'fictional' } });
  const seed = event('reclaim-active-seed', { request: Buffer.from(JSON.stringify({ input: 'x'.repeat(2 * 1024 ** 2) })).toString('base64') });
  f.store.ingest(seed); f.store.db.pragma('wal_checkpoint(TRUNCATE)'); f.store.db.prepare('DELETE FROM cl_records WHERE id=?').run(seed.id);
  const calls = [];
  f.push.cleanup.reclaim = options => calls.push(options);
  const held = () => {
    f.service.reclaimIdleSince = f.push.now() - 60000;
    f.service.jsonl.active = { controller: new AbortController() };
    const before = calls.length; f.service.maintain(); assert.equal(calls.length, before + 1);
    f.service.jsonl.active = null; f.advance();
  };
  f.store.ingest(event('reclaim-unscanned', { at: f.push.now() })); held();
  assert.equal(f.push.scanAutomatic().created, 1); held();
  assert(f.service.jsonl.store.assignOne());
  const file = f.service.jsonl.store.list().files[0]; assert.equal(file.status, 'open'); held();
  f.store.db.prepare("UPDATE cl_push_jsonl_files SET status='failed',error_code='CONNECTION_FAILED' WHERE id=?").run(file.id); held();
  f.store.db.prepare("UPDATE cl_push_jobs SET status='failed' WHERE jsonl_file_id=?").run(file.id); held();
});

test('reclaim intervals and page limits follow physical usage, not the smaller active quota', t => {
  const f = setup(t), calls = [];
  const row = event('reclaim-bands', { request: Buffer.alloc(4*1024**2,65).toString('base64') });
  assert(f.store.ingest(row).accepted);
  f.store.db.prepare('DELETE FROM cl_records WHERE id=?').run(row.id);
  const capacity = f.store.policy().capacity * 1024**3;
  f.push.cleanup.reclaim = options => calls.push(options.pages);
  for (const [ratio, interval, pages] of [[.95,2000,1024],[.85,5000,1024],[.80,10000,1024],[.79,30000,128]]) {
    f.store.storageUsage = () => ({ physicalBytes: capacity * ratio, quotaBytes: 0 });
    f.service.reclaimWhenIdle();
    f.advance(interval - 1); f.service.reclaimWhenIdle();
    assert.equal(calls.length, 0);
    f.advance(1); f.service.reclaimWhenIdle();
    assert.deepEqual(calls.splice(0), [pages]);
  }
});

test('accelerated reclaim needs quiet resources and a large freelist, and backs off after contention', t => {
  const f = setup(t), calls = [];
  const row = event('reclaim-quiet', { request: Buffer.alloc(4*1024**2,65).toString('base64') });
  assert(f.store.ingest(row).accepted);
  f.store.db.prepare('DELETE FROM cl_records WHERE id=?').run(row.id);
  const capacity = f.store.policy().capacity * 1024**3;
  let quiet = false, freePageBytes = 96 * 1024**2;
  f.service.canReclaimFaster = () => quiet;
  f.store.storageUsage = () => ({ physicalBytes: capacity * .98, freePageBytes });
  f.push.cleanup.reclaim = options => { calls.push(options.pages); return calls.length !== 2; };
  const step = ms => { f.advance(ms); f.service.reclaimWhenIdle(); };
  f.service.jsonl.activeUploads.set('replay', {file:{id:'replay',uploaded_parts:1171},verifiedParts:1170});
  step(0); step(4000); assert.equal(calls.length,0);
  f.service.jsonl.activeUploads.clear();
  step(0); step(500); assert.equal(calls.length, 0);
  quiet = true;
  step(1); step(499); assert.deepEqual(calls, [1024]);
  step(1); assert.deepEqual(calls, [1024, 1024]);
  step(500); assert.equal(calls.length, 2);
  step(1500); assert.equal(calls.length, 2);
  step(28000); assert.equal(calls.length, 3);
  freePageBytes = 1024;
  step(500); assert.equal(calls.length, 3);
  step(1500); assert.equal(calls.length, 4);
});

test('high-water reclaim accumulates permission across short interruptions but never runs under a reader or catches up in bursts', t => {
  const f=setup(t), calls=[];
  const row=event('pressure-free-pages',{request:Buffer.alloc(4*1024**2,65).toString('base64')});
  assert(f.store.ingest(row).accepted);
  f.store.db.prepare('DELETE FROM cl_records WHERE id=?').run(row.id);
  const usage=f.store.storageUsage();
  f.store.storageUsage=()=>({...usage,physicalBytes: f.store.policy().capacity*1024**3});
  const reclaim=f.push.cleanup.reclaim.bind(f.push.cleanup);
  f.push.cleanup.reclaim=opts=>{calls.push(opts.pages);return reclaim(opts);};
  let allowed=true;
  f.service.canCleanup=()=>allowed;
  f.service.maintain(); f.advance(1200); f.service.maintain();
  allowed=false; f.advance(200); f.service.maintain(); f.advance(15000);
  allowed=true; f.service.maintain(); f.advance(600); f.service.maintain();
  const release=holdPayloads(f.store.db,f.push.now);
  f.advance(400); f.service.maintain(); assert.equal(calls.length,0);
  release(); f.service.maintain(); f.advance(200); f.service.maintain();
  assert.deepEqual(calls,[1024]);
  for (let i=0;i<5;i++) f.service.maintain();
  assert.equal(calls.length,1);
});

test('foreground work, readers, pricing and stop/start reset the physical shrinking window', async t => {
  const f = setup(t), service = f.service;
  const reset = block => {
    service.reclaimIdleSince = f.push.now() - 60000; block();
    service.maintain(); assert.equal(service.reclaimIdleSince, null); f.advance();
  };
  reset(() => { service.canWork = () => false; }); service.canWork = () => true;
  reset(() => { service.canCleanup = () => false; }); service.canCleanup = () => true;
  const release = holdPayloads(f.store.db, f.push.now); t.after(release);
  release();
  service.reclaimIdleSince = f.push.now() - 60000;
  f.push.configure({ ...f.push.policy(), webhook: { ...f.push.policy().webhook,
    billing: { enabled: true, rates: [{ model: 'example-model', price: '1' }] } } });
  assert.equal(f.push.pricing.request({}).status, 'pending');
  service.maintain(); assert.equal(service.reclaimIdleSince, null);
  await service.stop(); service.reclaimIdleSince = f.push.now() - 60000;
  service.start(); assert(service.reclaimIdleSince === null || service.reclaimIdleSince === f.push.now());
  await service.stop();
});

test('multipart parts or a lost Complete receipt never authorize archive deletion', async t => {
  let lose = true;
  const receiver = await s3Receiver({ beforeRequest: (entry, res) => {
    if (lose && entry.method === 'POST' && entry.query.has('uploadId')) { lose = false; res.end = () => { res.destroy(); return res; }; }
  } }); t.after(() => receiver.close());
  const f = setup(t);
  f.push.configure({ ...f.push.policy(), webhook: { enabled: false, url: '', token: '' }, allowPrivateNetwork: true, retrySeconds: 5,
    s3: { ...f.push.policy().s3, enabled: true, endpoint: receiver.url, bucket: 'test-bucket', prefix: '', accessKeyId: 'fictional', secretAccessKey: 'fictional' } });
  await f.service.stop(); f.service = new ConversationPushService(f.push, { transport: new ConversationPushTransport() });
  const row = event('complete-receipt'); f.enqueue(row, ['s3']); await f.service.jsonl.tick();
  assert.equal(receiver.completed.length, 1); assert.equal(f.push.cleanup.step().deleted, false); assert(exists(f, row));
  for (let n = 0; n < 3 && f.push.list().items[0].status !== 'sent'; n++) { f.advance(); await f.service.jsonl.tick(); }
  assert.equal(f.push.list().items[0].status, 'sent'); assert(f.push.cleanup.step().deleted); assert(!exists(f, row));
  const receipt = f.store.db.prepare('SELECT object_key,sha256 FROM cl_push_receipts').get();
  assert.match(receipt.object_key, /\.jsonl$/); assert.match(receipt.sha256, /^[a-f0-9]{64}$/);
  assert(!fs.readdirSync(f.store.directory).some(name => name.endsWith('.jsonl')));
});

test('cleanup obeys worker priority and cross-process reader leases without delaying collection', async t => {
  const receiver = await s3Receiver(); t.after(() => receiver.close());
  const f = setup(t);
  f.push.configure({ ...f.push.policy(), webhook: { enabled: false, url: '', token: '' }, allowPrivateNetwork: true,
    s3: { ...f.push.policy().s3, enabled: true, endpoint: receiver.url, bucket: 'test-bucket', accessKeyId: 'fictional', secretAccessKey: 'fictional' } });
  const row = event('worker-cleanup'); f.enqueue(row, ['s3']);
  let permitted = false;
  const worker = new ConversationPushSupervisor(f.push, { canCleanup: () => permitted }); f.worker = worker; worker.start();
  await until(() => f.push.list().items[0]?.status === 'sent'); assert(exists(f, row));
  const release = holdPayloads(f.store.db); t.after(release); permitted = true;
  await new Promise(resolve => setTimeout(resolve, 1300)); assert(exists(f, row));
  const next = event('collection-during-cleanup'); assert(f.store.ingest(next).accepted);
  release(); await until(() => !exists(f, row)); assert(exists(f, next));
  assert.equal(f.push.list({ status: 'sent' }).total, 1);
});

test('a later sibling delivery wakes a cleanup row deferred by an earlier sibling', async t => {
  const f = setup(t), [row] = await deliveredRows(f, 1), job = f.push.db.prepare('SELECT id FROM cl_push_jobs WHERE record_id=?').get(row.id), now = f.push.now();
  f.push.db.prepare("UPDATE cl_push_cleanup_queue SET next_at=?,reason='delivery_pending' WHERE record_id=?").run(now + 30000, row.id);
  f.push.db.prepare("UPDATE cl_push_jobs SET status='running',http_status=0,updated_at=? WHERE id=?").run(now, job.id);
  f.push.db.prepare("UPDATE cl_push_jobs SET status='sent',http_status=200,updated_at=? WHERE id=?").run(now + 1, job.id);
  const queue = f.push.db.prepare('SELECT next_at,reason FROM cl_push_cleanup_queue WHERE record_id=?').get(row.id);
  assert.equal(queue.next_at, now + 1); assert.equal(queue.reason, '');
});

test('cleanup uses an indexed due queue and skips deferred records without starving confirmed siblings', async t => {
  const f = setup(t), rows = await deliveredRows(f, 3);
  const held = [...rows].sort((a, b) => a.id.localeCompare(b.id))[0];
  f.store.db.prepare('UPDATE cl_records SET processing_pending=1 WHERE id=?').run(held.id);
  const plan = f.store.db.prepare('EXPLAIN QUERY PLAN SELECT record_id FROM cl_push_cleanup_queue WHERE next_at<=? ORDER BY next_at,record_id LIMIT 1').all(f.push.now());
  assert(plan.some(row => row.detail.includes('cl_push_cleanup_due')));
  assert(!plan.some(row => row.detail.includes('TEMP B-TREE')));
  const result = f.push.cleanup.batch({ maxMs: 1000 });
  assert.equal(result.deleted, 2); assert(exists(f, held));
  assert.equal(f.store.db.prepare('SELECT reason FROM cl_push_cleanup_queue WHERE record_id=?').get(held.id).reason, 'processing');
  f.store.db.prepare('UPDATE cl_records SET processing_pending=0 WHERE id=?').run(held.id);
  f.advance(); assert.equal(f.push.cleanup.batch({ maxMs: 1000 }).deleted, 1);
});

test('cleanup batches limit bytes and records, allow one oversized record and recheck foreground priority', async t => {
  const f = setup(t), rows = await deliveredRows(f, 6);
  const bytes = f.store.db.prepare('SELECT bytes FROM cl_record_metadata LIMIT 1').get().bytes;
  assert.equal(f.push.cleanup.batch({ maxBytes: 2 * bytes, maxMs: 1000 }).deleted, 2);
  assert.equal(f.push.cleanup.batch({ maxBytes: 1, maxMs: 1000 }).deleted, 1);
  assert.equal(f.push.cleanup.batch({ maxRecords: 1, maxMs: 1000 }).deleted, 1);
  assert.equal(f.push.cleanup.batch({ maxMs: 0 }).deleted, 0);
  const remaining = () => rows.filter(row => exists(f, row)).length;
  assert.equal(remaining(), 2);
  assert.equal(f.push.cleanup.batch({ maxMs: 1000, canWork: () => remaining() > 1 }).deleted, 1);
  assert.equal(remaining(), 1);
  const release = holdPayloads(f.store.db); assert.equal(f.push.cleanup.batch().deleted, 0);
  release(); assert.equal(f.push.cleanup.batch({ maxMs: 1000 }).deleted, 1);
});

test('a batch commits receipts and deletions together and rolls back every earlier deletion on failure', async t => {
  const f = setup(t), rows = await deliveredRows(f, 3);
  const refused = [...rows].sort((a, b) => a.id.localeCompare(b.id))[1];
  const before = f.push.cleanup.status();
  f.store.db.exec(`CREATE TRIGGER fixture_batch_failure BEFORE DELETE ON cl_records WHEN OLD.id='${refused.id}'
    BEGIN SELECT RAISE(ABORT,'fixture second deletion'); END;`);
  assert.throws(() => f.push.cleanup.batch({ maxMs: 1000 }), /fixture second deletion/);
  assert(rows.every(row => exists(f, row)));
  assert.equal(f.store.db.prepare('SELECT COUNT(*) n FROM cl_push_receipts').get().n, 0);
  assert.deepEqual(f.push.cleanup.status(), before);
  f.store.db.exec('DROP TRIGGER fixture_batch_failure');
  assert.equal(f.push.cleanup.batch({ maxMs: 1000 }).deleted, 3);
  assert.equal(f.push.list({ status: 'sent' }).total, 3);
});

test('a source deletion that is ignored cannot leave a receipt or incorrectly increment cleanup progress', async t => {
  const f = setup(t), [row] = await deliveredRows(f, 1);
  f.store.db.exec('CREATE TRIGGER fixture_ignore_delete BEFORE DELETE ON cl_records BEGIN SELECT RAISE(IGNORE); END;');
  assert.throws(() => f.push.cleanup.batch({ maxMs: 1000 }), /CONVERSATION_CLEANUP_CHANGED/);
  assert(exists(f, row)); assert.equal(f.push.cleanup.status().deleted, 0);
  assert.equal(f.store.db.prepare('SELECT COUNT(*) n FROM cl_push_receipts').get().n, 0);
  assert.equal(f.store.db.prepare('SELECT COUNT(*) n FROM cl_delivered_records').get().n, 0);
});

test('missing or legacy metadata postpones deletion until the compact projection is ready', async t => {
  const f = setup(t), [row] = await deliveredRows(f, 1);
  f.store.db.prepare('DELETE FROM cl_record_metadata WHERE id=?').run(row.id);
  assert.equal(f.push.cleanup.batch().deleted, 0); assert(exists(f, row));
  assert.equal(f.store.db.prepare('SELECT reason FROM cl_push_cleanup_queue').get().reason, 'metadata_pending');
  f.store.backfillMetadata(); f.advance();
  f.store.db.prepare("UPDATE cl_record_metadata SET fingerprint='' WHERE id=?").run(row.id);
  assert.equal(f.push.cleanup.batch().deleted, 0); assert(exists(f, row));
  f.store.backfillMetadata(); f.advance();
  assert.equal(f.push.cleanup.batch({ maxMs: 1000 }).deleted, 1);
});

test('cleanup yields to another SQLite writer promptly and restores its connection timeout', async t => {
  const f = setup(t), rows = await deliveredRows(f, 2);
  const timeout = f.store.db.pragma('busy_timeout', { simple: true });
  const writer = new Database(f.store.file, { timeout: 1 });
  try {
    writer.exec('BEGIN IMMEDIATE');
    const began = performance.now();
    assert.throws(() => f.push.cleanup.batch(), { code: 'SQLITE_BUSY' });
    assert(performance.now() - began < 200, 'cleanup must not wait seconds behind foreground writes');
    assert.equal(f.store.db.pragma('busy_timeout', { simple: true }), timeout);
    assert(rows.every(row => exists(f, row)));
    writer.exec('ROLLBACK');
    assert.equal(f.push.cleanup.batch({ maxMs: 1000 }).deleted, 2);
    assert(writer.prepare('SELECT COUNT(*) n FROM cl_records').get().n === 0);
    writer.exec('BEGIN IMMEDIATE'); writer.exec('ROLLBACK');
  } finally { if (writer.inTransaction) writer.exec('ROLLBACK'); writer.close(); }
});

test('large single-record deletions keep the accelerated cleanup interval bounded', t => {
  const f = setup(t); let calls = 0;
  f.push.cleanup.batch = () => { calls++; return { deleted: 1, bytes: 20 * 1024 ** 2 }; };
  f.service.maintain(); assert.equal(calls, 1);
  f.advance(199); f.service.maintain(); assert.equal(calls, 1);
  f.advance(1); f.service.maintain(); assert.equal(calls, 2);
  f.service.canWork = () => false; f.advance(); f.service.maintain(); assert.equal(calls, 2);
  f.service.canWork = () => true; f.service.canCleanup = () => false;
  f.service.maintain(); assert.equal(calls, 2);
});

test('cleanup byte budget follows the saved JSONL policy while tightening the background time slice', t => {
  const f = setup(t), now = f.push.now(); let options;
  f.push.configure({ ...f.push.policy(), s3: { ...f.push.policy().s3,
    jsonl: { ...f.push.policy().s3.jsonl, cleanupBatchMiB: 64 } } });
  f.push.cleanup.batch = value => { options = value; return { deleted: 1, bytes: 64 * 1024 ** 2 }; };
  f.service.maintain();
  assert.equal(options.maxBytes, 64 * 1024 ** 2);
  assert.equal(options.maxMs, 8);
  assert.equal(f.service.nextCleanup, now + 200);
  assert.equal(options.maxRecords, undefined);
  f.service.nextCleanup = 0; f.push.configure({ ...f.push.policy(), s3: { ...f.push.policy().s3,
    jsonl: { ...f.push.policy().s3.jsonl, cleanupBatchMiB: 32 } } });
  f.service.maintain();
  assert.equal(options.maxBytes, 32 * 1024 ** 2);
  assert.equal(f.service.nextCleanup, now + 400);
});

test('idle notifications coalesce, honor cleanup cooldown and revoke work before the scheduled turn', async t => {
  const f = setup(t); let calls = 0;
  f.push.cleanup.batch = () => { calls++; return { deleted: 1, bytes: 1024 }; };
  for (let n = 0; n < 50; n++) f.service.wakeMaintenance();
  const timer = f.service.maintenanceWake; assert(timer);
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(calls, 1); assert.equal(f.service.maintenanceWake, null);
  f.advance(180);
  for (let n = 0; n < 50; n++) f.service.wakeMaintenance();
  assert(f.service.maintenanceWake); f.service.canCleanup = () => false; f.advance(20);
  await new Promise(resolve => setTimeout(resolve, 40)); assert.equal(calls, 1);
  f.service.canCleanup = () => true; f.service.wakeMaintenance();
  await new Promise(resolve => setTimeout(resolve, 30)); assert.equal(calls, 2);
  f.advance(); f.service.wakeMaintenance(); assert(f.service.maintenanceWake);
  await f.service.stop(); assert.equal(f.service.maintenanceWake, null);
  await new Promise(resolve => setTimeout(resolve, 30)); f.service.wakeMaintenance();
  assert.equal(calls, 2); assert.equal(f.service.maintenanceWake, null);
});

test('priority refresh immediately reports archive activity and fails closed without bypassing foreground gates', t => {
  const f = setup(t), worker = new ConversationPushSupervisor(f.push), messages = [];
  t.after(() => worker.stop()); worker.send = message => messages.push(message);
  worker.refreshPriority(); assert.equal(messages.length, 0);
  worker.ready = true;
  worker.canWork = () => true; worker.canCleanup = () => false;
  worker.refreshPriority(); assert.deepEqual(messages.pop(), { type: 'priority', allowed: true, cleanupAllowed: false });
  worker.canCleanup = () => true;
  worker.refreshPriority(); assert.deepEqual(messages.pop(), { type: 'priority', allowed: true, cleanupAllowed: true });
  worker.canWork = () => false;
  worker.refreshPriority(); assert.deepEqual(messages.pop(), { type: 'priority', allowed: false, cleanupAllowed: false });
  worker.canWork = () => { throw new Error('unavailable'); };
  worker.refreshPriority(); assert.deepEqual(messages.pop(), { type: 'priority', allowed: false, cleanupAllowed: false });
  worker.retiring = true; worker.refreshPriority(); assert.equal(messages.length, 0);
});

test('a successful file is cleaned during a different multipart upload without changing its bytes or checkpoints', async t => {
  let block = false, reached = false, resume;
  const barrier = new Promise(resolve => { resume = resolve; });
  const receiver = await s3Receiver({ beforeRequest: async entry => {
    if (block && entry.method === 'PUT' && entry.query.has('partNumber')) { reached = true; await barrier; }
  } }); t.after(() => receiver.close());
  const f = setup(t);
  f.push.configure({ ...f.push.policy(), webhook: { enabled: false, url: '', token: '' }, allowPrivateNetwork: true,
    s3: { ...f.push.policy().s3, enabled: true, endpoint: receiver.url, bucket: 'test-bucket', prefix: '', accessKeyId: 'fictional', secretAccessKey: 'fictional' } });
  await f.service.stop(); f.service = new ConversationPushService(f.push, { transport: new ConversationPushTransport() });
  const sent = event('interleave-sent'), active = event('interleave-active');
  f.enqueue(sent, ['s3']); await f.service.jsonl.tick(); assert(exists(f, sent));
  const before = receiver.completed[0].body;
  f.advance(); f.enqueue(active, ['s3']); block = true;
  const uploading = f.service.jsonl.tick();
  try {
    await until(() => reached); assert(f.service.jsonl.active);
    const file = f.service.jsonl.store.get(f.service.jsonl.active.file.id);
    f.service.maintain(); assert(!exists(f, sent)); assert(exists(f, active));
    const held = f.service.jsonl.store.get(file.id);
    assert.equal(held.status, 'running'); assert.equal(held.upload_id, file.upload_id);
    assert.equal(held.uploaded_parts, file.uploaded_parts);
    assert.equal(f.push.cleanup.status().deleted, 1);
    assert(!f.push.pricing.pending());
  } finally { resume(); await uploading; }
  assert.equal(receiver.completed.length, 2); assert.deepEqual(receiver.completed[0].body, before);
  const received = JSON.parse(receiver.completed[1].body.toString().trim());
  assert.equal(received.request_id, active.request_id);
  assert.equal(received.request, Buffer.from(active.request, 'base64').toString());
  assert.equal(received.response, Buffer.from(active.response, 'base64').toString());
  const complete = f.push.list().items.find(row => row.record_id === active.id); assert.equal(complete.status, 'sent');
  f.advance(); f.service.maintain(); assert(!exists(f, active));
});
