'use strict';
const crypto = require('node:crypto');
const { DateTime } = require('luxon');
const Decimal = require('decimal.js');
const { z } = require('zod');
const { AppError } = require('../errors');
const { buildGroupReport, total, canonicalizeKeys, canonicalizeUpstream } = require('./supplier-group-matcher');

const querySchema = z.object({ date: z.string().optional(), start: z.string().optional(), end: z.string().optional(),
  providerId: z.string().max(200).optional(), groupId: z.string().regex(/^[a-f0-9]{32}$/).optional(),
  keyId: z.string().max(200).optional(), view: z.enum(['groups', 'mapping', 'pending', 'accounts', 'keys', 'local', 'daily']).default('groups'),
  issuesOnly: z.enum(['0', '1']).default('1'), refresh: z.enum(['0', '1']).default('0'),
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20) });
const settingsSchema = z.object({ aliases: z.record(z.string().min(1).max(200), z.array(z.string().trim().min(2).max(120)).max(20)),
  alert: z.object({ enabled: z.boolean(), amount: z.number().finite().min(0).max(1000000), percent: z.number().finite().min(0).max(1000) }),
  marginAlert: z.object({ enabled: z.boolean().default(true), threshold: z.number().finite().min(0).max(1000).default(10),
    channelIds: z.array(z.string().trim().min(1).max(100)).max(100).default([]) }).default({ enabled: true, threshold: 10, channelIds: [] }) });
const text = z.string().max(200), amount = z.number().finite().nonnegative().nullable();
const dailyAccountSchema = z.object({ source: z.literal('upstream_daily_summary'), scope: z.literal('account'),
  timezone: z.string(), currency: z.literal('CNY'), providerFilter: z.literal('scheduled_enabled').optional(),
  items: z.array(z.object({ date: z.string(), complete: z.boolean(), cost: amount,
    requests: z.number().int().nonnegative().safe().nullable(), providers: z.array(z.object({
      id: text.min(1), name: text, cost: amount, requests: z.number().int().nonnegative().safe().nullable(),
      complete: z.boolean(), reasons: z.array(z.string().max(500)).max(20).optional().default([])
    })).default([]) })).max(100) });
const upstreamSchema = z.object({ source: z.literal('upstream_key_group_daily_v1'), date: z.string(), timezone: z.string(),
  currency: z.literal('CNY'), providerFilter: z.literal('scheduled_enabled'), items: z.array(z.object({
    id: text.min(1), name: text, complete: z.boolean(), accountCovered: z.boolean().optional().default(false),
    computedAt: z.string().max(64).optional(), stale: z.boolean().optional(), archiveConflict: z.boolean().optional(),
    groupTotals: z.array(z.object({ groupRef: text.min(1), requests: z.number().int().safe().nonnegative(),
      upstreamAmount: z.number().finite().nonnegative(), cost: z.number().finite().nonnegative() })).max(1000).optional(),
    reasons: z.array(z.string().max(500)).max(20).optional().default([]),
    keys: z.array(z.object({ id: text.min(1), name: text.nullable().optional(), maskedKey: z.string().max(500).nullable().optional(),
      identity: z.string().regex(/^[a-f0-9]{64}$/).nullable(), groupRef: text.nullable(), groupName: text.nullable().optional(),
      cost: amount, upstreamAmount: amount, requests: z.number().int().nonnegative().safe().nullable(), complete: z.boolean(),
      reasons: z.array(z.string().max(500)).max(20).optional().default([])
    }).refine(k => !k.complete || (k.cost !== null && k.upstreamAmount !== null && k.requests !== null && k.groupRef !== null))).max(1000)
  })).max(500) });

function validateUpstream(value, date, timezone) {
  const parsed = upstreamSchema.safeParse(value);
  if (!parsed.success || parsed.data.date !== date || parsed.data.timezone !== timezone ||
      new Set(parsed.data.items.map(p => p.id)).size !== parsed.data.items.length || parsed.data.items.some(p =>
        new Set(p.keys.map(k => JSON.stringify([k.id, k.groupRef]))).size !== p.keys.length)) {
    throw new AppError('SUPPLIER_GROUP_INVALID_SOURCE', '供应商分组接口版本不兼容或返回数据无效，请配套更新供应商监控', { status: 502 });
  }
  for (const provider of parsed.data.items) for (const key of provider.keys) {
    if (key.maskedKey && !/\.{3}|[*•…]/u.test(key.maskedKey)) key.maskedKey = key.maskedKey.length > 8
      ? `${key.maskedKey.slice(0, 4)}...${key.maskedKey.slice(-4)}` : '***';
  }
  return parsed.data;
}

function validateDailyAccountTotals(value, date, timezone) {
  const parsed = dailyAccountSchema.safeParse(value);
  const item = parsed.success ? parsed.data.items.find(row => row.date === date) : null;
  if (!parsed.success || parsed.data.timezone !== timezone || !item ||
      new Set(item.providers.map(provider => provider.id)).size !== item.providers.length) {
    return { status: 'unavailable', reason: '供应商账号日汇总接口版本不兼容或返回数据无效' };
  }
  const totals = Object.fromEntries(item.providers.map(provider => [provider.id, {
    id: provider.id, name: provider.name, amount: provider.cost, requests: provider.requests,
    complete: provider.complete === true && provider.cost !== null,
    source: 'upstream_daily_summary', reasons: provider.reasons || []
  }]));
  return { status: 'available', source: 'upstream_daily_summary', totals };
}

