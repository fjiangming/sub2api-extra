'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { once } = require('node:events');
const { performance } = require('node:perf_hooks');
const Database = require('better-sqlite3');
const { fixture, event, exportBodyBytes } = require('./conversation-logs-fixture');
const { s3Receiver } = require('./conversation-s3-fixture');
const { ConversationLogStore } = require('../src/conversation-log-store');
const { ConversationPushStore } = require('../src/conversation-push-store');
const { ConversationPushService } = require('../src/services/conversation-push-service');
const { ConversationPushSupervisor } = require('../src/services/conversation-push-supervisor');
const { amountMicros, decimal } = require('../src/conversation-storage-billing-store');

const effectiveAt = '2026-11-29T20:00:00+08:00', boundary = Date.parse(effectiveAt);
function setup(t, realClock = false) {
  let at = Date.parse('2026-12-03T12:00:00+08:00');
  const now = () => realClock ? Date.now() : at, f = fixture({ now });
  f.store.configure({ ...f.store.policy(), mode: 'original', retention: 0 });
  const push = new ConversationPushStore(f.store, { now }).initialize(), policy = push.policy();
  push.configure({ ...policy, s3: { ...policy.s3, endpoint: 'https://bucket.example', billing: { enabled: true,
    rates: [{ model: 'gpt', price: '40000' }, { model: 'other', price: '50000' }] } },
    webhook: { ...policy.webhook, url: 'https://receiver.example', billing: { enabled: true, rates: [{ model: 'gpt', price: '80000' }] } } });
  const service = new ConversationPushService(push), disposers = [];
  t.after(async () => { for (const dispose of disposers.reverse()) await dispose(); await service.stop(); f.close(); });
  const usage = (id, extra = {}) => push.billing.record({ id, platformId: 's3', model: 'gpt', bytes: 10 ** 9, deliveryId: id,
    sha256: 'a'.repeat(64), at: boundary, logDate: '2026-11-20', ...extra });
  const book = (extra = {}) => ({ platform: 's3', version: push.rates.version(), requestId: crypto.randomUUID(), effectiveAt,
    rates: [{ model: 'gpt', price: '60000' }, { model: 'other', price: '50000' }], ...extra });
  return { ...f, push, service, now, usage, book, disposers, advance: () => { at += 1000; } };
}
function finish(f) {
  for (let index = 0; f.push.pricing.pending(); index++) {
    assert(index < 100); const step = f.push.pricing.step(); assert((step.scanned || 0) <= 100); assert((step.updated || 0) <= 100); f.advance();
  }
  return f.push.pricing.status();
}
const row = (f, id) => f.push.db.prepare('SELECT * FROM cl_push_storage_usage WHERE id=?').get(id);
function settle(f, cutoff = '2026-11-30T00:00:00+08:00', actualAmount = '30.00') {
  const scope = { platform: 's3', cutoff }, preview = f.push.settlements.preview(scope);
  return f.push.settlements.create({ ...scope, actualAmount, requestId: crypto.randomUUID(), previewToken: preview.previewToken });
}
async function until(predicate, timeout = 60000) {
  const end = Date.now() + timeout;
  while (!predicate()) { assert(Date.now() < end, 'background repricing did not complete'); await new Promise(resolve => setTimeout(resolve, 50)); }
}

test('December 3 backdated November 29 price automatically revalues paid deliveries at the exact inclusive boundary without resending', t => {
  const f = setup(t); f.usage('before', { at: boundary - 1 }); f.usage('exact'); f.usage('after', { at: boundary + 1 });
  const policy = f.push.policy(), input = f.book(), saved = f.service.createStorageRates(input);
  assert.equal(saved.pricing.kind, 'reprice'); assert.equal(saved.pricing.status, 'pending');
  assert.equal(row(f, 'exact').rate, '40000', 'saving does not run a synchronous bulk rewrite');
  const done = finish(f); assert.equal(done.updated, 2); assert.equal(row(f, 'before').rate, '40000');
  assert.equal(row(f, 'exact').rate, '60000'); assert.equal(row(f, 'after').rate, '60000');
  assert.equal(f.push.billing.report().summary.amount, '160.000000'); assert.deepEqual(f.push.policy(), policy);
  assert.equal(f.push.db.prepare('SELECT COUNT(*) n FROM cl_push_jobs').get().n, 0);
  const audit = f.push.repricing.report(saved.book.id); assert.equal(audit.total, 2);
  assert.equal(audit.previousAmount, '80.000000'); assert.equal(audit.amount, '120.000000'); assert.equal(audit.difference, '40.000000');
  assert(audit.items.every(item => item.previousRate === '40000' && item.rate === '60000'));
  assert.equal(f.push.rates.create(input).pricing.id, done.id); assert.equal(f.push.repricing.report(saved.book.id).total, 2);
});

