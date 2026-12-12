'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { fixture, event, exportBodyBytes } = require('./conversation-logs-fixture');
const { s3Receiver } = require('./conversation-s3-fixture');
const { ConversationLogStore } = require('../src/conversation-log-store');
const { ConversationPushStore } = require('../src/conversation-push-store');
const { ConversationPushService } = require('../src/services/conversation-push-service');
const { ConversationPushPressure } = require('../src/services/conversation-push-pressure');
const { PART_BYTES, validCheckpoint, replayIncrementBytes } = require('../src/services/conversation-jsonl-checkpoint');

function setup(t, receiver, { automatic = false, streaming = false, maxAttempts = 5, jsonlOptions, startAt = Date.now() } = {}) {
  let now = startAt;
  const f = fixture({ now: () => now });
  f.store.configure({ ...f.store.policy(), mode: 'original', retention: 0 });
  const open = () => {
    f.push = new ConversationPushStore(f.store, { now: () => now }).initialize();
    f.service = new ConversationPushService(f.push, { jsonlOptions }); f.jsonl = f.service.jsonl.store;
  };
  open();
  f.push.configure({ ...f.push.policy(), enabled: true, source: 'original', automatic, maxAttempts,
    deleteAfterPush: true, retrySeconds: 5, allowPrivateNetwork: true,
    s3: { ...f.push.policy().s3, enabled: true, endpoint: receiver.url, bucket: 'test-bucket', prefix: '',
      accessKeyId: 'fictional-id', secretAccessKey: 'fictional-secret',
      jsonl: { ...f.push.policy().s3.jsonl, streamingUpload: streaming, uploadMiBPerSecond: 64 } } });
  f.advance = (ms = 10001) => { now += ms; };
  f.add = (seed, bytes = 9 * 1024 ** 2, model = 'Opus5') => {
    const request = JSON.stringify({ model, messages: [{ role: 'user', content: 'x'.repeat(bytes) }] });
    const row = event(seed, { at: now, model, request: Buffer.from(request).toString('base64') });
    assert(f.store.ingest(row).accepted);
    if (automatic) f.push.scanAutomatic();
    else {
      const input = { filter: {}, destinations: ['s3'] }, preview = f.push.preview(input);
      f.push.enqueue({ ...input, previewToken: preview.previewToken, batchId: crypto.randomUUID() });
    }
    return row;
  };
  f.restart = async () => {
    await f.service.stop(); f.store.close();
    f.store = new ConversationLogStore(f.directory, { now: () => now }).initialize();
    open(); f.jsonl.recover();
  };
  t.after(async () => { await f.service.stop(); f.store.close(); f.close(); });
  return f;
}

const puts = receiver => receiver.requests.filter(row => row.method === 'PUT');
const creates = receiver => receiver.requests.filter(row => row.query.has('uploads'));
const members = (f, id) => f.push.db.prepare('SELECT * FROM cl_push_jsonl_members WHERE file_id=? ORDER BY ordinal').all(id);
const original = (f, row) => f.store.db.prepare('SELECT original FROM cl_records WHERE id=?').get(row.id)?.original;
function reject(res, status = 503) {
  res.writeHead(status, { 'content-type': 'application/xml' }); res.end('<Error><Code>FixtureFailure</Code></Error>'); return false;
}

test('caught-up streaming tails stop rereading, yield to ready models and resume after append or seal', async t => {
  const receiver = await s3Receiver(); t.after(() => receiver.close());
  const f = setup(t, receiver, { automatic: true, streaming: true });
  const first = f.add('idle-tail');
  f.push.db.prepare('DELETE FROM cl_jsonl_original_sizes WHERE record_id=?').run(first.id);
  await f.service.jsonl.tick();
  const idle = f.jsonl.get(f.jsonl.list().files[0].id);
  assert.equal(idle.status, 'open'); assert.equal(idle.uploaded_bytes, PART_BYTES);
  assert(idle.bytes - idle.uploaded_bytes < PART_BYTES); assert.equal(receiver.completed.length, 0);
  const delivery = f.push.delivery.bind(f.push); let reads = 0;
  f.push.delivery = (...args) => { reads++; return delivery(...args); };
  const requests = receiver.requests.length;
  for (let n = 0; n < 4; n++) { f.advance(); assert.equal(await f.service.jsonl.tick(), false); }
  assert.equal(reads, 0); assert.equal(receiver.requests.length, requests); assert.equal(f.jsonl.get(idle.id).attempts, 0);

  f.add('ready-model', 9 * 1024 ** 2, 'another-model'); f.advance();
  await f.service.jsonl.tick();
  const other = f.jsonl.list().files.find(file => file.id !== idle.id);
  assert.equal(other.uploaded_parts, 1); assert.equal(f.jsonl.get(idle.id).uploaded_parts, 1);
  assert(puts(receiver).some(entry => entry.path.endsWith(other.object_key)));

  const prefix = f.jsonl.parts(idle);
  f.push.db.exec('DROP TRIGGER cl_jsonl_size_invalidate; DROP TRIGGER cl_jsonl_size_delete; DROP TABLE cl_jsonl_original_sizes');
  await f.restart();
  assert.deepEqual(f.jsonl.parts(idle),prefix);
  const second = f.add('tail-append');
  assert(f.push.db.prepare('SELECT 1 FROM cl_jsonl_original_sizes WHERE record_id=?').get(second.id));
  f.advance(); await f.service.jsonl.tick();
  const appended = f.jsonl.get(idle.id);
  assert.equal(appended.records, 2); assert.equal(appended.uploaded_parts, 2);
  assert.equal(appended.upload_id, idle.upload_id); assert.equal(appended.object_key, idle.object_key);
  assert.equal(receiver.completed.length, 0); assert.equal(f.push.billing.report().summary.files, 0);
  assert(original(f, first)); assert(original(f, second));
  f.jsonl.seal(idle.id); await f.service.jsonl.tick();
  assert.equal(f.jsonl.get(idle.id).status, 'sent'); assert.equal(f.jsonl.get(other.id).status, 'open');
  assert.equal(receiver.completed.length, 1);
  const lines = receiver.completed[0].body.toString().trimEnd().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(lines.map(row => row.request_id), [first.request_id, second.request_id]);
  assert.equal(puts(receiver).filter(entry => entry.path.endsWith(idle.object_key) && entry.query.get('partNumber') === '1').length, 1);
});

test('open streaming volumes honor retry backoff while other ready models remain eligible', async t => {
  const receiver = await s3Receiver(); t.after(() => receiver.close());
  const f = setup(t, receiver, { automatic: true, streaming: true });
  f.add('backoff-open'); assert(f.jsonl.assignOne()); const file = f.jsonl.list().files[0];
  f.jsonl.db.prepare('UPDATE cl_push_jsonl_files SET next_at=? WHERE id=?').run(f.jsonl.now() + 20000, file.id);
  assert.equal(f.jsonl.claim(), null);
  f.add('not-backed-off', 9 * 1024 ** 2, 'another-model'); assert(f.jsonl.assignOne());
  const ready = f.jsonl.claim(); assert(ready); assert.notEqual(ready.id, file.id);
  f.jsonl.finish(ready, { status: 'failed', errorCode: 'HTTP_REJECTED', httpStatus: 403 });
  assert.equal(f.jsonl.claim(), null); f.advance(20000);
  const resumed = f.jsonl.claim(); assert.equal(resumed.id, file.id); assert.equal(resumed.streaming, true);
  assert.equal(receiver.requests.length, 0);
});

for (const error of [503, 429, 'lost-receipt']) test(`transient ${error} retries only the current part without rebuilding confirmed records`, async t => {
  let fail = true;
  const receiver = await s3Receiver({ beforeRequest: (entry, res) => {
    if (!fail || entry.query.get('partNumber') !== '2') return;
    fail = false;
    if (error !== 'lost-receipt') return reject(res, error);
    res.end = () => { res.destroy(); return res; };
  } }); t.after(() => receiver.close());
  const f = setup(t, receiver); const row = f.add('retry-' + error), cipher = original(f, row);
  const delivery = f.push.delivery.bind(f.push); let reads = 0, getCalls = 0;
  f.push.delivery = (...args) => { reads++; return delivery(...args); };
  const get = f.jsonl.get.bind(f.jsonl); f.jsonl.get = (...args) => { getCalls++; return get(...args); };
  await f.service.jsonl.tick(); const file = f.jsonl.get(f.jsonl.list().files[0].id);
  assert.equal(file.status, 'sent'); assert.equal(file.attempts, 1); assert.equal(reads, 1);
  assert(getCalls < 50, 'file metadata must not be fetched for every serialization chunk: ' + getCalls);
  assert.deepEqual(puts(receiver).map(row => row.query.get('partNumber')), ['1', '2', '2']);
  assert.deepEqual(puts(receiver)[1].body, puts(receiver)[2].body);
  assert.equal(creates(receiver).length, 1); assert.equal(receiver.completed.length, 1);
  assert.equal(file.sha256, crypto.createHash('sha256').update(receiver.completed[0].body).digest('hex'));
  assert.deepEqual(exportBodyBytes(JSON.parse(receiver.completed[0].body), 'request'), Buffer.from(row.request, 'base64'));
  assert.deepEqual(original(f, row), cipher); assert.equal(f.push.billing.report().summary.files, 1);
  await f.service.jsonl.tick(); assert.equal(receiver.completed.length, 1); assert.equal(f.push.billing.report().summary.files, 1);
});

