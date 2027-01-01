'use strict';

const crypto = require('node:crypto');
const { GroupMonitorSource } = require('../group-monitor-source');
const { AppError } = require('../../errors');

const limits = { groups: 5000, accounts: 20000, memberships: 50000 };

function numeric(raw) {
  if (typeof raw !== 'string' && typeof raw !== 'number' || !String(raw).trim()) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}
function purchaseCostFromNotes(raw) {
  const text = String(raw ?? '').trim().replace(/[,，]/g, '');
  if (!text) return null;
  const exact = text.match(/^(?:[$¥￥€£]\s*)?(\d+(?:\.\d+)?)\s*(?:元|人民币|rmb|cny|usd|美元)?$/i);
  const labeled = text.match(/(?:购买成本|购入成本|成本|cost|price)\s*[:：=]?\s*(?:[$¥￥€£]\s*)?(\d+(?:\.\d+)?)/i);
  const value = numeric((exact || labeled)?.[1]);
  return value != null && value >= 0 ? value : null;
}
function timestamp(raw) {
  if (raw == null || raw === '') return null;
  const seconds = numeric(raw);
  const time = seconds == null ? Date.parse(raw) : seconds * (seconds < 1e11 ? 1000 : 1);
  return Number.isFinite(time) && time > 0 && time < 8640000000000000 ? time : null;
}
function label(value) {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ')
    // Keep the operator-facing account name intact. Credentials are still masked below.
    .replace(/(?:sk-|Bearer\s+)[\w.-]{6,}/gi, '[凭据]').slice(0, 160);
}
function windowValue(row, key, at) {
  const used = numeric(row['used_' + key]);
  const seconds = numeric(row['after_' + key]);
  const resetAt = timestamp(row['reset_' + key]) ??
    (at && seconds !== null && seconds >= 0 && seconds <= 604800 ? at + seconds * 1000 : null);
  return { left: used != null && used >= 0 && used <= 100 ? Math.round((100 - used) * 100) / 100 : null, resetAt };
}
function accountRow(row, memberships, parents) {
  const plan = String(row.plan || '').trim().toLowerCase();
  // OAuth is a credential type shared by all supported platforms, not only OpenAI.
  const oauth = row.type === 'oauth';
  const paid = oauth;
  const at = timestamp(row.usage_at);
  const modelKeys = Array.isArray(row.models) ? row.models : [];
  const groups = memberships.get(row.id) || [];
  return {
    id: row.id, name: label(row.name), type: row.type, oauth, platform: row.platform,
    status: row.status, schedulable: row.schedulable, version: row.version,
    owner: row.parent_id || row.id, shared: groups.length !== 1 || parents.has(row.id) || Boolean(row.parent_id),
    shadow: Boolean(row.parent_id), hasChildren: parents.has(row.id), groupIds: groups,
    plan: /^[a-z0-9_-]{1,32}$/.test(plan) ? plan : null, paid, revoked: Boolean(oauth && row.revoked),
    concurrency: row.concurrency, priority: row.priority, rate: numeric(row.rate),
    blockedUntil: Math.max(...[row.rate_until, row.overload_until, row.temp_until].map(timestamp)) || null,
    expiresAt: timestamp(row.expires_at), lastUsed: timestamp(row.last_used_at),
    models: modelKeys.slice(0, 100).filter(key => /^[\w./:*-]{1,100}$/.test(key)),
    unknownModels: row.broken_models || modelKeys.length > 100,
    direct: Boolean(row.direct || oauth),
    noteCost: purchaseCostFromNotes(row.notes),
    quota: oauth && !row.parent_id ? {
      at, '5h': windowValue(row, '5h', at), '7d': windowValue(row, '7d', at),
      credits: row.unlimited === 'true' ? null : numeric(row.credits), unlimited: row.unlimited === 'true',
      creditsAt: timestamp(row.credits_at), cards: numeric(row.cards), cardExpiry: timestamp(row.card_expiry)
    } : null
  };
}

