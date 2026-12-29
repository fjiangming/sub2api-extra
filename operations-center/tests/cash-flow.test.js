'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { AccountingStore } = require('../src/accounting-store');
const { AccountingService } = require('../src/services/accounting-service');
const { CashFlowService } = require('../src/services/cash-flow-service');
const { loadConfig } = require('../src/config');
const { startPreview } = require('../scripts/accounting-preview.cjs');

const payment = extra => ({ id: '1', user_id: '2', paid_at: '2026-10-01T23:30:00Z', amount: '100', currency: 'CNY',
  order_type: 'balance', status: 'COMPLETED', refund_quantity: '0', redeem_ids: ['1'], ...extra });
const credit = extra => ({ id: '1', user_id: '2', type: 'balance', value: '120', used_at: '2026-10-02T01:00:00+08:00', code: 'example-redeem', notes: '', ...extra });
const entry = extra => ({ direction: 'expense', category: 'custom', name: 'Server', date: '2026-10-02', amount: 10, requestId: crypto.randomUUID(), ...extra });
function fixture(t, extra = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cash-test-'));
  const config = { financeTimezone: 'Asia/Shanghai', databaseUrl: 'postgres://example:synthetic@local.invalid/db', ...extra };
  const store = new AccountingStore(directory, AccountingService.scope(config)); store.initialize();
  const ledger = { state: {}, snapshot: () => ({ entries: [], incomes: [] }), providers: () => ({ items: [{ id: 'upstream', name: 'Supplier', enabled: false }] }) };
  const source = { payments: [payment()], credits: [], users: [{ id: '1', balance: '99999999' }, { id: '2', balance: '60', email: 'customer@example.test' }, { id: '3', balance: '12345', deleted_at: new Date() }], queries: [] };
  const pool = { async query(sql, params) {
    source.queries.push(sql); assert.match(sql.trim(), /^SELECT/);
    if (source.fail) throw new Error('synthetic source failure');
    if (sql.includes('FROM payment_orders p')) return { rows: source.payments.filter(row => BigInt(row.id) > BigInt(params[0])).slice(0, 1000) };
    if (sql.includes('FROM redeem_codes r')) return { rows: source.credits.filter(row => BigInt(row.id) > BigInt(params[0])).slice(0, 1000) };
    if (sql.includes('FROM users u')) { if (source.balanceFail) throw new Error('balance failure'); return { rows: source.users }; }
    throw new Error('Unexpected read');
  } };
  const inspector = { inspect: async () => ({ tables: { payment_orders: { exists: true }, redeem_codes: { exists: true } } }) };
  const accounting = new AccountingService({ config, store, ledger });
  const service = new CashFlowService({ pool, inspector, config, store, ledger, accounting, now: () => new Date('2026-11-02T04:00:00Z') });
  t.after(async () => { await service.stop(); store.close(); fs.rmSync(directory, { recursive: true, force: true }); });
  return { service, store, config, ledger, accounting, source, inspector, directory, query: { start: '2026-10-01', end: '2026-10-31' } };
}

test('used balance redemptions restore automatic income without paid orders and exclude nonmonetary types and admin', async t => {
  const f = fixture(t); f.source.payments = [payment({ status: 'CANCELLED', paid_at: null })];
  f.source.credits = [credit({ value: '100' }), credit({ id: '2', type: 'admin_balance', value: '20' }),
    credit({ id: '3', type: 'admin_balance', value: '-5', used_at: '2026-10-03T01:00:00+08:00' }),
    credit({ id: '4', type: 'admin_concurrency', value: '9999' }), credit({ id: '5', type: 'subscription', value: '9999' }),
    credit({ id: '6', type: 'invitation', value: '9999' }), credit({ id: '7', user_id: '1', value: '9999' }), credit({ id: '8', used_at: null })];
  const r = await f.service.getReport(f.query);
  assert.equal(r.summary.income, 115); assert.equal(r.summary.automatic, 115); assert.equal(r.cumulative.income, 115); assert.equal(r.cumulative.net, 55);
  assert.equal(r.items.length, 3); assert(r.items.every(row => row.basis === 'redeem' && !row.editable));
  assert.equal(r.periods.find(row => row.key === '2026-10-02').income, 120); assert.equal(r.periods.find(row => row.key === '2026-10-03').income, -5);
  assert(f.source.queries.some(sql => sql.includes("r.status='used'") && sql.includes("r.type IN ('balance','admin_balance')")));
  assert.throws(() => f.service.remove('redeem:1', 'admin'), { code: 'CASH_SOURCE_IMMUTABLE' });
});

test('activity rewards are gifts and cannot create automatic cash income', async t => {
  const f = fixture(t); f.source.payments = [];
  const code = 'AC-' + 'a'.repeat(48);
  const notes = '活动奖励; activity=recharge-lottery; reward=11111111-1111-4111-8111-111111111111; batch=22222222-2222-4222-8222-222222222222';
  f.source.credits = [credit({ id: '1', code, notes, value: '50' }), credit({ id: '2', value: '100' }),
    credit({ id: '3', code: 'ordinary-paid', notes, value: '20' })];
  const report = await f.service.getReport(f.query);
  assert.equal(report.summary.income, 120);
  assert.equal(report.cumulative.income, 120);
  assert.equal(report.cumulative.lotteryReward, 50);
  assert.equal(report.cumulative.lotteryTransactions, 1);
  assert.equal(report.cumulative.net, 10);
  const gift = f.accounting.effectiveDocuments().find(d => d.key === 'redeem:1');
  assert.equal(gift.kind, 'gift'); assert.equal(gift.cash, 0); assert.equal(gift.fundingValue, 0); assert.equal(gift.pending, false);
  const users = await f.accounting.creditUsers({ start: '2026-10-01', end: '2026-10-31' });
  assert.equal(users.summary.totalIncome, 120);
  assert.equal((await f.service.creditUsers(f.query)).summary.totalIncome, 120);
});