for (const status of [503, 403, 404]) test(`HTTP ${status} has bounded part retries and never authorizes cleanup`, async t => {
  const receiver = await s3Receiver({ beforeRequest: (entry, res) => entry.query.get('partNumber') === '2' ? reject(res, status) : undefined });
  t.after(() => receiver.close()); const f = setup(t, receiver, { maxAttempts: 1 });
  const row = f.add('persistent-' + status), cipher = original(f, row); await f.service.jsonl.tick();
  const file = f.jsonl.get(f.jsonl.list().files[0].id);
  assert.equal(file.status, 'failed'); assert.equal(file.attempts, 1);
  assert.equal(puts(receiver).filter(entry => entry.query.get('partNumber') === '2').length, status === 503 ? 3 : 1);
  assert.equal(receiver.completed.length, 0); assert.equal(f.push.billing.report().summary.files, 0);
  assert.equal(f.push.cleanup.step().deleted, false); assert.deepEqual(original(f, row), cipher);
});

test('one upgrade retry preserves an old partial HTTP 400 upload and never loops on a permanent rejection', async t => {
  let blocked = true;
  const receiver = await s3Receiver({ beforeRequest: (entry,res) =>
    blocked && entry.query.get('partNumber') === '2' ? reject(res,400) : undefined });
  t.after(() => receiver.close());
  const f = setup(t, receiver);
  f.add('old-400');
  await f.service.jsonl.tick();
  const id = f.jsonl.list().files[0].id, before = f.jsonl.get(id);
  assert.equal(before.status, 'failed'); assert.equal(before.uploaded_parts, 1);
  assert.equal(f.jsonl.recoverLegacyFailures(), 0);
  f.push.db.prepare('UPDATE cl_push_jsonl_files SET retry_version=1 WHERE id=?').run(id);
  await f.restart();
  assert.equal(f.jsonl.get(id).status, 'pending');
  assert.equal(f.jsonl.get(id).upload_id, before.upload_id);
  await f.service.jsonl.tick(); await f.restart();
  assert.equal(f.jsonl.get(id).status, 'failed');
  assert.equal(f.push.billing.report().summary.files, 0);
  blocked = false;
  f.jsonl.retry(id); await f.service.jsonl.tick();
  assert.equal(creates(receiver).length, 1);
  assert.equal(puts(receiver).filter(r => r.query.get('partNumber') === '1').length, 1);
  assert.equal(f.push.billing.report().summary.files, 1);
});

for (const mode of ['list','mismatch','denied']) test('unknown Complete receipt with HEAD denied: ' + mode, async t => {
  let lost = false;
  const receiver = await s3Receiver({ beforeRequest: (entry, res) => {
    if (entry.method === 'HEAD' || entry.method === 'GET' && mode === 'denied') return reject(res,403);
    if (entry.method === 'GET' && mode === 'mismatch') {
      const finish = res.end.bind(res);
      res.end = xml => finish(xml.replace(/<ETag>.*?<\/ETag>/, '<ETag>wrong</ETag>'));
    }
    if (!lost && entry.method === 'POST' && entry.query.has('uploadId')) {
      lost = true; res.end = () => res.destroy();
    }
  } });
  t.after(() => receiver.close());
  const f = setup(t,receiver);
  const row = f.add('unknown-' + mode, mode === 'list' ? 9*1024**2 : 200);
  await f.service.jsonl.tick();
  const id = f.jsonl.list().files[0].id, before = f.jsonl.get(id);
  assert.equal(before.status, 'pending');
  assert.equal(f.push.cleanup.step().deleted, false);
  f.advance(); await f.service.jsonl.tick();
  const after = f.jsonl.get(id);
  assert.equal(creates(receiver).length, 1); assert.equal(receiver.completed.length, 1);
  assert.equal(puts(receiver).length, before.uploaded_parts);
  assert.equal(receiver.requests.find(r => r.method === 'GET').query.get('prefix'), before.object_key);
  if (mode === 'list') {
    assert.equal(after.status, 'sent');
    assert.equal(f.push.billing.report().summary.files, 1);
    assert(f.push.cleanup.step().deleted); assert(!f.push.cleanup.step().deleted);
  } else {
    assert.equal(after.error_code, mode === 'mismatch' ? 'S3_RECEIPT_MISMATCH' : 'S3_RECEIPT_UNVERIFIED');
    assert.equal(after.upload_id, before.upload_id);
    assert.equal(f.jsonl.parts(after).length, before.uploaded_parts);
    assert.equal(f.push.billing.report().summary.files, 0);
    assert(!f.push.cleanup.step().deleted); assert(original(f,row));
  }
});

test('provider RequestTimeout retries one part while a digest rejection is terminal and sanitized', async t => {
  let attempt = 0;
  const receiver = await s3Receiver({ beforeRequest: (entry,res) => {
    if (entry.method !== 'PUT') return;
    res.writeHead(400, { 'content-type':'application/xml' });
    res.end('<Error><Code>' + (++attempt === 1 ? 'RequestTimeout' : 'BadDigest') + '</Code><Message>private-body</Message></Error>');
    return false;
  }});
  t.after(() => receiver.close());
  const f = setup(t, receiver); f.add('s3-error', 128);
  await f.service.jsonl.tick();
  const file = f.jsonl.list().files[0];
  assert.equal(attempt,2); assert.equal(file.status,'failed');
  assert.equal(file.error_code,'S3_BAD_DIGEST'); assert.equal(file.http_status,400);
  assert(!JSON.stringify(file).includes('private-body'));
});

test('cancellation during part retry backoff sends no second request and commits no success', async t => {
  let f, cancelScheduled = false;
  const receiver = await s3Receiver({ beforeRequest: (entry, res) => {
    if (entry.query.get('partNumber') !== '2') return;
    cancelScheduled = true; const result = reject(res); setTimeout(() => f.service.jsonl.invalidate(), 50); return result;
  } }); t.after(() => receiver.close());
  f = setup(t, receiver); const row = f.add('cancel-backoff'); await f.service.jsonl.tick();
  assert(cancelScheduled); const file = f.jsonl.get(f.jsonl.list().files[0].id);
  assert.equal(file.status, 'pending'); assert.equal(file.error_code, 'ABORTED'); assert.equal(file.uploaded_parts, 1);
  assert.deepEqual(puts(receiver).map(row => row.query.get('partNumber')), ['1', '2']);
  assert.equal(receiver.completed.length, 0); assert.equal(f.push.billing.report().summary.files, 0); assert(original(f, row));
});