// Project only the metadata needed to make decisions. Never return a credential document,
// a supplier URL, a token, or an upstream error body from this process.
const accountSql = `SELECT a.id::text AS id,a.name,a.platform,a.type,a.status,a.schedulable,a.concurrency,
  a.priority,a.rate_multiplier::text AS rate,a.expires_at,a.last_used_at,
  to_char(a.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS version,
  a.parent_account_id::text AS parent_id,a.rate_limit_reset_at AS rate_until,a.overload_until,
  a.temp_unschedulable_until AS temp_until,
  to_jsonb(a)->>'notes' AS notes,
  a.status='error' AND a.error_message LIKE 'Token revoked (401):%' AS revoked,
  a.credentials->>'plan_type' AS plan,
  a.proxy_id IS NULL AND a.proxy_fallback_origin_id IS NULL AND length(trim(a.credentials->>'api_key'))>0
    AND a.credentials->>'base_url' LIKE 'https://%' AS direct,
  COALESCE(jsonb_typeof(a.credentials->'model_mapping') NOT IN ('object','null'),false) AS broken_models,
  ARRAY(SELECT key FROM jsonb_object_keys(CASE WHEN jsonb_typeof(a.credentials->'model_mapping')='object'
    THEN a.credentials->'model_mapping' ELSE '{}'::jsonb END) key LIMIT 101) AS models,
  COALESCE(a.extra->>'codex_usage_updated_at', a.extra->>'quota_daily_start', a.extra->>'quota_weekly_start') AS usage_at,
  COALESCE(a.extra->>'codex_5h_used_percent', CASE WHEN (a.extra->>'quota_daily_limit') ~ '^[0-9]+(?:\\.[0-9]+)?$'
    AND (a.extra->>'quota_daily_used') ~ '^[0-9]+(?:\\.[0-9]+)?$'
    AND (a.extra->>'quota_daily_limit')::numeric > 0 THEN ((a.extra->>'quota_daily_used')::numeric /
      (a.extra->>'quota_daily_limit')::numeric * 100)::text END) AS used_5h,
  COALESCE(a.extra->>'codex_7d_used_percent', CASE WHEN (a.extra->>'quota_weekly_limit') ~ '^[0-9]+(?:\\.[0-9]+)?$'
    AND (a.extra->>'quota_weekly_used') ~ '^[0-9]+(?:\\.[0-9]+)?$'
    AND (a.extra->>'quota_weekly_limit')::numeric > 0 THEN ((a.extra->>'quota_weekly_used')::numeric /
      (a.extra->>'quota_weekly_limit')::numeric * 100)::text END) AS used_7d,
  COALESCE(a.extra->>'codex_5h_reset_at', a.extra->>'quota_daily_reset_at') AS reset_5h,
  COALESCE(a.extra->>'codex_7d_reset_at', a.extra->>'quota_weekly_reset_at') AS reset_7d,
  a.extra->>'codex_5h_reset_after_seconds' AS after_5h, a.extra->>'codex_7d_reset_after_seconds' AS after_7d,
  a.extra#>>'{codex_credits_snapshot,credits,balance}' AS credits,
  a.extra#>>'{codex_credits_snapshot,credits,unlimited}' AS unlimited,
  a.extra#>>'{codex_credits_snapshot,fetched_at}' AS credits_at,
  a.extra#>>'{codex_reset_credit_snapshot,available_count}' AS cards,
  (SELECT min(item->>'expires_at') FROM jsonb_array_elements(CASE
    WHEN jsonb_typeof(a.extra#>'{codex_reset_credit_snapshot,credits}')='array'
    THEN a.extra#>'{codex_reset_credit_snapshot,credits}' ELSE '[]'::jsonb END) item) AS card_expiry
  FROM public.accounts a WHERE a.deleted_at IS NULL ORDER BY a.id LIMIT ${limits.accounts + 1}`;

class PoolGuardSource extends GroupMonitorSource {
  scope() {
    return crypto.createHash('sha256').update(JSON.stringify([super.scope(), this.config.providerMonitorBaseUrl,
      this.config.poolGuard?.detectorUrl, this.config.poolGuard?.site])).digest('hex');
  }