test('affiliate activity rewards remain deductible when the aggregate falls back to the local snapshot', async t => {
  const f = fixture(t); f.source.payments = [];
  const code = 'AC-' + 'c'.repeat(28);
  const notes = '活动奖励; activity=recharge-lottery; reward=11111111-1111-4111-8111-111111111111; batch=22222222-2222-4222-8222-222222222222';
  f.source.credits = [credit({ id: '1', code: 'AC-' + 'a'.repeat(48), notes, value: '50' }),
    credit({ id: '2', value: '100' }), credit({ id: '3', type: 'affiliate_balance', code, notes, value: '25' })];
  const report = await f.service.getReport(f.query);
  assert.equal(report.summary.income, 100);
  assert.equal(report.cumulative.lotteryReward, 75);
  assert.equal(report.cumulative.lotteryTransactions, 2);
  assert.equal(report.cumulative.net, -35);
});

test('subsidy mentions anywhere exclude balance and admin credits from income and recharge drilldowns without altering source records', async t => {
  const f = fixture(t); f.source.payments = [];
  f.source.credits = [credit({ value: '100', notes: null }),
    credit({ id: '2', value: '50', notes: '[补贴] 故障补偿' }),
    credit({ id: '3', type: 'admin_balance', value: '5', notes: '[补贴] 管理员补发' }),
    credit({ id: '4', type: 'admin_balance', value: '-5', notes: '[补贴] 补贴纠错' }),
    credit({ id: '5', value: '20', notes: '正常充值' }),
    credit({ id: '6', value: '20', notes: '故障补贴说明' }),
    credit({ id: '7', type: 'admin_balance', value: '10', notes: '余额补贴' }),
    credit({ id: '8', value: '10', notes: '[补贴说明] 额外赠送' }),
    credit({ id: '9', value: '10', notes: '本单不含补贴' }),
    credit({ id: '10', value: '5', notes: '补贴说明' })];
  const report = await f.service.getReport(f.query);
  assert.equal(report.summary.income, 120); assert.equal(report.cumulative.income, 120);
  assert.equal(report.items.length, 2);
  assert.equal((await f.service.creditUsers(f.query)).summary.totalIncome, 120);
  const records = await f.service.creditUsers(f.query, '2');
  assert.equal(records.summary.transactions, 2);
  assert.deepEqual(new Set(records.items.map(row => row.id)), new Set(['1', '5']));
  assert.equal((await f.accounting.creditUsers(f.query)).summary.totalIncome, 120);
  const subsidy = f.accounting.effectiveDocuments().find(row => row.key === 'redeem:2');
  assert.equal(subsidy.kind, 'gift'); assert.equal(subsidy.cash, 0); assert.equal(subsidy.fundingValue, 0);
  assert.equal(f.store.document('redeem:2').quantity, '50');
  assert.equal(f.store.document('redeem:2').note, '[补贴] 故障补偿');
});

test('linked payments and old receipt decisions cannot restore subsidized income after exclusion or restart', async t => {
  const f = fixture(t);
  f.source.credits = [credit({ notes: '管理员发放的故障补贴' }),credit({ id: '2', value: '100' })];
  let report = await f.service.getReport(f.query);
  assert.equal(report.summary.income, 100);
  assert.equal(report.items.find(row => row.key === 'payment:1').counted, false);
  f.accounting.classify('redeem:1', { kind: 'customer_receipt', amount: 120, currency: 'CNY', reason: 'Historical receipt decision' }, 'admin');
  assert.equal((await f.service.getReport(f.query)).summary.income, 100);
  assert.equal(f.accounting.effectiveDocuments().find(row => row.key === 'redeem:1').kind, 'gift');
  f.source.payments = []; f.source.credits = []; f.store.close(); f.store.initialize();
  await f.service.sync({ force: true });
  report = await f.service.getReport(f.query);
  assert.equal(report.summary.income, 100); assert.equal(report.cumulative.income, 100);
  assert.equal((await f.service.creditUsers(f.query)).summary.totalIncome, 100);
  assert.equal(f.store.document('redeem:1').note, '管理员发放的故障补贴');
});

test('linked orders use redemption value and date once while unlinked actual subscription payments remain income', async t => {
  const f = fixture(t); f.source.payments = [payment({ paid_at: '2026-09-30T01:00:00+08:00' }), payment({ id: '2', order_type: 'subscription', amount: '199', redeem_ids: [] })];
  f.source.credits = [credit()];
  const r = await f.service.getReport(f.query);
  assert.equal(r.summary.income, 319); assert.equal(r.cumulative.income, 319);
  assert.equal(r.items.find(row => row.key === 'redeem:1').amount, 120);
  const earlier = await f.service.getReport({ start: '2026-09-01', end: '2026-09-30' });
  assert.equal(earlier.summary.income, 0); assert.equal(earlier.items[0].counted, false);
  assert.match(earlier.items[0].mergeReason, /兑换/);
  for (const sourceRef of ['payment:1', 'redeem:1', 'example-redeem']) await assert.rejects(f.service.save(entry({ direction: 'income', sourceRef }), 'admin'), { code: 'CASH_DUPLICATE_SOURCE' });
});

test('late redemptions and orders replace one manual income contribution and archived links survive restart', async t => {
  const f = fixture(t); f.source.payments = [];
  const manual = await f.service.save(entry({ direction: 'income', amount: 120, sourceRef: 'redeem:1' }), 'admin');
  f.source.credits = [credit()]; await f.service.sync({ force: true });
  let r = await f.service.getReport(f.query); assert.equal(r.summary.income, 120); assert.equal(r.items.find(row => row.key === manual.key).counted, false);
  f.source.payments = [payment()]; await f.service.sync({ force: true });
  r = await f.service.getReport(f.query); assert.equal(r.summary.income, 120); assert.equal(r.items.filter(row => row.counted).length, 1);
  f.source.payments = []; f.source.credits = []; f.store.close(); f.store.initialize(); await f.service.sync({ force: true });
  r = await f.service.getReport(f.query); assert.equal(r.summary.income, 120); assert.equal(r.cumulative.income, 120);
});

test('known redemption exclusions persist but source changes revoke stale exclusion facts', async t => {
  const f = fixture(t); f.source.payments = []; f.source.credits = [credit()]; await f.service.sync();
  f.accounting.classify('redeem:1', { kind: 'excluded', currency: 'CNY', reason: 'Existing test credit exclusion' }, 'admin');
  assert.equal((await f.service.getReport(f.query)).summary.income, 0);
  f.source.payments = [payment()];
  await f.service.sync({ force: true });
  const excluded = await f.service.getReport(f.query);
  assert.equal(excluded.summary.income, 0); assert.equal(excluded.items.find(row => row.key === 'payment:1').counted, false);
  f.source.credits[0].value = '140'; await f.service.sync({ force: true });
  assert.equal((await f.service.getReport(f.query)).summary.income, 140);
});

