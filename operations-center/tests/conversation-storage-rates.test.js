'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const Database = require('better-sqlite3');
const { performance } = require('node:perf_hooks');
const { fixture, event } = require('./conversation-logs-fixture');
const { s3Receiver } = require('./conversation-s3-fixture');
const { ConversationLogStore } = require('../src/conversation-log-store');
const { ConversationPushStore } = require('../src/conversation-push-store');
const { ConversationPushService } = require('../src/services/conversation-push-service');
const { MAX_BOOKS, MAX_RATE_ROWS } = require('../src/conversation-storage-rates-store');
const { AuthService } = require('../src/auth');
const { createApp } = require('../src/app');

const start = '2026-11-29T20:00:17+08:00', boundary = Date.parse(start);
function setup(t) {
  let at = Date.parse('2026-12-03T12:00:00+08:00');
  const now = () => at, f = fixture({ now });
  f.store.configure({ ...f.store.policy(), mode: 'original', retention: 0 });
  const push = new ConversationPushStore(f.store, { now }).initialize(), before = push.policy();
  push.configure({ ...before, s3: { ...before.s3, name: 'Buyer', endpoint: 'https://bucket.example', billing: { enabled: true,
    rates: [{ model: 'gpt', price: '40000' }, { model: 'free', price: '0' }] } },
    webhook: { ...before.webhook, name: 'Replica', url: 'https://receiver.example', billing: { enabled: true, rates: [{ model: 'gpt', price: '80000' }] } } });
  const service = new ConversationPushService(push);
  t.after(async () => { await service.stop(); f.close(); });
  const usage = (id, extra = {}) => push.billing.record({ id, platformId: 's3', model: 'gpt', bytes: 10 ** 9, records: 2,
    deliveryId: id, sha256: 'a'.repeat(64), at: boundary, logDate: '2026-11-20', ...extra });
  const book = (extra = {}) => ({ platform: 's3', version: push.rates.version(), requestId: crypto.randomUUID(), effectiveAt: start,
    rates: [{ model: 'gpt', price: '60000' }, { model: 'free', price: '0' }], ...extra });
  return { ...f, push, service, usage, book, now, advance: (ms = 1000) => { at += ms; } };
}
function finish(f) {
  for (let iterations = 0; f.push.pricing.pending(); iterations++) {
    assert(iterations < 100); const step = f.push.pricing.step(); assert((step.scanned || 0) <= 100); f.advance();
  }
  return f.push.pricing.status();
}
const row = (f, id) => f.push.db.prepare('SELECT * FROM cl_push_storage_usage WHERE id=?').get(id);

test('scheduling queues historical repricing and exact seconds split by confirmed delivery rather than log date', t => {
  const f = setup(t); f.usage('legacy'); const original = row(f, 'legacy'), policy = f.push.policy();
  const saved = f.push.rates.create(f.book());
  assert.deepEqual(f.push.policy(), policy); assert.deepEqual(row(f, 'legacy'), original);
  assert.equal(finish(f).updated, 1); assert.equal(row(f, 'legacy').rate, '60000');
  f.usage('before', { at: boundary - 1 }); f.usage('at'); f.usage('after', { at: boundary + 1 });
  assert.equal(row(f, 'before').rate, '40000'); assert.equal(row(f, 'before').rate_effective_at, 0);
  for (const id of ['at', 'after']) {
    assert.equal(row(f, id).rate, '60000'); assert.equal(row(f, id).rate_book_id, saved.book.id);
    assert.equal(row(f, id).rate_effective_at, boundary); assert.equal(row(f, id).amount_micros, 60000000);
  }
  assert.equal(f.usage('at'), 0); assert.equal(f.push.billing.report().summary.files, 4);
  const report = f.push.rates.report({ platform: 's3' });
  assert.equal(report.basis, 'delivered_at'); assert.equal(report.timezone, 'Asia/Shanghai'); assert.equal(report.total, 2);
  assert.equal(report.items.find(item => item.effectiveAt === 0).endAt, boundary);
  assert.doesNotThrow(() => JSON.stringify(f.push.billing.report()));
});