function knownProviderUsage(report, providerId) {
  const provider = report.upstreamSnapshot?.items?.find(item => item.id === providerId);
  const checked = report.groups.filter(g => g.providerId === providerId && g.checkedGroup);
  if (checked.length) {
    const refs = new Set(checked.map(g => g.groupRef));
    const extra = canonicalizeKeys(provider?.keys || []).filter(k => !refs.has(k.groupRef) && k.cost !== null);
    const known = [...checked.map(g => ({ cost: g.knownUpstream, requests: g.checkedRequests })), ...extra];
    return { amount: total(known, 'cost'), requests: known.every(k => k.requests !== null) ? total(known, 'requests') : null,
      complete: false, keyCount: provider?.keys.length || 0 };
  }
  if (!provider) {
    const groups = report.groups.filter(group => group.providerId === providerId);
    return { amount: total(groups, 'knownUpstream'), requests: null, complete: false, keyCount: 0 };
  }
  let amountValue = new Decimal(0), requestsValue = 0, amountComplete = true, requestsComplete = true;
  const keys = canonicalizeKeys(provider.keys || []);
  for (const key of keys) {
    if (key.cost === null) amountComplete = false;
    else amountValue = amountValue.plus(key.cost);
    if (key.requests === null) requestsComplete = false;
    else requestsValue += key.requests;
  }
  const coverageIncomplete = provider.complete !== true || provider.accountCovered !== true || provider.stale === true ||
    provider.archiveConflict === true || keys.some(key => key.cost === null || key.requests === null ||
      key.groupRef === null || key.complete !== true);
  return { amount: amountComplete ? amountValue.toDecimalPlaces(8).toNumber() : null,
    requests: requestsComplete ? requestsValue : null, complete: !coverageIncomplete && amountComplete, keyCount: keys.length };
}

function unmatchedProviderUsage(report, providerId) {
  if (report.providerAccountTotalsStatus !== 'available') return null;
  const account = report.providerAccountTotals?.[providerId];
  if (!account || !account.complete || account.amount === null) return null;
  const known = knownProviderUsage(report, providerId);
  if (known.amount === null) return null;
  if (account.requests !== null && known.requests !== null && account.requests < known.requests) {
    return { amount: null, requests: null, reason: '供应商账号请求数小于已知 Key 分组请求数，暂不分配差额' };
  }
  const residual = new Decimal(account.amount).minus(known.amount);
  const tolerance = Decimal.max('0.0000001', new Decimal(account.amount).abs().times('0.0000000001'));
  if (residual.lt(tolerance.neg())) return { amount: null, requests: null, reason: '供应商账号汇总小于已知 Key 分组金额，暂不分配差额' };
  if (residual.lte(tolerance)) return { amount: 0, requests: 0, reason: null };
  if (known.complete && account.requests !== null && known.requests !== null && account.requests === known.requests) {
    return { amount: null, requests: null, reason: '供应商账号汇总与完整 Key 分组金额不一致，暂不分配差额' };
  }
  return { amount: residual.toDecimalPlaces(8).toNumber(),
    requests: account.requests !== null && known.requests !== null && account.requests >= known.requests
      ? account.requests - known.requests : null,
    reason: '供应商账号日汇总减去已知 Key 分组金额，真实上游分组尚未定位' };
}

const retryableStale = provider => provider.stale === true && !provider.archiveConflict;
const verifiedKey = k => k.complete || (k.groupRef === null && k.cost === 0 && k.upstreamAmount === 0 && k.requests === 0);
const coverageGap = p => !p.archiveConflict && !p.accountCovered && !p.complete && p.keys.length > 0 && p.keys.every(verifiedKey);

// The first archive can itself arrive after the source has dropped records.
// Keep the last day observation in that case, without certifying it as full-day usage.
function retainDayObservations(before, incoming) {
  const items = new Map(incoming.items.map(p => [p.id, p]));
  for (const old of before.upstreamSnapshot.items) {
    const next = items.get(old.id);
    const observed = old.keys.filter(k => k.cost > 0 || k.requests > 0);
    const checked = before.groups.filter(g => g.providerId === old.id && g.checkedGroup && g.knownUpstream > 0);
    if (!observed.length && !checked.length) continue;
    const rows = new Map(next?.keys.map(k => [JSON.stringify([k.id, k.groupRef]), k]));
    if (next && !next.stale && checked.every(g => next.keys.some(k => k.groupRef === g.groupRef)) && observed.every(k => {
      const row = rows.get(JSON.stringify([k.id, k.groupRef]));
      return row?.complete && k.identity === row.identity && row.requests >= k.requests &&
        row.cost !== null && row.cost >= k.cost && row.upstreamAmount !== null && row.upstreamAmount + 1e-9 >= k.upstreamAmount;
    })) continue;
    items.set(old.id, { ...old, computedAt: old.computedAt || before.computedAt, stale: true, complete: false,
      reasons: ['本次上游数据未覆盖已保存消费，保留上次快照'] });
  }
  return { ...incoming, items: [...items.values()] };
}

function mergeAccountTotals(before, daily) {
  const saved = before?.providerAccountTotals;
  if (!saved && daily?.status !== 'available') return null;
  const totals = new Map(Object.entries(daily?.totals || {}));
  for (const [id, prior] of Object.entries(saved || {})) {
    const current = totals.get(id);
    if (before.finalized && prior.complete && before.providerAccountTotalsStatus === 'available') {
      totals.set(id, prior);
    } else if (prior.amount !== null && (!current?.complete || current.amount < prior.amount ||
        (prior.requests !== null && current.requests !== null && current.requests < prior.requests))) {
      totals.set(id, { ...prior, complete: false, retained: true, reasons: ['上游汇总暂不完整，保留上次记录'] });
    } else if (!current) totals.set(id, prior);
  }
  return Object.fromEntries(totals);
}

