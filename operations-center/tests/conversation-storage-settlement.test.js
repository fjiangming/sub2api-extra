'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const Database = require('better-sqlite3');
const { performance } = require('node:perf_hooks');
const { fixture } = require('./conversation-logs-fixture');
const { ConversationLogStore } = require('../src/conversation-log-store');
const { ConversationPushStore } = require('../src/conversation-push-store');
const { ConversationPushService } = require('../src/services/conversation-push-service');
const { AuthService } = require('../src/auth');
const { createApp } = require('../src/app');

const cutoff = '2026-11-29T20:00:00+08:00', boundary = Date.parse(cutoff);
function setup(t) {
  const now = () => Date.parse('2026-12-02T12:00:00+08:00'), f = fixture({ now });
  const push = new ConversationPushStore(f.store, { now }).initialize();
  const policy = push.policy();
  push.configure({ ...policy, s3: { ...policy.s3, name: 'Primary', billing: { enabled: true, rates: [{ model: 'gpt', price: '40000' }, { model: 'free', price: '0' }] } },
    webhook: { ...policy.webhook, name: 'Replica', billing: { enabled: true, rates: [{ model: 'gpt', price: '80000' }] } } });
  const service = new ConversationPushService(push);
  t.after(async () => { await service.stop(); f.close(); });
  const usage = (id, extra = {}) => push.billing.record({ id, platformId: 's3', model: 'gpt', bytes: 10 ** 9, records: 5,
    deliveryId: id, sha256: 'a'.repeat(64), at: boundary - 1, logDate: '2026-11-25', ...extra });
  return { ...f, push, service, ledger: push.settlements, usage };
}
function submission(f, extra = {}) {
  const scope = { platform: 's3', cutoff, ...extra }, preview = f.ledger.preview(scope);
  return { ...scope, requestId: crypto.randomUUID(), actualAmount: '6.70', note: 'Fictional reconciliation', previewToken: preview.previewToken };
}

test('exact Shanghai cutoff splits by confirmed delivery, not log date; each receipt is claimed once', t => {
  const f = setup(t); f.usage('before'); f.usage('at', { at: boundary }); f.usage('after', { at: boundary + 1 });
  const preview = f.ledger.preview({ platform: 's3', cutoff });
  assert.equal(preview.files, 1); assert.equal(preview.systemAmount, '40.000000'); assert.equal(preview.startAt, null);
  const first = f.ledger.create(submission(f)).settlement;
  assert.equal(first.actualAmount, '6.700000'); assert.equal(first.difference, '-33.300000'); assert.equal(first.endAt, boundary);
  assert.equal(first.firstDeliveryAt, boundary - 1); assert.equal(first.lastDeliveryAt, boundary - 1);
  const second = f.ledger.create(submission(f, { cutoff: '2026-11-30T00:00:00+08:00' })).settlement;
  assert.equal(second.files, 2); assert.equal(second.startAt, boundary); assert.equal(second.systemAmount, '80.000000');
  const report = f.ledger.report(); assert.equal(report.summary.systemAmount, '120.000000'); assert.equal(report.summary.actualAmount, '13.400000');
  assert.equal(report.summary.unsettledFiles, 0); assert.equal(f.push.billing.report().summary.amount, '120.000000');
  assert.equal(f.push.db.prepare('SELECT COUNT(DISTINCT usage_id) n FROM cl_push_storage_settlement_items').get().n, 3);
});

test('same submission including equivalent timezone/decimal retries after a lost response without duplicate amounts', t => {
  const f = setup(t); f.usage('once'); const input = submission(f);
  const first = f.ledger.create(input);
  const retried = f.ledger.create({ ...input, cutoff: '2026-11-29T12:00:00Z', actualAmount: '6.7' });
  assert(retried.reused); assert.deepEqual(retried.settlement, first.settlement);
  const archive = new ConversationLogStore(f.directory, { now: f.push.now }).initialize();
  try {
    const other = new ConversationPushStore(archive, { now: f.push.now }).initialize();
    assert.equal(other.settlements.create(input).settlement.id, first.settlement.id);
    assert.throws(() => other.settlements.create({ ...input, requestId: crypto.randomUUID() }), { code: 'STORAGE_SETTLEMENT_ORDER' });
  } finally { archive.close(); }
  assert.equal(f.ledger.report().total, 1);
  assert.throws(() => f.ledger.create({ ...input, actualAmount: '7' }), { code: 'STORAGE_SETTLEMENT_CONFLICT' });
  assert.throws(() => f.ledger.create({ ...input, requestId: crypto.randomUUID() }), { code: 'STORAGE_SETTLEMENT_ORDER' });
  assert.throws(() => f.ledger.preview({ platform: 's3', cutoff: '2026-11-29T19:59:59+08:00' }), { code: 'STORAGE_SETTLEMENT_ORDER' });
});

