'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { fixture, event } = require('./conversation-logs-fixture');
const { bodyDigest } = require('../src/conversation-log-store');
const { ConversationPushStore } = require('../src/conversation-push-store');
const { ConversationJsonlStore } = require('../src/conversation-jsonl-store');
const { deliveryBody } = require('../src/services/conversation-envelope');
const { jsonlBytes, originalV4JsonlBytes, originalLineBytes } = require('../src/services/conversation-jsonl-format');

function setup(t) {
  const f = fixture(); t.after(() => f.close());
  f.store.configure({ ...f.store.policy(), mode: 'original', retention: 0 });
  f.push = new ConversationPushStore(f.store).initialize();
  const policy = f.push.policy();
  f.push.configure({ ...policy, enabled: true, source: 'original', captureScope: 'all', s3: { ...policy.s3, enabled: true,
    endpoint: 'https://storage.example', bucket: 'fictional-planning', accessKeyId: 'fictional-id', secretAccessKey: 'fictional-secret' } });
  f.jsonl = new ConversationJsonlStore(f.push).initialize();
  f.enqueue = row => {
    assert(f.store.ingest({ ...row, policy_version: f.store.policy().version }).accepted);
    const input = { filter: {}, destinations: ['s3'] }, preview = f.push.preview(input);
    f.push.enqueue({ ...input, previewToken: preview.previewToken, batchId: crypto.randomUUID() });
    return f.push.db.prepare('SELECT * FROM cl_push_jobs WHERE record_id=?').get(row.id);
  };
  return f;
}

test('v4 original sizes match the UTF-8 wire serializer across escapes and chunk boundaries', () => {
  const meta = { protocol:'SSE', encoding:'identity', request_id:'0'.repeat(32) };
  const text = String.fromCharCode(...Array.from({length:128}, (_,i) => i)) + '\ufeff\u2028\u2029\u4e2d\ud83c\udf10';
  for (const [request,response] of [['',''], [text,text], ['x'.repeat(16383) + '\ud83c\udf10',text.repeat(135)],
    ['x'.repeat(65535) + '\u4e2d' + text, text.repeat(900)]]) {
    const raw = {request:Buffer.from(request),response:Buffer.from(response),frames:[]};
    const body = {request_id:meta.request_id, request, response};
    assert.equal(originalV4JsonlBytes(meta,raw), Buffer.byteLength(JSON.stringify(body)+'\n'));
    assert.equal(originalV4JsonlBytes(meta,raw), jsonlBytes(body));
    const timed = {request_id:meta.request_id, request_time:'2026-12-16T23:59:59.999Z',request,response};
    assert.equal(originalLineBytes(originalV4JsonlBytes(meta,raw),5),jsonlBytes(timed));
  }
  const raw = {request:Buffer.alloc(0), response:Buffer.alloc(0), frames:[]};
  for (const change of [{encoding:'gzip'}, {protocol:'WebSocket'}, {request_id:'bad'}]) {
    assert.equal(originalV4JsonlBytes({...meta,...change},raw),0);
  }
  for (const change of [{response:Buffer.from([0xff])}, {frames:[{}]}, {request:Buffer.alloc(16*1024**2+1)}]) {
    assert.equal(originalV4JsonlBytes(meta,{...raw,...change}),0);
  }
});