test('multiple full price books, zero prices, missing models and platforms use independent half-open periods', t => {
  const f = setup(t); const first = f.push.rates.create(f.book()).book;
  const nextAt = boundary + 1000;
  const next = f.push.rates.create(f.book({ effectiveAt: new Date(nextAt).toISOString().replace('.000Z', 'Z'),
    rates: [{ model: 'gpt', price: '0' }, { model: 'new-model', price: '1.2345' }] })).book;
  f.usage('first-last', { at: nextAt - 1 }); f.usage('next-first', { at: nextAt });
  f.usage('missing', { at: nextAt, model: 'free' }); f.usage('custom', { at: nextAt, model: 'new-model' });
  f.usage('replica', { platformId: 'webhook', at: nextAt });
  assert.equal(row(f, 'first-last').rate_book_id, first.id); assert.equal(row(f, 'next-first').rate_book_id, next.id);
  assert.equal(row(f, 'next-first').amount_micros, 0); assert.equal(row(f, 'missing').rate, null);
  assert.equal(row(f, 'custom').amount_micros, 1235); assert.equal(row(f, 'replica').rate, '80000');
  const policy = f.push.policy(); policy.s3.billing.rates = [{ model: 'gpt', price: '99999' }]; f.push.configure(policy);
  f.usage('frozen-base', { at: boundary - 1 }); f.usage('still-free', { at: nextAt });
  assert.equal(row(f, 'frozen-base').rate, '40000'); assert.equal(row(f, 'still-free').rate, '0');
});

test('future price books only apply at their instant and cancellation retains audit without changing prior prices', t => {
  const f = setup(t), effectiveAt = '2026-12-04T12:00:00+08:00';
  const saved = f.push.rates.create(f.book({ effectiveAt }));
  f.usage('now', { at: f.now() }); assert.equal(row(f, 'now').rate, '40000');
  assert.equal(f.push.rates.report({ platform: 's3' }).current.effectiveAt, 0);
  const cancelled = f.push.rates.cancel(saved.book.id, { version: saved.version });
  assert(cancelled.book.cancelledAt); assert.equal(f.push.rates.cancel(saved.book.id, { version: 1 }).reused, true);
  f.usage('future', { at: Date.parse(effectiveAt) }); assert.equal(row(f, 'future').rate, '40000');
  const replacement = f.push.rates.create(f.book({ effectiveAt, rates: [{ model: 'gpt', price: '70000' }] }));
  f.usage('replacement', { at: Date.parse(effectiveAt) }); assert.equal(row(f, 'replacement').rate, '70000');
  f.advance(Date.parse(effectiveAt) - f.now());
  assert.equal(f.push.rates.report({ platform: 's3' }).current.id, replacement.book.id);
  assert.throws(() => f.push.rates.cancel(replacement.book.id, { version: replacement.version }), { code: 'STORAGE_RATES_EFFECTIVE' });
  const baseline = f.push.rates.report({ platform: 's3' }).items.find(item => item.effectiveAt === 0);
  assert.throws(() => f.push.rates.cancel(baseline.id, { version: replacement.version }), { code: 'STORAGE_RATES_EFFECTIVE' });
});

test('lost-reply retries normalize timezone and decimal prices, survive reopen and cannot reuse a request for changed content', t => {
  const f = setup(t), input = f.book({ rates: [{ model: 'gpt', price: '60000.0000' }] });
  const saved = f.push.rates.create(input);
  const archive = new ConversationLogStore(f.directory, { now: f.now }).initialize();
  try {
    const reopened = new ConversationPushStore(archive, { now: f.now }).initialize();
    const retry = reopened.rates.create({ ...input, effectiveAt: '2026-11-29T12:00:17Z', rates: [{ model: 'gpt', price: '60000' }] });
    assert(retry.reused); assert.equal(retry.book.id, saved.book.id); assert.equal(reopened.rates.report({ platform: 's3' }).total, 2);
    assert.throws(() => reopened.rates.create({ ...input, rates: [{ model: 'gpt', price: '1' }] }), { code: 'STORAGE_RATES_CONFLICT' });
    assert.throws(() => reopened.rates.create({ ...input, requestId: crypto.randomUUID() }), { code: 'STORAGE_RATES_CONFLICT' });
  } finally { archive.close(); }
});