// An independently verified group amount is not a per-Key allocation. Only
// groups already observed on this finance day may receive a total.
function applyGroupTotals(report, incoming, totals, before, end) {
  const providers = new Map(incoming.items.map(p => [p.id, p]));
  const retained = new Map(report.upstreamSnapshot.items.map(p => [p.id, p]));
  const byProvider = new Map(), saved = new Map();
  for (const g of report.groups) {
    if (!byProvider.has(g.providerId)) byProvider.set(g.providerId, []);
    byProvider.get(g.providerId).push(g);
  }
  for (const g of before?.groups || []) if (g.checkedGroup) {
    if (!saved.has(g.providerId)) saved.set(g.providerId, []);
    saved.get(g.providerId).push(g);
  }
  for (const [id, groups] of byProvider) {
    const snapshot = retained.get(id), previous = saved.get(id) || [];
    const provider = snapshot.complete && snapshot.accountCovered && !snapshot.stale ? snapshot : providers.get(id);
    const account = totals?.[id], rows = provider?.groupTotals;
    if (!rows?.length && !previous.length) continue;
    const checked = new Map(previous.map(g => [g.groupRef, { cost: g.knownUpstream, requests: g.checkedRequests, checkedDay: g.checkedDay }]));
    const observed = new Map();
    for (const k of snapshot.keys) {
      if (!observed.has(k.groupRef)) observed.set(k.groupRef, []);
      observed.get(k.groupRef).push(k);
    }
    let conflict = false;
    if (rows?.length && account?.complete && !provider.stale && !provider.archiveConflict && !snapshot.archiveConflict &&
        (!end || Date.parse(provider.computedAt) >= end) && account.requests === total(rows, 'requests') &&
        Math.abs(total(rows, 'cost') - account.amount) <= (rows.length + 1) * 1e-8) {
      const byRef = new Map(rows.map(row => [row.groupRef, row]));
      conflict = byRef.size !== rows.length || groups.some(g => {
        const row = byRef.get(g.groupRef);
        const old = checked.get(g.groupRef), keys = observed.get(g.groupRef);
        const requests = total(keys, 'requests'), amount = total(keys, 'upstreamAmount');
        const tolerance = (keys.length + 1) * 1e-8;
        if (!row) return Boolean(old?.cost || old?.requests || requests || amount || g.knownUpstream);
        if (old && (row.cost < old.cost || row.requests < old.requests ||
            (old.checkedDay && (row.cost !== old.cost || row.requests !== old.requests)))) return true;
        if (row.cost + tolerance < g.knownUpstream || row.requests < requests || row.upstreamAmount + 1e-7 < amount) return true;
        return g.upstreamComplete && (row.requests !== requests || Math.abs(row.cost - g.upstream) > tolerance ||
          Math.abs(row.upstreamAmount - amount) > 1e-7);
      });
      if (!conflict) for (const row of rows) checked.set(row.groupRef, row);
    }
    for (const g of groups) {
      const row = checked.get(g.groupRef);
      if (conflict) {
        g.archiveConflict = true;
        g.reasons.push('上游分组统计与已知明细不一致，保留原记录');
        g.upstreamComplete = g.comparable = false;
        g.upstream = g.diff = g.rate = null;
      }
      if (!row || (!row.checkedDay && g.knownUpstream > row.cost + (g.keys.length + 1) * 1e-8)) continue;
      if (end && row.checkedDay === false && g.upstreamComplete && g.upstream >= row.cost &&
          total(observed.get(g.groupRef), 'requests') >= row.requests) continue;
      const exact = g.upstreamComplete && total(observed.get(g.groupRef), 'requests') === row.requests &&
        Math.abs(g.upstream - row.cost) <= (g.keys.length + 1) * 1e-8;
      g.checkedGroup = true;
      g.checkedDay = row.checkedDay ?? Boolean(end);
      g.checkedRequests = row.requests;
      if (!exact && end && !g.checkedDay) g.stale = true;
      g.knownUpstream = row.cost;
      if (!exact) {
        g.upstream = !end || g.checkedDay ? row.cost : null;
        g.upstreamComplete = false;
        g.comparable = false;
        g.diff = null;
        g.rate = null;
      }
    }
  }
}

// Some upstreams expose a reliable account-day total while their per-Key
// group endpoint is temporarily incomplete. Only use that total as the group
// amount when attribution is unambiguous: exactly one group has main-site
// accounts, every other known group is zero, and there are no pending main
// accounts for the supplier. Multi-group suppliers keep the residual pending.
function applySingleGroupAccountTotals(report, totals, live = true) {
  if (!live) return;
  const groupsByProvider = new Map();
  for (const group of report.groups) {
    if (!groupsByProvider.has(group.providerId)) groupsByProvider.set(group.providerId, []);
    groupsByProvider.get(group.providerId).push(group);
  }
  const fallback = {};
  for (const [providerId, groups] of groupsByProvider) {
    const account = totals?.[providerId], provider = report.upstreamSnapshot?.items?.find(item => item.id === providerId);
    if (!account?.complete || !provider || (provider.complete === true && provider.accountCovered === true && !provider.stale && !provider.archiveConflict)) continue;
    const active = groups.filter(group => group.accountCount > 0);
    if (active.length !== 1) continue;
    const group = active[0], tolerance = Math.max(1e-7, Math.abs(account.amount || 0) * 1e-10);
    if (groups.some(other => other !== group && other.knownUpstream > tolerance)) continue;
    const pending = report.mappings.filter(mapping => !mapping.matched && Number(mapping.main) > 0 &&
      (mapping.providerId === providerId || mapping.candidates?.some(candidate => candidate.id === providerId)));
    if (pending.length || account.amount == null || account.amount + tolerance < (group.knownUpstream || 0)) continue;
    group.upstream = account.amount;
    group.upstreamComplete = false;
    group.comparable = false;
    group.diff = group.rate = null;
    group.accountTotalFallback = true;
    group.reasons = [...new Set([...(group.reasons || []),
      '按供应商账号日总消费兼容显示；该供应商当日只有一个已关联主站分组'])];
    fallback[providerId] = true;
  }
  if (Object.keys(fallback).length) report.accountTotalFallbacks = fallback;
}

function intradayFallback(provider, from, to) {
  if (!retryableStale(provider) || provider.complete) return false;
  if (provider.computedAt !== undefined) {
    const at = Date.parse(provider.computedAt);
    return at >= from && at < to;
  }
  // Legacy snapshots dropped computedAt. A covered, fully valued result would
  // have complete=true unless the monitor returned its cache on a failed read.
  return provider.accountCovered && provider.keys.length > 0 && provider.keys.every(k =>
    k.cost !== null && k.upstreamAmount !== null && k.requests !== null);
}