test('out-of-order historical books only change their half-open interval and never another platform or later period', t => {
  const f = setup(t), later = Date.parse('2026-12-01T00:00:00+08:00');
  for (const [id, at] of [['old', boundary - 1], ['start', boundary], ['last', later - 1], ['next', later]]) f.usage(id, { at });
  f.usage('replica', { platformId: 'webhook' });
  f.push.rates.create(f.book({ effectiveAt: '2026-12-01T00:00:00+08:00', rates: [{ model: 'gpt', price: '80000' }] })); finish(f);
  const saved = f.push.rates.create(f.book()); assert.equal(saved.book.endAt, later); assert.equal(finish(f).updated, 2);
  assert.deepEqual(['old', 'start', 'last', 'next', 'replica'].map(id => row(f, id).rate), ['40000', '60000', '60000', '80000', '80000']);
});

test('same-point correction preserves prior book, old price journal and request idempotency while applying a new full book', t => {
  const f = setup(t); f.usage('paid'); const initial = f.book(), first = f.push.rates.create(initial); finish(f);
  const input = f.book({ replaces: first.book.id, rates: [{ model: 'gpt', price: '90000' }] }), next = f.push.rates.create(input);
  assert.equal(finish(f).updated, 1); assert.equal(row(f, 'paid').rate, '90000');
  const history = f.push.rates.report({ platform: 's3' }).items, original = history.find(item => item.id === first.book.id);
  assert(original.cancelledAt); assert.equal(original.supersededBy, next.book.id); assert.equal(history.filter(item => !item.cancelledAt).length, 2);
  assert.equal(f.push.repricing.report(first.book.id).items[0].rate, '60000');
  assert.equal(f.push.repricing.report(next.book.id).items[0].previousRate, '60000');
  assert(f.push.rates.create(input).reused); assert(f.push.rates.create(initial).book.supersededBy);
  assert.throws(() => f.push.rates.create(f.book()), { code: 'STORAGE_RATES_DUPLICATE' });
  assert.throws(() => f.push.rates.create(f.book({ replaces: first.book.id })), { code: 'STORAGE_RATES_CONFLICT' });
  assert.throws(() => f.push.rates.create(f.book({ replaces: next.book.id, effectiveAt: '2026-11-30T20:00:00+08:00' })), { code: 'STORAGE_RATES_CONFLICT' });
});

test('settled system amount and difference follow current prices while actual money, original snapshot, claims and corrections remain immutable', t => {
  const f = setup(t); f.usage('settled'); const original = settle(f), before = f.push.settlements.report().items[0];
  const claim = f.push.db.prepare('SELECT * FROM cl_push_storage_settlement_items').get();
  f.push.rates.create(f.book());
  assert.throws(() => settle(f, '2026-12-01T00:00:00+08:00'), { code: 'STORAGE_SETTLEMENT_REPRICING' });
  assert(f.push.settlements.report().repricingActive); finish(f);
  const report = f.push.settlements.report(), item = report.items[0];
  assert.equal(item.systemAmount, '60.000000'); assert.equal(item.originalSystemAmount, '40.000000');
  assert.equal(item.actualAmount, before.actualAmount); assert.equal(item.difference, '-30.000000');
  assert.equal(report.summary.systemAmount, '60.000000'); assert.equal(report.summary.actualAmount, '30.000000');
  assert.deepEqual(f.push.db.prepare('SELECT * FROM cl_push_storage_settlement_items').get(), claim);
  assert.equal(f.push.db.prepare('SELECT COUNT(*) n FROM cl_push_storage_settlement_revisions').get().n, 1);
  assert.equal(f.push.db.prepare('SELECT system_micros FROM cl_push_storage_settlements').get().system_micros, 40000000);
  assert.equal(item.startAt, before.startAt); assert.equal(item.endAt, before.endAt); assert.equal(item.version, before.version);
  assert.equal(original.settlement.systemAmount, '40.000000');
  const changed = f.push.settlements.update(item.id, { version: item.version, actualAmount: '45', note: 'actual correction' });
  assert.equal(changed.settlement.systemAmount, '60.000000'); assert.equal(changed.settlement.actualAmount, '45.000000');
  assert.equal(f.push.settlements.report().summary.difference, '-15.000000');
});

