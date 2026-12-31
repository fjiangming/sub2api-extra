'use strict';

const { createMetricsPool } = require('./group-metrics');

const ACCOUNT_WAIT_MS = 30_000;
const TRACE_REQUEST_PREFIX = 'detector:';

const parse = value => {
  try { return JSON.parse(value); } catch { return {}; }
};

function accountValues(account) {
  return account && typeof account === 'object' ? [account.id, account.name, account.email, account.status, account.source].filter(Boolean) : [];
}

function escapeLikePrefix(value) {
  return String(value).replace(/[\\%_]/g, '\\$&');
}

function targetMatchesSub2Api(targetUrl, baseUrl) {
  try {
    return new URL(targetUrl).origin === new URL(baseUrl).origin;
  } catch {
    return false;
  }
}

function accountFromRows(rows) {
  const accounts = new Map();
  for (const row of rows) {
    const id = String(row.account_id || '').trim();
    if (!id) continue;
    accounts.set(id, { id, name: String(row.account_name || '').trim() || null, email: null });
  }
  if (accounts.size === 1) return { ...accounts.values().next().value, status: 'matched', source: 'sub2api_usage_logs' };
  if (accounts.size > 1) return { id: null, name: null, email: null, status: 'ambiguous', source: 'sub2api_usage_logs' };
  return null;
}

class ModelAccountResolver {
  constructor(config, { modelStore, pool } = {}) {
    this.config = config;
    this.modelStore = modelStore;
    this.pool = pool === undefined ? createMetricsPool(config.demoMode ? '' : config.sub2apiDatabaseUrl) : pool;
    this.ownsPool = pool === undefined;
    this.closed = false;
  }

  async resolveRun(run) {
    return (await this.resolveRuns(run ? [run] : [])).get(run?.id) || null;
  }

  async enrich(rows) {
    if (!this.modelStore || !Array.isArray(rows) || !rows.length) return rows;
    const runs = rows.map(row => this.modelStore.run(row.id)).filter(Boolean);
    const accounts = await this.resolveRuns(runs);
    return rows.map(row => {
      const account = accounts.get(row.id);
      if (!account || !accountValues(account).length) return row;
      return { ...row, account };
    });
  }

  async resolveRuns(runs) {
    const candidates = [];
    for (const run of runs) {
      if (!run || run.channel !== 'fingerpoint') continue;
      const snapshot = parse(run.snapshot_json);
      const prefix = String(snapshot.account_trace_prefix || '').trim();
      if (!prefix) continue;
      candidates.push({ run, snapshot, prefix, requestPrefix: `${TRACE_REQUEST_PREFIX}${prefix}`, current: parse(run.account_json) });
    }
    const result = new Map();
    if (!candidates.length) return result;
    for (const candidate of candidates) {
      if (this.config.demoMode || !targetMatchesSub2Api(candidate.snapshot.target_url, this.config.sub2apiBaseUrl)) {
        result.set(candidate.run.id, { id: null, name: null, email: null, status: 'not_applicable', source: 'sub2api_usage_logs' });
      } else if (!this.pool || this.closed) {
        result.set(candidate.run.id, { id: null, name: null, email: null, status: 'unavailable', source: 'sub2api_usage_logs' });
      }
    }
    const pending = candidates.filter(candidate => !result.has(candidate.run.id));
    if (!pending.length) return this.persistAccounts(result, candidates);

    try {
      const prefixes = pending.map(candidate => escapeLikePrefix(candidate.requestPrefix));
      const rawPrefixByPattern = new Map(pending.map(candidate => [escapeLikePrefix(candidate.requestPrefix), candidate.requestPrefix]));
      const since = Math.min(...pending.map(candidate => Number(candidate.run.created_at || Date.now()))) - 60_000;
      const { rows } = await this.pool.query(`
        WITH prefixes AS (SELECT unnest($1::text[]) AS prefix)
        SELECT prefixes.prefix, u.request_id, a.id::text AS account_id, NULLIF(BTRIM(a.name), '') AS account_name
        FROM prefixes
        JOIN usage_logs u ON u.request_id LIKE prefixes.prefix || '%' ESCAPE E'\\\\'
        JOIN accounts a ON a.id = u.account_id
        WHERE u.created_at >= $2::timestamptz
        ORDER BY prefixes.prefix, u.request_id, a.id
      `, [prefixes, new Date(Math.max(0, since))]);
      const rowsByPrefix = new Map();
      for (const row of rows) {
        const key = rawPrefixByPattern.get(String(row.prefix || '')) || String(row.prefix || '');
        if (!rowsByPrefix.has(key)) rowsByPrefix.set(key, []);
        rowsByPrefix.get(key).push(row);
      }
      for (const candidate of pending) {
        const matched = accountFromRows(rowsByPrefix.get(candidate.requestPrefix) || []);
        const now = Date.now();
        const age = now - Number(candidate.run.finished_at || candidate.run.created_at || now);
        result.set(candidate.run.id, matched || (['queued', 'running'].includes(candidate.run.status) || age < ACCOUNT_WAIT_MS
          ? { id: null, name: null, email: null, status: 'waiting', source: 'sub2api_usage_logs' }
          : { id: null, name: null, email: null, status: 'not_found', source: 'sub2api_usage_logs' }));
      }
    } catch (error) {
      console.error(JSON.stringify({ event: 'model_account_provenance_failed', code: String(error?.code || 'QUERY_FAILED').slice(0, 64) }));
      for (const candidate of pending) result.set(candidate.run.id, accountValues(candidate.current).length
        ? candidate.current
        : { id: null, name: null, email: null, status: 'unavailable', source: 'sub2api_usage_logs' });
    }
    return this.persistAccounts(result, candidates);
  }

  persistAccounts(accounts, candidates) {
    for (const candidate of candidates) {
      const account = accounts.get(candidate.run.id);
      // Keep transient waiting/not-found states out of SQLite. A matched (or
      // explicitly ambiguous) account is durable evidence; the other states
      // are recomputed on the next administrator refresh.
      if (account && ['matched', 'ambiguous'].includes(account.status) && JSON.stringify(candidate.current) !== JSON.stringify(account)) {
        this.modelStore?.setAccount?.(candidate.run.id, account);
      }
    }
    return accounts;
  }

  async close() {
    this.closed = true;
    if (this.ownsPool) await this.pool?.end();
  }
}

module.exports = { ACCOUNT_WAIT_MS, ModelAccountResolver, TRACE_REQUEST_PREFIX, targetMatchesSub2Api };