test('late historical receipts do not alter frozen batches and enter the next batch explicitly as late', t => {
  const f = setup(t); f.usage('first'); const first = f.ledger.create(submission(f)).settlement;
  f.usage('late', { at: boundary - 60000 }); f.usage('new', { at: boundary + 1000 });
  assert.deepEqual(f.ledger.report().items[0], first); assert.equal(f.ledger.report().summary.unsettledAmount, '80.000000');
  const next = f.ledger.create(submission(f, { cutoff: '2026-11-30T00:00:00+08:00' })).settlement;
  assert.equal(next.files, 2); assert.equal(next.lateFiles, 1); assert.equal(next.systemAmount, '80.000000');
  assert.equal(f.ledger.report().summary.systemAmount, '120.000000');
});

test('platforms reconcile independently and historical names survive removal and reinitialization', t => {
  const f = setup(t); f.usage('primary'); f.usage('replica', { platformId: 'webhook' });
  f.ledger.create(submission(f)); const second = f.ledger.create(submission(f, { platform: 'webhook' })).settlement;
  assert.equal(second.systemAmount, '80.000000'); assert.equal(second.startAt, null);
  assert.equal(f.ledger.report({ platform: 's3' }).summary.systemAmount, '40.000000');
  const reopened = new ConversationPushStore(f.store, { now: f.push.now }).initialize();
  assert.deepEqual(reopened.settlements.report(), f.ledger.report());
  const policy = f.push.policy(); f.push.configure({ ...policy, webhook: { ...policy.webhook, name: 'Renamed' } });
  assert.equal(f.ledger.report({ platform: 'webhook' }).items[0].platformName, 'Replica');
});

test('previews are read-only and new deliveries or pricing changes invalidate stale confirmation', t => {
  const f = setup(t); f.usage('a'); const input = submission(f);
  f.usage('b'); assert.throws(() => f.ledger.create(input), { code: 'STORAGE_SETTLEMENT_CHANGED' });
  assert.equal(f.ledger.report().total, 0);
  const writer = new Database(f.store.file); writer.exec('BEGIN IMMEDIATE');
  try {
    assert.equal(f.ledger.preview({ platform: 's3', cutoff }).files, 2);
    const began = performance.now(); assert.throws(() => f.ledger.create(submission(f)), { code: 'STORAGE_SETTLEMENT_BUSY', status: 503 });
    assert(performance.now() - began < 250); assert.equal(f.push.db.pragma('busy_timeout', { simple: true }), 5000);
  } finally { writer.exec('ROLLBACK'); writer.close(); }
  f.ledger.create(submission(f));
});

test('unknown prices are not zero; explicit free prices and zero actual receipts are valid', t => {
  const f = setup(t); f.usage('unknown', { model: 'unknown' }); f.usage('free', { model: 'free' });
  assert.equal(f.ledger.preview({ platform: 's3', cutoff }).unpricedFiles, 1);
  const old = submission(f); assert.throws(() => f.ledger.create(old), { code: 'STORAGE_SETTLEMENT_UNPRICED' });
  const policy = f.push.policy(); policy.s3.billing.rates.push({ model: 'unknown', price: '0' }); f.push.configure(policy);
  f.push.pricing.request({}); while (f.push.pricing.pending()) { f.push.db.prepare('UPDATE cl_push_storage_pricing SET next_at=0').run(); f.push.pricing.step(); }
  assert.throws(() => f.ledger.create(old), { code: 'STORAGE_SETTLEMENT_CHANGED' });
  const result = f.ledger.create({ ...submission(f), actualAmount: '0' }).settlement;
  assert.equal(result.systemAmount, '0.000000'); assert.equal(result.actualAmount, '0.000000'); assert.equal(result.files, 2);
});

test('transaction failure rolls back batch, receipt claims and actual amounts together', t => {
  const f = setup(t); f.usage('rollback'); const input = submission(f);
  f.push.db.exec(`CREATE TRIGGER settlement_abort BEFORE INSERT ON cl_push_storage_settlement_items BEGIN SELECT RAISE(ABORT,'test failure'); END;`);
  assert.throws(() => f.ledger.create(input), /test failure/); assert.equal(f.ledger.report().total, 0);
  assert.equal(f.ledger.report().summary.unsettledFiles, 1);
  f.push.db.exec('DROP TRIGGER settlement_abort'); f.ledger.create(input);
  assert.equal(f.ledger.report().total, 1); assert.equal(f.ledger.report().summary.unsettledFiles, 0);
});

test('corrections replace rather than add actual income, preserve system/interval/claims and retain revisions', t => {
  const f = setup(t); f.usage('correct'); const original = f.ledger.create(submission(f)).settlement;
  const update = { version: 1, actualAmount: '8.88', note: 'Corrected amount' };
  const corrected = f.ledger.update(original.id, update).settlement;
  assert.equal(corrected.version, 2); assert.equal(corrected.systemAmount, original.systemAmount); assert.equal(corrected.endAt, original.endAt);
  assert.equal(f.ledger.report().summary.actualAmount, '8.880000'); assert.equal(f.ledger.update(original.id, update).reused, true);
  assert.throws(() => f.ledger.update(original.id, { ...update, actualAmount: '9' }), { code: 'STORAGE_SETTLEMENT_CONFLICT' });
  assert.equal(f.push.db.prepare('SELECT COUNT(*) n FROM cl_push_storage_settlement_revisions').get().n, 2);
  assert.equal(f.push.db.prepare('SELECT COUNT(*) n FROM cl_push_storage_settlement_items').get().n, 1);
});