function recoverIntraday(old, current, to, account) {
  if (account?.retained || current.archiveConflict || !current.keys.length || !current.keys.every(verifiedKey)) return old;
  if (current.computedAt !== undefined && !(Date.parse(current.computedAt) >= to)) return old;
  // A missing catalog Key can leave a positive residual even after every
  // returned Key has passed its own daily check. Preserve that coverage gap.
  const requests = total(current.keys, 'requests'), cost = total(current.keys, 'cost');
  const tolerance = (current.keys.length + 1) * 1e-8;
  const subtotal = coverageGap(current) && current.computedAt !== undefined && account?.complete &&
    account.requests > requests && account.amount - cost > tolerance;
  if (!subtotal && (!current.complete || !current.accountCovered)) return old;

  // Only an extension of the same Key/group observations can replace the live subtotal.
  const rowId = k => JSON.stringify([k.id, k.groupRef]);
  const rows = new Map(current.keys.map(k => [rowId(k), k]));
  const consistent = old.keys.every(k => {
    const row = rows.get(rowId(k));
    if (!row || row.identity !== k.identity || (k.requests !== null && row.requests < k.requests)) return false;
    const appended = k.requests !== null && row.requests > k.requests;
    return ['upstreamAmount', 'cost'].every(field => k[field] === null ||
      Math.abs(k[field] - row[field]) <= Math.min(1e-9, k[field] * 1e-10) || (appended && row[field] > k[field]));
  });
  // Each cash cost is rounded independently to eight decimals.
  const covered = !account?.complete || ((account.requests === null || requests === account.requests) &&
    Math.abs(cost - account.amount) <= tolerance);
  if (consistent && (covered || subtotal)) return { ...current, name: old.name };
  return { ...old, archiveConflict: true, reasons: [...old.reasons,
    '全天归档与日内快照的 Key、分组或消费记录不一致，保留原已知金额，差额待核对'] };
}

function archiveUpstream(previous, next, from, to, totals, savedGroups) {
  const providers = new Map(next.items.map(p => [p.id, p]));
  const observed = savedGroups.filter(g => g.checkedGroup && (g.knownUpstream > 0 || g.checkedRequests > 0));
  for (const old of previous.items) {
    const current = providers.get(old.id);
    if (!current || (old.complete && old.accountCovered && !old.stale)) { providers.set(old.id, old); continue; }
    // A verified group can predate any usable per-Key amount. Preserve its
    // original associations if a later directory no longer returns that group.
    if (observed.some(g => g.providerId === old.id && !current.keys.some(k => k.groupRef === g.groupRef))) {
      providers.set(old.id, old);
      continue;
    }
    // A stale response explicitly means that the upstream adapter kept its
    // previous snapshot. It carries no new financial evidence and must not be
    // compared with the frozen value as if it were an authoritative reading.
    if (current.stale === true) {
      const reason = '上游分组本次读取失败，保留上次快照；完整合计和差额待核对';
      providers.set(old.id, { ...old, stale: true,
        reasons: [...new Set([...(old.reasons || []), ...(current.reasons || []), reason])] });
      continue;
    }
    if (intradayFallback(old, from, to)) {
      providers.set(old.id, recoverIntraday(old, current, to, totals?.[old.id]));
      continue;
    }
    const knownIds = new Set(old.keys.filter(k => k.cost !== null).map(k => k.id));
    const frozen = old.keys.filter(k => knownIds.has(k.id));
    const confirmed = frozen.filter(k => k.cost !== null);
    const equal = (a, b) => a !== null && b !== null && new Decimal(a).minus(b).abs().lte(Decimal.max('0.0000001', new Decimal(a).abs().times('0.0000000001')));
    const matches = (k, n) => n.id === k.id && n.groupRef === k.groupRef && n.identity === k.identity &&
      equal(n.upstreamAmount, k.upstreamAmount) && n.requests === k.requests;
    const changed = confirmed.some(k => !current.keys.some(n => matches(k, n)));
    const conflict = confirmed.some(k => {
      const rows = current.keys.filter(n => n.id === k.id), sameGroup = rows.find(n => n.groupRef === k.groupRef);
      if (!sameGroup) return k.groupRef !== null && rows.length > 0 && rows.every(n => n.groupRef !== null && n.complete);
      return (k.upstreamAmount !== null && sameGroup.upstreamAmount !== null && !equal(sameGroup.upstreamAmount, k.upstreamAmount)) ||
        (k.requests !== null && sameGroup.requests !== null && k.requests !== sameGroup.requests);
    });
    const verified = current.complete && current.accountCovered && !current.stale && !changed;
    const archiveConflict = conflict || current.archiveConflict === true || (old.archiveConflict === true && !verified);
    const reason = '历史分组归档与后续上游数据不一致，保留原已知金额；完整合计和差额待核对';
    providers.set(old.id, { ...current, accountCovered: current.accountCovered && !changed, archiveConflict,
      reasons: [...new Set([...current.reasons, ...(archiveConflict ? [reason] : [])])],
      keys: [...frozen, ...current.keys.filter(k => !knownIds.has(k.id))] });
  }
  return { ...next, items: [...providers.values()] };
}