test('same-instant collisions and stale versions are rejected without silently replacing effective history', t => {
  const f = setup(t), input = f.book(); f.push.rates.create(input);
  assert.throws(() => f.push.rates.create(f.book({ effectiveAt: '2026-11-29T12:00:17Z' })), { code: 'STORAGE_RATES_DUPLICATE' });
  assert.throws(() => f.push.rates.create({ ...input, requestId: crypto.randomUUID(), effectiveAt: '2026-12-04T12:00:00Z' }), { code: 'STORAGE_RATES_CONFLICT' });
  assert.equal(f.push.rates.report({ platform: 's3' }).total, 2);
});

test('pricing blocks cancellation and retrying a cancelled creation returns its original audit entry', t => {
  const f = setup(t), input = f.book({ effectiveAt: '2026-12-04T12:00:00+08:00' }), saved = f.push.rates.create(input);
  f.usage('pending-cancel', { historical: true }); f.push.pricing.request({});
  assert.throws(() => f.push.rates.cancel(saved.book.id, { version: saved.version }), { code: 'STORAGE_RATES_PRICING_ACTIVE' });
  finish(f); const cancelled = f.push.rates.cancel(saved.book.id, { version: saved.version });
  const retried = f.push.rates.create(input);
  assert(retried.reused); assert.equal(retried.book.id, saved.book.id); assert.equal(retried.book.cancelledAt, cancelled.book.cancelledAt);
  assert.equal(f.push.rates.report({ platform: 's3' }).total, 2); assert.equal(f.push.rates.version(), cancelled.version);
});

test('history is paginated independently of current pricing and active-book and global model-row limits reject atomically', t => {
  const f = setup(t); f.push.rates.create(f.book());
  const insert = f.push.db.prepare(`INSERT INTO cl_push_storage_rate_books
    (id,platform_id,platform_name,effective_at,rates_json,rate_version,created_at,request_id,digest,note) VALUES(?,?,?,?,?,?,?,?,?,?)`);
  const populate = (platform, count, rates) => f.push.db.transaction(() => {
    for (let index = 0; index < count; index++) insert.run(crypto.randomUUID(), platform, platform, f.now() + 86400000 + index * 1000,
      JSON.stringify(rates), 1, f.now(), crypto.randomUUID(), '', 'fixture');
  })();
  populate('s3', MAX_BOOKS - 2, [{ model: 'gpt', price: '1' }]);
  const report = f.push.rates.report({ platform: 's3', page: 2 });
  assert.equal(report.total, MAX_BOOKS); assert.equal(report.items.length, 20); assert.equal(report.current.effectiveAt, boundary);
  const before = f.push.rates.version();
  assert.throws(() => f.push.rates.create(f.book({ effectiveAt: '2026-12-05T12:00:00Z' })), /有效价表已达上限/);
  assert.equal(f.push.rates.version(), before);
  const models = Array.from({ length: 200 }, (_, index) => ({ model: 'model-' + index, price: '1' }));
  populate('webhook', Math.ceil(MAX_RATE_ROWS / 200), models);
  assert.throws(() => f.push.rates.create(f.book({ platform: 'webhook' })), /分时模型定价总数已达上限/);
  assert.equal(f.push.rates.version(), before);
});