for (const version of [1, 2, 3, 4]) test(`old schema v${version} failed uploads automatically recover the same immutable manifest exactly once`, async t => {
  let fail = true;
  const receiver = await s3Receiver({ beforeRequest: (entry, res) => fail && entry.query.get('partNumber') === '2' ? reject(res) : undefined });
  t.after(() => receiver.close()); const f = setup(t, receiver, { maxAttempts: 1 }); const row = f.add('old-failed-' + version);
  f.push.db.prepare('UPDATE cl_push_jobs SET envelope_version=?').run(version); assert(f.jsonl.assignOne());
  const id = f.jsonl.list().files[0].id, legacyKey = '2026-11-30/' + id + '.jsonl';
  f.jsonl.db.prepare('UPDATE cl_push_jsonl_files SET object_key=? WHERE id=?').run(legacyKey, id);
  await f.service.jsonl.tick(); const failed = f.jsonl.get(id), snapshot = members(f, id), cipher = original(f, row), parts = f.jsonl.parts(failed);
  assert.equal(failed.status, 'failed'); assert.equal(failed.uploaded_parts, 1);
  assert.equal(f.push.cleanup.step().deleted, false); assert.equal(f.push.billing.report().summary.files, 0);
  const policy = f.push.policy(); f.jsonl.db.exec('ALTER TABLE cl_push_jsonl_files DROP COLUMN retry_version');
  await f.restart(); const recovered = f.jsonl.get(id);
  assert.equal(recovered.status, 'pending'); assert.equal(recovered.attempts, 0); assert.equal(recovered.retry_version, 2);
  assert.equal(recovered.upload_id, failed.upload_id); assert.equal(recovered.object_key, legacyKey); assert.equal(recovered.envelope_version, version);
  assert.deepEqual(f.jsonl.parts(recovered), parts); assert.deepEqual(members(f, id), snapshot); assert.deepEqual(original(f, row), cipher);
  assert.deepEqual(f.push.policy(), policy); assert.equal(f.jsonl.recover(), 0); assert.equal(receiver.completed.length, 0);
  assert.deepEqual(f.push.db.prepare('SELECT DISTINCT status,attempts,error_code FROM cl_push_jobs').all(), [{ status: 'buffered', attempts: 0, error_code: '' }]);
  fail = false; await f.service.jsonl.tick(); const done = f.jsonl.get(id);
  assert.equal(done.status, 'sent', JSON.stringify(done)); assert.equal(done.object_key, legacyKey); assert.equal(creates(receiver).length, 1);
  assert.deepEqual(puts(receiver).map(entry => entry.query.get('partNumber')), ['1', '2', '2', '2', '2']);
  assert(puts(receiver).every(entry => entry.query.get('uploadId') === failed.upload_id));
  const received = JSON.parse(receiver.completed[0].body);
  assert.deepEqual(exportBodyBytes(received, 'request'), Buffer.from(row.request, 'base64'));
  assert.equal(done.sha256, crypto.createHash('sha256').update(receiver.completed[0].body).digest('hex'));
  assert.equal(f.push.billing.report().summary.files, 1); assert.equal(f.push.cleanup.step().deleted, true); assert.equal(original(f, row), undefined);
  await f.restart(); await f.service.jsonl.tick(); assert.equal(receiver.completed.length, 1); assert.equal(f.push.billing.report().summary.files, 1);
});

for (const mode of ['upgrade', 'manual']) test(`${mode} retry seals an older failed streaming volume without colliding with or merging its successor`, async t => {
  let fail = true;
  const receiver = await s3Receiver({ beforeRequest: (entry, res) => fail && entry.query.get('partNumber') === '2' ? reject(res) : undefined });
  t.after(() => receiver.close()); const f = setup(t, receiver, { automatic: true, streaming: true, maxAttempts: 1 });
  const first = f.add(mode + '-old-a'); f.advance(1); const second = f.add(mode + '-old-b'); await f.service.jsonl.tick();
  const failed = f.jsonl.get(f.jsonl.list().files[0].id), parts = f.jsonl.parts(failed), snapshot = members(f, failed.id);
  assert.equal(failed.status, 'failed'); assert.equal(failed.sealed_at, 0); assert.equal(failed.records, 2);
  const next = f.add(mode + '-successor', 1000); assert(f.jsonl.assignOne());
  const successor = f.jsonl.get(f.jsonl.list().files.find(file => file.id !== failed.id).id), nextMembers = members(f, successor.id);
  assert.equal(successor.status, 'open'); assert.equal(successor.records, 1);
  if (mode === 'upgrade') {
    f.jsonl.db.prepare("UPDATE cl_push_jsonl_files SET error_code='TIMEOUT',http_status=0 WHERE id=?").run(failed.id);
    f.jsonl.db.exec('ALTER TABLE cl_push_jsonl_files DROP COLUMN retry_version'); await f.restart();
  } else assert.equal(f.jsonl.retry(failed.id).status, 'pending');
  const recovered = f.jsonl.get(failed.id);
  assert.equal(recovered.status, 'pending'); assert(recovered.sealed_at > 0); assert.equal(recovered.upload_id, failed.upload_id);
  assert.deepEqual(members(f, failed.id), snapshot); assert.deepEqual(f.jsonl.parts(recovered), parts);
  assert.equal(f.jsonl.get(successor.id).status, 'open'); assert.deepEqual(members(f, successor.id), nextMembers);
  fail = false; await f.service.jsonl.tick();
  assert.equal(f.jsonl.get(failed.id).status, 'sent'); assert.equal(receiver.completed.length, 1); assert.equal(creates(receiver).length, 1);
  assert.equal(receiver.completed[0].path, '/test-bucket/' + failed.object_key);
  const rows = receiver.completed[0].body.toString().trimEnd().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(rows.map(row => row.request_id), [first.request_id, second.request_id]);
  assert.equal(puts(receiver).filter(entry => entry.query.get('partNumber') === '1').length, 1);
  assert.equal(f.jsonl.get(successor.id).upload_id, ''); assert(original(f, next));
  let deleted = 0;
  for (let index = 0; index < 3 && deleted < 2; index++) deleted += f.push.cleanup.batch().deleted;
  assert.equal(deleted, 2); assert.equal(original(f, first), undefined); assert.equal(original(f, second), undefined); assert(original(f, next));
});

test('a new or already recovered failure cannot renew its retry budget on another restart', async t => {
  const receiver = await s3Receiver({ beforeRequest: (entry, res) => entry.query.get('partNumber') === '2' ? reject(res) : undefined });
  t.after(() => receiver.close()); const f = setup(t, receiver, { maxAttempts: 1 }); const row = f.add('only-once');
  await f.service.jsonl.tick(); const id = f.jsonl.list().files[0].id;
  await f.restart(); assert.equal(f.jsonl.get(id).status, 'failed'); assert.equal(f.jsonl.get(id).attempts, 1);
  f.jsonl.db.exec('ALTER TABLE cl_push_jsonl_files DROP COLUMN retry_version'); await f.restart(); assert.equal(f.jsonl.get(id).status, 'pending');
  await f.service.jsonl.tick(); assert.equal(f.jsonl.get(id).status, 'failed'); assert.equal(f.jsonl.get(id).retry_version, 2);
  await f.restart(); f.advance(); assert.equal(f.jsonl.recoverExpired(), 0); assert.equal(await f.service.jsonl.tick(), false);
  assert.equal(f.jsonl.get(id).status, 'failed'); assert.equal(f.jsonl.get(id).attempts, 1);
  assert.equal(f.push.billing.report().summary.files, 0); assert(original(f, row));
});

test('legacy recovery accepts only the documented transient error and HTTP status families', async t => {
  const receiver = await s3Receiver(); t.after(() => receiver.close()); const f = setup(t, receiver), files = [];
  for (const [code, httpStatus] of [['TIMEOUT', 0], ['NETWORK_FAILED', 0], ['DELIVERY_UNKNOWN', 0], ['UPLOAD_STALLED', 0],
    ['HTTP_REJECTED', 408], ['HTTP_REJECTED', 429], ['HTTP_REJECTED', 500], ['HTTP_REJECTED', 599]]) {
    f.add('recover-' + code + httpStatus, 100, 'model-' + code + httpStatus); assert(f.jsonl.assignOne());
    const file = f.jsonl.list().files.find(file => file.status === 'open'); f.jsonl.seal(file.id);
    f.jsonl.db.prepare("UPDATE cl_push_jsonl_files SET status='failed',error_code=?,http_status=?,retry_version=0 WHERE id=?").run(code, httpStatus, file.id);
    files.push(file);
  }
  assert.equal(f.jsonl.recoverLegacyFailures(), files.length);
  for (const file of files) {
    const resumed = f.jsonl.get(file.id); assert.equal(resumed.status, 'pending'); assert.equal(resumed.retry_version, 2); assert.equal(resumed.object_key, file.object_key);
  }
  assert.equal(receiver.requests.length, 0); assert.equal(f.push.billing.report().summary.files, 0);
});