for (const version of [4,5]) for (const indexed of [true,false]) test(`large v${version} original with indexed size ${indexed} preserves admission, metadata and replay bytes`, async t => {
  const f = setup(t), text = 'safe example, "quoted"\n'.repeat(100000);
  const row = event('compact-large', { request: Buffer.from(JSON.stringify({ text })).toString('base64') });
  const job = f.enqueue(row);
  assert.equal(job.envelope_version,6);
  f.push.db.prepare('UPDATE cl_push_jobs SET envelope_version=? WHERE id=?').run(version, job.id);
  job.envelope_version = version;
  const expected = deliveryBody(f.push.delivery(job));
  const expectedMetadata = f.push.delivery(job,undefined,undefined,{compactMetadata:true}).metadata;
  if (!indexed) f.push.db.prepare('DELETE FROM cl_jsonl_original_sizes WHERE record_id=?').run(row.id);
  const prepare = f.push.db.prepare.bind(f.push.db); let payloadReads = 0, headerReads = 0, lateReads = 0;
  f.push.db.prepare = sql => {
    if (/FROM cl_records/.test(sql) && /WHERE (?:r\.)?id=\?/.test(sql)) {
      if (/ AS payload/.test(sql)) payloadReads++;
      else if (/length\(r\.original\)/.test(sql) && /LEFT JOIN cl_record_metadata/.test(sql)) headerReads++;
      else lateReads++;
    }
    return prepare(sql);
  };
  assert(f.jsonl.assignOne()); const file = f.jsonl.get(f.jsonl.list().files[0].id), output = [];
  assert.equal(payloadReads,indexed ? 0 : 1);
  const hint = f.push.db.prepare('SELECT v4_bytes FROM cl_jsonl_original_sizes WHERE record_id=?').get(row.id);
  assert.equal(originalLineBytes(hint.v4_bytes,version), jsonlBytes(expected));
  assert.equal(f.push.indexedOriginalPlan(job, f.push.metadata(row.id).fingerprint, () => Infinity).bytes, file.bytes);
  const member = f.push.db.prepare('SELECT metadata FROM cl_push_jsonl_members WHERE job_id=?').get(job.id);
  assert.deepEqual(f.store.open(member.metadata,'jsonl-metadata:'+job.id),expectedMetadata);
  for await (const envelope of f.jsonl.envelopes(file, () => {})) output.push(deliveryBody(envelope));
  assert.deepEqual(output, [expected]); assert.equal(file.bytes, jsonlBytes(expected));
  assert.equal(payloadReads, indexed ? 1 : 2); assert.equal(headerReads, 3); assert.equal(lateReads, 0);
  assert.equal(output[0].request, Buffer.from(row.request, 'base64').toString());
});

for (const version of [1,2,3,4,5]) test(`compact JSONL preparation preserves v${version} output and archived transport diagnostics`, t => {
  const f = setup(t), row = event('compact-version-' + version, { capture_version: 2, complete: false, reason: 'read_error', protocol: 'SSE',
    response: Buffer.from('data: {"type":"response.completed","response":{"status":"completed","output":[]}}\n\n').toString('base64') });
  row.body_sha256 = bodyDigest({ request: Buffer.from(row.request, 'base64'), response: Buffer.from(row.response, 'base64'), frames: [] });
  row.transport_diagnostics = { version: 1, request: { bytes: Buffer.from(row.request, 'base64').length, expected_bytes: -1, eof: true, error: '', error_during_close: false },
    response: { bytes: Buffer.from(row.response, 'base64').length, expected_bytes: -1, eof: false, error: 'cancelled', error_during_close: true } };
  const job = { ...f.enqueue(row), envelope_version: version }, expected = f.push.delivery(job), compact = f.push.delivery(job, undefined, undefined, { compactMetadata: true });
  assert.deepEqual(deliveryBody(compact), deliveryBody(expected));
  if (version <= 2) assert.deepEqual(compact.metadata.transport_diagnostics, row.transport_diagnostics);
  assert.deepEqual(f.store.detail(row.id).transport_diagnostics, row.transport_diagnostics);
  assert.equal(f.store.detail(row.id).reason, 'read_error');
});

test('the original size follows the stored copy across inspection, a racing change and deletion', t => {
  const f = setup(t), row = event('indexed-original-lifecycle',{policy_version:f.store.policy().version});
  assert(f.store.ingest(row,{deferProcessing:true}).accepted);
  const size = () => f.store.db.prepare('SELECT v4_bytes FROM cl_jsonl_original_sizes WHERE record_id=?').get(row.id);
  const initial = size(); assert(initial?.v4_bytes > 0);
  assert(f.store.processPending(row.id)); assert.deepEqual(size(),initial);
  assert(f.store.ingest(row).duplicate);
  const job = f.enqueue(row);
  const base = f.push.indexedOriginalPlan.bind(f.push);
  f.push.indexedOriginalPlan = (...args) => {
    const plan = base(...args); assert(plan);
    f.push.db.prepare("UPDATE cl_records SET encoding='identity' WHERE id=?").run(row.id);
    return plan;
  };
  assert(f.jsonl.assignOne()); assert.equal(size(),undefined);
  assert.equal(f.jsonl.list().files.length,0);
  assert.equal(f.push.db.prepare('SELECT status FROM cl_push_jobs WHERE id=?').get(job.id).status,'pending');
  f.push.indexedOriginalPlan = base;
  assert(f.jsonl.assignOne()); assert.equal(f.jsonl.list().files[0].bytes,originalLineBytes(initial.v4_bytes,6,row.status));
  const fresh = event('indexed-original-cleanup'); f.enqueue(fresh);
  assert(f.push.db.prepare('SELECT 1 FROM cl_jsonl_original_sizes WHERE record_id=?').get(fresh.id));
  f.push.db.prepare('DELETE FROM cl_records WHERE id=?').run(fresh.id);
  assert.equal(f.push.db.prepare('SELECT 1 FROM cl_jsonl_original_sizes WHERE record_id=?').get(fresh.id),undefined);
});