test('invalid or ambiguous timestamps, duplicate models and invalid prices cannot create even a baseline', t => {
  const f = setup(t);
  for (const effectiveAt of ['2026-11-29', '2026-11-29T20:00:17', '2026-02-30T20:00:17+08:00', '2026-11-29T20:00:17.000+08:00', '2101-01-01T00:00:00Z']) {
    assert.throws(() => f.push.rates.create(f.book({ effectiveAt })));
  }
  for (const rates of [[], [{ model: 'gpt', price: '-1' }], [{ model: 'gpt', price: '1e5' }], [{ model: 'gpt', price: '0.00001' }],
    [{ model: '', price: '1' }], [{ model: 'gpt', price: '1' }, { model: ' gpt ', price: '2' }],
    Array.from({ length: 201 }, (_, index) => ({ model: 'model-' + index, price: '1' }))]) assert.throws(() => f.push.rates.create(f.book({ rates })));
  assert.throws(() => f.push.rates.create(f.book({ platform: 'missing' })));
  assert.throws(() => f.push.rates.create({ ...f.book(), surprise: true }));
  assert.equal(f.push.rates.report({ platform: 's3' }).total, 0); assert.equal(f.push.rates.version(), 1);
});

test('a failed creation rolls back the baseline, new book and version together and can retry the same request', t => {
  const f = setup(t), input = f.book();
  f.push.db.exec("CREATE TRIGGER fixture_rate_abort BEFORE INSERT ON cl_push_storage_rate_books WHEN NEW.effective_at>0 BEGIN SELECT RAISE(ABORT,'rate failure'); END;");
  assert.throws(() => f.push.rates.create(input), /rate failure/);
  assert.equal(f.push.rates.version(), 1); assert.equal(f.push.rates.report({ platform: 's3' }).total, 0);
  f.push.db.exec('DROP TRIGGER fixture_rate_abort'); assert.equal(f.push.rates.create(input).reused, false);
});

test('writer contention fails fast and restores the busy timeout without affecting policy or accepting a partial book', t => {
  const f = setup(t), writer = new Database(f.store.file), timeout = f.push.db.pragma('busy_timeout', { simple: true });
  writer.exec('BEGIN IMMEDIATE');
  try {
    const began = performance.now(); assert.throws(() => f.push.rates.create(f.book()), { code: 'STORAGE_RATES_BUSY', status: 503 });
    assert(performance.now() - began < 200); assert.equal(f.push.db.pragma('busy_timeout', { simple: true }), timeout);
    assert.equal(f.push.rates.report({ platform: 's3' }).total, 0);
  } finally { writer.exec('ROLLBACK'); writer.close(); }
});

test('background pricing freezes all periods and matches each historical receipt by delivery timestamp within bounded batches', t => {
  const f = setup(t); f.push.rates.create(f.book());
  const nextAt = boundary + 1000;
  f.push.rates.create(f.book({ effectiveAt: '2026-11-29T20:00:18+08:00', rates: [{ model: 'gpt', price: '0' }] }));
  for (let index = 0; index < 350; index++) f.usage('historical-' + index, { historical: true, at: index % 3 === 0 ? boundary - 1 : index % 3 === 1 ? boundary : nextAt });
  f.usage('missing-later', { historical: true, model: 'free', at: nextAt });
  f.usage('kept', { at: boundary - 1 }); const kept = row(f, 'kept');
  const requested = f.push.pricing.request({ platform: 's3' });
  assert.throws(() => f.push.rates.create(f.book({ effectiveAt: '2026-12-04T12:00:00Z' })), { code: 'STORAGE_RATES_PRICING_ACTIVE' });
  const policy = f.push.policy(); policy.s3.billing.rates = [{ model: 'gpt', price: '99999' }]; f.push.configure(policy);
  assert.equal(finish(f).id, requested.id); assert.equal(f.push.pricing.status().updated, 350);
  for (let index = 0; index < 350; index++) assert.equal(row(f, 'historical-' + index).rate, ['40000', '60000', '0'][index % 3]);
  assert.deepEqual(row(f, 'kept'), kept); assert.equal(row(f, 'missing-later').rate, null);
  assert.equal(f.push.billing.report().summary.amount, '11740.000000');
  f.push.pricing.request({ platform: 's3' }); assert.equal(finish(f).updated, 0);
});