test('a removed model becomes genuinely unpriced, not free; zero prices and restoring a missing settled model update valuation exactly', t => {
  const f = setup(t); f.usage('gpt'); f.usage('other', { model: 'other' }); settle(f, undefined, '50');
  const first = f.push.rates.create(f.book({ rates: [{ model: 'gpt', price: '0' }] })); finish(f);
  assert.equal(row(f, 'gpt').amount_micros, 0); assert.equal(row(f, 'other').rate, null);
  let item = f.push.settlements.report().items[0];
  assert.equal(item.systemAmount, null); assert.equal(item.difference, null); assert.equal(item.knownSystemAmount, '0.000000'); assert.equal(item.unpricedFiles, 1);
  assert.equal(f.push.settlements.report().summary.settledUnpricedFiles, 1);
  f.push.rates.create(f.book({ replaces: first.book.id, rates: [{ model: 'gpt', price: '0' }, { model: 'other', price: '10000' }] })); finish(f);
  item = f.push.settlements.report().items[0]; assert.equal(item.systemAmount, '10.000000'); assert.equal(item.difference, '40.000000');
  assert.equal(item.originalSystemAmount, '90.000000'); assert.equal(item.actualAmount, '50.000000'); assert.equal(item.unpricedFiles, 0);
});

test('writer contention, paused priority, one-second pacing, restart and tied delivery timestamps retain the exact cursor and each audit only once', t => {
  const f = setup(t); for (let index = 0; index < 350; index++) f.usage('tie-' + String(index).padStart(4, '0'));
  const saved = f.push.rates.create(f.book()), timeout = f.push.db.pragma('busy_timeout', { simple: true });
  const prepare = f.push.db.prepare, queries = [];
  f.push.db.prepare = function(sql) { if (sql.startsWith('SELECT rowid sequence,* FROM cl_push_storage_usage')) queries.push(sql); return prepare.call(this, sql); };
  t.after(() => { f.push.db.prepare = prepare; });
  assert.deepEqual(f.push.pricing.step({ canWork: () => false }), { worked: false });
  const writer = new Database(f.store.file); writer.exec('BEGIN IMMEDIATE');
  try {
    const began = performance.now(); assert.deepEqual(f.push.pricing.step(), { worked: false, busy: true }); assert(performance.now() - began < 200);
  } finally { writer.exec('ROLLBACK'); writer.close(); }
  assert.equal(f.push.db.pragma('busy_timeout', { simple: true }), timeout);
  const first = f.push.pricing.step(); assert(first.updated > 0 && first.updated <= 100);
  assert.deepEqual(f.push.pricing.step(), { worked: false }); f.advance();
  assert(f.push.pricing.step().updated > 0); f.advance();
  const archive = new ConversationLogStore(f.directory, { now: f.now }).initialize();
  try {
    const push = new ConversationPushStore(archive, { now: f.now }).initialize();
    assert.equal(finish({ ...f, push }).updated, 350);
    const audit = push.repricing.report(saved.book.id, { page: 2 }); assert.equal(audit.total, 350); assert.equal(audit.items.length, 20);
    assert.equal(push.billing.report().summary.amount, '21000.000000');
    push.pricing.request({}); finish({ ...f, push }); assert.equal(push.repricing.report(saved.book.id).total, 350);
  } finally { archive.close(); }
  for (const [comparison, id] of [['>=', ''], ['>', 'tie-0010']]) {
    const sql = queries.find(query => query.includes('(delivered_at,id)' + comparison + '(?,?)')); assert(sql);
    const plan = f.push.db.prepare('EXPLAIN QUERY PLAN ' + sql).all('s3', boundary, id, f.now()).map(item => item.detail).join(' ');
    assert.match(plan, /SEARCH.*cl_storage_repricing_seek/); assert(!/TEMP B-TREE/.test(plan));
    assert.match(plan, /\(delivered_at,id\)>\(\?,\?\)/, 'both timestamp and ID must form the index seek, not be post-scan filters');
  }
});