test('a length for an original copy only applies to the expected version, fingerprint and unfrozen job', t => {
  const f = setup(t), job = f.enqueue(event('size-version')), { row } = f.push.validJob(job);
  const plan = (changes={}, fingerprint=row.fingerprint) => f.push.indexedOriginalPlan({...job,...changes},fingerprint,()=>Infinity);
  const bytes = jsonlBytes(deliveryBody(f.push.delivery(job)));
  assert.equal(plan().bytes,bytes);
  assert.equal(plan({envelope_version:4}).bytes,jsonlBytes(deliveryBody(f.push.delivery({...job,envelope_version:4}))));
  for (const envelope_version of [1,2,3]) assert.equal(plan({envelope_version}),null);
  for (const changes of [{source:'masked'}, {delivery_source:'original'}, {delivery_metadata:Buffer.from('old')}]) assert.equal(plan(changes),null);
  assert.equal(plan({},'stale'),null);
  f.jsonl.maxFileBytes = bytes;
  f.push.db.prepare('UPDATE cl_jsonl_original_sizes SET v4_bytes=v4_bytes+1 WHERE record_id=?').run(job.record_id);
  assert(f.jsonl.assignOne()); assert.equal(f.jsonl.list().files[0].bytes,bytes);
});

test('compact preparation falls back safely when a legacy metadata row is not prepared and still enforces memory and exclusions', t => {
  const f = setup(t), row = event('compact-missing'), job = f.enqueue(row);
  const expected = deliveryBody(f.push.delivery(job));
  f.push.db.prepare('DELETE FROM cl_record_metadata WHERE id=?').run(row.id);
  assert.deepEqual(deliveryBody(f.push.delivery(job, undefined, undefined, { compactMetadata: true })), expected);
  assert.throws(() => f.push.delivery(job, undefined, () => 0, { compactMetadata: true }), { code: 'EXPORT_MEMORY' });
  f.store.configure({ ...f.store.policy(), excludedUserIds: [2] });
  assert.throws(() => f.push.delivery(job, undefined, undefined, { compactMetadata: true }), { code: 'CONVERSATION_PUSH_COPY_UNAVAILABLE' });
});

test('pending JSONL selection uses the ordered partial index without sorting the whole backlog or changing due order', t => {
  const f = setup(t), row = event('ordered-planning'), job = f.enqueue(row), at = f.push.now();
  const clone = f.push.db.prepare(`INSERT INTO cl_push_jobs(id,record_id,destination,target_hash,source,content_version,batch_id,status,next_at,created_at,updated_at,envelope_version)
    VALUES(?,?,?,?,?,?,?,'pending',?,?,?,?)`);
  f.push.db.transaction(() => {
    for (let index = 0; index < 2000; index++) clone.run('future-' + index, job.record_id, index % 2 ? 's3' : 'replica', job.target_hash,
      job.source, job.content_version, job.batch_id, at + 3600000, at - 5000 + index, at, job.envelope_version);
    clone.run('eligible-old', job.record_id, 's3', job.target_hash, job.source, job.content_version, job.batch_id, at, job.created_at - 1, at, job.envelope_version);
  }).immediate();
  const prepare = f.push.db.prepare.bind(f.push.db); let plan;
  f.push.db.prepare = sql => {
    if (/ORDER BY created_at,id LIMIT 1/.test(sql)) plan = prepare('EXPLAIN QUERY PLAN ' + sql).all('s3', f.push.now());
    return prepare(sql);
  };
  assert(f.jsonl.assignOne());
  assert.equal(f.push.db.prepare('SELECT status FROM cl_push_jobs WHERE id=?').get('eligible-old').status, 'buffered');
  assert.equal(f.push.db.prepare('SELECT status FROM cl_push_jobs WHERE id=?').get(job.id).status, 'pending');
  assert(plan.some(row => row.detail.includes('cl_push_jsonl_pending'))); assert(!plan.some(row => /TEMP B-TREE/i.test(row.detail)));
  assert.equal(f.push.db.prepare("SELECT COUNT(*) n FROM cl_push_jobs WHERE id LIKE 'future-%' AND status='pending'").get().n, 2000);
});