test('an existing flat-rate pricing checkpoint resumes without reinterpretation after scheduled-price support is added', t => {
  const f = setup(t); f.push.rates.create(f.book()); f.usage('legacy-job', { historical: true });
  f.push.pricing.request({ platform: 's3' });
  f.push.db.prepare('UPDATE cl_push_storage_pricing SET rates_json=?').run(JSON.stringify([{ platform: 's3', model: 'gpt', price: '40000', version: 2 }]));
  assert.equal(finish(f).updated, 1); assert.equal(row(f, 'legacy-job').rate, '40000'); assert.equal(row(f, 'legacy-job').rate_book_id, '');
});

test('a reopened historical-import job retains its frozen delivery periods and source provenance', t => {
  const f = setup(t), book = f.push.rates.create(f.book()).book, policy = f.push.policy();
  const insert = f.push.db.prepare(`INSERT INTO cl_push_jsonl_files(id,target_hash,source,model,day,object_key,policy_version,archive_version,
    status,bytes,records,created_at,updated_at,uploaded_bytes,sha256,http_status,destination) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  for (let index = 0; index < 251; index++) insert.run('period-file-' + index, 'hash', 'original', 'gpt', '2026-11-20', 'period-file-' + index,
    policy.version, 1, 'sent', 1000000000, 1, boundary - 2000, boundary - 1 + index % 2, 1000000000, 'a'.repeat(64), 200, 's3');
  const requested = f.push.pricing.request({ platform: 's3' });
  assert.equal(requested.phase, 'history'); assert(f.push.pricing.step().scanned > 0); f.advance();
  const archive = new ConversationLogStore(f.directory, { now: f.now }).initialize();
  try {
    const push = new ConversationPushStore(archive, { now: f.now }).initialize();
    const changed = push.policy(); changed.s3.billing.rates = [{ model: 'gpt', price: '99999' }]; push.configure(changed);
    const done = finish({ ...f, push });
    assert.equal(done.id, requested.id); assert.equal(done.imported, 251); assert.equal(done.updated, 251);
    for (let index = 0; index < 251; index++) {
      const receipt = row({ push }, 'jsonl:period-file-' + index);
      assert.equal(receipt.rate, index % 2 ? '60000' : '40000');
      assert.equal(receipt.rate_effective_at, index % 2 ? boundary : 0);
      if (index % 2) assert.equal(receipt.rate_book_id, book.id);
    }
    assert.equal(push.billing.report().summary.amount, '12540.000000');
    assert.equal(push.billing.report().models.length, 2);
  } finally { archive.close(); }
});

test('retroactive prices change the affected paid interval but not earlier settlements; missing-only backfill remains additive', t => {
  const f = setup(t); f.usage('settled', { at: boundary - 1 }); f.usage('unsettled', { at: boundary + 1 });
  const scope = { platform: 's3', cutoff: start }, preview = f.push.settlements.preview(scope);
  const settlement = f.push.settlements.create({ ...scope, requestId: crypto.randomUUID(), previewToken: preview.previewToken, actualAmount: '12.50' });
  const before = f.push.settlements.report(), settled = row(f, 'settled'), unsettled = row(f, 'unsettled');
  f.push.rates.create(f.book()); assert.equal(finish(f).updated, 1);
  f.usage('late-unpriced', { historical: true, at: boundary + 1 });
  f.push.pricing.request({}); assert.equal(finish(f).updated, 1);
  assert.deepEqual(row(f, 'settled'), settled); assert.equal(unsettled.rate, '40000'); assert.equal(row(f, 'unsettled').rate, '60000');
  assert.deepEqual(f.push.settlements.report().items, before.items); assert.equal(settlement.settlement.systemAmount, '40.000000');
  assert.equal(row(f, 'late-unpriced').rate, '60000');
});

test('legacy usage schema gains only default provenance and preserves amounts and ciphertext across reopening', t => {
  const f = setup(t); f.usage('old-schema');
  const original = row(f, 'old-schema'), captured = event('source-ciphertext', { at: f.now() - 1000 }); assert(f.store.ingest(captured).accepted);
  const encrypted = f.store.db.prepare('SELECT original FROM cl_records WHERE id=?').get(captured.id);
  assert(encrypted.original.length > 0);
  f.push.db.exec('ALTER TABLE cl_push_storage_usage DROP COLUMN rate_book_id; ALTER TABLE cl_push_storage_usage DROP COLUMN rate_effective_at;');
  const archive = new ConversationLogStore(f.directory, { now: f.now }).initialize();
  try {
    const reopened = new ConversationPushStore(archive, { now: f.now }).initialize();
    assert.deepEqual(reopened.db.prepare('SELECT * FROM cl_push_storage_usage WHERE id=?').get('old-schema'), original);
    assert.deepEqual(reopened.db.prepare('SELECT original FROM cl_records WHERE id=?').get(captured.id), encrypted);
  } finally { archive.close(); }
});

test('changing a rate book while a real JSONL Complete is in flight preserves upload leases, bytes and one-time billing', async t => {
  let entered = false, release;
  const gate = new Promise(resolve => { release = resolve; });
  const receiver = await s3Receiver({ beforeRequest: async entry => { if (entry.method === 'POST' && entry.query.has('uploadId')) { entered = true; await gate; } } });
  t.after(() => receiver.close()); const f = setup(t), policy = f.push.policy();
  f.push.configure({ ...policy, enabled: true, source: 'original', allowPrivateNetwork: true,
    s3: { ...policy.s3, enabled: true, endpoint: receiver.url, bucket: 'test-bucket', accessKeyId: 'fictional', secretAccessKey: 'fictional',
      jsonl: { ...policy.s3.jsonl, uploadMiBPerSecond: 64 } } });
  const captured = event('scheduled-complete', { model: 'gpt', at: f.now() - 1000 }); assert(f.store.ingest(captured).accepted);
  const selection = { filter: {}, destinations: ['s3'] }, preview = f.push.preview(selection);
  f.push.enqueue({ ...selection, previewToken: preview.previewToken, batchId: crypto.randomUUID() });
  const uploading = f.service.jsonl.tick();
  try {
    const deadline = Date.now() + 10000;
    while (!entered && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
    assert(entered); const file = f.service.jsonl.store.list().files[0], before = f.service.jsonl.store.get(file.id), version = f.push.policy().version;
    f.service.createStorageRates(f.book());
    assert.equal(f.push.policy().version, version); assert.deepEqual(f.service.jsonl.store.get(file.id), before);
    assert.equal(f.push.billing.report().summary.files, 0); release(); await uploading;
    const done = f.service.jsonl.store.get(file.id), usage = row(f, 'jsonl:' + file.id);
    assert.equal(done.status, 'sent'); assert.equal(usage.rate, '60000'); assert.equal(receiver.completed.length, 1);
    assert.equal(usage.bytes, receiver.completed[0].body.length); assert.equal(usage.sha256, crypto.createHash('sha256').update(receiver.completed[0].body).digest('hex'));
    await f.service.jsonl.tick(); assert.equal(f.push.billing.report().summary.files, 1);
  } finally { release(); await uploading; }
});

test('scheduled pricing endpoints enforce admin, CSRF and compaction gates and disclose no body or credentials', async t => {
  const f = setup(t), auth = new AuthService(f.config), compaction = { busy: false }; t.after(() => auth.close());
  const app = createApp({ config: f.config, auth, database: {}, conversations: f.store, conversationPush: f.service, conversationCompaction: compaction,
    messages: f.messages, settings: { getStatus: () => ({ setupRequired: false }) } });
  const server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const base = 'http://127.0.0.1:' + server.address().port + '/api/';
  const request = (path, method = 'GET', headers = {}, body) => fetch(base + path, { method,
    headers: { 'content-type': 'application/json', ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const path = 'conversation-logs/push/billing/rates';
  const auditPath = path + '/repricing/' + crypto.randomUUID();
  for (const headers of [{}, { authorization: 'Bearer ' + f.token }]) {
    assert.equal((await request(path, 'GET', headers)).status, 401);
    assert.equal((await request(path, 'POST', headers, f.book())).status, 401);
    assert.equal((await request(auditPath, 'GET', headers)).status, 401);
  }
  const login = await (await request('auth/login', 'POST', {}, { username: 'admin', password: f.config.adminPassword })).json();
  const session = { authorization: 'Session ' + login.sessionToken }, headers = { ...session, 'x-csrf-token': login.csrfToken };
  assert.equal((await request(path, 'POST', session, f.book())).status, 403);
  const created = await request(path, 'POST', headers, f.book({ effectiveAt: '2026-12-04T00:00:00+08:00' })); assert.equal(created.status, 201);
  const saved = await created.json(), report = await request(path + '?platform=s3', 'GET', session), text = await report.text();
  assert.equal(report.status, 200); assert.equal(report.headers.get('cache-control'), 'no-store');
  assert(!text.includes('secretAccessKey')); assert(!text.includes('alice@example.com')); assert.equal(JSON.parse(text).total, 2);
  assert.equal((await request(path + '/' + saved.book.id + '/cancel', 'POST', session, { version: saved.version })).status, 403);
  compaction.busy = true;
  assert.equal((await request(path, 'POST', headers, f.book())).status, 503);
  assert.equal((await request(path + '/' + saved.book.id + '/cancel', 'POST', headers, { version: saved.version })).status, 503);
  assert.equal((await request(path, 'GET', session)).status, 200);
  compaction.busy = false;
  assert.equal((await request(path + '/' + saved.book.id + '/cancel', 'POST', headers, { version: saved.version })).status, 200);
  const largeBook = f.book({ rates: Array.from({ length: 200 }, (_, index) => ({ model: '\u6a21'.repeat(150) + index, price: '1' })) });
  assert(Buffer.byteLength(JSON.stringify(largeBook)) > 65536);
  f.usage('http-repriced');
  const largeResponse = await request(path, 'POST', headers, largeBook);
  assert.equal(largeResponse.status, 201, 'one valid full book has a dedicated bounded body limit');
  const largeSaved = await largeResponse.json(); finish(f);
  const auditResponse = await request(path + '/repricing/' + largeSaved.book.id, 'GET', session);
  assert.equal(auditResponse.status, 200); assert.equal(auditResponse.headers.get('cache-control'), 'no-store');
  const auditText = await auditResponse.text(), audit = JSON.parse(auditText);
  assert.equal(audit.total, 1); assert.equal(audit.items[0].previousRate, '40000'); assert.equal(audit.items[0].rate, null);
  assert.equal(audit.items[0].amount, null); assert.equal(audit.previousAmount, '40.000000');
  assert(!/secretAccessKey|accessKeyId|object_key|sha256|alice@example.com|original|authorization/i.test(auditText));
  assert.equal((await request(path + '/repricing/not-a-uuid', 'GET', session)).status, 400);
  assert.equal((await request(auditPath, 'GET', session)).status, 404);
  assert.equal((await request(path + '/repricing/' + audit.id + '?page=0', 'GET', session)).status, 400);
  assert.equal((await request(path + '/repricing/' + audit.id + '?body=true', 'GET', session)).status, 400);
  compaction.busy = true;
  assert.equal((await request(path + '/repricing/' + audit.id, 'GET', session)).status, 200, 'audit remains read-only during compaction');
});
