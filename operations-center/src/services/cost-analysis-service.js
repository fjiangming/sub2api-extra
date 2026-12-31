'use strict';

const { AppError } = require('../errors');
const Decimal = require('decimal.js');
const { DateTime } = require('luxon');
const {
  addUtcDays,
  dateInTimezone,
  parseDateRange,
  number
} = require('./metrics-service');
const { activityRewardSql } = require('./activity-reward');

const GRANULARITIES = new Set(['day', 'week', 'month', 'year']);
const LOTTERY_REWARD_SQL = activityRewardSql('r');
// Subsidy credits are real balance changes, but they are not customer revenue.
// Lottery rewards also contain the word "补贴" in their current note contract;
// keep them in the lottery bucket so the daily deduction is not double-counted.
const SUBSIDY_DEDUCTION_SQL = `
  r.type IN ('balance', 'admin_balance')
  AND COALESCE(r.notes, '') LIKE '%补贴%'
  AND NOT (${LOTTERY_REWARD_SQL})
`;
const AUTOMATIC_INCOME_FILTER_SQL = `
  r.used_at >= $1::date::timestamp AT TIME ZONE $3
  AND r.used_at < $2::date::timestamp AT TIME ZONE $3
  AND r.used_at IS NOT NULL
  AND r.status = 'used'
  AND r.type IN ('balance', 'admin_balance')
  AND r.used_by IS DISTINCT FROM 1
  AND COALESCE(r.notes, '') NOT LIKE '%补贴%'
  AND NOT (${LOTTERY_REWARD_SQL})
  AND $4 = 'CNY'
`;

function supplierCostFailure(error, currency) {
  const status = error?.details?.upstreamStatus;
  const code = error?.details?.upstreamCode || error?.code;
  let reason = '未能取得有效的每日消费数据，请检查供应商监控服务和日志。';
  if (code === 'CURRENCY_RATE_MISSING') {
    reason = `供应商监控缺少 ${currency} 换算汇率，请在供应商监控的“设置与备份 → 运行设置 → 汇率（JSON）”中补全。`;
  } else if (code === 'PROVIDER_MONITOR_NOT_CONFIGURED') {
    reason = '未配置供应商监控地址，请检查运营中心的 PROVIDER_MONITOR_BASE_URL。';
  } else if (code === 'PROVIDER_MONITOR_AUTH_NOT_CONFIGURED' || status === 401 || status === 403) {
    reason = '供应商监控认证未配置或未通过，请核对两个服务的集成 Token，或重新通过管理员 SSO 登录。';
  } else if (status === 404 || status === 405) {
    reason = `供应商监控的每日消费接口不存在或不支持（HTTP ${status}），请配套更新供应商监控并检查反向代理路径。`;
  } else if (code === 'PROVIDER_MONITOR_INVALID_DAILY_COSTS' || code === 'PROVIDER_MONITOR_INVALID_RESPONSE') {
    reason = '供应商监控返回的数据格式不兼容，请核对两个服务的版本及反向代理目标。';
  } else if (code === 'PROVIDER_MONITOR_TIMEOUT') {
    reason = '请求供应商监控超时，请检查服务负载、连接和请求超时设置。';
  } else if (code === 'PROVIDER_MONITOR_UNAVAILABLE') {
    reason = '运营中心无法连接供应商监控，请检查服务地址、容器网络或反向代理。';
  } else if (code === 'SUPPLIER_HISTORY_FETCH_FORBIDDEN') {
    reason = '历史消费只读取已有归档；仅当天归档前一天时允许拉取上游，缺失历史请从备份恢复。';
  } else if (status === 400 || status === 422) {
    reason = `供应商监控拒绝了日期、时区或币种参数（HTTP ${status}），请核对查询条件和服务版本。`;
  } else if (Number.isInteger(status) && status >= 500 && status <= 599) {
    reason = `供应商监控消费接口异常（HTTP ${status}），请检查监控服务及反向代理日志。`;
  }
  return `供应商实际消费暂不可用：${reason}`;
}

function amountFromMinor(value) {
  return number(value) / 100;
}

function publicEntry(entry) {
  const { amountMinor, ...rest } = entry;
  return { ...rest, amount: amountFromMinor(amountMinor) };
}

function redemptionDetails(value) {
  let rows = value;
  if (typeof rows === 'string') {
    try { rows = JSON.parse(rows); } catch { rows = []; }
  }
  if (!Array.isArray(rows)) return [];
  return rows.map(row => ({
    id: String(row.id),
    type: row.type || null,
    value: number(row.value),
    notes: row.notes || '',
    usedAt: row.usedAt || null,
    userId: row.userId == null ? null : String(row.userId)
  }));
}

function utcDate(value) {
  return new Date(`${value}T00:00:00.000Z`);
}

function periodStart(date, granularity) {
  const value = utcDate(date);
  if (granularity === 'week') {
    const day = value.getUTCDay() || 7;
    value.setUTCDate(value.getUTCDate() - day + 1);
  } else if (granularity === 'month') {
    value.setUTCDate(1);
  } else if (granularity === 'year') {
    value.setUTCMonth(0, 1);
  }
  return value.toISOString().slice(0, 10);
}

function nextPeriod(date, granularity) {
  const value = utcDate(date);
  if (granularity === 'day') value.setUTCDate(value.getUTCDate() + 1);
  if (granularity === 'week') value.setUTCDate(value.getUTCDate() + 7);
  if (granularity === 'month') value.setUTCMonth(value.getUTCMonth() + 1, 1);
  if (granularity === 'year') value.setUTCFullYear(value.getUTCFullYear() + 1, 0, 1);
  return value.toISOString().slice(0, 10);
}

function periodLabel(start, granularity, end = start) {
  if (granularity === 'day') return start.slice(5);
  if (granularity === 'month') return start.slice(0, 7);
  if (granularity === 'year') return start.slice(0, 4);
  return `${start.slice(5)} ~ ${end.slice(5)}`;
}

function createPeriods(range, granularity) {
  const periods = [];
  let cursor = periodStart(range.start, granularity);
  while (cursor <= range.end) {
    const next = nextPeriod(cursor, granularity);
    const start = cursor < range.start ? range.start : cursor;
    const end = addUtcDays(next, -1) > range.end ? range.end : addUtcDays(next, -1);
    periods.push({
      key: cursor,
      label: periodLabel(start, granularity, end),
      start,
      end,
      automaticRevenue: 0,
      manualRevenue: 0,
      revenue: 0,
      expense: 0,
      profit: 0,
      lotteryReward: 0,
      subsidy: 0,
      otherDeductions: 0,
      balanceConsumption: null,
      consumptionProfit: null,
      consumptionComplete: false,
      transactions: 0,
      incomeCount: 0,
      expenseCount: 0,
      margin: null
    });
    cursor = next;
  }
  return periods;
}