for (const reason of ['403', '404', 'content', 'checkpoint', 'legacy-upload', 'target', 'source', 'missing', 'excluded', 'disabled', 'destination-disabled', 'sent', 'cancelled']) {
  test(`legacy failure recovery refuses ${reason} without sending or deleting data`, async t => {
    const receiver = await s3Receiver(); t.after(() => receiver.close()); const f = setup(t, receiver);
    const row = f.add('blocked-' + reason, 1000); assert(f.jsonl.assignOne()); const id = f.jsonl.list().files[0].id; f.jsonl.seal(id);
    f.jsonl.db.prepare("UPDATE cl_push_jsonl_files SET status='failed',attempts=5,error_code='TIMEOUT',retry_version=0 WHERE id=?").run(id);
    f.push.db.prepare("UPDATE cl_push_jobs SET status='failed',attempts=5,error_code='TIMEOUT' WHERE jsonl_file_id=?").run(id);
    if (reason === '403' || reason === '404') f.jsonl.db.prepare("UPDATE cl_push_jsonl_files SET error_code='HTTP_REJECTED',http_status=? WHERE id=?").run(Number(reason), id);
    if (reason === 'content') f.jsonl.db.prepare("UPDATE cl_push_jsonl_files SET error_code='JSONL_CONTENT_CHANGED' WHERE id=?").run(id);
    if (reason === 'checkpoint') f.jsonl.db.prepare('UPDATE cl_push_jsonl_files SET uploaded_parts=1 WHERE id=?').run(id);
    if (reason === 'legacy-upload') f.jsonl.db.prepare("UPDATE cl_push_jsonl_files SET upload_id='unverified-old-upload',upload_version=0 WHERE id=?").run(id);
    if (reason === 'target') f.push.configure({ ...f.push.policy(), s3: { ...f.push.policy().s3, bucket: 'other-bucket' } });
    if (reason === 'source') f.push.configure({ ...f.push.policy(), source: 'masked' });
    if (reason === 'missing') f.store.db.prepare('UPDATE cl_records SET original=NULL WHERE id=?').run(row.id);
    if (reason === 'excluded') f.store.configure({ ...f.store.policy(), excludedUserIds: [2] });
    if (reason === 'disabled') f.push.configure({ ...f.push.policy(), enabled: false });
    if (reason === 'destination-disabled') f.push.configure({ ...f.push.policy(), webhook: { ...f.push.policy().webhook, enabled: true, url: receiver.url + '/logs' }, s3: { ...f.push.policy().s3, enabled: false } });
    if (reason === 'sent' || reason === 'cancelled') f.jsonl.db.prepare('UPDATE cl_push_jsonl_files SET status=? WHERE id=?').run(reason, id);
    const snapshot = f.jsonl.get(id), cipher = original(f, row);
    assert.equal(f.jsonl.recoverLegacyFailures(), 0); assert.equal(f.jsonl.get(id).status, snapshot.status); assert.equal(f.jsonl.get(id).attempts, 5);
    assert.equal(f.jsonl.get(id).retry_version, 0); assert.equal(receiver.requests.length, 0);
    assert.equal(f.push.billing.report().summary.files, 0); assert.deepEqual(original(f, row), cipher);
  });
}

test('bounded legacy recovery rotates past invalid older candidates without starving valid later files', async t => {
  const receiver = await s3Receiver(); t.after(() => receiver.close()); const f = setup(t, receiver);
  for (let index = 0; index < 21; index++) {
    f.add('bounded-' + index, 100, 'model-' + index); assert(f.jsonl.assignOne());
    const file = f.jsonl.list().files.find(file => file.status === 'open'); f.jsonl.seal(file.id);
    f.jsonl.db.prepare("UPDATE cl_push_jsonl_files SET status='failed',error_code='TIMEOUT',retry_version=0 WHERE id=?").run(file.id);
  }
  const files = f.jsonl.db.prepare('SELECT id FROM cl_push_jsonl_files ORDER BY id').all();
  for (const file of files.slice(0, 20)) f.jsonl.db.prepare('UPDATE cl_push_jsonl_files SET uploaded_parts=1 WHERE id=?').run(file.id);
  assert.equal(f.jsonl.recoverLegacyFailures(), 0); assert.equal(f.jsonl.recoverLegacyFailures(), 1);
  assert.equal(f.jsonl.get(files[20].id).status, 'pending'); assert.equal(receiver.requests.length, 0);
});

test('shared multipart checkpoint validation rejects inconsistent counters, ordering and short middle parts', () => {
  const part = { number: 1, bytes: PART_BYTES, etag: '"confirmed"', sha256: Buffer.alloc(32).toString('base64') };
  const file = { bytes: PART_BYTES + 100, upload_id: 'original-upload', uploaded_parts: 1, uploaded_bytes: PART_BYTES };
  assert(validCheckpoint(file, [part])); assert(validCheckpoint({ ...file, uploaded_parts: 0, uploaded_bytes: 0, upload_id: '' }, []));
  for (const change of [{ number: 2 }, { bytes: 100 }, { etag: '' }, { sha256: 'invalid' }]) assert.equal(validCheckpoint(file, [{ ...part, ...change }]), false);
  for (const change of [{ uploaded_bytes: 1 }, { uploaded_parts: 2 }, { upload_id: '' }, { bytes: NaN }]) assert.equal(validCheckpoint({ ...file, ...change }, [part]), false);
});