  async snapshot() {
    return this.read(async client => {
      const groups = (await client.query(`SELECT id::text AS id,name,platform,status
        FROM public.groups WHERE deleted_at IS NULL ORDER BY id LIMIT ${limits.groups + 1}`)).rows;
      const rows = (await client.query(accountSql)).rows;
      const links = (await client.query(`SELECT group_id::text AS gid,account_id::text AS aid
        FROM public.account_groups ag JOIN public.accounts a ON a.id=ag.account_id
        JOIN public.groups g ON g.id=ag.group_id AND g.deleted_at IS NULL
        WHERE a.deleted_at IS NULL ORDER BY ag.account_id,ag.group_id LIMIT ${limits.memberships + 1}`)).rows;
      if (groups.length > limits.groups || rows.length > limits.accounts || links.length > limits.memberships) {
        throw new AppError('POOL_GUARD_LIMIT', '账号目录超过采集上限，本次停止评估', { status: 503 });
      }
      const members = new Map();
      for (const row of links) {
        if (!members.has(row.aid)) members.set(row.aid, []);
        members.get(row.aid).push(row.gid);
      }
      const parents = new Set(rows.map(row => row.parent_id).filter(Boolean));
      const accounts = rows.map(row => accountRow(row, members, parents));
      // Financial figures are optional because older installations may not have
      // the newer usage log columns. Returning a null marker keeps monitoring
      // available while making the UI explicit that figures are not collected.
      const columnRows = (await client.query(`SELECT column_name, data_type FROM information_schema.columns
        WHERE table_schema='public' AND table_name='usage_logs'`)).rows;
      const columnTypes = new Map(columnRows.map(row => [row.column_name, String(row.data_type || '').toLowerCase()]));
      const has = name => columnTypes.has(name);
      let finance = new Map(), financeReady = false;
      // User billing is the complete historical request charge for the account.
      // System administrator requests (user_id = 1) are deliberately excluded;
      // there is no rolling 24-hour window here because the operator-entered
      // purchase cost is compared with the account's lifetime user revenue.
      if (has('account_id') && has('actual_cost') && has('user_id')) {
        const numericUserId = ['smallint', 'integer', 'bigint', 'numeric', 'decimal'].includes(columnTypes.get('user_id'));
        const userFilter = numericUserId ? '(user_id IS NULL OR user_id <> 1)' : "user_id::text IS DISTINCT FROM '1'";
        const result = await client.query(`SELECT account_id::text AS id,
          COALESCE(SUM(actual_cost),0)::text AS charge
          FROM public.usage_logs WHERE account_id IS NOT NULL
            AND ${userFilter} GROUP BY account_id`);
        financeReady = true;
        finance = new Map(result.rows.map(row => {
          const charge = numeric(row.charge) ?? 0;
          return [row.id, { history: true, charge, cost: null, profit: null, margin: null,
            costSource: 'manual' }];
        }));
      }
      for (const account of accounts) {
        const base = finance.get(account.id) ||
          { history: financeReady, charge: financeReady ? 0 : null };
        account.finance = { ...base, cost: account.noteCost, profit: null, margin: null,
          costSource: account.noteCost == null ? null : 'account_notes' };
        delete account.noteCost;
      }
      const byId = new Map(accounts.map(account => [account.id, account]));
      for (const account of accounts) {
        if (!account.shadow) continue;
        const owner = byId.get(account.owner);
        if (owner?.revoked) account.revoked = true;
        if (!owner || owner.status !== 'active') account.ownerUnavailable = true;
      }
      const groupRows = groups.map(g => ({ id: g.id, name: label(g.name), platform: g.platform, status: g.status, ids: [] }));
      const index = new Map(groupRows.map(group => [group.id, group]));
      for (const { aid, gid } of links) index.get(gid)?.ids.push(aid);
      return { groups: groupRows, accounts };
    });
  }
}

async function readWallets(provider, now) {
  if (!provider?.integrationToken) return new Map();
  const day = at => new Date(at).toISOString().slice(0, 10);
  const [mapping, balances] = await Promise.all([
    provider.getRequestErrorMappings({ from: day(now), to: day(now + 86400000) }),
    provider.getFinancialBalances()
  ]);
  if (mapping.source !== 'verified_mapping_history' || mapping.truncated || !Array.isArray(mapping.items) ||
    !Array.isArray(balances.items)) throw new Error('wallet mapping unavailable');
  const wallets = new Map(), active = new Map(), result = new Map();
  for (const row of balances.items) {
    const id = String(row.id);
    const at = timestamp(row.capturedAt);
    const available = numeric(row.available);
    if (wallets.has(id) || !row.complete || !at || at > now || now - at > 3600000 ||
      available == null || !/^[A-Z]{3}$/.test(row.currency)) wallets.set(id, null);
    else wallets.set(id, { id, name: label(row.name), at, available, currency: row.currency });
  }
  for (const row of mapping.items) {
    const start = timestamp(row.validFrom);
    if (!start || start > now || row.scope !== 'history' || row.validTo != null && !(timestamp(row.validTo) > now)) continue;
    const id = String(row.accountId);
    const wallet = wallets.get(String(row.providerId));
    active.set(id, !active.has(id) && row.keyId && wallet && wallet.at >= start ? wallet : null);
  }
  for (const [id, wallet] of active) if (wallet) result.set(id, wallet);
  return result;
}

module.exports = { PoolGuardSource, readWallets, accountRow, label, timestamp, purchaseCostFromNotes };