function parseReportInput(input, config) {
  const range = parseDateRange(input, {
    maxDays: 3650,
    defaultDays: 30,
    today: dateInTimezone(config.financeTimezone)
  });
  const granularity = String(input.granularity || 'day').toLowerCase();
  if (!GRANULARITIES.has(granularity)) {
    throw new AppError('INVALID_GRANULARITY', '统计粒度必须是 day、week、month 或 year', { status: 400 });
  }
  const currency = String(input.currency || 'CNY').trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9_-]{0,11}$/.test(currency)) {
    throw new AppError('INVALID_CURRENCY', '币种格式无效', { status: 400 });
  }
  return { range, granularity, currency };
}

function profitMargin(profit, siteConsumption) {
  return profit != null && siteConsumption > 0
    ? new Decimal(profit).div(siteConsumption).times(100).toDecimalPlaces(2).toNumber() : null;
}

function dailyProfitRow(row, poolMaintenanceCost) {
  const { siteConsumption, supplierConsumption } = row;
  const lotteryReward = Object.hasOwn(row, 'lotteryReward') ? row.lotteryReward : 0;
  const subsidy = Object.hasOwn(row, 'subsidy') ? row.subsidy : 0;
  const complete = row.complete === true && siteConsumption != null && supplierConsumption != null &&
    lotteryReward != null && subsidy != null && poolMaintenanceCost != null;
  const profit = complete ? new Decimal(siteConsumption).minus(supplierConsumption)
    .minus(poolMaintenanceCost).minus(lotteryReward).minus(subsidy).toDecimalPlaces(8).toNumber() : null;
  const otherDeductions = poolMaintenanceCost != null && lotteryReward != null && subsidy != null
    ? new Decimal(poolMaintenanceCost).plus(lotteryReward).plus(subsidy).toDecimalPlaces(8).toNumber() : null;
  return { ...row, lotteryReward, subsidy, poolMaintenanceCost, otherDeductions, complete, profit,
    margin: profitMargin(profit, siteConsumption) };
}

function supplierDay(item, selfIds) {
  const amount = value => (typeof value === 'number' || typeof value === 'string') &&
    value !== '' && new Decimal(value).isFinite() && new Decimal(value).gte(0);
  const providers = (Array.isArray(item.providers) ? item.providers : []).map(({ selfManaged, ...provider }) =>
    selfIds.has(provider.id) ? { ...provider, selfManaged: true } : provider);
  const unique = providers.length > 0 && providers.every(provider => typeof provider.id === 'string' && provider.id.trim()) &&
    new Set(providers.map(provider => provider.id)).size === providers.length;
  const verified = provider => provider.complete === true && amount(provider.cost);
  const sum = rows => rows.reduce((total, provider) => total.plus(provider.cost), new Decimal(0));
  const complete = item.complete === true && amount(item.cost) && unique && providers.every(verified) &&
    sum(providers).minus(item.cost).abs().lte('0.00000001');
  const monitoredTotals = { complete, cost: complete ? new Decimal(item.cost).toDecimalPlaces(8).toNumber() : null,
    requests: item.requests ?? null };
  const external = providers.filter(provider => !provider.selfManaged);
  if (external.length === providers.length) return { date: item.date, ...monitoredTotals, providers };

  // Keep the original monitor totals for archive validation. Only explicitly self-managed
  // accounts may lack a valuation; a contradictory or incomplete external total stays unknown.
  const missing = provider => provider.complete === false && provider.cost === null;
  const partial = unique && !item.inconsistent && item.complete === false && item.cost === null &&
    providers.some(missing) && providers.every(provider => verified(provider) || missing(provider));
  const externalComplete = complete || (partial && external.every(verified));
  if (!complete && !partial) monitoredTotals.inconsistent = true;
  return { date: item.date, providers, monitoredTotals, complete: externalComplete,
    cost: externalComplete ? sum(external).toDecimalPlaces(8).toNumber() : null,
    requests: external.every(provider => Number.isSafeInteger(provider.requests))
      ? external.reduce((total, provider) => total + provider.requests, 0) : null };
}

function dailyProfitReport(items, { range, currency, timezone, granularity = 'day', generatedAt = new Date().toISOString() }, notices = []) {
  const normalizedItems = items.map(row => {
    const normalized = { ...row };
    if (!Object.hasOwn(normalized, 'lotteryReward')) normalized.lotteryReward = 0;
    if (!Object.hasOwn(normalized, 'subsidy')) normalized.subsidy = 0;
    if (!Object.hasOwn(normalized, 'poolMaintenanceCost')) normalized.poolMaintenanceCost = 0;
    normalized.otherDeductions = normalized.poolMaintenanceCost != null && normalized.lotteryReward != null && normalized.subsidy != null
      ? new Decimal(normalized.poolMaintenanceCost).plus(normalized.lotteryReward).plus(normalized.subsidy).toDecimalPlaces(8).toNumber() : null;
    if (!Array.isArray(normalized.lotteryDetails)) normalized.lotteryDetails = [];
    if (!Array.isArray(normalized.subsidyDetails)) normalized.subsidyDetails = [];
    return normalized;
  });
  const sum = (rows, key) => rows.every(row => row[key] != null)
    ? rows.reduce((total, row) => total.plus(row[key]), new Decimal(0)).toDecimalPlaces(8).toNumber() : null;
  const totals = rows => {
    const siteConsumption = sum(rows, 'siteConsumption');
    const lotteryReward = sum(rows, 'lotteryReward');
    const subsidy = sum(rows, 'subsidy');
    const profit = sum(rows, 'profit');
    const poolMaintenanceCost = sum(rows, 'poolMaintenanceCost');
    const otherDeductions = poolMaintenanceCost != null && lotteryReward != null && subsidy != null
      ? new Decimal(poolMaintenanceCost).plus(lotteryReward).plus(subsidy).toDecimalPlaces(8).toNumber() : null;
    return { siteConsumption, supplierConsumption: sum(rows, 'supplierConsumption'),
      poolMaintenanceCost, lotteryReward, subsidy, otherDeductions, profit,
      margin: profitMargin(profit, siteConsumption) };
  };
  const buckets = new Map();
  for (const row of normalizedItems) {
    const key = periodStart(row.date, granularity);
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(row);
  }
  const periods = createPeriods(range, granularity).map(period => ({
    key: period.key, label: period.label, start: period.start, end: period.end,
    ...totals(buckets.get(period.key) || []),
    complete: (buckets.get(period.key) || []).every(row => row.complete)
  }));
  return { range, currency, timezone, granularity, generatedAt,
    supplierSource: 'upstream_daily_summary', supplierScope: 'account', providerFilter: 'scheduled_enabled',
    summary: { ...totals(normalizedItems), days: normalizedItems.length, completeDays: normalizedItems.filter(row => row.complete).length },
    completeSubtotal: totals(normalizedItems.filter(row => row.complete)),
    periods, items: [...normalizedItems].sort((a, b) => b.date.localeCompare(a.date)), notices: [...new Set(notices)] };
}