test('incomplete or unavailable redemption scans cannot advertise complete automatic income', async t => {
  const f = fixture(t); f.source.payments = [];
  f.source.credits = Array.from({ length: 4001 }, (_, index) => credit({ id: String(index + 1), value: '1', code: `example-${index}` }));
  await f.service.sync(); assert.equal(f.store.documents().length, 4000); assert.equal(f.service.sourceStatus().complete, false);
  const r = await f.service.getReport(f.query); assert.equal(r.summary.income, 4001); assert.equal(r.source.complete, true);
  f.inspector.inspect = async () => ({ tables: { payment_orders: { exists: true }, redeem_codes: { exists: false } } });
  const failed = await f.service.getReport({ ...f.query, refresh: '1' }); assert.equal(failed.summary.income, null); assert.equal(failed.known.income, 4001);
});

test('cumulative uses its fixed range and excludes ID 1 and deleted balances regardless of every report filter', async t => {
  const f = fixture(t); await f.service.save(entry(), 'admin');
  for (const query of [f.query, { start: '2026-11-01', end: '2026-11-02', currency: 'USD', search: 'absent', origin: 'manual', direction: 'income', granularity: 'year' }]) {
    const r = await f.service.getReport(query);
    assert.equal(r.cumulative.income, 100); assert.equal(r.cumulative.expense, 10); assert.equal(r.cumulative.userBalance, 60); assert.equal(r.cumulative.net, 30); assert.equal(r.cumulative.currency, 'CNY');
  }
  assert(f.source.queries.some(sql => sql.includes('WHERE u.id<>1 AND u.deleted_at IS NULL')));
  assert.equal((await f.service.getBalances()).pagination.total, 1);
  assert.equal((await f.service.getReport({ start: '2026-11-01', end: '2026-11-02' })).summary.income, 0);
});

test('cumulative starts on October 1 in the finance timezone after deduplication while earlier reports remain intact', async t => {
  const f = fixture(t);
  f.source.payments = [payment({ paid_at: '2026-09-30T15:59:59.999Z', amount: '500', redeem_ids: [] }),
    payment({ id: '2', paid_at: '2026-09-30T16:00:00Z', redeem_ids: [] }),
    payment({ id: '3', paid_at: '2026-09-29T04:00:00Z', amount: '80', redeem_ids: ['3'] }),
    payment({ id: '4', amount: '40', redeem_ids: ['4'] })];
  f.source.credits = [credit({ value: '600', used_at: '2026-09-30T15:59:59.999Z' }),
    credit({ id: '2', type: 'admin_balance', value: '20', used_at: '2026-09-30T16:00:00Z' }),
    credit({ id: '3', value: '50', used_at: '2026-10-01T00:00:00+08:00' }),
    credit({ id: '4', value: '30', used_at: '2026-09-30T23:00:00+08:00' }),
    credit({ id: '5', type: 'admin_balance', value: '-5' })];
  f.ledger.snapshot = () => ({
    entries: [{ id: 'old-expense', name: 'Old fee', date: '2026-09-30', amountMinor: 6000, currency: 'CNY' },
      { id: 'new-expense', name: 'New fee', date: '2026-10-01', amountMinor: 1500, currency: 'CNY' }],
    incomes: [{ id: 'old-income', name: 'Old receipt', date: '2026-09-30', amountMinor: 700, currency: 'CNY' },
      { id: 'new-income', name: 'New receipt', date: '2026-10-01', amountMinor: 200, currency: 'CNY' }]
  });
  await f.service.save(entry({ direction: 'income', amount: 11, date: '2026-09-30' }), 'admin');
  const oldExpense = await f.service.save(entry({ amount: 50, date: '2026-09-30' }), 'admin');
  await f.service.save(entry({ direction: 'income', amount: 13, date: '2026-10-01' }), 'admin');
  await f.service.save(entry({ amount: 10, date: '2026-10-01' }), 'admin');
  for (const query of [f.query, { start: '2026-09-01', end: '2026-09-30' },
    { start: '2026-11-01', end: '2026-11-02', granularity: 'year', search: 'absent', direction: 'expense', origin: 'manual', page: 3 }]) {
    const r = await f.service.getReport(query), c = r.cumulative;
    assert.deepEqual([c.from, c.to, c.income, c.expense, c.userBalance, c.net, c.recordCount], ['2026-10-01', '2026-11-02', 180, 25, 60, 95, 8]);
    assert.deepEqual(c.originals, [{ currency: 'CNY', income: 180, expense: 25, net: 155 }]);
    if (query.end === '2026-09-30') { assert.equal(r.summary.income, 1148); assert.equal(r.summary.expense, 110); }
  }
  await f.service.save(entry({ amount: 500, date: '2026-09-30' }), 'admin', oldExpense.key);
  assert.equal((await f.service.getReport(f.query)).cumulative.net, 95);
  f.store.close(); f.store.initialize();
  assert.equal((await f.service.getReport(f.query)).cumulative.net, 95);
  assert.equal(f.service.detail(oldExpense.key).item.amount, 500);
});

test('cumulative checks refunds by refund date even if the original receipt predates October 1', async t => {
  const f = fixture(t);
  f.source.payments = [payment({ paid_at: '2026-09-29T00:00:00+08:00', refund_at: '2026-09-30T15:59:59.999Z', refund_quantity: '20', redeem_ids: [] })];
  let r = await f.service.getReport(f.query);
  assert.equal(r.cumulative.income, 0); assert.equal(r.cumulative.expense, 0); assert.equal(r.cumulative.net, -60); assert.deepEqual(r.cumulative.notices, []);
  assert.equal((await f.service.getReport({ start: '2026-09-01', end: '2026-09-30' })).summary.net, null);
  f.source.payments[0].refund_at = '2026-09-30T16:00:00Z';
  r = await f.service.getReport({ ...f.query, refresh: '1' });
  assert.equal(r.cumulative.income, 0); assert.equal(r.cumulative.expense, null); assert.equal(r.cumulative.net, null);
  assert(r.cumulative.notices.includes('实际现金退款金额缺失'));
  await f.service.save(entry({ amount: 15, date: '2026-10-01', sourceRef: 'refund:1' }), 'admin');
  r = await f.service.getReport({ start: '2026-11-01', end: '2026-11-02' });
  assert.equal(r.cumulative.income, 0); assert.equal(r.cumulative.expense, 15); assert.equal(r.cumulative.net, -75);
});