class SupplierGroupService {
  constructor({ source, store, providerMonitor, sub2api, config, now = () => new Date(), timeoutMs = 45000 }) {
    Object.assign(this, { source, store, providerMonitor, sub2api, config, now, timeoutMs });
    this.running = new Map(); this.stopping = false;
  }
  local() { return DateTime.fromJSDate(this.now(), { zone: this.config.financeTimezone }); }
  scope() { return crypto.createHash('sha256').update(JSON.stringify([this.source.scope(), this.config.financeTimezone,
    this.config.sub2apiTimezone, this.config.providerMonitorBaseUrl])).digest('hex'); }
  allowed(date, archive) { const local = this.local(); return date === local.toISODate() ||
    (archive && local.hour >= 1 && date === local.minus({ days: 1 }).toISODate()); }
  async collect(date, { archive = false, accessToken = null } = {}) {
    if (this.stopping) throw new AppError('SERVICE_STOPPING', '服务正在停止', { status: 503 });
    const scope = this.scope(), identity = scope + date;
    if (this.running.has(identity)) return this.running.get(identity);
    if (!this.allowed(date, archive)) throw new AppError('SUPPLIER_HISTORY_FETCH_FORBIDDEN', '历史分组消费只读取归档', { status: 409 });
    const controller = new AbortController(), deadline = Date.now() + this.timeoutMs; let timer;
    const verify = () => {
      controller.signal.throwIfAborted();
      if (Date.now() >= deadline) throw new AppError('SUPPLIER_GROUP_TIMEOUT', '分组消费统计超时，请稍后重试', { status: 504 });
      if (scope !== this.scope() || this.stopping) throw new AppError('SOURCE_CHANGED', '统计来源已变化，请重新查询', { status: 409 });
      if (!this.allowed(date, archive)) throw new AppError('SUPPLIER_HISTORY_FETCH_FORBIDDEN', '资金日已变化，未保存迟到数据', { status: 409 });
    };
    const task = (async () => {
      const work = (async () => {
        const before = this.store.get(scope, date);
        let token = accessToken;
        if (!this.providerMonitor.integrationToken && !token && this.sub2api?.configured()) token = await this.sub2api.login();
        controller.signal.throwIfAborted();
        if (!this.allowed(date, archive)) throw new AppError('SUPPLIER_HISTORY_FETCH_FORBIDDEN', '资金日已变化', { status: 409 });
        const from = DateTime.fromISO(date, { zone: this.config.financeTimezone }).startOf('day');
        const to = from.plus({ days: 1 });
        const retry = archive && before?.finalized;
        const savedSite = retry && before.siteComplete && before.siteSnapshot?.complete ? before.siteSnapshot : null;
        const savedTotals = retry && before.providerAccountTotalsStatus === 'available' ? before.providerAccountTotals : null;
        const totalsComplete = savedTotals && before.upstreamSnapshot?.items?.every(p => savedTotals[p.id]?.complete);
        const dailyRead = !totalsComplete && typeof this.providerMonitor.getDailyCosts === 'function'
          ? this.providerMonitor.getDailyCosts({ from: date, to: date, timezone: this.config.financeTimezone,
            currency: 'CNY', ...(archive ? { archive: '1' } : {}) }, token, { signal: controller.signal })
            .then(value => validateDailyAccountTotals(value, date, this.config.financeTimezone))
            .catch(() => ({ status: 'unavailable', reason: '供应商账号日汇总暂不可用，无法计算待核对分组消费' }))
          : null;
        const [response, raw, daily] = await Promise.all([
          this.providerMonitor.getGroupDailyCosts({ from: date, to: date, timezone: this.config.financeTimezone,
            currency: 'CNY', ...(archive ? { archive: '1' } : {}) }, token, { signal: controller.signal }),
          savedSite || this.source.read(from.toUTC().toISO(), to.toUTC().toISO()), dailyRead
        ]);
        verify();
        // Keep verified account totals when another supplier fails during a retry.
        const totals = mergeAccountTotals(before, daily);
        const incoming = canonicalizeUpstream(validateUpstream(response, date, this.config.financeTimezone));
        let upstream = incoming;
        if (before?.upstreamSnapshot) {
          upstream = before.finalized
            ? archiveUpstream(canonicalizeUpstream(before.upstreamSnapshot), incoming, from.toMillis(), to.toMillis(), totals, before.groups)
            : retainDayObservations(before, incoming);
        }
        const defaults = this.store.settings(scope);
        const policy = before?.finalized ? { ...defaults, ...(before.policy || {}),
          alert: { ...defaults.alert, ...(before.policy?.alert || {}) },
          marginAlert: { ...defaults.marginAlert, ...(before.policy?.marginAlert || {}) }
        } : defaults;
        const saved = this.store.db.transaction(() => {
          const source = savedSite || { ...raw, accounts: this.store.observe(scope, date, raw.accounts, raw.usage,
            from.toUTC().toISO(), to.toUTC().toISO()) };
          const report = buildGroupReport(upstream, source, policy, date, this.now().toISOString());
          report.upstreamSnapshot = upstream;
          applyGroupTotals(report, incoming, totals, before, archive ? to.toMillis() : null);
          applySingleGroupAccountTotals(report, totals, !archive);
          if (dailyRead || savedTotals) {
            report.providerAccountTotals = totals || before?.providerAccountTotals || null;
            report.providerAccountTotalsStatus = totals ? 'available'
              : before?.providerAccountTotals ? 'stale' : 'unavailable';
            report.providerAccountTotalsReason = report.providerAccountTotalsStatus === 'available' ? null
              : (daily?.reason || '供应商账号日汇总暂不可用，无法计算待核对分组消费');
          }
          if (archive && upstream.items.some(p => retryableStale(p) || coverageGap(p))) {
            report.staleRetryMinutes = before?.staleRetryMinutes ? Math.min(15, 2 * before.staleRetryMinutes) : 1;
          }
          report.policy = policy; report.siteSnapshot = source;
          verify();
          return this.store.save(scope, date, report, archive);
        })();
        await this.notifyLowMargin(saved, scope, date, token);
        return saved;
      })();
      return Promise.race([work, new Promise((_, reject) => {
        timer = setTimeout(() => { const error = new AppError('SUPPLIER_GROUP_TIMEOUT', '分组消费统计超时，请稍后重试', { status: 504 }); controller.abort(error); reject(error); }, this.timeoutMs);
      })]);
    })().finally(() => { clearTimeout(timer); this.running.delete(identity); });
    this.running.set(identity, task); return task;
  }
  async tick() {
    if (this.stopping || !this.providerMonitor.configured()) return;
    const local = this.local(), yesterday = local.minus({ days: 1 }).toISODate();
    if (local.hour >= 1) {
      const saved = this.store.get(this.scope(), yesterday);
      const stale = saved?.upstreamSnapshot?.items?.some(retryableStale);
      const due = !saved?.staleRetryMinutes || local.toMillis() >= Date.parse(saved.computedAt) + saved.staleRetryMinutes * 60000;
      const accountTotalsMissing = typeof this.providerMonitor.getDailyCosts === 'function' &&
        (saved?.upstreamSnapshot?.items || []).some(provider => provider.stale !== true && provider.archiveConflict !== true &&
          (saved.providerAccountTotalsStatus !== 'available' || saved.providerAccountTotals?.[provider.id]?.complete !== true));
      const unresolvedGroups = saved?.groups?.some(g => !g.upstreamComplete && !g.stale && !g.archiveConflict);
      if (!saved?.finalized || !saved.siteComplete || (due && (stale || unresolvedGroups || saved.missingProviders.length || accountTotalsMissing))) {
        await this.collect(yesterday, { archive: true }).catch(() => {});
      }
    }
    await this.collect(this.local().toISODate()).catch(() => {});
  }
  start() {
    this.stopping = false;
    const run = () => { if (!this.background) this.background = this.tick().finally(() => { this.background = null; }); };
    this.timer = setInterval(run, 60000); this.timer.unref?.(); run();
  }
  async stop() { this.stopping = true; clearInterval(this.timer); await Promise.allSettled([...this.running.values()]); await this.background; }
  configure(input, actor) {
    const parsed = settingsSchema.safeParse(input);
    if (!parsed.success || Object.keys(parsed.data.aliases).length > 500) throw new AppError('INVALID_REQUEST', '供应商简称或差额提醒参数无效', { status: 400 });
    return this.store.configure(this.scope(), parsed.data, actor, this.now().toISOString());
  }
  getSettings() {
    return this.store.settings(this.scope());
  }
  async notifyLowMargin(report, scope, date, accessToken = null) {
    const policy = report?.policy?.marginAlert;
    const channelIds = [...new Set((policy?.channelIds || []).map(id => String(id).trim()).filter(Boolean))].sort();
    const threshold = Number(policy?.threshold);
    if (policy?.enabled !== true || !Number.isFinite(threshold) || channelIds.length === 0 ||
        typeof this.providerMonitor?.dispatchNotification !== 'function' ||
        !this.providerMonitor.configured?.() || (!this.providerMonitor.integrationToken && !accessToken)) return;
    const channelHash = crypto.createHash('sha256').update(JSON.stringify(channelIds)).digest('hex');
    for (const group of report.groups || []) {
      if (group.comparable !== true || !Number.isFinite(group.rate) || group.rate >= threshold) continue;
      if (!this.store.claimMarginAlert(scope, date, group.id, threshold, channelHash, this.now().toISOString())) continue;
      try {
        const response = await this.providerMonitor.dispatchNotification({
          title: '供应商分组收益率低于阈值', severity: 'warning',
          message: `${group.providerName} / ${group.name} 收益率 ${group.rate.toFixed(2)}%，低于阈值 ${threshold.toFixed(2)}%`,
          triggered_at: this.now().toISOString(),
          details: { date, providerId: group.providerId, providerName: group.providerName, groupId: group.id,
            groupName: group.name, main: group.main, upstream: group.upstream, diff: group.diff,
            rate: group.rate, threshold }
        }, channelIds, accessToken);
        const items = Array.isArray(response?.items) ? response.items : Array.isArray(response) ? response : [];
        if (items.length === 0 || items.every(item => item?.status === 'rejected')) {
          this.store.releaseMarginAlert(scope, date, group.id, threshold, channelHash);
        }
      } catch {
        this.store.releaseMarginAlert(scope, date, group.id, threshold, channelHash);
      }
    }
  }
  status(group, alert, stale = false) {
    if (group.accountTotalFallback) return 'account_total_fallback';
    if (group.archiveConflict) return 'archive_conflict';
    if (group.checkedGroup && !group.upstreamComplete && group.upstream !== null && !stale) return 'group_verified';
    if (stale || group.stale) return 'stale';
    if (!group.upstreamComplete) return 'upstream_missing';
    if (group.main === null) return 'site_incomplete';
    if (group.keys.some(k => k.accounts.some(a => a.historyVerified === false))) return 'history_unverified';
    if (group.mappingBlocked || group.keys.some(k => k.blocked)) return 'mapping_incomplete';
    if (!group.comparable) return 'unlinked_key';
    if (group.main === 0 && group.upstream === 0) return 'zero';
    const excess = group.upstream - group.main;
    if (alert.enabled && excess > 0 && excess >= alert.amount && (group.main === 0 || excess / group.main * 100 >= alert.percent)) return 'upstream_high';
    return excess > 0 ? 'upstream_above' : 'comparable';
  }
  async getReport(input = {}, { accessToken = null } = {}) {
    const parsed = querySchema.safeParse(input);
    if (!parsed.success) throw new AppError('INVALID_REQUEST', '分组消费查询参数无效', { status: 400 });
    const query = parsed.data, today = this.local().toISODate(), date = query.date || query.end || today;
    const day = DateTime.fromISO(date, { zone: this.config.financeTimezone });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !day.isValid || day.toISODate() !== date || date > today) throw new AppError('INVALID_DATE_RANGE', '消费日期无效或晚于今天', { status: 400 });
    const scope = this.scope(), settings = this.store.settings(scope);
    let report = this.store.get(scope, date), stale = false, warning = null;
    // A manual refresh is an explicit live-read contract. Keep the short
    // report cache for background polls, but never let an operator refresh
    // display a same-day supplier snapshot that may already be stale.
    if (date === today && (query.refresh === '1' || !report || Date.parse(report.computedAt) < this.now().getTime() - 60000 || JSON.stringify(report.policy) !== JSON.stringify(settings))) {
      try { report = await this.collect(date, { accessToken }); }
      catch (error) { if (!report) throw error; stale = true; warning = '本次刷新失败，显示上次快照，差额暂不核定'; }
    }
    if (!report) return { date, today, timezone: this.config.financeTimezone, currency: 'CNY', source: 'history_missing',
      settings, providers: [], providerSummaries: [], groups: [], mappings: [], missingProviders: [], summary: null,
      pagination: { page: 1, total: 0, totalPages: 0 }, warning: '该日没有分组消费归档；历史不会重新拉取或按当前关系倒推' };
    const scopedGroups = report.groups.filter(g => !query.providerId || g.providerId === query.providerId);
    const all = scopedGroups.filter(g => g.accountCount > 0);
    const providerOf = account => account.providerId || (account.candidates.length === 1 ? account.candidates[0].id : null);
    const matched = report.mappings.filter(a => a.matched && (!query.providerId || a.providerId === query.providerId));
    const mappings = report.mappings.filter(a => !query.providerId || a.providerId === query.providerId || a.candidates.some(p => p.id === query.providerId));
    const pending = mappings.filter(a => !a.matched && providerOf(a) && (!query.providerId || providerOf(a) === query.providerId));
    const pendingByProvider = new Map();
    for (const account of pending) {
      const id = providerOf(account);
      if (!pendingByProvider.has(id)) pendingByProvider.set(id, []);
      pendingByProvider.get(id).push(account);
    }
    const known = all.filter(g => g.upstream !== null), comparable = all.filter(g => g.comparable && !stale);
    const page = items => { const n = Math.min(query.page, Math.max(1, Math.ceil(items.length / query.pageSize))); return {
      items: items.slice((n - 1) * query.pageSize, n * query.pageSize), pagination: { page: n, pageSize: query.pageSize, total: items.length, totalPages: Math.ceil(items.length / query.pageSize) } }; };
    const knownKeyCount = group => group.keys.filter(key => key.upstream !== null).length;
    const publicGroup = (g, outdated = stale) => ({ ...g, keys: undefined, stale: outdated || Boolean(g.stale),
      status: this.status(g, settings.alert, outdated), knownKeyCount: knownKeyCount(g),
      diff: outdated ? null : g.diff, rate: outdated ? null : g.rate, keyCount: g.keys.length });
    const publicAccount = account => ({
      id: account.id, name: account.name, status: account.status, deleted: Boolean(account.deleted),
      main: report.siteComplete ? account.main : null, requests: account.requests,
      localGroups: account.localGroups.map(row => ({ ...row, main: report.siteComplete ? row.main : null })),
      ...(account.sharedKeyAccountCount > 1 ? { sharedKeyAccountCount: account.sharedKeyAccountCount } : {}),
      ...(account.historyVerified === false ? { historyVerified: false } : {}),
      ...(!account.matched || account.historyVerified === false ? { reason: account.reason } : {})
    });
    const publicAccounts = group => {
      const accounts = [], seen = new Set();
      for (const key of group.keys) for (const account of key.accounts) {
        const id = String(account.id);
        if (seen.has(id)) continue;
        seen.add(id); accounts.push(account);
      }
      return accounts.map(publicAccount);
    };
    const byProvider = new Map();
    for (const group of all) {
      if (!byProvider.has(group.providerId)) byProvider.set(group.providerId, []);
      byProvider.get(group.providerId).push(group);
    }
    const unmatchedByProvider = new Map();
    if (report.providerAccountTotalsStatus === 'available') {
      const ids = new Set([...byProvider.keys(), ...pendingByProvider.keys(), ...Object.keys(report.providerAccountTotals || {})]
        .filter(id => !query.providerId || id === query.providerId));
      for (const id of ids) {
        const residual = report.accountTotalFallbacks?.[id] ? null : unmatchedProviderUsage(report, id);
        if (residual?.amount > 0) unmatchedByProvider.set(id, residual);
      }
    }
    for (const id of pendingByProvider.keys()) if (!byProvider.has(id)) byProvider.set(id, []);
    for (const id of unmatchedByProvider.keys()) if (!byProvider.has(id)) byProvider.set(id, []);
    const providers = [...new Map([...report.groups.map(g => ({ id: g.providerId, name: g.providerName })),
      ...report.missingProviders, ...report.mappings.flatMap(a => a.candidates),
      ...Object.values(report.providerAccountTotals || {}).map(p => ({ id: p.id, name: p.name }))]
      .map(p => [p.id, { id: p.id, name: p.name }])).values()];
    const publicProviderTotals = id => {
      const knownAll = knownProviderUsage(report, id);
      if (!Object.hasOwn(report, 'providerAccountTotals')) {
        if (typeof this.providerMonitor.getDailyCosts !== 'function') return {};
        return { providerAccountTotal: null, providerAccountRequests: null, providerAccountTotalStatus: 'legacy',
          providerAccountTotalReason: '旧快照未包含供应商账号日汇总，无法计算未定位分组消费',
          knownUpstreamAll: knownAll.amount, unmatchedUpstream: null, unmatchedRequests: null, unmatchedReason: null };
      }
      const account = report.providerAccountTotals?.[id];
      const usable = report.providerAccountTotalsStatus === 'available' && account?.complete === true;
      const residual = report.accountTotalFallbacks?.[id] ? null : unmatchedProviderUsage(report, id);
      const retained = account?.retained === true;
      return { providerAccountTotal: usable || retained ? account.amount : null,
        providerAccountRequests: usable || retained ? account.requests : null,
        providerAccountTotalStatus: report.providerAccountTotalsStatus !== 'available' ? (report.providerAccountTotalsStatus || 'unavailable')
          : retained ? 'stale' : account?.complete === true ? 'available' : account ? 'partial' : 'unavailable',
        providerAccountTotalReason: account?.reasons?.length ? account.reasons.join('；') : report.providerAccountTotalsReason || null,
        knownUpstreamAll: knownAll.amount,
        unmatchedUpstream: usable && !report.accountTotalFallbacks?.[id] && residual?.amount > 0 ? residual.amount : null,
        unmatchedRequests: usable && !report.accountTotalFallbacks?.[id] && residual?.amount > 0 ? residual.requests : null,
        unmatchedReason: report.accountTotalFallbacks?.[id] ? '已将唯一主站分组的供应商账号日总额作为该分组消费展示' :
          (usable && residual?.amount > 0 ? residual.reason : residual?.reason || null) };
    };
    const result = { date, today, timezone: this.config.financeTimezone, currency: 'CNY', source: date === today ? 'live' : 'archive',
      computedAt: report.computedAt, siteComplete: report.siteComplete, settings, stale, warning,
      providers,
      providerSummaries: [...byProvider].map(([id, groups]) => ({ id, name: providers.find(p => p.id === id).name,
        groupCount: groups.length, knownGroups: groups.filter(g => g.upstream !== null).length,
        pendingAccountCount: pendingByProvider.get(id)?.length || 0,
        groupMain: report.siteComplete ? total(groups, 'main') : null,
        groupUpstream: groups.length && groups.every(g => g.upstream !== null) ? total(groups, 'upstream') : null,
        upstream: !pendingByProvider.has(id) && groups.every(g => g.upstream !== null) ? total(groups, 'upstream') : null,
        knownUpstream: total(groups, 'knownUpstream'),
        ...(groups.some(g => g.checkedGroup) ? { hasCheckedGroup: true } : {}),
        knownKeyCount: groups.reduce((count, group) => count + knownKeyCount(group), 0),
        stale: stale || groups.some(group => group.stale),
        main: report.siteComplete ? total([...groups, ...(pendingByProvider.get(id) || [])], 'main') : null,
        diff: !stale && !pendingByProvider.has(id) && groups.every(g => g.comparable) ? total(groups, 'diff') : null,
        ...(groups.reduce((count, group) => count + (group.sharedKeyCount || 0), 0) > 0 ? {
          sharedKeyCount: groups.reduce((count, group) => count + (group.sharedKeyCount || 0), 0),
          sharedAccountCount: new Set(groups.flatMap(group => (group.keys || []).filter(key => key.accountCount > 1)
            .flatMap(key => key.accounts.map(account => String(account.id))))).size
        } : {}),
        ...publicProviderTotals(id) })),
      missingProviders: report.missingProviders.filter(p => !query.providerId || p.id === query.providerId),
      summary: { groupCount: all.length, knownGroups: known.length, comparableGroups: comparable.length,
        upstream: known.length && !pending.length ? total(known, 'upstream') : null, main: report.siteComplete ? total([...matched, ...pending], 'main') : null,
        diff: comparable.length && !pending.length ? total(comparable, 'diff') : null, accountCount: matched.length + pending.length,
        pendingAccountCount: pending.length,
        localGroupCount: new Set([...matched, ...pending].flatMap(a => a.localGroups.map(g => g.id))).size,
        issueCount: mappings.filter(a => !a.matched || a.historyVerified === false).length,
        unassignedProviderCount: query.providerId ? report.mappings.filter(a => !a.candidates.length).length : 0 } };
    if (query.groupId) {
      const group = scopedGroups.find(g => g.id === query.groupId);
      if (!group) throw new AppError('NOT_FOUND', '所选范围没有该上游分组', { status: 404 });
      const selected = group.keys.find(k => k.id === query.keyId) || group.keys[0];
      const keyPage = page(selected.accounts);
      const accounts = publicAccounts(group), accountPage = page(accounts);
      const accountById = new Map(accounts.map(account => [account.id, account]));
      const local = new Map();
      const sourceAccounts = [], sourceAccountIds = new Set();
      for (const key of group.keys) for (const account of key.accounts) {
        if (sourceAccountIds.has(String(account.id))) continue;
        sourceAccountIds.add(String(account.id)); sourceAccounts.push(account);
      }
      for (const account of sourceAccounts) for (const row of account.localGroups) {
        const previous = local.get(row.id) || { id: row.id, name: row.name, main: 0, requests: 0, accountIds: [] };
        previous.main = total([previous, row], 'main'); previous.requests += row.requests;
        if (!previous.accountIds.includes(account.id)) previous.accountIds.push(account.id);
        local.set(row.id, previous);
      }
      const localPage = page([...local.values()]);
      result.group = { ...publicGroup(group), selectedKeyId: selected.id,
        accounts: accountPage.items,
        keys: group.keys.map(k => ({ ...k, accounts: k.id === selected.id ? keyPage.items : [], accountCount: k.accounts.length })),
        localGroups: localPage.items.map(row => ({ ...row, main: group.main === null ? null : row.main,
          accounts: row.accountIds.map(id => ({ id, name: accountById.get(id).name })) })),
        days: Array.from({ length: 7 }, (_, index) => {
          const previousDate = day.minus({ days: index }).toISODate();
          const snapshot = previousDate === date ? report : this.store.get(scope, previousDate);
          const row = snapshot?.groups.find(g => g.id === group.id);
          return { date: previousDate, ...(row ? publicGroup(row, previousDate === date && stale)
            : { upstream: null, main: null, diff: null, rate: null, status: 'history_missing' }) };
        }) };
      result.pagination = query.view === 'accounts' ? accountPage.pagination : query.view === 'local' ? localPage.pagination : query.view === 'daily'
        ? { page: 1, total: 7, totalPages: 1 } : keyPage.pagination;
    } else if (query.view === 'pending') {
      const selected = page(pending);
      result.accounts = selected.items.map(publicAccount); result.pagination = selected.pagination;
    } else if (query.view === 'mapping') {
      const filtered = query.issuesOnly === '1' ? mappings.filter(a => !a.matched || a.historyVerified === false) : mappings;
      const selected = page(filtered); result.mappings = selected.items; result.pagination = selected.pagination;
    } else {
      const rows = [...byProvider].flatMap(([id, groups]) => [...groups.map(group => ({ group })),
        ...(pendingByProvider.has(id) || unmatchedByProvider.has(id) ? [{ providerId: id }] : [])]);
      const selected = page(rows);
      result.groups = selected.items.filter(row => row.group).map(({ group }) => {
        const accounts = publicAccounts(group);
        return { ...publicGroup(group), accounts: accounts.slice(0, 10), accountsTruncated: accounts.length > 10 };
      });
      result.pendingProviders = selected.items.filter(row => row.providerId).map(({ providerId: id }) => {
        const accounts = pendingByProvider.get(id) || [], residual = unmatchedByProvider.get(id);
        return { id, accounts: accounts.slice(0, 10).map(publicAccount), accountCount: accounts.length,
          accountsTruncated: accounts.length > 10, main: accounts.length && report.siteComplete ? total(accounts, 'main') : null,
          upstream: residual?.amount ?? null, requests: residual?.requests ?? null,
          status: residual?.amount > 0 ? 'upstream_group_unmatched' : 'mapping_incomplete',
          reason: residual?.reason || '供应商名称已匹配，但主站 Key 尚未定位到上游分组' };
      });
      result.pagination = selected.pagination;
    }
    return result;
  }
}
module.exports = { SupplierGroupService, settingsSchema };