function parsePagination(input = {}) {
  const page = input.page == null || input.page === '' ? 1 : Number(input.page);
  const pageSize = input.pageSize == null || input.pageSize === '' ? 20 : Number(input.pageSize);
  if (!Number.isInteger(page) || page < 1 || page > 1000000 ||
      !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) {
    throw new AppError('INVALID_PAGINATION', '分页参数无效', { status: 400 });
  }
  return { page, pageSize, offset: (page - 1) * pageSize };
}

function parseAutomaticIncomeInput(input, config) {
  const report = parseReportInput(input, config);
  const pagination = parsePagination(input);
  const search = String(input.search || '').trim();
  if (search.length > 100) {
    throw new AppError('INVALID_SEARCH', '搜索内容不能超过 100 个字符', { status: 400 });
  }
  return { ...report, ...pagination, search };
}

function parseAutomaticIncomeUserKey(value) {
  const key = String(value || '').trim();
  if (key === 'unassigned') return { userKey: key, userId: null };
  if (!/^[1-9]\d{0,18}$/.test(key) || BigInt(key) > 9223372036854775807n) {
    throw new AppError('INVALID_USER_ID', '用户 ID 无效', { status: 400 });
  }
  return { userKey: key, userId: key };
}

function paginationResult(page, pageSize, total) {
  return {
    page,
    pageSize,
    total,
    totalPages: Math.ceil(total / pageSize),
    hasPrevious: page > 1,
    hasNext: page * pageSize < total
  };
}

class CostAnalysisService {
  constructor({ pool, inspector, config, store, providerMonitor, sub2api, now = () => new Date() }) {
    this.pool = pool;
    this.inspector = inspector;
    this.config = config;
    this.store = store;
    this.providerMonitor = providerMonitor;
    this.sub2api = sub2api;
    this.now = now;
  }

  async getProviders({ refresh = false, accessToken = null } = {}) {
    const cached = this.store.providers();
    const lastAttempt = cached.sync.attemptedAt || cached.sync.syncedAt;
    const age = lastAttempt ? Date.now() - Date.parse(lastAttempt) : Number.POSITIVE_INFINITY;
    const shouldRefresh = refresh || (this.providerMonitor.configured() && age > 5 * 60000);
    if (!shouldRefresh) return { ...cached, configured: this.providerMonitor.configured() };

    try {
      let token = accessToken;
      if (!this.providerMonitor.integrationToken && !token && this.sub2api?.configured()) {
        token = await this.sub2api.login();
      }
      const items = await this.providerMonitor.listProviders(token);
      await this.store.replaceProviders(items);
    } catch (error) {
      await this.store.recordProviderSyncFailure(error.message);
    }
    return { ...this.store.providers(), configured: this.providerMonitor.configured() };
  }

  listExpenses(input = {}) {
    const start = input.start || '0000-01-01';
    const end = input.end || '9999-12-31';
    const currency = input.currency ? String(input.currency).toUpperCase() : null;
    return this.store.entries()
      .filter((entry) => entry.date >= start && entry.date <= end && (!currency || entry.currency === currency))
      .sort((left, right) => right.date.localeCompare(left.date) || right.createdAt.localeCompare(left.createdAt))
      .map(publicEntry);
  }

  listCustomItems() {
    return [...new Set(this.store.entries()
      .filter((entry) => entry.kind === 'custom')
      .map((entry) => entry.name))]
      .sort((left, right) => left.localeCompare(right, 'zh-CN'));
  }

  listIncomes(input = {}) {
    const start = input.start || '0000-01-01';
    const end = input.end || '9999-12-31';
    const currency = input.currency ? String(input.currency).trim().toUpperCase() : null;
    return this.store.incomeEntries()
      .filter((entry) => entry.date >= start && entry.date <= end && (!currency || entry.currency === currency))
      .sort((left, right) => right.date.localeCompare(left.date) || right.createdAt.localeCompare(left.createdAt))
      .map(publicEntry);
  }

  listIncomeItems() {
    return [...new Set(this.store.incomeEntries().map((entry) => entry.name))]
      .sort((left, right) => left.localeCompare(right, 'zh-CN'));
  }

  async createExpense(input, actor) {
    const normalized = this.#normalizeExpense(input, null);
    return publicEntry(await this.store.createEntry({
      ...normalized,
      createdBy: actor || 'administrator',
      updatedBy: actor || 'administrator'
    }));
  }

  async updateExpense(id, input, actor) {
    const existing = this.store.entries().find((entry) => entry.id === id);
    if (!existing) throw new AppError('COST_ENTRY_NOT_FOUND', '支出记录不存在', { status: 404 });
    const normalized = this.#normalizeExpense(input, existing);
    return publicEntry(await this.store.updateEntry(id, {
      ...normalized,
      updatedBy: actor || 'administrator'
    }));
  }

  async deleteExpense(id) {
    return publicEntry(await this.store.deleteEntry(id));
  }

  async createIncome(input, actor) {
    const normalized = this.#normalizeIncome(input);
    return publicEntry(await this.store.createIncomeEntry({
      ...normalized,
      createdBy: actor || 'administrator',
      updatedBy: actor || 'administrator'
    }));
  }

  async updateIncome(id, input, actor) {
    if (!this.store.incomeEntries().some((entry) => entry.id === id)) {
      throw new AppError('COST_INCOME_NOT_FOUND', '手工收入记录不存在', { status: 404 });
    }
    return publicEntry(await this.store.updateIncomeEntry(id, {
      ...this.#normalizeIncome(input),
      updatedBy: actor || 'administrator'
    }));
  }

  async deleteIncome(id) {
    return publicEntry(await this.store.deleteIncomeEntry(id));
  }