test('actual paid balance and subscription orders count once without needing redeemed credits', async t => {
  const f = fixture(t);
  f.source.payments = [payment(), payment({ id: '2', amount: '199', order_type: 'subscription', redeem_ids: [] }),
    payment({ id: '3', user_id: '1', amount: '9999' }), payment({ id: '4', status: 'PENDING' }),
    payment({ id: '5', paid_at: null }), payment({ id: '6', status: 'CANCELLED' }), payment({ id: '7', amount: '-1' })];
  const r = await f.service.getReport(f.query); assert.equal(r.summary.income, 299); assert.equal(r.items.length, 2);
  assert(r.items.every(row => !row.editable)); assert.equal(r.periods.find(row => row.key === '2026-10-02').income, 299);
  assert.equal(r.periods.reduce((sum, row) => sum + row.income, 0), r.summary.income);
});

test('manual cash defaults to CNY and concurrent request retries are idempotent and audited', async t => {
  const f = fixture(t), input = entry();
  const rows = await Promise.all(Array.from({ length: 5 }, () => f.service.save(input, 'admin')));
  assert.equal(new Set(rows.map(row => row.key)).size, 1); assert.equal(rows[0].currency, 'CNY');
  assert.equal(f.store.cashRecords().filter(row => row.source === 'manual').length, 1);
  assert.equal(f.service.detail(rows[0].key).history.length, 1);
  await assert.rejects(f.service.save({ ...input, amount: 11 }, 'admin'), { code: 'CASH_REQUEST_CONFLICT' });
  await f.service.save(entry({ amount: 20 }), 'admin', rows[0].key);
  assert.equal((await f.service.getReport(f.query)).summary.expense, 20);
  f.service.remove(rows[0].key, 'admin'); assert.equal((await f.service.getReport(f.query)).summary.expense, 0);
  assert.equal(f.store.history(`cash:${rows[0].key}`).length, 3);
  await assert.rejects(f.service.save(input, 'admin'), { code: 'CASH_ALREADY_DELETED' });
  await assert.rejects(f.service.save(entry(), 'admin', 'payment:1'), { code: 'CASH_SOURCE_IMMUTABLE' });
  assert.throws(() => f.service.remove('payment:1', 'admin'), { code: 'CASH_SOURCE_IMMUTABLE' });
});

test('explicit duplicate order/redeem references are blocked, but identical amounts without references remain separate', async t => {
  const f = fixture(t);
  for (const sourceRef of ['payment:1', 'REDEEM:1']) await assert.rejects(f.service.save(entry({ direction: 'income', sourceRef }), 'admin'), { code: 'CASH_DUPLICATE_SOURCE' });
  await f.service.save(entry({ sourceRef: 'invoice-1' }), 'admin');
  await assert.rejects(f.service.save(entry({ sourceRef: 'INVOICE-1' }), 'admin'), { code: 'CASH_DUPLICATE_SOURCE' });
  await f.service.save(entry(), 'admin'); await f.service.save(entry(), 'admin');
  assert.equal((await f.service.getReport(f.query)).summary.expense, 30);
});

test('only explicit, counted pool maintenance expenses enter the daily deduction and its drilldown', async t => {
  const f = fixture(t), pool = { category: 'pool_maintenance', name: undefined };
  f.ledger.snapshot = () => ({ entries: [{ id: 'old', date: '2026-10-02', name: '号池维护', amountMinor: 400, currency: 'CNY' }], incomes: [] });
  await f.service.save(entry({ category: 'provider', providerId: 'upstream', name: '号池维护', amount: 20 }), 'admin');
  await f.service.save(entry({ note: '号池维护', amount: 30 }), 'admin');
  await f.service.save(entry({ direction: 'income', name: '号池维护', amount: 40 }), 'admin');
  assert.equal(f.service.poolMaintenanceRows(f.query).length, 0);
  const first = entry({ ...pool, providerId: 'upstream', amount: 0.1, note: '代理', sourceRef: 'expense-123' });
  const saved = await f.service.save(first, 'admin');
  assert.equal(saved.name, '号池维护'); assert.equal(saved.providerId, '');
  assert.equal((await f.service.save(first, 'admin')).key, saved.key);
  await assert.rejects(f.service.save({ ...first, amount: 2 }, 'admin'), { code: 'CASH_REQUEST_CONFLICT' });
  await assert.rejects(f.service.save(entry({ ...pool, sourceRef: 'EXPENSE-123' }), 'admin'), { code: 'CASH_DUPLICATE_SOURCE' });
  await f.service.save(entry({ ...pool, amount: 0.2 }), 'admin');
  await f.service.save(entry({ ...pool, date: '2026-10-03', amount: 1.25 }), 'admin');
  const linked = await f.service.save(entry({ ...pool, amount: 999, sourceRef: saved.key }), 'admin');
  const report = await f.service.getReport(f.query);
  assert.equal(report.items.find(row => row.key === linked.key).counted, false);
  assert.equal(report.summary.expense, 55.55); assert.equal(report.cumulative.expense, 55.55);
  const costs = f.service.poolMaintenanceByDay(f.query);
  assert.equal(costs.get('2026-10-02').toNumber(), 0.3);
  assert.equal(costs.get('2026-10-03').toNumber(), 1.25);
  const detail = f.service.poolMaintenanceDetail({ ...f.query, pageSize: 1, page: 2 });
  assert.equal(detail.total, 1.55); assert.equal(detail.pagination.total, 3);
  assert.equal(detail.items.length, 1); assert.equal(detail.items[0].category, 'pool_maintenance');
  assert.equal(f.service.poolMaintenanceDetail({ start: '2026-10-04', end: '2026-10-04' }).total, 0);
  assert.throws(() => f.service.poolMaintenanceDetail({ ...f.query, pageSize: 101 }), { code: 'INVALID_PAGINATION' });
  const original = f.config.databaseUrl;
  f.config.databaseUrl = 'postgres://example:synthetic@other.invalid/other';
  assert.equal(f.service.poolMaintenanceDetail(f.query).total, 0);
  f.config.databaseUrl = original; f.store.close(); f.store.initialize();
  assert.equal(f.service.poolMaintenanceDetail(f.query).total, 1.55);
});