test('price, audit, settlement valuation and checkpoint all roll back together on a failed batch, then retry without double deltas', t => {
  const f = setup(t); f.usage('a'); f.usage('b'); settle(f); const saved = f.push.rates.create(f.book());
  f.push.db.exec("CREATE TRIGGER fixture_reprice_abort BEFORE UPDATE OF rate ON cl_push_storage_usage WHEN NEW.id='b' BEGIN SELECT RAISE(ABORT,'repricing failure'); END;");
  assert.throws(() => f.push.pricing.step(), /repricing failure/); assert.equal(f.push.pricing.status().updated, 0);
  assert.equal(f.push.repricing.report(saved.book.id).total, 0); assert.equal(f.push.settlements.report().summary.systemAmount, '80.000000');
  assert.equal(f.push.db.prepare('SELECT COUNT(*) n FROM cl_push_storage_settlement_valuations').get().n, 0);
  f.push.db.exec('DROP TRIGGER fixture_reprice_abort'); assert.equal(finish(f).updated, 2);
  assert.equal(f.push.settlements.report().summary.systemAmount, '120.000000');
  assert.equal(f.push.repricing.report(saved.book.id).total, 2);
});

test('failed price-book/job creation rolls back the baseline, CAS version, replacement and all new state atomically', t => {
  const f = setup(t); f.usage('a'); const input = f.book();
  f.push.db.exec("CREATE TRIGGER fixture_run_abort BEFORE INSERT ON cl_push_storage_repricing_runs BEGIN SELECT RAISE(ABORT,'job creation failed'); END;");
  assert.throws(() => f.push.rates.create(input), /job creation failed/);
  assert.equal(f.push.rates.version(), 1); assert.equal(f.push.rates.report({ platform: 's3' }).total, 0); assert.equal(f.push.pricing.status(), null);
  f.push.db.exec('DROP TRIGGER fixture_run_abort'); const first = f.push.rates.create(input); finish(f);
  f.push.db.exec("CREATE TRIGGER fixture_run_abort BEFORE INSERT ON cl_push_storage_repricing_runs BEGIN SELECT RAISE(ABORT,'replacement failed'); END;");
  assert.throws(() => f.push.rates.create(f.book({ replaces: first.book.id })), /replacement failed/);
  assert.equal(f.push.rates.report({ platform: 's3' }).current.id, first.book.id); assert.equal(f.push.rates.report({ platform: 's3' }).current.cancelledAt, 0);
});

test('repricing cannot be cancelled or overwritten and a pre-change settlement preview is invalid even when the new monetary value is equal', t => {
  const f = setup(t); f.usage('a'); const scope = { platform: 's3', cutoff: '2026-11-30T00:00:00+08:00' }, preview = f.push.settlements.preview(scope);
  const saved = f.push.rates.create(f.book({ rates: [{ model: 'gpt', price: '40000' }] }));
  assert.throws(() => f.push.pricing.cancel(saved.pricing.id), { code: 'STORAGE_REPRICING_REQUIRED' });
  assert.throws(() => f.push.pricing.request({}), { code: 'STORAGE_REPRICING_ACTIVE' });
  assert.throws(() => f.push.rates.create(f.book({ effectiveAt: '2026-12-02T00:00:00Z' })), { code: 'STORAGE_RATES_PRICING_ACTIVE' });
  assert.throws(() => f.push.settlements.create({ ...scope, previewToken: preview.previewToken, actualAmount: '30', requestId: crypto.randomUUID() }), { code: 'STORAGE_SETTLEMENT_REPRICING' });
  finish(f);
  assert.throws(() => f.push.settlements.create({ ...scope, previewToken: preview.previewToken, actualAmount: '30', requestId: crypto.randomUUID() }), { code: 'STORAGE_SETTLEMENT_CHANGED' });
});