  async getAutomaticIncomeUsers(input = {}) {
    const { range, currency, page, pageSize, offset, search } = parseAutomaticIncomeInput(input, this.config);
    await this.#requireAutomaticIncomeTables();
    const params = [
      range.start, range.endExclusive, this.config.financeTimezone, currency,
      search, pageSize, offset
    ];
    const searchSql = `
      AND (
        $5 = ''
        OR COALESCE(u.email, '') ILIKE '%' || $5 || '%'
        OR COALESCE(u.username, '') ILIKE '%' || $5 || '%'
        OR COALESCE(r.used_by::text, '') ILIKE '%' || $5 || '%'
        OR (r.used_by IS NULL AND '关联用户缺失' ILIKE '%' || $5 || '%')
      )
    `;
    const [summaryResult, usersResult] = await Promise.all([
      this.pool.query(`
        WITH user_totals AS (
          SELECT r.used_by,
                 COUNT(*) AS transactions,
                 COALESCE(SUM(r.value), 0) AS total_income
          FROM redeem_codes r
          LEFT JOIN users u ON u.id = r.used_by
          WHERE ${AUTOMATIC_INCOME_FILTER_SQL}
            ${searchSql}
          GROUP BY r.used_by
        )
        SELECT COUNT(*) AS total_users,
               COALESCE(SUM(transactions), 0) AS transactions,
               COALESCE(SUM(total_income), 0) AS total_income
        FROM user_totals
      `, params.slice(0, 5)),
      this.pool.query(`
        SELECT r.used_by::text AS user_id,
               MAX(u.email) AS email,
               MAX(NULLIF(u.username, '')) AS username,
               (MAX(u.deleted_at) IS NOT NULL) AS user_deleted,
               (r.used_by IS NOT NULL AND MAX(u.id) IS NULL) AS user_missing,
               COUNT(*) AS transactions,
               COALESCE(SUM(r.value), 0) AS total_income,
               MIN(r.used_at) AS first_used_at,
               MAX(r.used_at) AS last_used_at
        FROM redeem_codes r
        LEFT JOIN users u ON u.id = r.used_by
        WHERE ${AUTOMATIC_INCOME_FILTER_SQL}
          ${searchSql}
        GROUP BY r.used_by
        ORDER BY total_income DESC, last_used_at DESC NULLS LAST, r.used_by ASC NULLS LAST
        LIMIT $6 OFFSET $7
      `, params)
    ]);
    const summary = summaryResult.rows[0] || {};
    const totalUsers = number(summary.total_users);
    return {
      range,
      currency,
      timezone: this.config.financeTimezone,
      search,
      summary: {
        users: totalUsers,
        transactions: number(summary.transactions),
        totalIncome: Number(number(summary.total_income).toFixed(8))
      },
      pagination: paginationResult(page, pageSize, totalUsers),
      items: usersResult.rows.map((row) => ({
        userKey: row.user_id == null ? 'unassigned' : String(row.user_id),
        userId: row.user_id == null ? null : String(row.user_id),
        email: row.email || null,
        username: row.username || null,
        deleted: row.user_deleted === true || row.user_deleted === 'true',
        missing: row.user_id == null || row.user_missing === true || row.user_missing === 'true',
        transactions: number(row.transactions),
        totalIncome: Number(number(row.total_income).toFixed(8)),
        firstUsedAt: row.first_used_at || null,
        lastUsedAt: row.last_used_at || null
      }))
    };
  }

  async getAutomaticIncomeRecords(userKey, input = {}) {
    const { range, currency, page, pageSize, offset } = parseAutomaticIncomeInput(input, this.config);
    const user = parseAutomaticIncomeUserKey(userKey);
    await this.#requireAutomaticIncomeTables();
    const params = [
      range.start, range.endExclusive, this.config.financeTimezone, currency,
      user.userId, pageSize, offset
    ];
    const userFilterSql = `
      AND (($5::bigint IS NULL AND r.used_by IS NULL) OR r.used_by = $5::bigint)
    `;
    const [summaryResult, recordsResult, userResult] = await Promise.all([
      this.pool.query(`
        SELECT COUNT(*) AS transactions,
               COALESCE(SUM(r.value), 0) AS total_income,
               MIN(r.used_at) AS first_used_at,
               MAX(r.used_at) AS last_used_at
        FROM redeem_codes r
        WHERE ${AUTOMATIC_INCOME_FILTER_SQL}
          ${userFilterSql}
      `, params.slice(0, 5)),
      this.pool.query(`
        SELECT r.id::text AS id,
               r.code,
               r.type,
               r.value,
               r.notes,
               r.used_at,
               r.created_at
        FROM redeem_codes r
        WHERE ${AUTOMATIC_INCOME_FILTER_SQL}
          ${userFilterSql}
        ORDER BY r.used_at DESC, r.id DESC
        LIMIT $6 OFFSET $7
      `, params),
      user.userId == null
        ? Promise.resolve({ rows: [] })
        : this.pool.query(`
            SELECT id::text AS id, email, NULLIF(username, '') AS username, deleted_at
            FROM users
            WHERE id = $1::bigint
          `, [user.userId])
    ]);
    const summary = summaryResult.rows[0] || {};
    const total = number(summary.transactions);
    const userRow = userResult.rows[0];
    return {
      range,
      currency,
      timezone: this.config.financeTimezone,
      user: userRow ? {
        userKey: String(userRow.id),
        userId: String(userRow.id),
        email: userRow.email || null,
        username: userRow.username || null,
        deleted: Boolean(userRow.deleted_at),
        missing: false
      } : {
        userKey: user.userKey,
        userId: user.userId,
        email: null,
        username: null,
        deleted: false,
        missing: true
      },
      summary: {
        transactions: total,
        totalIncome: Number(number(summary.total_income).toFixed(8)),
        firstUsedAt: summary.first_used_at || null,
        lastUsedAt: summary.last_used_at || null
      },
      pagination: paginationResult(page, pageSize, total),
      items: recordsResult.rows.map((row) => ({
        id: String(row.id),
        code: row.code,
        type: row.type,
        value: Number(number(row.value).toFixed(8)),
        notes: row.notes || '',
        usedAt: row.used_at || null,
        createdAt: row.created_at || null
      }))
    };
  }