test('ordinary pool expenses use only the selected dates but linked expenses are deduplicated across dates', async t => {
  const f = fixture(t), maintenance = fields => f.service.save(entry({ category: 'pool_maintenance', ...fields }), 'admin');
  const old = await maintenance({ date: '2026-09-30', amount: 20 });
  const saved = await maintenance({ amount: 50 });
  const last = await maintenance({ date: '2026-10-03', amount: 5 });
  const deleted = await maintenance({ amount: 999 });
  f.service.remove(deleted.key, 'admin');
  const allRows = t.mock.method(f.service, 'rows');
  const detail = f.service.poolMaintenanceDetail(f.query);
  assert.deepEqual(detail.items.map(row => row.key), [last.key, saved.key]);
  assert.equal(detail.total, 55);
  assert.equal(allRows.mock.callCount(), 0);
  await maintenance({ sourceRef: old.key, amount: 20 });
  assert.equal(f.service.poolMaintenanceDetail(f.query).total, 55);
  assert.equal((await f.service.getReport(f.query)).summary.expense, 55);
});

test('pool costs reject non-expenses and invalid dates or amounts, and cannot resolve cash refunds', async t => {
  const f = fixture(t), pool = { category: 'pool_maintenance' };
  for (const fields of [{ direction: 'income' }, { amount: 0 }, { amount: 2.001 }, { amount: -1 }, { date: '2026-11-03' }]) {
    await assert.rejects(f.service.save(entry({ ...pool, ...fields }), 'admin'));
  }
  f.source.payments[0].refund_at = '2026-10-03T10:00:00+08:00';
  f.source.payments[0].refund_quantity = '50';
  await f.service.save(entry({ ...pool, sourceRef: 'refund:1', amount: 25 }), 'admin');
  assert.equal((await f.service.getReport(f.query)).summary.net, null);
  f.source.fail = true; await f.service.sync({ force: true });
  assert.equal(f.service.sourceStatus().complete, false);
  assert.equal(f.service.poolMaintenanceDetail(f.query).total, 25);
});

test('late automatic match suppresses manual duplicate without deleting either record', async t => {
  const f = fixture(t); f.source.payments = [];
  const manual = await f.service.save(entry({ direction: 'income', sourceRef: 'redeem:1', amount: 100 }), 'admin');
  assert.equal((await f.service.getReport(f.query)).summary.income, 100);
  f.source.payments = [payment()]; await f.service.sync({ force: true });
  const r = await f.service.getReport(f.query); assert.equal(r.summary.income, 100); assert.equal(r.items.length, 2);
  assert.equal(r.items.find(row => row.key === manual.key).counted, false);
});

test('all cash is RMB at face value across currency queries, periods, details and cumulative totals', async t => {
  const f = fixture(t, { financeCashExchangeRates: [{ currency: 'USD', rate: 7.2, from: '2026-01-01', to: '2026-12-31' }] });
  const original = { key: 'cash:historical-usd', source: 'manual', direction: 'expense', date: '2026-10-02',
    name: 'Historical supplier', amount: '2', currency: 'USD', rate: 7.2, active: true, providerId: 'upstream' };
  f.store.putCash(original);
  const saved = await f.service.save(entry({ amount: 3, currency: 'USD', category: 'provider', providerId: 'upstream' }), 'admin');
  assert.equal(saved.currency, 'CNY'); assert.equal(saved.amount, 3); assert.equal(saved.rate, 1);
  for (const currency of ['CNY', 'USD', 'EUR', 'RMB']) for (const granularity of ['day', 'week', 'month', 'year']) {
    const r = await f.service.getReport({ ...f.query, currency, granularity });
    assert.equal(r.currency, 'CNY'); assert.deepEqual(r.currencies, ['CNY']);
    assert.equal(r.summary.income, 100); assert.equal(r.summary.expense, 5); assert.equal(r.summary.net, 95);
    assert.equal(r.cumulative.expense, 5); assert.equal(r.cumulative.net, 35); assert.equal(r.items.length, 3);
    assert(r.items.every(row => row.currency === 'CNY' && row.rate === 1 && row.cnyAmount === row.amount));
    assert.equal(r.periods.reduce((sum, row) => sum + row.income, 0), r.summary.income);
    assert.equal(r.periods.reduce((sum, row) => sum + row.expense, 0), r.summary.expense);
  }
  const detail = f.service.detail(original.key).item;
  assert.equal(detail.currency, 'CNY'); assert.equal(detail.amount, 2); assert.equal(detail.providerName, 'Supplier');
  assert.deepEqual(f.store.cashRecord(original.key), original);
});

test('missing currency and historical FX do not block RMB cash totals', async t => {
  const f = fixture(t); await f.service.save(entry({ currency: 'USD', amount: 2 }), 'admin');
  let r = await f.service.getReport({ ...f.query, currency: 'USD' }); assert.equal(r.summary.net, 98); assert.equal(r.cumulative.net, 38); assert.equal(r.cumulative.expense, 2);
  f.source.payments.push(payment({ id: '2', currency: null })); await f.service.sync({ force: true });
  r = await f.service.getReport(f.query); assert.equal(r.summary.income, 200); assert.equal(r.cumulative.income, 200); assert.equal(r.cumulative.net, 138);
  assert.equal(r.cumulative.missingRates, 0); assert.deepEqual(r.notices, []);
  assert.equal(f.store.cashRecord('payment:2').currency, 'UNKNOWN');
});