test('disabled billing does not price disabled receipts but still corrects already-paid records and preserves integer micro-CNY rounding', t => {
  const f = setup(t); f.usage('paid'); const policy = f.push.policy(); f.push.configure({ ...policy, s3: { ...policy.s3, billing: { ...policy.s3.billing, enabled: false } } });
  f.usage('disabled'); f.push.rates.create(f.book({ rates: [{ model: 'gpt', price: '9.8765' }] })); finish(f);
  assert.equal(row(f, 'paid').amount_micros, 9877); assert.equal(row(f, 'disabled').rate, null); assert.equal(row(f, 'disabled').billing_enabled, 0);
});

test('large system amounts retain exact integer micros in creation, retry, repricing audits and settlement valuations', t => {
  const f = setup(t), policy = f.push.policy(), bytes = 90071992547409, previous = amountMicros(bytes, '999999999.9999');
  assert(previous > BigInt(Number.MAX_SAFE_INTEGER)); assert.equal(previous % 2n, 1n);
  f.push.configure({ ...policy, s3: { ...policy.s3, billing: { enabled: true, rates: [{ model: 'gpt', price: '999999999.9999' }] } } });
  f.usage('large', { bytes });
  const scope = { platform: 's3', cutoff: '2026-11-30T00:00:00+08:00' }, preview = f.push.settlements.preview(scope);
  const input = { ...scope, actualAmount: '1', requestId: crypto.randomUUID(), previewToken: preview.previewToken };
  assert.equal(f.push.settlements.create(input).settlement.systemAmount, decimal(previous));
  assert.equal(f.push.settlements.create(input).settlement.systemAmount, decimal(previous));
  const saved = f.push.rates.create(f.book({ rates: [{ model: 'gpt', price: '900000000.0001' }] })); finish(f);
  const amount = amountMicros(bytes, '900000000.0001'), item = f.push.settlements.create(input).settlement;
  assert.equal(item.systemAmount, decimal(amount)); assert.equal(item.originalSystemAmount, decimal(previous));
  assert.equal(item.difference, '-' + decimal(amount - 1000000n));
  assert.equal(f.push.repricing.report(saved.book.id).items[0].previousAmount, decimal(previous));
  assert.equal(f.push.repricing.report(saved.book.id).amount, decimal(amount));
});

test('an old missing-only checkpoint gains default repricing columns without changing its saved prices after upgrade', t => {
  const f = setup(t); f.usage('legacy-missing', { historical: true }); const requested = f.push.pricing.request({ platform: 's3' });
  f.push.db.exec('ALTER TABLE cl_push_storage_pricing DROP COLUMN kind; ALTER TABLE cl_push_storage_pricing DROP COLUMN scope_json; ALTER TABLE cl_push_storage_pricing DROP COLUMN cursor_id; ALTER TABLE cl_push_storage_rate_books DROP COLUMN superseded_by;');
  const archive = new ConversationLogStore(f.directory, { now: f.now }).initialize();
  try {
    const push = new ConversationPushStore(archive, { now: f.now }).initialize(), job = push.pricing.status();
    assert.equal(job.id, requested.id); assert.equal(job.kind, 'missing'); assert.equal(job.status, 'pending');
    assert.equal(finish({ ...f, push }).updated, 1); assert.equal(row({ push }, 'legacy-missing').rate, '40000');
    assert.equal(push.db.prepare('SELECT COUNT(*) n FROM cl_push_storage_repricing_runs').get().n, 0);
  } finally { archive.close(); }
});

