'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { fixture, event, exportBodyBytes } = require('./conversation-logs-fixture');
const { s3Receiver } = require('./conversation-s3-fixture');
const { ConversationLogStore } = require('../src/conversation-log-store');
const { ConversationPushStore } = require('../src/conversation-push-store');
const { ConversationPushService } = require('../src/services/conversation-push-service');
const { PART_BYTES, validCheckpoint } = require('../src/services/conversation-jsonl-checkpoint');

function setup(t, receiver, { automatic = false, streaming = false, maxAttempts = 5 } = {}) {
  let now = Date.now();
  const f = fixture({ now: () => now });
  f.store.configure({ ...f.store.policy(), mode: 'original', retention: 0 });
  const open = () => {
    f.push = new ConversationPushStore(f.store, { now: () => now }).initialize();
    f.service = new ConversationPushService(f.push); f.jsonl = f.service.jsonl.store;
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
  const first = f.add('idle-tail'); await f.service.jsonl.tick();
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

  const second = f.add('tail-append'); f.advance(); await f.service.jsonl.tick();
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
  assert.equal(file.status, 'sent'); assert.equal(file.attempts, 1); assert.equal(reads, 2);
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
  assert.equal(recovered.status, 'pending'); assert.equal(recovered.attempts, 0); assert.equal(recovered.retry_version, 1);
  assert.equal(recovered.upload_id, failed.upload_id); assert.equal(recovered.object_key, legacyKey); assert.equal(recovered.envelope_version, version);
  assert.deepEqual(f.jsonl.parts(recovered), parts); assert.deepEqual(members(f, id), snapshot); assert.deepEqual(original(f, row), cipher);
  assert.deepEqual(f.push.policy(), policy); assert.equal(f.jsonl.recover(), 0); assert.equal(receiver.completed.length, 0);
  assert.deepEqual(f.push.db.prepare('SELECT DISTINCT status,attempts,error_code FROM cl_push_jobs').all(), [{ status: 'buffered', attempts: 0, error_code: '' }]);
  fail = false; await f.service.jsonl.tick(); const done = f.jsonl.get(id);
  assert.equal(done.status, 'sent'); assert.equal(done.object_key, legacyKey); assert.equal(creates(receiver).length, 1);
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
  await f.service.jsonl.tick(); assert.equal(f.jsonl.get(id).status, 'failed'); assert.equal(f.jsonl.get(id).retry_version, 1);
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
    const resumed = f.jsonl.get(file.id); assert.equal(resumed.status, 'pending'); assert.equal(resumed.retry_version, 1); assert.equal(resumed.object_key, file.object_key);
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