test('legacy USD requests remain idempotent after switching to RMB without rewriting source records', async t => {
  const f = fixture(t), input = entry({ currency: 'USD', amount: 2 });
  const oldValue = { ...f.service.normalize(input), currency: 'USD' }, { requestId, ...fields } = oldValue;
  const original = { ...fields, key: `cash:${requestId}`, source: 'manual', amount: '2', rate: 7.2, active: true };
  f.store.putCash(original);
  const fingerprint = crypto.createHash('sha256').update(JSON.stringify({ ...oldValue, requestId: undefined })).digest('hex');
  f.store.db.prepare('INSERT INTO cash_requests(scope,request_id,fingerprint,key) VALUES (?,?,?,?)').run(f.store.scope, requestId, fingerprint, original.key);
  for (const currency of ['USD', 'CNY', undefined]) {
    const result = await f.service.save({ ...input, currency }, 'admin');
    assert.equal(result.key, original.key); assert.equal(result.currency, 'CNY'); assert.equal(result.amount, 2);
  }
  await assert.rejects(f.service.save({ ...input, amount: 3 }, 'admin'), { code: 'CASH_REQUEST_CONFLICT' });
  assert.deepEqual(f.store.cashRecord(original.key), original);
  assert.equal((await f.service.getReport(f.query)).summary.expense, 2);
});

test('source/balance failure never becomes zero or hides known manual records', async t => {
  const f = fixture(t); await f.service.save(entry(), 'admin'); f.source.fail = true;
  const r = await f.service.getReport({ ...f.query, refresh: '1' }); assert.equal(r.summary.income, null); assert.equal(r.summary.net, null); assert.equal(r.known.expense, 10);
  assert.equal(r.cumulative.net, null); assert.equal(r.cumulative.userBalance, null); assert(r.items.some(row => row.source === 'manual'));
  f.source.fail = false; f.source.balanceFail = true; f.service.balancesCache = null;
  const repaired = await f.service.getReport({ ...f.query, refresh: '1' }); assert.equal(repaired.summary.income, 100); assert.equal(repaired.cumulative.net, null);
});

test('paid order and credit snapshots survive source deletion, restart and current-user deletion', async t => {
  const f = fixture(t); f.source.credits = [{ id: '1', user_id: '2', type: 'balance', value: '120', used_at: '2026-10-02T00:00:00+08:00', code: 'synthetic', notes: '' }];
  await f.service.sync(); f.source.payments = []; f.source.credits = []; f.source.users = [{ id: '1', balance: '999999' }];
  await f.service.sync({ force: true });
  f.store.close(); f.store.initialize();
  const r = await f.service.getReport(f.query); assert.equal(r.cumulative.income, 120); assert.equal(r.cumulative.userBalance, 0);
  const credits = await f.service.creditUsers(f.query); assert.equal(credits.summary.totalIncome, 120); assert.equal(credits.items[0].missing, true);
  assert.equal((await f.service.creditUsers(f.query, '2')).items[0].code, 'synthetic');
});

test('legacy JSON cash survives with original IDs, exclusions, unpaid facts, and no migrated copies', async t => {
  const f = fixture(t); f.ledger.snapshot = () => ({ entries: [{ id: 'old', date: '2026-10-02', name: 'Old supplier', amountMinor: 2000, currency: 'CNY', providerId: 'upstream', note: '' }],
    incomes: [{ id: 'cash', date: '2026-10-02', name: 'Old offline', amountMinor: 5000, currency: 'CNY', note: '' }] });
  f.accounting.importLegacy(); f.accounting.classify('legacy-income:cash', { kind: 'excluded', currency: 'CNY', reason: 'Old excluded test' }, 'admin');
  f.accounting.classify('legacy-expense:old', { kind: 'provider_prepayment', amount: 20, currency: 'CNY', providerId: 'upstream', reason: 'Original actual payment' }, 'admin');
  f.accounting.create({ name: 'Duplicate copy', date: '2026-10-02', kind: 'reference', linkedKey: 'legacy-expense:old', currency: 'CNY', reason: 'Same receipt' }, 'admin');
  f.accounting.create({ name: 'Unpaid labor', date: '2026-10-02', kind: 'fee', amount: 20, currency: 'CNY', paid: false, serviceStart: '2026-10-02', serviceEnd: '2026-10-02', reason: 'Not paid' }, 'admin');
  const r = await f.service.getReport(f.query); assert.equal(r.summary.income, 100); assert.equal(r.summary.expense, 20); assert.equal(r.items.find(row => row.key === 'legacy-expense:old').amount, 20);
  await f.service.save(entry({ name: 'Corrected old supplier', amount: 30 }), 'admin', 'legacy-expense:old');
  assert.equal((await f.service.getReport(f.query)).summary.expense, 30); assert.equal(f.ledger.snapshot().entries[0].amountMinor, 2000);
  f.service.remove('legacy-expense:old', 'admin'); assert.equal((await f.service.getReport(f.query)).summary.expense, 0);
});

test('mixed-currency legacy JSON and archived sources keep their IDs and RMB face values after restart', async t => {
  const f = fixture(t, { financeCashExchangeRates: [{ currency: 'USD', rate: 7.2, from: '2026-01-01', to: '2026-12-31' }] });
  const snapshot = { entries: [{ id: 'usd-cost', date: '2026-10-02', name: 'Supplier', amountMinor: 2000, currency: 'USD', providerId: 'upstream' }],
    incomes: [{ id: 'eur-receipt', date: '2026-10-02', name: 'Offline', amountMinor: 5000, currency: 'EUR' }] };
  f.ledger.snapshot = () => snapshot;
  f.source.payments = [payment({ currency: 'USD' })];
  let r = await f.service.getReport(f.query);
  assert.equal(r.summary.income, 150); assert.equal(r.summary.expense, 20); assert.equal(r.cumulative.net, 70);
  assert(r.items.some(row => row.key === 'legacy-income:eur-receipt' && row.amount === 50 && row.currency === 'CNY'));
  f.source.payments = []; f.store.close(); f.store.initialize(); await f.service.sync({ force: true });
  r = await f.service.getReport({ ...f.query, search: 'absent', currency: 'USD' });
  assert.equal(r.items.length, 0); assert.equal(r.summary.net, 130); assert.equal(r.cumulative.net, 70);
  assert.equal(f.store.cashRecord('payment:1').currency, 'USD'); assert.equal(snapshot.entries[0].currency, 'USD');
});

