'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { startPreview } = require('../scripts/accounting-preview.cjs');
const { addUtcDays } = require('../src/services/metrics-service');

async function fixture(t) {
  const preview = await startPreview();
  t.after(() => preview.close());
  const base = `http://127.0.0.1:${preview.port}`;
  const login = await fetch(`${base}/preview`, { redirect: 'manual' });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const session = await (await fetch(`${base}/api/auth/me`, { headers: { cookie } })).json();
  const api = async (path, method = 'GET', body, status = 200) => {
    const headers = { 'content-type': 'application/json' };
    if (status !== 401) headers.cookie = cookie;
    if (status !== 403) headers['x-csrf-token'] = session.csrfToken;
    const response = await fetch(`${base}/api/cost-analysis/${path}`, { method, headers, body: JSON.stringify(body) });
    assert.equal(response.status, status, `${method} ${path}`);
    if (response.ok) assert.equal(response.headers.get('cache-control'), 'no-store');
    if (status !== 204) return response.json();
  };
  const day = (date, options = '') => api(`daily-profit?start=${date}&end=${date}${options}`);
  return { ...preview, api, day };
}

test('one manual expense follows the payment date through both authenticated reports, edits and deletion', async t => {
  const { api, day, daily, start, today, controls } = await fixture(t);
  const before = await day(today);
  const archived = daily.store.list(daily.scope(), start, start);
  const calls = controls.supplierCalls;
  const detail = `cash/pool-maintenance?start=${start}&end=${today}`;
  const expense = { direction: 'expense', category: 'pool_maintenance', date: start, amount: 190.15, note: '续费', requestId: randomUUID() };
  await api(detail, 'GET', undefined, 401);
  await api('cash/records', 'POST', expense, 403);
  const saved = await api('cash/records', 'POST', expense, 201);
  assert.equal((await api('cash/records', 'POST', expense, 201)).key, saved.key);
  const second = await api('cash/records', 'POST', { ...expense, requestId: randomUUID(), amount: 10.35 }, 201);
  const cash = () => api(`cash/report?start=${start}&end=${today}`);
  const report = await cash();
  assert.equal(report.summary.expense, 365 + 200.5);
  assert.equal(report.cumulative.expense, start >= report.cumulative.from ? 365 + 200.5 : 0);
  assert.equal(report.summary.net, report.summary.income - report.summary.expense);
  assert.equal((await api(detail)).total, 200.5);
  const old = await day(start);
  assert.equal(old.summary.poolMaintenanceCost, 200.5);
  assert.equal(old.summary.profit, -79); assert.equal(old.summary.margin, -56.43);
  assert.equal(old.items[0].supplierConsumption, 18.5);
  assert.equal(old.periods[0].profit, -79);
  assert.equal((await day(today, '&live=0')).summary.profit, before.summary.profit);
  const path = `cash/records/${saved.key}`;
  await api(path, 'PUT', { ...expense, date: today, amount: 100 });
  assert.equal((await day(start)).summary.profit, 111.15);
  assert.equal((await day(today, '&poll=1')).summary.profit, 21.5);
  assert.equal((await cash()).summary.expense, 475.35);
  await api(path, 'PUT', { ...expense, name: '号池维护', category: 'custom', date: today, amount: 100 });
  assert.equal((await day(today, '&live=0')).summary.profit, before.summary.profit);
  assert.equal((await cash()).summary.expense, 475.35);
  assert.equal((await api(path)).history.length, 3);
  await api(`cash/records/${second.key}`, 'DELETE', undefined, 204);
  assert.equal((await api(detail)).pagination.total, 0);
  assert.equal((await day(start)).summary.profit, 121.5);
  assert.equal((await cash()).summary.expense, 465);
  assert.equal(controls.supplierCalls, calls);
  assert.deepEqual(daily.store.list(daily.scope(), start, start), archived);
});