  async getDailyProfit(input = {}, { accessToken = null, supplierReader = null, supplyPolicy = {}, signal = null } = {}) {
    const { range, currency, granularity } = parseReportInput(input, this.config);
    const [site, supplier, lottery] = await Promise.all([
      this.#dailyBalanceConsumption(range, currency),
      currency !== 'CNY' ? { items: [], notice: '主站消费没有币种字段，每日真实收入仅适用于 CNY。' } :
        supplyPolicy.selfOnly ? { items: [] } : this.#supplierDailyCosts(range, currency, accessToken,
          input.refresh === '1' || input.refresh === true, supplierReader, signal, new Set(supplyPolicy.selfProviderIds)),
      currency === 'CNY' ? this.#dailyLotteryRewards(range) :
        { rows: [], notice: '抽奖奖励扣除仅适用于 CNY。' }
    ]);
    const siteByDate = new Map(site.rows.map((row) => [row.date, row]));
    const supplierByDate = new Map(supplier.items.map((row) => [row.date, row]));
    const lotteryByDate = new Map(lottery.rows.map((row) => [row.date, row]));
    const items = [];
    for (let date = range.start; date <= range.end; date = addUtcDays(date, 1)) {
      const usage = siteByDate.get(date);
      const upstream = currency === 'CNY' && supplyPolicy.selfOnly
        ? { complete: true, cost: 0, requests: 0, selfOnly: true } : supplierByDate.get(date);
      const lotteryRow = lotteryByDate.get(date);
      const siteComplete = currency === 'CNY' && usage?.complete === true;
      const supplierComplete = upstream?.complete === true;
      const lotteryComplete = currency === 'CNY' && lotteryRow?.complete === true;
      const subsidyComplete = currency === 'CNY' && lotteryRow?.subsidyComplete === true;
      const siteConsumption = siteComplete ? new Decimal(usage.site_consumption).toDecimalPlaces(8).toNumber() : null;
      const supplierConsumption = supplierComplete ? upstream.cost : null;
      const lotteryReward = lotteryComplete ? new Decimal(lotteryRow.lottery_reward).toDecimalPlaces(8).toNumber() : null;
      const subsidy = subsidyComplete ? new Decimal(lotteryRow.subsidy).toDecimalPlaces(8).toNumber() : null;
      const accountingSource = this.accounting ? await this.accounting.collectDay(date) : undefined;
      items.push(dailyProfitRow({ date, siteConsumption, supplierConsumption, lotteryReward,
        subsidy,
        lotteryDetails: lotteryRow?.lotteryDetails || [], subsidyDetails: lotteryRow?.subsidyDetails || [],
        ...(accountingSource ? { accountingSource } : {}),
        ...(upstream?.selfOnly ? { selfOnly: true } : {}),
        ...(upstream?.monitoredTotals ? { monitoredTotals: upstream.monitoredTotals } : {}),
        siteRequests: usage ? number(usage.site_requests) : null,
        supplierRequests: upstream?.requests ?? null,
        siteComplete, supplierComplete, lotteryComplete, subsidyComplete,
        complete: siteComplete && supplierComplete && lotteryComplete && subsidyComplete,
        providers: upstream?.providers || [],
        notices: [...(site.notice ? ['主站消费无法核验，请检查用量表、明细覆盖和所选币种。'] : []),
          ...(supplier.failures || []).filter(failure => failure.date === date || !failure.date).map(failure => failure.notice),
          ...(lottery.notice ? [lottery.notice] : [])],
        status: currency !== 'CNY' ? 'unsupported_currency' :
          !siteComplete ? 'site_incomplete' : !supplierComplete ? 'supplier_incomplete' :
            !lotteryComplete || !subsidyComplete ? 'lottery_incomplete' : 'complete'
      }, currency === 'CNY' ? 0 : null));
    }
    return dailyProfitReport(items, { range, currency, granularity, timezone: this.config.financeTimezone }, [
        ...(site.notice ? ['主站消费无法核验，请检查用量表、明细覆盖和所选币种。'] : []),
        ...(supplier.notice ? [supplier.notice] : []),
        ...(lottery.notice ? [lottery.notice] : [])
      ]);
  }

  assertSupplierFetch(query, archiveDate = null) {
    const local = DateTime.fromJSDate(this.now(), { zone: this.config.financeTimezone });
    const today = local.toISODate(), yesterday = local.minus({ days: 1 }).toISODate();
    // Historical upstream reads are ONLY allowed while archiving yesterday today.
    // Recalculations must inject stored supplier values; never fall back to upstream.
    // Today's live view is the only other permitted upstream read.
    if (query.from !== query.to || (query.from !== today &&
        !(archiveDate === yesterday && query.from === yesterday && local.hour >= 1))) {
      throw new AppError('SUPPLIER_HISTORY_FETCH_FORBIDDEN', '历史供应商消费禁止重新拉取', { status: 409 });
    }
  }

  async createSupplierDailyCostsReader(accessToken = null, { signal, archiveDate = null } = {}) {
    if (!this.providerMonitor?.configured()) throw new AppError('PROVIDER_MONITOR_NOT_CONFIGURED', 'not configured');
    let reader;
    return async (query, options = {}) => {
      this.assertSupplierFetch(query, archiveDate);
      const activeSignal = options.signal || signal;
      activeSignal?.throwIfAborted();
      if (!reader) {
        let token = accessToken;
        if (!this.providerMonitor.integrationToken && !token && this.sub2api?.configured()) token = await this.sub2api.login();
        activeSignal?.throwIfAborted();
        reader = await this.providerMonitor.createDailyCostsReader(token, { signal: activeSignal });
      }
      // Recheck after authentication: the finance date may have changed while waiting.
      this.assertSupplierFetch(query, archiveDate);
      activeSignal?.throwIfAborted();
      return reader(query, { ...options, signal: activeSignal });
    };
  }

  async getSupplierDailyCost(date, providerId, accessToken = null, { signal, supplierReader = null } = {}) {
    const read = supplierReader || await this.createSupplierDailyCostsReader(accessToken, { signal });
    signal?.throwIfAborted();
    const report = await read({ from: date, to: date, currency: 'CNY',
      timezone: this.config.financeTimezone, connectionId: providerId, refresh: '1' }, { signal });
    if (report?.source !== 'upstream_daily_summary' || report.scope !== 'account' ||
        report.providerFilter !== 'scheduled_enabled' || report.timezone !== this.config.financeTimezone ||
        report.currency !== 'CNY' || report.range?.start !== date || report.range?.end !== date ||
        !Array.isArray(report.items) || report.items.length !== 1 || report.items[0]?.date !== date) {
      throw new AppError('PROVIDER_MONITOR_INVALID_DAILY_COSTS', 'invalid supplier report', { status: 502 });
    }
    const provider = (report.items[0].providers || []).find((item) => String(item.id) === String(providerId));
    if (!provider) throw new AppError('PROVIDER_NOT_FOUND', '供应商账号不存在或未启用定时检查', { status: 404 });
    return { date, provider };
  }

  async #supplierDailyCosts(range, currency, accessToken, refresh, supplierReader, signal, selfIds) {
    const items = [];
    const failures = [];
    try {
      const read = supplierReader || await this.createSupplierDailyCostsReader(accessToken, { signal });
      let consecutiveFailures = 0;
      for (let date = range.start; date <= range.end; date = addUtcDays(date, 1)) {
        try {
          signal?.throwIfAborted();
          const report = await read({ from: date, to: date, currency, timezone: this.config.financeTimezone,
            ...(refresh ? { refresh: '1' } : {}) }, { signal });
          if (report?.source !== 'upstream_daily_summary' || report.scope !== 'account' ||
              report.providerFilter !== 'scheduled_enabled' || report.timezone !== this.config.financeTimezone ||
              report.currency !== currency || report.range?.start !== date || report.range?.end !== date ||
              !Array.isArray(report.items) || report.items.length !== 1 || report.items[0]?.date !== date) {
            throw new AppError('PROVIDER_MONITOR_INVALID_DAILY_COSTS', 'invalid supplier report');
          }
          items.push(supplierDay(report.items[0], selfIds));
          consecutiveFailures = 0;
        } catch (error) {
          failures.push({ date, notice: supplierCostFailure(error, currency) });
          consecutiveFailures += 1;
          const status = error?.details?.upstreamStatus;
          const code = error?.details?.upstreamCode || error?.code;
          const globalFailure = ['CURRENCY_RATE_MISSING', 'PROVIDER_MONITOR_AUTH_NOT_CONFIGURED',
            'PROVIDER_MONITOR_NOT_CONFIGURED'].includes(code) || [400, 401, 403, 404, 405, 422].includes(status);
          if (globalFailure || consecutiveFailures >= 3) {
            if (date < range.end) failures.push({ notice: `${addUtcDays(date, 1)} 至 ${range.end} 暂停查询，请修复后刷新。` });
            break;
          }
        }
      }
      return { items, failures, notice: failures.length ? `${failures.filter((failure) => failure.date)
        .map((failure) => failure.date).join('、')} 获取失败。${[...new Set(failures.map((failure) => failure.notice))].join(' ')}` : null };
    } catch (error) {
      return { items, failures: [{ notice: supplierCostFailure(error, currency) }], notice: supplierCostFailure(error, currency) };
    }
  }

  async getReport(input = {}) {
    const { range, granularity, currency } = parseReportInput(input, this.config);
    const includeConsumption = input.include_consumption !== '0';
    await this.#requireAutomaticIncomeTables();
    const [automaticIncomeResult, balanceResult, consumptionResult] = await Promise.all([
      this.pool.query(`
        SELECT (r.used_at AT TIME ZONE $3)::date::text AS date,
               COUNT(*) AS transactions,
               COALESCE(SUM(r.value), 0) AS revenue
        FROM redeem_codes r
        WHERE ${AUTOMATIC_INCOME_FILTER_SQL}
        GROUP BY 1 ORDER BY 1
      `, [range.start, range.endExclusive, this.config.financeTimezone, currency]),
      this.pool.query(`
        SELECT COALESCE(SUM(balance), 0) AS user_balance,
               COUNT(*) AS balance_users
        FROM users
        WHERE id <> 1
          AND deleted_at IS NULL
      `),
      includeConsumption ? this.#dailyBalanceConsumption(range, currency) : Promise.resolve({ rows: [] })
    ]);
    const rows = automaticIncomeResult.rows;

    const periods = createPeriods(range, granularity);
    const periodMap = new Map(periods.map((period) => [period.key, period]));
    const consumptionByDate = new Map(consumptionResult.rows.map((row) => [row.date, row]));
    for (const row of rows) {
      const period = periodMap.get(periodStart(row.date, granularity));
      if (!period) continue;
      period.automaticRevenue += number(row.revenue);
      period.transactions += number(row.transactions);
    }

    const breakdownMap = new Map();
    const incomeBreakdownMap = new Map();
    const incomes = this.store.incomeEntries().filter((entry) =>
      entry.date >= range.start && entry.date <= range.end && entry.currency === currency
    );
    for (const entry of incomes) {
      const amount = amountFromMinor(entry.amountMinor);
      const period = periodMap.get(periodStart(entry.date, granularity));
      if (period) {
        period.manualRevenue += amount;
        period.incomeCount += 1;
      }
      const current = incomeBreakdownMap.get(entry.name) || {
        name: entry.name,
        amount: 0,
        count: 0,
        percentage: 0
      };
      current.amount += amount;
      current.count += 1;
      incomeBreakdownMap.set(entry.name, current);
    }

    const expenses = this.store.entries().filter((entry) =>
      entry.date >= range.start && entry.date <= range.end && entry.currency === currency
    );
    for (const entry of expenses) {
      const amount = amountFromMinor(entry.amountMinor);
      const period = periodMap.get(periodStart(entry.date, granularity));
      if (period) {
        period.expense += amount;
        period.expenseCount += 1;
      }
      const identity = entry.kind === 'provider' ? `provider:${entry.providerId}` : `custom:${entry.name}`;
      const current = breakdownMap.get(identity) || {
        kind: entry.kind,
        providerId: entry.providerId || null,
        name: entry.name,
        amount: 0,
        count: 0,
        percentage: 0
      };
      current.amount += amount;
      current.count += 1;
      breakdownMap.set(identity, current);
    }

    let automaticRevenue = 0;
    let manualRevenue = 0;
    let expense = 0;
    let transactions = 0;
    for (const period of periods) {
      automaticRevenue += period.automaticRevenue;
      manualRevenue += period.manualRevenue;
      expense += period.expense;
      transactions += period.transactions;
      period.automaticRevenue = Number(period.automaticRevenue.toFixed(2));
      period.manualRevenue = Number(period.manualRevenue.toFixed(2));
      period.revenue = Number((period.automaticRevenue + period.manualRevenue).toFixed(2));
      period.expense = Number(period.expense.toFixed(2));
      period.profit = Number((period.revenue - period.expense).toFixed(2));
      period.margin = period.revenue ? Number((period.profit / period.revenue * 100).toFixed(2)) : null;
      let consumption = 0;
      let complete = true;
      for (let date = period.start; date <= period.end; date = addUtcDays(date, 1)) {
        const row = consumptionByDate.get(date);
        complete = complete && row?.complete === true;
        consumption += number(row?.balance_consumption);
      }
      period.consumptionComplete = complete;
      if (complete) {
        period.balanceConsumption = Number(consumption.toFixed(8));
        period.consumptionProfit = Number((consumption - period.expense).toFixed(8));
      }
    }
    automaticRevenue = Number(automaticRevenue.toFixed(2));
    manualRevenue = Number(manualRevenue.toFixed(2));
    const revenue = Number((automaticRevenue + manualRevenue).toFixed(2));
    expense = Number(expense.toFixed(2));
    const profit = Number((revenue - expense).toFixed(2));
    const balanceApplies = currency === 'CNY';
    const userBalance = balanceApplies
      ? Number(number(balanceResult.rows[0]?.user_balance).toFixed(2))
      : null;
    const balanceUsers = balanceApplies ? number(balanceResult.rows[0]?.balance_users) : null;
    const actualProfit = balanceApplies ? Number((profit - userBalance).toFixed(2)) : null;
    const actualMargin = balanceApplies && revenue
      ? Number((actualProfit / revenue * 100).toFixed(2))
      : null;
    const breakdown = [...breakdownMap.values()]
      .map((row) => ({
        ...row,
        amount: Number(row.amount.toFixed(2)),
        percentage: expense ? Number((row.amount / expense * 100).toFixed(2)) : 0
      }))
      .sort((left, right) => right.amount - left.amount || left.name.localeCompare(right.name, 'zh-CN'));
    const incomeBreakdown = [...incomeBreakdownMap.values()]
      .map((row) => ({
        ...row,
        amount: Number(row.amount.toFixed(2)),
        percentage: manualRevenue ? Number((row.amount / manualRevenue * 100).toFixed(2)) : 0
      }))
      .sort((left, right) => right.amount - left.amount || left.name.localeCompare(right.name, 'zh-CN'));

    return {
      range,
      granularity,
      currency,
      timezone: this.config.financeTimezone,
      summary: {
        automaticRevenue,
        manualRevenue,
        revenue,
        expense,
        profit,
        margin: revenue ? Number((profit / revenue * 100).toFixed(2)) : null,
        userBalance,
        balanceUsers,
        actualProfit,
        actualMargin,
        transactions,
        incomeCount: incomes.length,
        expenseCount: expenses.length,
        averageTransaction: transactions ? Number((automaticRevenue / transactions).toFixed(2)) : null
      },
      periods,
      breakdown,
      incomeBreakdown,
      notices: !includeConsumption ? [] : consumptionResult.notice ? [consumptionResult.notice] :
        periods.some((period) => !period.consumptionComplete)
          ? ['部分日期的用量明细不完整或无法核验，余额消费与实际利润趋势留空；支出仍完整展示。'] : [],
      caveats: [
        '自动收入只统计 Sub2API 兑换页面中已使用的余额记录（balance、admin_balance），排除用户 ID 1、补贴记录及新旧充值抽奖奖励，以 used_at 归属日期；每条记录只统计一次。',
        '并发、管理员并发调整、订阅和邀请记录不是金额，均不计入自动收入。',
        '管理员为其他用户增加余额会增加自动收入，扣减余额等负数记录会冲减自动收入；admin_balance 也可能是赠送或纠错，并不必然代表现金实收。',
        '同一笔线下充值若已录入手工收入，请删除对应手工记录，避免与管理员余额调整记录重复统计。',
        '兑换记录没有币种字段，自动收入统一按 CNY 归集；其他币种报表仅包含对应币种的手工收支。',
        '支付订单不会与兑换记录叠加；总收入为自动收入与手工收入之和，平均金额仅使用自动收入计算。',
        '支出按手工台账的发生日期归集；不同币种不会自动换算。',
        '利润为总收入减手工支出，不包含税费，也不扣除退款估算。',
        '用户总余额是当前未删除用户的 balance 合计并排除 ID 1；实际利润为利润减用户总余额，余额是当前快照且不随查询日期回溯。',
        '消费毛利为主站全部 usage_logs.actual_cost（排除 ID 1，包含订阅）减外采供应商消费和其余扣除项（号池维护、当日充值抽奖奖励及补贴）；不扣其他手工支出或当前余额，毛利率以主站消费为分母。',
        '按资金时区每天 01:00 首次归档前一日，当天实时查询；历史重算复用原供应商消费、范围、倍率和汇率，更早消费缺口需从备份恢复。',
        '供应商汇总按完整历史充值倍率和配置汇率折算；缺失、异常或主站明细不完整时保持待核验，不以零成本推断利润；周期内任一天未知，趋势保留空缺。',
        '充值抽奖奖励和备注包含“补贴”的余额入账按兑换记录的 used_at 资金日统计，均作为赠送成本从消费毛利中扣除；抽奖奖励与补贴分别归档，旧日报会在升级后自动补算。',
        '自动收入直接依赖 Sub2API 当前兑换记录；源记录被删除后，历史报表会同步减少。'
      ]
    };
  }

  async #dailyBalanceConsumption(range, currency) {
    if (currency !== 'CNY') {
      return { rows: [], notice: '余额消费与实际利润趋势仅适用于 CNY；当前币种仅展示支出。' };
    }
    const missing = await this.inspector.requireTables(['usage_logs', 'usage_dashboard_daily']);
    if (missing.length) {
      return { rows: [], notice: '缺少用量明细或日汇总表，暂无法核验余额消费与实际利润；支出仍完整展示。' };
    }
    // Coverage uses full usage days, including days crossing the finance timezone boundary.
    const { rows } = await this.pool.query(`
      WITH bounds AS (
        SELECT ($1::date::timestamp AT TIME ZONE $3 AT TIME ZONE $4)::date AS first_date,
               (($2::date::timestamp AT TIME ZONE $3 - INTERVAL '1 microsecond') AT TIME ZONE $4)::date AS last_date
      ), retained_usage AS MATERIALIZED (
        SELECT created_at, user_id, billing_type, actual_cost
        FROM usage_logs, bounds
        WHERE created_at >= bounds.first_date::timestamp AT TIME ZONE $4
          AND created_at < (bounds.last_date + 1)::timestamp AT TIME ZONE $4
      ), detail_counts AS (
        SELECT (created_at AT TIME ZONE $4)::date AS date, COUNT(*) AS requests
        FROM retained_usage GROUP BY 1
      ), consumption AS (
        SELECT (created_at AT TIME ZONE $3)::date AS date,
               COALESCE(SUM(actual_cost) FILTER (WHERE user_id <> 1 AND billing_type = 0), 0) AS amount,
               COALESCE(SUM(actual_cost) FILTER (WHERE user_id <> 1), 0) AS site_amount,
               COUNT(*) FILTER (WHERE user_id <> 1) AS site_requests
        FROM retained_usage
        WHERE created_at >= $1::date::timestamp AT TIME ZONE $3
          AND created_at < $2::date::timestamp AT TIME ZONE $3
        GROUP BY 1
      ), dates AS (
        SELECT generate_series($1::date, $2::date - 1, INTERVAL '1 day')::date AS date
      )
      SELECT dates.date::text, COALESCE(consumption.amount, 0) AS balance_consumption,
             COALESCE(consumption.site_amount, 0) AS site_consumption,
             COALESCE(consumption.site_requests, 0) AS site_requests,
             BOOL_AND(d.bucket_date IS NOT NULL AND COALESCE(detail_counts.requests, 0) >= d.total_requests) AS complete
      FROM dates
      CROSS JOIN LATERAL generate_series(
        (dates.date::timestamp AT TIME ZONE $3 AT TIME ZONE $4)::date::timestamp,
        (((dates.date + 1)::timestamp AT TIME ZONE $3 - INTERVAL '1 microsecond') AT TIME ZONE $4)::date::timestamp,
        INTERVAL '1 day'
      ) source_date
      LEFT JOIN usage_dashboard_daily d ON d.bucket_date = source_date::date
      LEFT JOIN detail_counts ON detail_counts.date = source_date::date
      LEFT JOIN consumption ON consumption.date = dates.date
      GROUP BY dates.date, consumption.amount, consumption.site_amount, consumption.site_requests
      ORDER BY dates.date
    `, [range.start, range.endExclusive, this.config.financeTimezone,
      this.config.sub2apiTimezone || this.config.financeTimezone]);
    return { rows };
  }

  async #dailyLotteryRewards(range) {
    const missing = await this.inspector.requireTables(['redeem_codes']);
    if (missing.length) {
      return { rows: [], notice: '缺少兑换记录表，抽奖奖励暂无法核验；相关日期利润保持待核验。' };
    }
    try {
      const { rows } = await this.pool.query(`
        WITH dates AS (
          SELECT generate_series($1::date, $2::date - 1, INTERVAL '1 day')::date AS date
        )
        SELECT dates.date::text,
               COALESCE(SUM(r.value) FILTER (WHERE ${LOTTERY_REWARD_SQL}), 0) AS lottery_reward,
               COUNT(r.id) FILTER (WHERE ${LOTTERY_REWARD_SQL}) AS lottery_transactions,
               COALESCE(SUM(r.value) FILTER (WHERE ${SUBSIDY_DEDUCTION_SQL}), 0) AS subsidy,
               COALESCE(jsonb_agg(jsonb_build_object(
                 'id', r.id::text, 'type', r.type, 'value', r.value,
                 'notes', COALESCE(r.notes, ''), 'usedAt', r.used_at,
                 'userId', r.used_by::text
               ) ORDER BY r.used_at, r.id) FILTER (WHERE ${LOTTERY_REWARD_SQL}), '[]'::jsonb) AS lottery_details,
               COALESCE(jsonb_agg(jsonb_build_object(
                 'id', r.id::text, 'type', r.type, 'value', r.value,
                 'notes', COALESCE(r.notes, ''), 'usedAt', r.used_at,
                 'userId', r.used_by::text
               ) ORDER BY r.used_at, r.id) FILTER (WHERE ${SUBSIDY_DEDUCTION_SQL}), '[]'::jsonb) AS subsidy_details
        FROM dates
        LEFT JOIN redeem_codes r ON r.used_at >= $1::date::timestamp AT TIME ZONE $3
          AND r.used_at < $2::date::timestamp AT TIME ZONE $3
          AND (r.used_at AT TIME ZONE $3)::date = dates.date
          AND r.status = 'used'
          AND r.used_by IS DISTINCT FROM 1
        GROUP BY dates.date
        ORDER BY dates.date
      `, [range.start, range.endExclusive, this.config.financeTimezone]);
      return {
        rows: rows.map(row => ({
          date: row.date,
          lottery_reward: number(row.lottery_reward),
          lottery_transactions: number(row.lottery_transactions),
          subsidy: number(row.subsidy),
          lotteryDetails: redemptionDetails(row.lottery_details),
          subsidyDetails: redemptionDetails(row.subsidy_details),
          complete: true,
          subsidyComplete: true
        }))
      };
    } catch {
      return { rows: [], notice: '抽奖奖励读取失败，相关日期利润保持待核验。' };
    }
  }

  async #requireAutomaticIncomeTables() {
    const missing = await this.inspector.requireTables(['redeem_codes', 'users']);
    if (missing.length) {
      throw new AppError('SCHEMA_INCOMPATIBLE', `缺少必要数据表：${missing.join(', ')}`, {
        status: 503,
        details: { missing }
      });
    }
  }

  #normalizeExpense(input, existing) {
    const kind = input.kind;
    if (!['provider', 'custom'].includes(kind)) {
      throw new AppError('COST_KIND_INVALID', '支出类型无效', { status: 400 });
    }
    const fields = this.#normalizeMoneyFields(input, '支出', 'COST');
    let providerId = null;
    let name = String(input.name || '').trim();
    if (kind === 'provider') {
      providerId = String(input.providerId || '').trim();
      const provider = this.store.providers().items.find((item) => item.id === providerId);
      if (!provider && !(existing?.kind === 'provider' && existing.providerId === providerId)) {
        throw new AppError('COST_PROVIDER_NOT_FOUND', '请选择供应商监控中已同步的供应商', { status: 400 });
      }
      const keepsExistingSnapshot = existing?.kind === 'provider' && existing.providerId === providerId;
      name = keepsExistingSnapshot ? existing.name : provider.name;
    } else if (!name) {
      throw new AppError('COST_NAME_REQUIRED', '请输入自定义支出项名称', { status: 400 });
    }
    return {
      kind,
      providerId,
      name,
      ...fields
    };
  }

  #normalizeIncome(input) {
    const name = String(input.name || '').trim();
    if (!name) {
      throw new AppError('COST_INCOME_NAME_REQUIRED', '请输入手工收入项名称', { status: 400 });
    }
    return { name, ...this.#normalizeMoneyFields(input, '收入', 'COST_INCOME') };
  }

  #normalizeMoneyFields(input, label, codePrefix) {
    const currency = String(input.currency || '').trim().toUpperCase();
    const amount = Number(input.amount);
    const amountMinor = Math.round(amount * 100);
    const date = String(input.date || '');
    const parsedDate = new Date(`${date}T00:00:00.000Z`);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1000000000000 ||
        Math.abs(amount - amountMinor / 100) >= 1e-9) {
      throw new AppError(`${codePrefix}_AMOUNT_INVALID`, `${label}金额必须大于零且最多保留两位小数`, { status: 400 });
    }
    if (date.startsWith('0000-') || Number.isNaN(parsedDate.getTime()) ||
        parsedDate.toISOString().slice(0, 10) !== date) {
      throw new AppError(`${codePrefix}_DATE_INVALID`, `${label}发生日期无效`, { status: 400 });
    }
    if (!/^[A-Z][A-Z0-9_-]{0,11}$/.test(currency)) {
      throw new AppError(`${codePrefix}_CURRENCY_INVALID`, `${label}币种格式无效`, { status: 400 });
    }
    return {
      date,
      amountMinor,
      currency,
      note: String(input.note || '').trim()
    };
  }
}

module.exports = {
  CostAnalysisService,
  amountFromMinor,
  createPeriods,
  dailyProfitReport,
  dailyProfitRow,
  parseAutomaticIncomeInput,
  parseAutomaticIncomeUserKey,
  parseReportInput,
  periodStart,
  publicEntry
};