test('cleared user foreign keys or deleted redemption links retain archived identities and duplicate protection', async t => {
  const f = fixture(t); f.source.credits = [{ id: '1', user_id: '2', type: 'balance', value: '120', used_at: '2026-10-02T00:00:00+08:00', code: 'synthetic', notes: '' }];
  await f.service.sync(); f.source.payments = [payment({ user_id: null, redeem_ids: [], currency: null })];
  f.source.credits[0].user_id = null; f.source.users = []; await f.service.sync({ force: true });
  const r = await f.service.getReport(f.query); assert.equal(r.summary.income, 120); assert.equal(r.items[0].userId, '2');
  assert.equal((await f.service.creditUsers(f.query)).items[0].userId, '2');
  await assert.rejects(f.service.save(entry({ direction: 'income', sourceRef: 'redeem:1' }), 'admin'), { code: 'CASH_DUPLICATE_SOURCE' });
});

test('valid previous automatic exclusions and confirmed actual cash refunds are retained', async t => {
  const f = fixture(t), document = { key: 'payment:1', origin: 'payment', date: '2026-10-02', userId: '2', amount: '100', currency: 'CNY', kind: 'customer_receipt', name: 'Original payment' };
  f.store.importDocuments([document]); f.accounting.classify('payment:1', { kind: 'excluded', currency: 'CNY', reason: 'Known test receipt' }, 'admin');
  assert.equal((await f.service.getReport(f.query)).summary.income, 0);
  f.accounting.classify('payment:1', { kind: 'customer_receipt', amount: 100, currency: 'CNY', reason: 'Actual cash receipt' }, 'admin');
  f.source.payments[0].refund_at = '2026-10-03T00:00:00+08:00'; f.source.payments[0].refund_quantity = '24';
  await f.service.sync({ force: true });
  assert.equal((await f.service.getReport(f.query)).summary.net, null);
  f.store.importDocuments([{ key: 'refund:1', origin: 'refund', date: '2026-10-03', userId: '2', linkedPayment: 'payment:1', amount: null, currency: 'CNY', quantity: '24', kind: 'refund', name: 'Actual refund' }]);
  f.accounting.classify('refund:1', { kind: 'refund_service', amount: 20, currency: 'CNY', reason: 'Confirmed cash refund' }, 'admin');
  const r = await f.service.getReport(f.query); assert.equal(r.summary.expense, 20); assert.equal(r.summary.net, 80); assert.equal(r.cumulative.net, 20);
});

test('refund request, pending, failed and failed fulfillment statuses retain the original actual receipt', async t => {
  const f = fixture(t);
  f.source.payments = ['REFUND_REQUESTED', 'REFUND_PENDING', 'REFUND_FAILED', 'FAILED'].map((status, index) => payment({ id: String(index + 1), status, currency: index === 0 ? ' cny ' : 'CNY', redeem_ids: [] }));
  assert.equal((await f.service.getReport(f.query)).summary.income, 400);
  f.source.payments[0].status = 'CANCELLED'; await f.service.sync({ force: true });
  assert.equal((await f.service.getReport(f.query)).summary.income, 300);
});

test('previous currency evidence is retained while its amount is counted as RMB', async t => {
  const f = fixture(t); f.source.payments = [payment({ currency: null })];
  f.store.importDocuments([{ key: 'payment:1', origin: 'payment', date: '2026-10-02', userId: '2', amount: '100', currency: null, kind: 'customer_receipt', name: 'Old paid order' }]);
  f.accounting.classify('payment:1', { kind: 'customer_receipt', amount: 100, currency: 'USD', rate: 7.2, reason: 'Existing actual currency evidence' }, 'admin');
  const r = await f.service.getReport({ ...f.query, currency: 'USD' }); assert.equal(r.summary.income, 100); assert.equal(r.cumulative.income, 100); assert.equal(r.cumulative.net, 40);
  assert.equal(f.store.cashRecord('payment:1').currency, 'USD'); assert.equal(f.store.cashRecord('payment:1').rate, 7.2);
});

test('archived quota refunds remain unknown without actual cash and removed suppliers keep their past payments editable', async t => {
  const f = fixture(t); f.source.payments = [];
  f.store.importDocuments([{ key: 'payment:9', origin: 'payment', date: '2026-10-02', userId: '2', amount: '100', currency: 'CNY', kind: 'customer_receipt', name: 'Archived order' },
    { key: 'refund:9', origin: 'refund', date: '2026-10-03', quantity: '20', amount: null, userId: '2', name: 'Archived refund' }]);
  const original = await f.service.save(entry({ category: 'provider', providerId: 'upstream' }), 'admin');
  f.ledger.providers = () => ({ items: [] });
  await f.service.save(entry({ category: 'provider', providerId: 'upstream', amount: 15 }), 'admin', original.key);
  const r = await f.service.getReport(f.query); assert.equal(r.summary.net, null); assert.equal(r.cumulative.net, null); assert.equal(r.known.expense, 15);
});

test('quota refunds affect unified RMB cash flow until an actual cash refund is recorded', async t => {
  const f = fixture(t); f.source.payments.push(payment({ id: '2', currency: 'USD', amount: '5', refund_at: '2026-10-03T00:00:00+08:00', refund_quantity: '999' }));
  const cny = await f.service.getReport(f.query); assert.equal(cny.summary.income, 105); assert.equal(cny.summary.net, null); assert.equal(cny.cumulative.net, null);
  assert.equal((await f.service.getReport({ ...f.query, currency: 'USD' })).summary.net, null);
  await f.service.save(entry({ currency: 'USD', amount: 1, sourceRef: 'refund:2', date: '2026-10-03' }), 'admin');
  const usd = await f.service.getReport({ ...f.query, currency: 'USD' }); assert.equal(usd.summary.net, 104); assert.equal(usd.cumulative.net, 44);
});

test('full history sync is bounded, resumable, single flight, and does not call the supplier', async t => {
  const f = fixture(t); f.source.payments = Array.from({ length: 4100 }, (_, index) => payment({ id: String(index + 1), amount: '1', redeem_ids: [] }));
  await Promise.all([f.service.sync(), f.service.sync()]);
  assert.equal(f.store.cashRecords().length, 4000); assert.equal(f.service.sourceStatus().complete, false);
  const r = await f.service.getReport(f.query); assert.equal(r.summary.income, 4100); assert.equal(f.service.sourceStatus().complete, true);
  const queries = f.source.queries.length; await f.service.sync(); assert.equal(f.source.queries.length, queries);
});