test('supply scope is opt-in, versioned by finance day and not inferred from an outage or a query parameter', async t => {
  const { api, day, today, start, daily, controls } = await fixture(t);
  const endpoint = 'daily-profit/supply-policy';
  const mixed = { date: today, selfOnly: false, selfProviderIds: ['beta'], version: null };
  controls.supplierUnavailable = true;
  const outage = await day(today, '&selfOnly=1&selfProviderIds=beta');
  assert.equal(outage.summary.profit, null);
  await api(endpoint, 'PUT', mixed, 403);
  await api(endpoint, 'PUT', { ...mixed, date: start }, 409);
  for (const ids of [['beta', 'beta'], ['not-in-catalog']]) await api(endpoint, 'PUT', { ...mixed, selfProviderIds: ids }, 400);
  await api(endpoint, 'PUT', { ...mixed, selfOnly: true }, 400);
  const policy = await api(endpoint, 'PUT', mixed);
  await api(endpoint, 'PUT', mixed, 409);
  assert.equal((await day(today, '&live=0')).items[0].status, 'live_pending');
  const report = await day(today);
  assert.equal(report.summary.supplierConsumption, 12); assert.equal(report.summary.profit, 128);
  assert.equal(report.items[0].providers.find(row => row.id === 'beta').selfManaged, true);
  assert.equal((await day(start)).summary.supplierConsumption, 18.5);
  await api('cash/records', 'POST', { direction: 'expense', category: 'pool_maintenance', date: today,
    amount: 40, requestId: randomUUID() }, 201);
  controls.supplierUnavailable = false;
  const mixedDay = (await day(today)).items[0];
  assert.equal(mixedDay.monitoredTotals.cost, 18.5); assert.equal(mixedDay.profit, 88);
  const calls = controls.supplierCalls;
  const pure = await api(endpoint, 'PUT', { date: today, version: policy.version, selfOnly: true, selfProviderIds: [] });
  daily.analysis.providerMonitor.configured = () => false;
  const self = await day(today);
  assert.equal(self.summary.supplierConsumption, 0); assert.equal(self.summary.profit, 100);
  assert.equal(self.archive.ready, true); assert.equal(self.items[0].selfOnly, true);
  assert.equal(controls.supplierCalls, calls);
  assert.equal((await day(start)).summary.supplierConsumption, 18.5);
  const tomorrow = addUtcDays(today, 1);
  daily.now = () => new Date(`${tomorrow}T02:00:00+08:00`);
  await api(endpoint, 'PUT', { ...mixed, date: tomorrow, version: pure.version });
  const previous = await daily.calculateDay(today, null, { archivePreviousDay: true });
  assert.equal(previous.items[0].selfOnly, true); assert.equal(previous.items[0].supplierConsumption, 0);
  assert.equal(controls.supplierCalls, calls);
});

test('mixed rearchives retain the original monitor total and self-managed identity without re-reading the upstream', async t => {
  const { daily, today, start, controls, cashFlow } = await fixture(t);
  await daily.stop();
  const scope = daily.scope(), savedNow = daily.now;
  daily.now = () => new Date(`${start}T12:00:00+08:00`);
  const mixed = daily.configureSupply({ date: start, version: null, selfOnly: false, selfProviderIds: ['alpha'] }, 'example');
  daily.now = savedNow;
  daily.configureSupply({ date: today, version: mixed.version, selfOnly: false, selfProviderIds: [] }, 'example');
  const calls = controls.supplierCalls;
  for (let index = 0; index < 2; index++) {
    const source = await daily.calculateDay(start, null);
    const row = source.items[0];
    assert.equal(row.monitoredTotals.cost, 18.5);
    assert.equal(row.supplierConsumption, 6.5);
    assert.equal(row.providers[0].cost, 12); assert.equal(row.providers[0].selfManaged, true);
    daily.store.saveManualSnapshot(scope, start, { row, notices: [] });
  }
  await cashFlow.save({ direction: 'expense', category: 'pool_maintenance', date: start, amount: 10,
    requestId: randomUUID() }, 'example');
  daily.store.close(); daily.store.initialize();
  const report = await daily.getDailyProfit({ start, end: start });
  assert.equal(report.summary.profit, 123.5); assert.equal(report.summary.poolMaintenanceCost, 10);
  const refreshed = await daily.refreshProvider({ date: start, providerId: 'alpha' });
  assert.equal(refreshed.provider.selfManaged, true); assert.equal(refreshed.row.profit, 123.5);
  assert.equal(controls.supplierCalls, calls);
  assert.deepEqual(daily.store.supplyPolicy(scope, start).selfProviderIds, ['alpha']);
  assert.deepEqual(daily.store.supplyPolicy(scope, today).selfProviderIds, []);
  assert.equal(daily.store.supplyPolicy('other-site', start).version, null);
});