test('input validation rejects ambiguous dates, future cutoffs, bad currency and arbitrary filters', t => {
  const f = setup(t);
  for (const cutoff of ['2026-11-29', '2026-11-29T20:00:00', '2026-02-30T20:00:00+08:00', '2026-12-03T20:00:00+08:00']) assert.throws(() => f.ledger.preview({ platform: 's3', cutoff }));
  for (const actualAmount of ['-1', '1e3', '1.001', 'NaN', '1000000000', 20]) assert.throws(() => f.ledger.create({ ...submission(f), actualAmount }));
  assert.throws(() => f.ledger.preview({ platform: "s3' OR 1=1", cutoff }));
  assert.throws(() => f.ledger.preview({ platform: 's3', cutoff, model: 'gpt' }));
  assert.throws(() => f.ledger.report({ start: '2026-11-29' }));
});

test('empty retained ledger can record a historical actual settlement without inventing estimated bytes', t => {
  const f = setup(t); const row = f.ledger.create(submission(f)).settlement;
  assert.equal(row.files, 0); assert.equal(row.systemAmount, '0.000000'); assert.equal(row.actualAmount, '6.700000');
  assert.equal(f.push.billing.report().summary.files, 0);
});

test('ledger pagination totals include every batch but never add estimates and actual receipts together', t => {
  const f = setup(t);
  for (let index = 1; index <= 23; index++) f.ledger.create(submission(f, { cutoff: `2026-11-${String(index).padStart(2, '0')}T20:00:00+08:00` }));
  const report = f.ledger.report({ page: 2 }); assert.equal(report.total, 23); assert.equal(report.pages, 2); assert.equal(report.items.length, 3);
  assert.equal(report.summary.actualAmount, '154.100000'); assert.equal(report.summary.systemAmount, '0.000000');
});

test('settlement HTTP endpoints require admin + CSRF and return no source content or credentials', async t => {
  const f = setup(t); f.usage('http'); const auth = new AuthService(f.config); t.after(() => auth.close());
  const compaction = { busy: false };
  const app = createApp({ config: f.config, auth, database: {}, conversations: f.store, conversationPush: f.service, conversationCompaction: compaction,
    messages: f.messages, settings: { getStatus: () => ({ setupRequired: false }) } });
  const server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const base = 'http://127.0.0.1:' + server.address().port + '/api/';
  const request = (path, method, headers = {}, body) => fetch(base + path, { method, headers: { 'content-type': 'application/json', ...headers }, ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}) });
  const path = 'conversation-logs/push/billing/settlements';
  for (const headers of [{}, { authorization: 'Bearer ' + f.token }]) for (const [url, method] of [[path, 'GET'], [path, 'POST'], [path + '/preview', 'POST'], [path + '/' + crypto.randomUUID(), 'PATCH']]) {
    assert.equal((await request(url, method, headers, {})).status, 401);
  }
  const login = await (await request('auth/login', 'POST', {}, { username: 'admin', password: f.config.adminPassword })).json();
  const session = { authorization: 'Session ' + login.sessionToken }, headers = { ...session, 'x-csrf-token': login.csrfToken };
  assert.equal((await request(path, 'POST', session, submission(f))).status, 403);
  assert.equal((await request(path + '/preview', 'POST', session, { platform: 's3', cutoff })).status, 403);
  const preview = await request(path + '/preview', 'POST', headers, { platform: 's3', cutoff }); assert.equal(preview.status, 200);
  const result = await request(path, 'POST', headers, submission(f)); assert.equal(result.status, 201); const row = (await result.json()).settlement;
  assert.equal((await request(path + '/' + row.id, 'PATCH', session, { version: 1, actualAmount: '1' })).status, 403);
  assert.equal((await request(path + '/' + row.id, 'PATCH', headers, { version: 1, actualAmount: '1' })).status, 200);
  const report = await request(path, 'GET', session); assert.equal(report.headers.get('cache-control'), 'no-store');
  const text = await report.text(); assert(!text.includes('alice@example.com')); assert(!text.includes('secretAccessKey'));
  assert.equal(JSON.parse(text).summary.actualAmount, '1.000000');
  compaction.busy = true;
  assert.equal((await request(path, 'POST', headers, {})).status, 503);
  assert.equal((await request(path + '/preview', 'POST', headers, {})).status, 503);
  assert.equal((await request(path + '/' + row.id, 'PATCH', headers, { version: 2, actualAmount: '2' })).status, 503);
  assert.equal((await request(path, 'GET', session)).status, 200);
  assert.equal(f.ledger.report().summary.actualAmount, '1.000000');
});