test('scope switches cannot mix one site or timezone with another site cumulative records', async t => {
  const f = fixture(t); await f.service.save(entry(), 'admin'); const original = f.config.databaseUrl;
  f.config.databaseUrl = 'postgres://example:synthetic@other.invalid/other'; f.source.payments = [];
  assert.equal((await f.service.getReport(f.query)).cumulative.income, 0); assert.equal(f.store.cashRecords().length, 0);
  f.config.databaseUrl = original; assert.equal((await f.service.getReport(f.query)).cumulative.expense, 10);
});

test('cash input and dated FX configuration reject invalid facts without changing the ledger', async t => {
  const f = fixture(t);
  for (const invalid of [{ amount: 1.001 }, { amount: -1 }, { date: '2026-02-30' }, { date: '2026-11-03' }, { category: 'provider', providerId: 'unknown' }, { rate: 1 }, { requestId: undefined }]) await assert.rejects(f.service.save(entry(invalid), 'admin'));
  await assert.rejects(f.service.creditUsers(f.query, "1' OR 1=1"), { code: 'INVALID_USER_ID' });
  const env = { NODE_ENV: 'test', OPERATIONS_CENTER_ADMIN_PASSWORD: 'cash-test-password' };
  assert.deepEqual(loadConfig(env).financeCashExchangeRates, []);
  const good = [{ currency: 'USD', rate: 7.2, from: '2026-01-01', to: '2026-12-31' }];
  assert.equal(loadConfig({ ...env, FINANCE_CASH_EXCHANGE_RATES: JSON.stringify(good) }).financeCashExchangeRates[0].rate, 7.2);
  for (const bad of ['bad json', JSON.stringify([...good, ...good]), JSON.stringify([{ ...good[0], rate: 0 }]), JSON.stringify([{ ...good[0], from: '2026-02-30' }])]) assert.throws(() => loadConfig({ ...env, FINANCE_CASH_EXCHANGE_RATES: bad }));
});

test('real PostgreSQL and authenticated HTTP support cash CRUD, readonly automatic entries and persisted historical credits', async t => {
  const p = await startPreview(); t.after(() => p.close()); const base = `http://127.0.0.1:${p.port}`;
  for (const suffix of ['/cash/report', '/cash/balances', '/cash/records/payment:1', '/automatic-income/users']) assert.equal((await fetch(`${base}/api/cost-analysis${suffix}`)).status, 401);
  const login = await fetch(`${base}/preview`, { redirect: 'manual' }), cookie = login.headers.get('set-cookie').split(';')[0];
  const session = await (await fetch(`${base}/api/auth/me`, { headers: { cookie } })).json();
  const headers = { cookie, 'content-type': 'application/json' }, url = `${base}/api/cost-analysis/cash`;
  const input = entry({ date: p.today });
  assert.equal((await fetch(`${url}/records`, { method: 'POST', headers, body: JSON.stringify(input) })).status, 403);
  headers['x-csrf-token'] = session.csrfToken;
  const create = await fetch(`${url}/records`, { method: 'POST', headers, body: JSON.stringify(input) });
  assert.equal(create.status, 201); assert.equal(create.headers.get('cache-control'), 'no-store'); const saved = await create.json();
  const edited = await fetch(`${url}/records/${saved.key}`, { method: 'PUT', headers, body: JSON.stringify(entry({ date: p.today, amount: 25 })) }); assert.equal(edited.status, 200);
  const detail = await (await fetch(`${url}/records/${saved.key}`, { headers })).json(); assert.equal(detail.item.amount, 25); assert.equal(detail.history.length, 2);
  assert.equal((await fetch(`${url}/records/payment:1`, { method: 'DELETE', headers })).status, 400);
  const r = await p.cashFlow.getReport({ start: p.start, end: p.today }); assert.equal(r.summary.income, 12199); assert.equal(r.cumulative.userBalance, 11790);
  await p.database.exec('DELETE FROM users WHERE id=2; DELETE FROM redeem_codes WHERE id=1; DELETE FROM payment_orders WHERE id=1;');
  await p.cashFlow.sync({ force: true }); const credits = await p.cashFlow.creditUsers({ start: p.start, end: p.today });
  assert.equal(credits.items.find(row => row.userId === '2').totalIncome, 12000); assert.equal((await p.cashFlow.getReport({ start: p.start, end: p.today })).summary.income, 12199);
  assert.equal((await fetch(`${url}/records/${saved.key}`, { method: 'DELETE', headers })).status, 204);
});

test('real redemption SQL excludes unused and nonmonetary codes while preserving offline, signed and deleted-user income', async t => {
  const p = await startPreview(); t.after(() => p.close());
  await p.database.query(`INSERT INTO redeem_codes(id,used_by,type,status,value,used_at,code,notes,created_at) VALUES
    (1001,2,'balance','used',100,$1::date,'offline-100','',$1::date),
    (1002,3,'admin_balance','used',25,$1::date,'offline-admin-25','',$1::date),
    (1003,3,'admin_balance','used',-5,$1::date,'offline-adjustment-5','',$1::date),
    (1004,3,'admin_concurrency','used',9999,$1::date,'not-money','',$1::date),
    (1005,3,'balance','unused',9999,$1::date,'not-used','',$1::date),
    (1006,1,'balance','used',9999,$1::date,'system-admin','',$1::date),
    (1007,NULL,'balance','used',7,$1::date,'deleted-customer','',$1::date)`, [p.today]);
  let r = await p.cashFlow.getReport({ start: p.start, end: p.today, refresh: '1' });
  assert.equal(r.summary.income, 12326); assert.equal(r.summary.automatic, 12326);
  assert(!r.items.some(row => ['redeem:1004', 'redeem:1005', 'redeem:1006'].includes(row.key)));
  assert.equal(r.items.find(row => row.key === 'redeem:1003').amount, -5);
  await p.database.exec('DELETE FROM redeem_codes WHERE id=1001; UPDATE redeem_codes SET used_by=NULL WHERE id=1002;');
  r = await p.cashFlow.getReport({ start: p.start, end: p.today, refresh: '1' });
  assert.equal(r.summary.income, 12326); assert.equal(r.items.find(row => row.key === 'redeem:1002').userId, '3');
});