test('verified old JSONL files imported during automatic repricing match delivery periods without original bodies or blind length estimates', t => {
  const f = setup(t), policy = f.push.policy(), insert = f.push.db.prepare(`INSERT INTO cl_push_jsonl_files(id,target_hash,source,model,day,object_key,policy_version,archive_version,
    status,bytes,records,created_at,updated_at,uploaded_bytes,sha256,http_status,destination) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  for (let index = 0; index < 251; index++) insert.run('file-' + index, 'hash', 'original', 'gpt', '2026-11-20', 'key-' + index,
    policy.version, 1, 'sent', 1000000000, 1, boundary - 1000, boundary - 1 + index % 2, 1000000000, 'a'.repeat(64), 200, 's3');
  f.push.db.prepare("UPDATE cl_push_jsonl_files SET uploaded_bytes=1 WHERE id='file-1'").run();
  f.push.rates.create(f.book()); const done = finish(f); assert.equal(done.imported, 124); assert.equal(done.updated, 124);
  assert.equal(f.push.billing.report().summary.amount, '7440.000000');
  assert.equal(f.push.db.prepare('SELECT COUNT(*) n FROM cl_push_storage_repricing_changes').get().n, 124);
});

test('a real low-priority worker resumes automatic paid-history repricing after process exit without browser polling or blocking foreground capture', async t => {
  const f = setup(t, true); for (let index = 0; index < 350; index++) f.usage('worker-' + index);
  let allowed = false;
  const supervisor = new ConversationPushSupervisor(f.push, { heapMiB: 128, canWork: () => allowed, canCleanup: () => allowed });
  f.disposers.push(() => supervisor.stop()); supervisor.start(); await until(() => supervisor.ready);
  const saved = supervisor.createStorageRates(f.book()); await new Promise(resolve => setTimeout(resolve, 1100));
  assert.equal(f.push.pricing.status().updated, 0); allowed = true; await until(() => f.push.pricing.status().updated > 0);
  const child = supervisor.child; child.kill('SIGKILL'); await once(child, 'exit'); assert(f.push.pricing.pending());
  const captured = event('foreground-repricing', { at: Date.now() - 1000 }), began = performance.now();
  assert(f.store.ingest(captured).accepted); assert(performance.now() - began < 250);
  await until(() => f.push.pricing.status().status === 'done');
  assert.equal(f.push.pricing.status().updated, 350); assert.equal(f.push.repricing.report(saved.book.id).total, 350);
  assert.equal(f.push.billing.report().summary.amount, '21000.000000');
});

test('a real worker revalues history during two live streaming uploads while respecting foreground gates, writer locks and complete-only billing', async t => {
  let release;
  const gate = new Promise(resolve => { release = resolve; }), held = new Set();
  const receiver = await s3Receiver({ beforeRequest: async entry => {
    if (entry.method === 'PUT' && entry.query.get('partNumber') === '1') { held.add(entry.path); await gate; }
  } });
  t.after(async () => { release(); await receiver.close(); });
  const f = setup(t, true), policy = f.push.policy();
  f.push.configure({ ...policy, enabled: true, automatic: true, source: 'original', allowPrivateNetwork: true, deleteAfterPush: true, timeoutSeconds: 60,
    s3: { ...policy.s3, enabled: true, endpoint: receiver.url, bucket: 'test-bucket', accessKeyId: 'fictional', secretAccessKey: 'fictional',
      jsonl: { ...policy.s3.jsonl, streamingUpload: true, flushMinutes: 0, uploadMiBPerSecond: 64 } } });
  for (let index = 0; index < 350; index++) f.usage('live-worker-' + index);
  const settled = settle(f).settlement;
  const captures = ['gpt', 'other'].map(model => event('live-upload-' + model, { model, at: Date.now() - 1000,
    request: Buffer.from(JSON.stringify({ model, messages: [{ role: 'user', content: 'x'.repeat(9 * 1024 ** 2) }] })).toString('base64') }));
  for (const captured of captures) assert(f.store.ingest(captured).accepted);
  f.push.scanAutomatic();
  let allowed = true, cleanupAllowed = false;
  const supervisor = new ConversationPushSupervisor(f.push, { heapMiB: 512, canWork: () => allowed, canCleanup: () => cleanupAllowed });
  f.disposers.push(() => supervisor.stop()); supervisor.start();
  try {
    await until(() => held.size === 2);
    const activeFiles = () => f.push.db.prepare(`SELECT id,object_key,upload_id,lease_token,bytes,records,attempts FROM cl_push_jsonl_files
      WHERE status='streaming' ORDER BY id`).all();
    const files = activeFiles(), version = f.push.policy().version;
    assert.equal(files.length, 2); assert(files.every(file => file.upload_id && file.lease_token));
    const ciphertext = captures.map(captured => f.store.db.prepare('SELECT original FROM cl_records WHERE id=?').get(captured.id));
    const saved = supervisor.createStorageRates(f.book());
    await new Promise(resolve => setTimeout(resolve, 1100));
    assert.equal(f.push.pricing.status().historyScanned, 0); assert.equal(f.push.pricing.status().updated, 0);

    const writer = new Database(f.store.file);
    writer.exec('BEGIN IMMEDIATE');
    try {
      cleanupAllowed = true; supervisor.refreshPriority();
      await until(() => supervisor.pricingStatus().error === 'CONVERSATION_STORAGE_PRICING_BUSY');
      assert.equal(f.push.pricing.status().updated, 0, 'pricing must yield to an existing writer rather than block capture');
    } finally { writer.exec('ROLLBACK'); writer.close(); }
    await until(() => f.push.pricing.status().updated > 0);
    assert(f.push.pricing.pending()); assert.deepEqual(activeFiles(), files);
    const captured = event('capture-during-live-repricing', { at: Date.now() - 1000, model: 'foreground-only' }), began = performance.now();
    assert(f.store.ingest(captured).accepted); assert(performance.now() - began < 250, 'foreground capture must remain available between short batches');

    allowed = false; supervisor.refreshPriority();
    await until(() => supervisor.pricingPause === 'foreground');
    const paused = f.push.pricing.status(); assert(f.push.pricing.pending());
    await new Promise(resolve => setTimeout(resolve, 1100));
    assert.deepEqual(f.push.pricing.status(), paused, 'foreground revocation must stop both history and price progress during live uploads');
    assert.deepEqual(activeFiles(), files); assert.equal(receiver.completed.length, 0);
    allowed = true; supervisor.refreshPriority();
    await until(() => f.push.pricing.status().status === 'done');
    assert.deepEqual(activeFiles(), files, 'no upload slot has to finish, restart or change its identity for repricing to complete');
    assert.equal(f.push.policy().version, version); assert.equal(receiver.completed.length, 0);
    assert.equal(f.push.pricing.status().updated, 350); assert.equal(f.push.repricing.report(saved.book.id).total, 350);
    assert.equal(f.push.billing.report().summary.files, 350, 'unconfirmed parts must not become billed files');
    assert.deepEqual(captures.map(item => f.store.db.prepare('SELECT original FROM cl_records WHERE id=?').get(item.id)), ciphertext);
    const valuation = f.push.settlements.report().items.find(item => item.id === settled.id);
    assert.equal(valuation.systemAmount, '21000.000000'); assert.equal(valuation.originalSystemAmount, '14000.000000');
    assert.equal(valuation.actualAmount, settled.actualAmount);

    for (const file of files) f.service.jsonl.store.seal(file.id);
    release();
    await until(() => receiver.completed.length === 2 && f.push.billing.report().summary.files === 352);
    for (const file of files) {
      const delivered = f.service.jsonl.store.get(file.id), received = receiver.completed.find(item => item.path.endsWith(file.object_key));
      const usage = row(f, 'jsonl:' + file.id), source = captures.find(item => item.model === delivered.model);
      assert.equal(delivered.status, 'sent'); assert.equal(delivered.attempts, 1); assert.equal(usage.bytes, received.body.length);
      assert.equal(usage.sha256, crypto.createHash('sha256').update(received.body).digest('hex'));
      assert.equal(usage.rate, delivered.model === 'gpt' ? '60000' : '50000'); assert.equal(usage.rate_book_id, saved.book.id);
      assert.deepEqual(exportBodyBytes(JSON.parse(received.body), 'request'), Buffer.from(source.request, 'base64'));
    }
    await until(() => captures.every(item => !f.store.db.prepare('SELECT 1 FROM cl_records WHERE id=?').get(item.id)));
    assert(f.store.db.prepare('SELECT 1 FROM cl_records WHERE id=?').get(captured.id), 'unconfirmed foreground logs must not be cleaned');
    supervisor.wake(); await new Promise(resolve => setTimeout(resolve, 250));
    assert.equal(receiver.completed.length, 2); assert.equal(f.push.billing.report().summary.files, 352);
    assert.equal(receiver.requests.filter(item => item.query.has('uploads')).length, 2);
    assert.equal(receiver.requests.filter(item => item.query.get('partNumber') === '1').length, 2);
    assert.equal(f.push.repricing.report(saved.book.id).total, 350, 'new completions are not retroactively included in the frozen history task');
  } finally { release(); }
});
