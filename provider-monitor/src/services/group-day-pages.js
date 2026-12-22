const { createHash } = require('node:crypto');
const { AppError } = require('../errors');

// Keep progress separate from the last usable report. Pages are for a closed
// finance day only, and must still describe the same account and first page.
async function readAccountPages({ db, adapter, providerId, query, period, account, configKey, budget, verify }) {
  const args = [providerId, query.from, query.timezone];
  const page = number => budget.run(() => adapter.getAccountLogPage({ fromAt: period.from, toAt: period.to, page: number }));
  const first = await page(1);
  const fingerprint = createHash('sha256').update(JSON.stringify([configKey, account, first])).digest('hex');
  const saved = db.prepare('SELECT fingerprint,payload FROM provider_group_page_progress WHERE provider_id=? AND date=? AND timezone=?')
    .get(...args);
  const state = saved?.fingerprint === fingerprint ? JSON.parse(saved.payload) : { next: 1, ids: [], groups: [] };
  const ids = new Set(state.ids), groups = new Map(state.groups);
  const invalid = () => { throw new AppError('SCHEMA_MISMATCH', 'Account log coverage changed', { status: 502 }); };
  function discard() {
    verify();
    db.prepare('DELETE FROM provider_group_page_progress WHERE provider_id=? AND date=? AND timezone=?').run(...args);
  }
  function consume(data) {
    if (data.total !== first.total || data.divisor !== first.divisor) invalid();
    for (const row of data.rows) {
      if (ids.has(row.id)) invalid();
      ids.add(row.id);
      const key = JSON.stringify([row.key, row.group]);
      const group = groups.get(key) || { key: row.key, name: row.group, requests: 0, quota: 0 };
      group.quota += row.quota;
      group.requests++;
      groups.set(key, group);
      if (!Number.isSafeInteger(group.quota) || groups.size > 1000) invalid();
    }
    state.next++;
  }
  if (state.next === 1) consume(first);
  const end = Math.ceil(first.total / 100);
  const until = Math.min(end, state.next + 47);
  const start = state.next;
  let checkpoint = start;
  function save() {
    if (state.next === checkpoint || state.next > end) return;
    verify();
    db.prepare('INSERT OR REPLACE INTO provider_group_page_progress VALUES(?,?,?,?,?)')
      .run(...args, fingerprint, JSON.stringify({ next: state.next, ids: [...ids], groups: [...groups] }));
    checkpoint = state.next;
  }
  try {
    while (state.next <= until && budget.deadline - Date.now() > 400) {
      const pages = await Promise.allSettled(Array.from({ length: Math.min(3, until - state.next + 1) },
        (_, i) => page(state.next + i)));
      // Commit only the contiguous prefix, even if a later page finished first.
      for (const result of pages) {
        if (result.status === 'rejected') throw result.reason;
        consume(result.value);
      }
      if (checkpoint === start || state.next - checkpoint >= 12) save();
    }
  } catch (error) {
    if (error.code === 'SCHEMA_MISMATCH') discard();
    else save();
    throw error;
  }
  save();
  if (state.next <= end) throw new AppError('GROUP_PAGING', 'Account log scan in progress', { status: 503 });
  const keys = new Map();
  let quota = 0;
  for (const row of groups.values()) {
    quota += row.quota;
    if (!keys.has(row.key)) keys.set(row.key, []);
    keys.get(row.key).push({ groupRef: row.name, groupName: row.name, requests: row.requests,
      amount: row.quota / first.divisor, currency: account.currency });
  }
  if (ids.size !== first.total || !Number.isSafeInteger(quota) || quota / first.divisor !== account.amount) {
    discard();
    invalid();
  }
  return { account, keys };
}

module.exports = { readAccountPages };