test('cold replay increments grow with the confirmed prefix without 32-bit overflow or changing the 8 MiB part size', () => {
  assert.equal(replayIncrementBytes(0), PART_BYTES); assert.equal(replayIncrementBytes(8 * PART_BYTES), PART_BYTES);
  assert.equal(replayIncrementBytes(9 * PART_BYTES), 2 * PART_BYTES);
  assert.equal(replayIncrementBytes(9999999999), 1024 ** 3);
  for (const bytes of [NaN, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) assert.equal(replayIncrementBytes(bytes), PART_BYTES);
});

test('coalescing bounds cold-prefix amplification for a 10 GB volume without requiring a timer or smaller files', t => {
  const simulate = increment => {
    let confirmed = 0, reread = 0, resumes = 0;
    while (confirmed < 10000000000) {
      const added = Math.min(increment(confirmed), 10000000000 - confirmed);
      reread += confirmed; confirmed += added; resumes++;
    }
    return { resumes, reread };
  };
  const old = simulate(() => PART_BYTES), next = simulate(replayIncrementBytes);
  assert(next.resumes < old.resumes / 10); assert(next.reread < old.reread / 20);
  t.diagnostic('synthetic cold resumes, not a production throughput claim: ' + JSON.stringify({ old, next }));
});

test('an open volume resumes at the exact coalesced threshold and still honors its retry deadline', async t => {
  const receiver = await s3Receiver(); t.after(() => receiver.close());
  const f = setup(t, receiver, { automatic: true, streaming: true }); f.add('coalesced-exact', 1000); assert(f.jsonl.assignOne());
  const id = f.jsonl.list().files[0].id, uploaded = 1100 * PART_BYTES, increment = replayIncrementBytes(uploaded);
  f.jsonl.db.prepare("UPDATE cl_push_jsonl_files SET bytes=?,uploaded_bytes=?,uploaded_parts=1100,upload_id='original-upload',upload_version=1 WHERE id=?")
    .run(uploaded + increment - 1, uploaded, id);
  assert.equal(f.jsonl.claim(), null);
  f.jsonl.db.prepare('UPDATE cl_push_jsonl_files SET bytes=bytes+1,next_at=? WHERE id=?').run(f.jsonl.now() + 10000, id);
  assert.equal(f.jsonl.claim(), null); f.advance(10000);
  const claimed = f.jsonl.claim(); assert.equal(claimed.id, id); assert.equal(claimed.streaming, true);
  assert.equal(claimed.upload_id, 'original-upload'); assert.equal(claimed.bytes - claimed.uploaded_bytes, increment);
  assert.equal(receiver.requests.length, 0);
});

test('coalescing never hides a malformed checkpoint or authorizes sending, billing or cleanup from it', async t => {
  const receiver = await s3Receiver(); t.after(() => receiver.close());
  const f = setup(t, receiver, { automatic: true, streaming: true }); const row = f.add('coalesced-invalid'); assert(f.jsonl.assignOne());
  const id = f.jsonl.list().files[0].id;
  f.jsonl.db.prepare("UPDATE cl_push_jsonl_files SET uploaded_bytes=-1,upload_id='malformed-checkpoint',upload_version=1 WHERE id=?").run(id);
  await f.service.jsonl.tick(); const file = f.jsonl.get(id);
  assert.equal(file.error_code, 'MULTIPART_CHECKPOINT_INVALID'); assert.equal(file.upload_version, 0);
  assert.equal(receiver.requests.length, 0); assert.equal(f.push.billing.report().summary.files, 0);
  assert.equal(f.push.cleanup.step().deleted, false); assert(original(f, row));
});

test('large open prefixes coalesce new work, admit other models, and seal without changing the original checkpoint', async t => {
  const receiver = await s3Receiver(); t.after(() => receiver.close());
  const f = setup(t, receiver, { automatic: true, streaming: true }); f.add('coalesced-metadata', 1000); assert(f.jsonl.assignOne());
  const id = f.jsonl.list().files[0].id, uploaded = 1100 * PART_BYTES;
  f.jsonl.db.prepare("UPDATE cl_push_jsonl_files SET bytes=?,uploaded_bytes=?,uploaded_parts=1100,upload_id='old-upload',upload_version=1 WHERE id=?")
    .run(uploaded + PART_BYTES, uploaded, id);
  const before = f.jsonl.get(id);
  for (let n = 0; n < 5; n++) { f.advance(); assert.equal(f.jsonl.claim(), null); }
  assert.deepEqual(f.jsonl.get(id), before); assert.equal(receiver.requests.length, 0);
  f.add('coalesced-ready-model', 9 * 1024 ** 2, 'another-model'); assert(f.jsonl.assignOne());
  const other = f.jsonl.claim(); assert(other); assert.notEqual(other.id, id);
  f.jsonl.finish(other, { status: 'failed', errorCode: 'HTTP_REJECTED', httpStatus: 403 });
  f.jsonl.seal(id); const sealed = f.jsonl.claim(); assert.equal(sealed.id, id); assert.equal(sealed.streaming, false);
  assert.equal(sealed.upload_id, before.upload_id); assert.equal(sealed.object_key, before.object_key);
  assert.equal(sealed.uploaded_bytes, before.uploaded_bytes); assert.equal(sealed.uploaded_parts, before.uploaded_parts);
});

test('a real coalesced multipart prefix resumes once, verifies every byte and preserves billing and cleanup gates', async t => {
  const receiver = await s3Receiver(); t.after(() => receiver.close());
  const f = setup(t, receiver, { automatic: true, streaming: true, jsonlOptions: { streamingIdleMs: 0 } });
  const rows = [];
  for (let n = 0; n < 8; n++) { rows.push(f.add('coalesced-real-' + n)); assert(f.jsonl.assignOne()); }
  await f.service.jsonl.tick(); const before = f.jsonl.get(f.jsonl.list().files[0].id), parts = f.jsonl.parts(before);
  assert.equal(before.status, 'open'); assert.equal(before.uploaded_parts, 9);
  assert.equal(replayIncrementBytes(before.uploaded_bytes), 2 * PART_BYTES);
  rows.push(f.add('coalesced-real-tail')); assert(f.jsonl.assignOne()); f.advance();
  const delivery = f.push.delivery.bind(f.push); let reads = 0;
  f.push.delivery = (...args) => { reads++; return delivery(...args); };
  const requests = receiver.requests.length; await f.service.jsonl.tick();
  assert.equal(reads, 0); assert.equal(receiver.requests.length, requests);
  assert.deepEqual(f.jsonl.parts(before), parts); assert.equal(f.jsonl.get(before.id).upload_id, before.upload_id);
  assert.equal(f.push.billing.report().summary.files, 0); assert.equal(f.push.cleanup.step().deleted, false);
  f.jsonl.seal(before.id); await f.service.jsonl.tick(); const done = f.jsonl.get(before.id);
  assert.equal(done.status, 'sent'); assert.equal(done.object_key, before.object_key); assert.equal(creates(receiver).length, 1);
  assert.equal(receiver.completed.length, 1); assert.equal(reads, rows.length);
  assert.equal(done.sha256, crypto.createHash('sha256').update(receiver.completed[0].body).digest('hex'));
  assert.deepEqual(receiver.completed[0].body.toString().trimEnd().split('\n').map(line => JSON.parse(line).request_id), rows.map(row => row.request_id));
  for (const part of parts) assert.equal(puts(receiver).filter(entry => Number(entry.query.get('partNumber')) === part.number).length, 1);
  assert.equal(f.push.billing.report().summary.files, 1);
  for (const row of rows) assert(original(f, row));
  let deleted = 0;
  for (let n = 0; n < rows.length && deleted < rows.length; n++) deleted += f.push.cleanup.batch({ maxBytes: 256 * 1024 ** 2 }).deleted;
  assert.equal(deleted, rows.length);
  for (const row of rows) assert.equal(original(f, row), undefined);
  await f.restart(); await f.service.jsonl.tick(); assert.equal(receiver.completed.length, 1); assert.equal(f.push.billing.report().summary.files, 1);
});

test('a caught-up open stream yields its slot to a sealed file without waiting for its idle timeout or cancelling a part', async t => {
  let held, release; const started = new Promise(resolve => { held = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  const receiver = await s3Receiver({ beforeRequest: async entry => {
    if (entry.query.get('partNumber') === '1' && !held.done) { held.done = true; held(); await gate; }
  } }); t.after(() => receiver.close());
  const f = setup(t, receiver, { automatic: true, streaming: true, jsonlOptions: { uploadConcurrency: 1, streamingIdleMs: 30000 } });
  const first = f.add('handoff-open'); f.service.start();
  try {
    await started; const open = f.jsonl.list().files[0];
    const second = f.add('handoff-sealed', 1000, 'another-model'); assert(f.jsonl.assignOne());
    const sealed = f.jsonl.list().files.find(file => file.id !== open.id); f.jsonl.seal(sealed.id);
    assert.equal(f.jsonl.get(open.id).status, 'streaming'); assert.equal(receiver.completed.length, 0);
    release(); const deadline = Date.now() + 10000;
    while (f.jsonl.get(sealed.id).status !== 'sent' && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(f.jsonl.get(sealed.id).status, 'sent'); assert.equal(f.jsonl.get(open.id).status, 'open');
    assert.equal(f.jsonl.get(open.id).uploaded_parts, 1); assert.equal(f.jsonl.get(open.id).attempts, 0);
    assert.equal(receiver.completed.length, 1); assert.equal(JSON.parse(receiver.completed[0].body).request_id, second.request_id);
    assert(original(f, first)); assert.equal(puts(receiver).filter(entry => entry.path.endsWith(open.object_key)).length, 1);
    assert.equal(f.push.policy().s3.jsonl.maxFileBytes, 10000000000); assert.equal(f.push.policy().s3.jsonl.flushMinutes, 0);
  } finally { release(); await f.service.stop(); }
});

test('managed streaming retains bounded hot state across a gap longer than the old idle timeout and never rereads its confirmed prefix', async t => {
  const receiver = await s3Receiver(); t.after(() => receiver.close());
  const f = setup(t, receiver, { automatic: true, streaming: true });
  f.service.canCleanup = () => false;
  const until = async predicate => {
    const deadline = Date.now() + 15000;
    while (!predicate() && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
    assert(predicate(), JSON.stringify(f.jsonl.list()));
  };
  const reads = new Map(), delivery = f.push.delivery.bind(f.push);
  f.push.delivery = (job, ...args) => { reads.set(job.record_id, (reads.get(job.record_id) || 0) + 1); return delivery(job, ...args); };
  const first = f.add('warm-gap-first'); f.service.start();
  try {
    await until(() => f.jsonl.list().files[0]?.uploaded_parts === 1);
    const file = f.jsonl.get(f.jsonl.list().files[0].id), parts = f.jsonl.parts(file);
    await new Promise(resolve => setTimeout(resolve, 5500));
    assert.equal(f.jsonl.get(file.id).status, 'streaming');
    assert.equal(f.push.db.inTransaction, false);
    assert.equal(f.push.cleanup.step().deleted, false); assert.equal(f.push.billing.report().summary.files, 0);
    const second = f.add('warm-gap-second');
    await until(() => f.jsonl.get(file.id).uploaded_parts === 2);
    assert.equal(f.jsonl.get(file.id).upload_id, file.upload_id);
    assert.deepEqual(f.jsonl.parts(file)[0], parts[0]);
    assert.equal(reads.get(first.id), 1); assert.equal(reads.get(second.id), 1);
    f.jsonl.seal(file.id); await until(() => f.jsonl.get(file.id).status === 'sent');
    await f.service.stop();
    const done = f.jsonl.get(file.id), body = receiver.completed[0].body;
    assert.equal(receiver.completed.length, 1); assert.equal(creates(receiver).length, 1);
    assert.equal(done.bytes, body.length); assert.equal(done.sha256, crypto.createHash('sha256').update(body).digest('hex'));
    const lines = body.toString().trimEnd().split('\n').map(line => JSON.parse(line));
    assert.deepEqual(lines.map(line => line.request_id), [first.request_id, second.request_id]);
    for (const [index, row] of [first, second].entries()) {
      assert.deepEqual(exportBodyBytes(lines[index], 'request'), Buffer.from(row.request, 'base64'));
      assert.deepEqual(exportBodyBytes(lines[index], 'response'), Buffer.from(row.response, 'base64'));
      assert.equal(reads.get(row.id), 1); assert(original(f, row));
    }
    assert.equal(puts(receiver).filter(entry => entry.query.get('partNumber') === '1').length, 1);
    assert.equal(f.push.billing.report().summary.files, 1);
    let deleted = 0;
    for (let n = 0; n < 2; n++) deleted += f.push.cleanup.batch({ maxMs: 1000 }).deleted;
    assert.equal(deleted, 2);
    await f.restart(); await f.service.jsonl.tick();
    assert.equal(receiver.completed.length, 1); assert.equal(f.push.billing.report().summary.files, 1);
  } finally { await f.service.stop(); }
});

test('a warm caught-up stream releases a full slot to another eligible open model without prematurely completing either file', async t => {
  const receiver = await s3Receiver(); t.after(() => receiver.close());
  const f = setup(t, receiver, { automatic: true, streaming: true, jsonlOptions: { uploadConcurrency: 1 } });
  f.service.canCleanup = () => false;
  const until = async predicate => {
    const deadline = Date.now() + 10000;
    while (!predicate() && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
    assert(predicate(), JSON.stringify(f.jsonl.list()));
  };
  const first = f.add('warm-other-first'); f.service.start();
  try {
    await until(() => f.jsonl.list().files[0]?.uploaded_parts === 1);
    const file = f.jsonl.get(f.jsonl.list().files[0].id), before = f.jsonl.parts(file);
    const second = f.add('warm-other-second', 9 * 1024 ** 2, 'another-model');
    await until(() => f.jsonl.list().files.some(row => row.id !== file.id && row.uploaded_parts === 1));
    const other = f.jsonl.list().files.find(row => row.id !== file.id);
    assert.equal(f.jsonl.get(file.id).status, 'open'); assert.equal(other.status, 'streaming');
    assert.equal(f.jsonl.get(file.id).upload_id, file.upload_id); assert.deepEqual(f.jsonl.parts(file), before);
    assert.equal(f.service.jsonl.activeUploads.size, 1);
    assert.equal(receiver.completed.length, 0); assert.equal(f.push.billing.report().summary.files, 0);
    assert.equal(f.push.cleanup.step().deleted, false); assert(original(f, first)); assert(original(f, second));
  } finally { await f.service.stop(); }
});

test('slow prefix work does not consume the streaming tail idle window', async t => {
  const receiver = await s3Receiver(); t.after(() => receiver.close());
  const f = setup(t, receiver, { automatic: true, streaming: true, jsonlOptions: { streamingIdleMs: 1000 } });
  const envelopes = f.jsonl.envelopes.bind(f.jsonl);
  f.jsonl.envelopes = async function* (...args) {
    await new Promise(resolve => setTimeout(resolve, 1200)); yield* envelopes(...args);
  };
  const first = f.add('slow-prefix-tail'); await f.service.jsonl.tick({ wait: false });
  const file = f.jsonl.list().files[0], task = f.service.jsonl.activeUploads.get(file.id).promise;
  try {
    const deadline = Date.now() + 10000;
    while (f.jsonl.get(file.id).uploaded_parts < 1 && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(f.jsonl.get(file.id).uploaded_parts, 1);
    await new Promise(resolve => setTimeout(resolve, 200)); assert.equal(f.jsonl.get(file.id).status, 'streaming');
    const second = f.add('slow-prefix-append', 1000); assert(f.jsonl.assignOne()); f.jsonl.seal(file.id);
    await task;
    assert.equal(f.jsonl.get(file.id).status, 'sent'); assert.equal(creates(receiver).length, 1);
    const lines = receiver.completed[0].body.toString().trimEnd().split('\n').map(line => JSON.parse(line));
    assert.deepEqual(lines.map(line => line.request_id), [first.request_id, second.request_id]);
    assert.equal(f.jsonl.get(file.id).sha256, crypto.createHash('sha256').update(receiver.completed[0].body).digest('hex'));
  } finally { await f.service.stop(); await task; }
});

test('ready-file inspection is read-only and shares sealed priority, retry and cold-prefix admission with claiming', async t => {
  const receiver = await s3Receiver(); t.after(() => receiver.close());
  const f = setup(t, receiver, { automatic: true, streaming: true });
  f.add('ready-inspect-large', 1000); assert(f.jsonl.assignOne());
  const first = f.jsonl.list().files[0], uploaded = 100 * PART_BYTES;
  f.jsonl.db.prepare("UPDATE cl_push_jsonl_files SET upload_id='fictional-checkpoint',upload_version=1,uploaded_parts=100,uploaded_bytes=?,bytes=? WHERE id=?")
    .run(uploaded, uploaded + PART_BYTES, first.id);
  const before = f.jsonl.get(first.id); assert.equal(f.jsonl.readyFile(), null); assert.deepEqual(f.jsonl.get(first.id), before);
  f.add('ready-inspect-small', 9 * 1024 ** 2, 'another-model'); assert(f.jsonl.assignOne());
  const second = f.jsonl.list().files.find(file => file.id !== first.id);
  f.jsonl.db.prepare('UPDATE cl_push_jsonl_files SET next_at=? WHERE id=?').run(f.jsonl.now() + 1000, second.id);
  assert.equal(f.jsonl.readyFile(), null);
  f.advance(1001); const ready = f.jsonl.readyFile(); assert.equal(ready.id, second.id); assert.equal(ready.status, 'open');
  assert.deepEqual(f.jsonl.get(second.id), ready); assert.equal(f.push.db.inTransaction, false);
  f.jsonl.seal(first.id); assert.equal(f.jsonl.readyFile().id, first.id);
  const snapshot = f.jsonl.get(first.id), claimed = f.jsonl.claim();
  assert.equal(claimed.id, first.id); assert.equal(claimed.streaming, false);
  assert.equal(claimed.upload_id, snapshot.upload_id); assert.equal(claimed.uploaded_bytes, snapshot.uploaded_bytes);
  f.jsonl.finish(claimed, { status: 'failed', errorCode: 'ABORTED', retryable: true });
  assert.equal(receiver.requests.length, 0);
});

function gate() {
  let release;
  const wait = new Promise(resolve => { release = resolve; });
  return { wait, release };
}

async function until(check) {
  const deadline = Date.now() + 10000;
  while (!check() && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
  assert(check(), 'expected upload phase was not reached');
}

test('a cold replay admits fresh work but defers another confirmed prefix until the last saved part is verified', async t => {
  const replay = gate(), network = gate();
  let heldKey, atNetwork = false, atReplay = false;
  const receiver = await s3Receiver({ beforeRequest: async entry => {
    if (heldKey && entry.path.endsWith(heldKey) && entry.query.get('partNumber') === '3') {
      atNetwork = true; await network.wait;
    }
  } }); t.after(() => receiver.close());
  const f = setup(t, receiver, { automatic: true, streaming: true, startAt: Date.UTC(2026, 11, 7, 4), jsonlOptions: { streamingIdleMs: 0 } });
  for (const seed of ['cold-first', 'cold-second']) { f.add(seed); assert(f.jsonl.assignOne()); }
  await f.service.jsonl.tick();
  const main = f.jsonl.get(f.jsonl.list().files[0].id);
  assert.equal(main.uploaded_parts, 2);
  const other = f.add('cold-open', 9 * 1024 ** 2, 'other');
  await f.service.jsonl.tick();
  const next = f.jsonl.get(f.jsonl.list().files.find(file => file.model === 'other').id);
  assert.equal(next.uploaded_parts, 1);
  f.add('cold-append', 9 * 1024 ** 2, 'other'); assert(f.jsonl.assignOne());
  f.advance(); f.jsonl.seal(main.id);
  await f.restart();
  heldKey = main.object_key;
  const envelopes = f.jsonl.envelopes.bind(f.jsonl);
  f.jsonl.envelopes = async function* (file, ...args) {
    let records = 0;
    for await (const envelope of envelopes(file, ...args)) {
      if (file.id === main.id && ++records === 2) { atReplay = true; await replay.wait; }
      yield envelope;
    }
  };
  const reads = new Map(), delivery = f.push.delivery.bind(f.push);
  f.push.delivery = (job, ...args) => { reads.set(job.record_id, (reads.get(job.record_id) || 0) + 1); return delivery(job, ...args); };
  try {
    const worker = f.service.jsonl;
    assert(await worker.tick({ wait: false })); await until(() => atReplay);
    const mainTask = worker.activeUploads.get(main.id).promise;
    const before = f.jsonl.get(next.id);
    assert.equal(before.status, 'open');
    assert.equal(await worker.tick({ wait: false }), false, 'a second cold reader must stay queued');
    assert.deepEqual(f.jsonl.get(next.id), before);
    assert.deepEqual(worker.replayStatus(), { fileId: main.id, verifiedParts: 1, totalParts: 2 });
    f.jsonl.seal(next.id);
    f.advance(); f.add('cold-fresh', 1000, 'fresh'); assert(f.jsonl.assignOne());
    const fresh = f.jsonl.list().files.find(file => file.model === 'fresh'); f.jsonl.seal(fresh.id);
    const pending = f.jsonl.get(next.id);
    await worker.tick();
    assert.equal(f.jsonl.get(fresh.id).status, 'sent', 'a deferred sealed replay must not hide fresh work');
    assert.deepEqual(f.jsonl.get(next.id), pending); assert.equal(reads.get(other.id) || 0, 0);
    assert.equal(f.push.billing.report().summary.files, 1); assert(original(f, other));
    replay.release(); await until(() => atNetwork);
    assert.equal(worker.replayStatus(), null);
    await worker.tick();
    assert.equal(f.jsonl.get(next.id).status, 'sent'); assert.equal(f.jsonl.get(main.id).status, 'running');
    network.release(); await mainTask;
    for (const file of [main, next]) {
      const done = f.jsonl.get(file.id), received = receiver.completed.find(entry => entry.path.endsWith(file.object_key));
      assert.equal(done.status, 'sent'); assert.equal(received.body.length, done.bytes);
      assert.equal(done.sha256, crypto.createHash('sha256').update(received.body).digest('hex'));
      const requests = puts(receiver).filter(entry => entry.path.endsWith(file.object_key));
      assert(requests.every(entry => entry.query.get('uploadId') === file.upload_id));
      assert.equal(new Set(requests.map(entry => entry.query.get('partNumber'))).size, requests.length);
    }
    assert.equal(f.push.billing.report().summary.files, 3); assert.equal(creates(receiver).length, 3);
  } finally { replay.release(); network.release(); await f.service.stop(); }
});

test('a warm stream keeps its verified prefix when a sealed file can take the spare upload slot', async t => {
  const part = gate(); let atPart = false;
  const receiver = await s3Receiver({ beforeRequest: async entry => {
    if (!atPart && entry.query.get('partNumber') === '1') { atPart = true; await part.wait; }
  } }); t.after(() => receiver.close());
  const f = setup(t, receiver, { automatic: true, streaming: true, jsonlOptions: { streamingIdleMs: 30000 } });
  const first = f.add('warm-spare'), worker = f.service.jsonl;
  assert(f.jsonl.assignOne());
  const delivery = f.push.delivery.bind(f.push); let firstReads = 0, atTail = false;
  f.push.delivery = (job, ...args) => { if (job.record_id === first.id) firstReads++; return delivery(job, ...args); };
  const envelopes = f.jsonl.envelopes.bind(f.jsonl);
  f.jsonl.envelopes = (file, guard, checkpoint, local, options) => envelopes(file, guard, checkpoint, local, {
    ...options,
    waitForMembers: options.waitForMembers && (() => { atTail = true; return options.waitForMembers(); })
  });
  try {
    assert(await worker.tick({ wait: false })); await until(() => atPart);
    const open = f.jsonl.get(f.jsonl.list().files[0].id), task = worker.activeUploads.get(open.id).promise;
    f.add('spare-sealed', 1000, 'sealed'); assert(f.jsonl.assignOne());
    const sealed = f.jsonl.list().files.find(file => file.model === 'sealed'); f.jsonl.seal(sealed.id);
    part.release(); await until(() => atTail);
    await worker.tick(); assert.equal(f.jsonl.get(sealed.id).status, 'sent');
    assert.equal(f.jsonl.get(open.id).status, 'streaming', 'the first stream can keep its live cursor');
    const tail = f.add('warm-spare-tail', 1000); assert(f.jsonl.assignOne()); f.jsonl.seal(open.id);
    await task;
    assert.equal(f.jsonl.get(open.id).status, 'sent'); assert.equal(firstReads, 1);
    const body = receiver.completed.find(entry => entry.path.endsWith(open.object_key)).body;
    assert.deepEqual(body.toString().trimEnd().split('\n').map(line => JSON.parse(line).request_id), [first.request_id, tail.request_id]);
    assert.equal(f.push.billing.report().summary.files, 2);
  } finally { part.release(); await f.service.stop(); }
});

test('hot I/O settings resume a paused warm stream with its original lease, multipart receipts and billing proof', async t => {
  const receiver = await s3Receiver(); t.after(() => receiver.close());
  const idleMs = 750;
  const f = setup(t, receiver, { automatic: true, streaming: true, jsonlOptions: { streamingIdleMs: idleMs } });
  const workerArchive = new ConversationLogStore(f.directory).openReader(), workerStore = new ConversationPushStore(workerArchive);
  let probeAt = 0, idle = 0, io = 0;
  const pressure = new ConversationPushPressure({ platform: 'linux', now: () => probeAt, readSettings: () => workerStore.ioPressureRules(), readFile: path => {
    if (path === '/proc/stat') return `cpu 0 0 0 ${idle} ${io} 0 0 0\n`;
    if (path === '/proc/meminfo') return 'MemTotal: 16777216 kB\nMemAvailable: 12582912 kB\n';
    throw new Error('ENOENT');
  } });
  const sample = wait => { probeAt += 1000; idle += 100 - wait; io += wait; return pressure.status(); };
  const worker = f.service.jsonl;
  assert(pressure.canWork()); worker.canWork = () => pressure.canWork(); worker.readDelay = () => pressure.readDelay();
  const first = f.add('pressure-tail'); assert(f.jsonl.assignOne());
  const id = f.jsonl.list().files[0].id, delivery = f.push.delivery.bind(f.push);
  let firstReads = 0, atTail = false;
  f.push.delivery = (job, ...args) => { if (job.record_id === first.id) firstReads++; return delivery(job, ...args); };
  const envelopes = f.jsonl.envelopes.bind(f.jsonl);
  f.jsonl.envelopes = (file, guard, checkpoint, local, options) => envelopes(file, guard, checkpoint, local, {
    ...options,
    waitForMembers: () => {
      atTail = true;
      return options.waitForMembers();
    }
  });
  try {
    assert(await worker.tick({ wait: false })); const task = worker.activeUploads.get(id).promise;
    await until(() => atTail);
    assert.equal(sample(15), ''); assert.equal(pressure.snapshot().mode, 'throttled');
    assert.equal(sample(15), 'io_pressure');
    await until(() => f.jsonl.get(id).pause_reason === 'archive_busy');
    const snapshot = f.jsonl.get(id), parts = f.jsonl.parts(snapshot);
    assert.equal(pressure.status(), 'io_pressure'); assert.equal(snapshot.uploaded_parts, 1);
    await new Promise(resolve => setTimeout(resolve, idleMs + 100));
    assert.equal(f.push.billing.report().summary.files, 0); assert.equal(f.push.cleanup.step().deleted, false);
    const originalPolicy = f.push.policy(), cursor = () => f.push.db.prepare('SELECT * FROM cl_push_cursor').get();
    const beforeCursor = cursor(), rules = f.push.ioPressureRules();
    const saved = await f.service.configureIoPressure({ ...rules, resumePercent: 12 });
    assert.equal(saved.version, rules.version + 1); assert.equal(pressure.snapshot().version, rules.version);
    assert.deepEqual(f.push.policy(), originalPolicy); assert.deepEqual(cursor(), beforeCursor);
    assert.equal(sample(12), 'io_pressure'); assert.equal(pressure.snapshot().version, saved.version);
    assert.equal(sample(11), 'io_pressure'); assert.equal(sample(11), '');
    await until(() => !f.jsonl.get(id).pause_reason);
    const resumed = f.jsonl.get(id);
    assert.equal(resumed.status, 'streaming'); assert.equal(resumed.lease_token, snapshot.lease_token);
    assert.equal(resumed.upload_id, snapshot.upload_id); assert.deepEqual(f.jsonl.parts(resumed), parts);
    const tail = f.add('pressure-tail-append', 1000); assert(f.jsonl.assignOne()); f.jsonl.seal(id);
    await task;
    assert.equal(f.jsonl.get(id).status, 'sent'); assert.equal(firstReads, 1);
    const body = receiver.completed[0].body;
    assert.deepEqual(body.toString().trimEnd().split('\n').map(line => JSON.parse(line).request_id), [first.request_id, tail.request_id]);
    assert.equal(f.jsonl.get(id).sha256, crypto.createHash('sha256').update(body).digest('hex'));
    assert.equal(f.push.billing.report().summary.files, 1); assert.equal(creates(receiver).length, 1);
    assert(puts(receiver).every(entry => entry.query.get('uploadId') === snapshot.upload_id));
    assert.equal(f.push.cleanup.step().deleted, true); assert.equal(f.push.cleanup.step().deleted, true);
    assert.equal(original(f, first), undefined); assert.equal(original(f, tail), undefined);
  } finally { await f.service.stop(); workerArchive.close(); }
});

test('sealed uploads obtain a read slot for each payload and SQLite retry within the same multipart session', async t => {
  const receiver = await s3Receiver(); t.after(() => receiver.close());
  const f = setup(t, receiver, { automatic: true });
  for (let index = 0; index < 3; index++) { f.add('paced-' + index, 1000); assert(f.jsonl.assignOne()); }
  const file = f.jsonl.list().files[0]; f.jsonl.seal(file.id);
  const worker = f.service.jsonl, delivery = f.push.delivery.bind(f.push);
  let attempts = 0, permits = 0, waitingFor = -1;
  worker.readDelay = () => {
    if (permits > 0) { permits--; return 0; }
    waitingFor = attempts; return 10;
  };
  f.push.delivery = (...args) => {
    if (++attempts === 1) throw Object.assign(new Error('busy'), { code: 'SQLITE_BUSY' });
    return delivery(...args);
  };
  try {
    assert(await worker.tick({ wait: false })); const task = worker.activeUploads.get(file.id).promise;
    for (let n = 0; n < 4; n++) {
      await until(() => waitingFor === n);
      assert.equal(attempts, n); assert.equal(f.push.billing.report().summary.files, 0);
      permits++;
    }
    await task; assert.equal(attempts, 4); assert.equal(creates(receiver).length, 1);
    assert.equal(f.jsonl.get(file.id).status, 'sent'); assert.equal(f.push.billing.report().summary.files, 1);
  } finally { await f.service.stop(); }
});

test('adaptive collection preserves every body across two occupied uploads, pause, restart and final completion', async t => {
  let release;
  const gate = new Promise(resolve => { release = resolve; }), held = new Set();
  const receiver = await s3Receiver({ beforeRequest: async entry => {
    if (entry.query.get('partNumber') === '1' && !held.has(entry.path)) { held.add(entry.path); await gate; }
  } }); t.after(() => receiver.close());
  const f = setup(t, receiver, { automatic: true, streaming: true, jsonlOptions: { streamingIdleMs: 0 } });
  const until = async predicate => {
    const deadline = Date.now() + 15000;
    while (!predicate() && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
    assert(predicate(), JSON.stringify(f.jsonl.list()));
  };
  const buffered = () => f.push.db.prepare("SELECT COUNT(*) n FROM cl_push_jobs WHERE status='buffered'").get().n;
  let allowed = true;
  const canWork = f.service.jsonl.canWork;
  f.service.jsonl.canWork = () => allowed && canWork();
  f.service.canCleanup = () => false;
  const policy = f.push.policy(), rows = [f.add('complete-first-a'), f.add('complete-first-b', 9 * 1024 ** 2, 'another-model')];
  f.service.start();
  try {
    await until(() => held.size === 2);
    allowed = false; await f.service.jsonl.collecting;
    for (let n = 0; n < 44; n++) rows.push(f.add('complete-tail-' + n, 128 * 1024 + n * 37, n % 2 ? 'another-model' : 'Opus5'));
    for (let n = 0; n < 20; n++) f.service.wake();
    assert.equal(await f.service.jsonl.collect(), false); assert.equal(buffered(), 2);
    const ciphers = new Map(rows.map(row => [row.id, original(f, row)]));
    allowed = true; f.service.wake();
    await until(() => buffered() === rows.length); await f.service.jsonl.collecting;
    assert.equal(f.service.jsonl.activeUploads.size, 2);
    const files = f.jsonl.list().files;
    assert.equal(files.length, 2); assert(files.every(file => file.records === 23 && file.status === 'streaming'));
    const manifest = f.push.db.prepare(`SELECT m.file_id,m.ordinal,j.record_id FROM cl_push_jsonl_members m
      JOIN cl_push_jobs j ON j.id=m.job_id ORDER BY m.file_id,m.ordinal`).all();
    assert.equal(manifest.length, rows.length);
    assert.deepEqual(manifest.map(member => member.record_id).sort(), rows.map(row => row.id).sort());
    for (const file of files) assert.deepEqual(manifest.filter(member => member.file_id === file.id).map(member => member.ordinal),
      Array.from({ length: 23 }, (_, n) => n));
    assert.equal(receiver.completed.length, 0); assert.equal(f.push.billing.report().summary.files, 0);
    assert.equal(f.push.cleanup.step().deleted, false);
    release(); await until(() => files.every(file => f.jsonl.get(file.id).status === 'open'));
    const snapshots = files.map(file => ({ file: f.jsonl.get(file.id), parts: f.jsonl.parts(file), members: members(f, file.id) }));
    assert(snapshots.every(snapshot => snapshot.file.uploaded_parts === 1 && snapshot.file.sealed_at === 0));
    await f.restart();
    assert.deepEqual(f.push.policy(), policy);
    for (const snapshot of snapshots) {
      const restored = f.jsonl.get(snapshot.file.id);
      for (const key of ['id', 'object_key', 'upload_id', 'bytes', 'records', 'uploaded_bytes', 'uploaded_parts']) {
        assert.equal(restored[key], snapshot.file[key], key);
      }
      assert.deepEqual(f.jsonl.parts(restored), snapshot.parts); assert.deepEqual(members(f, restored.id), snapshot.members);
      assert.equal(f.jsonl.seal(restored.id), 1);
    }
    f.service.canCleanup = () => false; f.service.start();
    await until(() => files.every(file => f.jsonl.get(file.id).status === 'sent'));
    await f.service.stop();
    assert.equal(receiver.completed.length, 2); assert.equal(creates(receiver).length, 2);
    const byId = new Map(rows.map(row => [row.id, row])), seen = new Set();
    for (const snapshot of snapshots) {
      const file = f.jsonl.get(snapshot.file.id), received = receiver.completed.find(entry => entry.path.endsWith(file.object_key));
      assert(received); assert.equal(received.body.at(-1), 10);
      const lines = received.body.toString().trimEnd().split('\n').map(line => JSON.parse(line));
      const expected = manifest.filter(member => member.file_id === file.id).map(member => byId.get(member.record_id));
      assert.equal(lines.length, file.records); assert.equal(received.body.length, file.bytes);
      assert.equal(file.sha256, crypto.createHash('sha256').update(received.body).digest('hex'));
      assert.deepEqual(lines.map(line => line.request_id), expected.map(row => row.request_id));
      for (const [index, line] of lines.entries()) {
        const row = expected[index]; assert.equal(seen.has(line.request_id), false); seen.add(line.request_id);
        assert.deepEqual(exportBodyBytes(line, 'request'), Buffer.from(row.request, 'base64'));
        assert.deepEqual(exportBodyBytes(line, 'response'), Buffer.from(row.response, 'base64'));
        assert.deepEqual(original(f, row), ciphers.get(row.id));
      }
      const requests = puts(receiver).filter(entry => entry.path === received.path);
      assert.deepEqual(requests.map(entry => entry.query.get('partNumber')), ['1', '2']);
      assert(requests.every(entry => entry.query.get('uploadId') === snapshot.file.upload_id));
    }
    assert.equal(seen.size, rows.length); assert.equal(f.push.billing.report().summary.files, 2);
    assert.equal(f.push.list({ status: 'sent' }).total, rows.length);
    let deleted = 0;
    for (let n = 0; n < rows.length && deleted < rows.length; n++) deleted += f.push.cleanup.batch().deleted;
    assert.equal(deleted, rows.length);
    for (const row of rows) assert.equal(original(f, row), undefined);
    await f.restart(); await f.service.jsonl.tick();
    assert.equal(receiver.completed.length, 2); assert.equal(f.push.billing.report().summary.files, 2);
    assert.equal(f.push.cleanup.status().deleted, rows.length);
    assert.equal(f.push.policy().s3.jsonl.maxFileBytes, 10000000000); assert.equal(f.push.policy().s3.jsonl.flushMinutes, 0);
  } finally { release(); await f.service.stop(); }
});
