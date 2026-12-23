const crypto = require('node:crypto');
const { AppError } = require('../errors');
const { createAdapter } = require('../adapters/registry');
const { RequestBudget } = require('../http/request-budget');
const { readAccountPages } = require('./group-day-pages');

const digest = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const failure = info => ({ id: info.id, name: info.name, complete: false, accountCovered: false, keys: [],
  reasons: ['分组消费暂不可用，请检查上游能力、凭据与目录同步状态'] });
const publicItem = item => Object.fromEntries(Object.entries(item).filter(([key]) => !key.startsWith('_')));
const decreased = (old, next) => old - next > Math.min(1e-9, old * 1e-10);

class GroupDailyCostService {
  constructor({ db, config, providers, http, dailyCosts, now = () => new Date(), timeoutMs, reportTimeoutMs }) {
    timeoutMs = Number.isFinite(Number(timeoutMs)) ? Number(timeoutMs) : Number(config.groupProviderTimeoutMs || 30000);
    reportTimeoutMs = Number.isFinite(Number(reportTimeoutMs)) ? Number(reportTimeoutMs) : Number(config.groupReportTimeoutMs || 180000);
    Object.assign(this, {
      db, config, providers, http, dailyCosts, now, timeoutMs, reportTimeoutMs,
      liveCacheMs: Number.isFinite(Number(config.groupLiveCacheMs)) ? Number(config.groupLiveCacheMs) : 0,
      groupKeyConcurrency: Math.max(1, Number(config.groupKeyConcurrency) || 1)
    });
    this.running = new Map();
    this.offset = { live: 0, archive: 0 };
    this.providerBackoff = new Map();
    db.exec(`CREATE TABLE IF NOT EXISTS provider_group_daily_costs (
      provider_id TEXT NOT NULL,date TEXT NOT NULL,timezone TEXT NOT NULL,payload TEXT NOT NULL,
      fetched_at TEXT NOT NULL,PRIMARY KEY(provider_id,date,timezone));
      CREATE TABLE IF NOT EXISTS provider_group_page_progress (
      provider_id TEXT NOT NULL,date TEXT NOT NULL,timezone TEXT NOT NULL,fingerprint TEXT NOT NULL,
      payload TEXT NOT NULL,PRIMARY KEY(provider_id,date,timezone))`);
  }

  allowed(date, timezone, archive) {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(this.now());
    const value = type => parts.find(p => p.type === type).value;
    const today = `${value('year')}-${value('month')}-${value('day')}`;
    const yesterday = new Date(Date.parse(today) - 86400000).toISOString().slice(0, 10);
    return date === today || (archive && Number(value('hour')) >= 1 && date === yesterday);
  }

  configKey(connection) {
    return crypto.createHmac('sha256', this.config.secret).update(JSON.stringify([connection.base_url, connection.adapter_type,
      connection.auth_mode, connection.credential_id, connection.remote_user_id, connection.type_config_json,
      this.providers.getCredentials(connection)])).digest('hex');
  }

  catalog(providerId) {
    return this.db.prepare(`SELECT k.id,k.remote_id,k.name,k.masked_key,k.primary_group_ref,k.metadata_json,
      g.name AS group_name FROM remote_keys k LEFT JOIN remote_groups g ON g.connection_id=k.connection_id
      AND g.group_type='key_route_group' AND g.remote_id=k.primary_group_ref
      WHERE k.connection_id=? AND k.status<>'missing' ORDER BY k.id LIMIT 501`).all(providerId);
  }

  unavailable(info, query, archive) {
    const result = failure(info);
    // Today's directory can locate accounts even when the daily usage request times out.
    if (archive || !this.allowed(query.from, query.timezone, false)) return result;
    const catalog = this.catalog(info.id);
    if (!catalog.length || catalog.length > 500) return result;
    result.keys = catalog.map(key => {
      let metadata;
      try { metadata = JSON.parse(key.metadata_json); } catch { metadata = null; }
      return { id: key.id, name: key.name, maskedKey: key.masked_key,
        identity: /^[a-f0-9]{64}$/.test(metadata?.costKeyIdentity || '') ? metadata.costKeyIdentity : null,
        groupRef: key.primary_group_ref, groupName: key.group_name,
        upstreamAmount: null, cost: null, requests: null, complete: false,
        reasons: ['保留今日目录分组，日消费尚未核验'] };
    });
    result.reasons = ['上游日消费读取失败，保留今日 Key 目录关联；金额待核对'];
    return result;
  }

  async report(input = {}) {
    const { query, settings, periods } = this.dailyCosts.grossProfit.dailyCostOptions(input);
    if (query.from !== query.to || settings.currency !== 'CNY') throw new AppError('INVALID_REQUEST', 'One CNY finance day is required', { status: 400 });
    const archive = input.archive === '1' && !this.allowed(query.from, query.timezone, false), period = periods[0];
    const forceLive = input.refresh === '1' || input.refresh === true;
    const connections = this.db.prepare('SELECT id,name FROM provider_connections WHERE enabled=1 ORDER BY id LIMIT 501').all();
    if (connections.length > 500) throw new AppError('SOURCE_LIMIT', 'Too many enabled suppliers', { status: 503 });
    const queue = archive ? 'archive' : 'live';
    if (connections.length) {
      // A slow first batch must not starve suppliers at the end on every tick.
      connections.push(...connections.splice(0, this.offset[queue] % connections.length));
      this.offset[queue] = (this.offset[queue] + 3) % connections.length;
    }
    const budget = new RequestBudget(this.reportTimeoutMs ?? (archive ? 30000 : 8500)), items = [];
    let cursor = 0;
    try {
      await Promise.all(Array.from({ length: Math.min(3, connections.length) }, async () => {
        while (cursor < connections.length) {
          const connection = connections[cursor++];
          const row = this.db.prepare('SELECT * FROM provider_group_daily_costs WHERE provider_id=? AND date=? AND timezone=?')
            .get(connection.id, query.from, query.timezone);
          const cached = row && JSON.parse(row.payload), canFetch = this.allowed(query.from, query.timezone, archive);
          try {
            if (canFetch) budget.check();
            const backoff = this.providerBackoff.get(connection.id);
            if (!archive && backoff?.until > Date.now()) {
              const live = this.unavailable(connection, query, archive);
              live.realtimeUnavailable = true;
              live.retryAt = new Date(backoff.until).toISOString();
              live.reasons = ['上游限流冷却中，等待后再取实时分组消费'];
              items.push(live);
              continue;
            }
            const configKey = canFetch ? this.configKey(this.providers.get(connection.id, { forAdapter: true })) : null;
            const archived = cached?._archived === true;
            const age = this.now().getTime() - Date.parse(row?.fetched_at);
            const liveCacheFresh = !forceLive && !archive && this.liveCacheMs > 0 && age >= 0 && age < this.liveCacheMs;
            if (cached && (!canFetch || (cached._configKey === configKey && (archive || cached._settingsKey === digest(settings)) &&
                ((archive && archived && cached.complete) || liveCacheFresh)))) {
              items.push({ ...cached, cached: true }); continue;
            }
            if (!canFetch) {
              items.push({ ...failure(connection), reasons: ['历史分组归档缺失，禁止重新拉取'] }); continue;
            }
            budget.check();
            const identity = JSON.stringify([connection.id, query.from, query.timezone, configKey, digest(settings), archive]);
            if (!this.running.has(identity)) {
              const task = this.read(connection, period, query, settings, archive, budget, cached)
                .finally(() => this.running.delete(identity));
              this.running.set(identity, task);
            }
            const value = await budget.wait(this.running.get(identity));
            this.providerBackoff.delete(connection.id);
            items.push(value);
          } catch (error) {
            if (!archive && ['RATE_LIMITED', 'TIMEOUT', 'NETWORK_UNREACHABLE'].includes(error?.code)) {
              const previous = this.providerBackoff.get(connection.id);
              const failures = Math.min(5, (previous?.failures || 0) + 1);
              const delay = Math.min(900000, 120000 * (2 ** (failures - 1)));
              this.providerBackoff.set(connection.id, { failures, until: Date.now() + delay });
            }
            console.warn(JSON.stringify({ level: 'warn', component: 'group_daily_cost', providerId: connection.id,
              providerName: connection.name, code: error?.code || 'GROUP_READ_FAILED', message: error?.message || 'group read failed' }));
            if (cached && archive) {
              items.push({ ...cached, stale: true, complete: false, reasons: ['历史归档读取失败，保留已归档快照'] });
            } else {
              // Never present an old same-day amount as live evidence. Keep
              // the current directory so mapping can still be inspected, but
              // clear amounts and force the UI into an unresolved state.
              const live = this.unavailable(connection, query, archive);
              live.stale = false;
              live.realtimeUnavailable = true;
              live.snapshotAt = cached?.computedAt || cached?.fetched_at || null;
              live.reasons = archive && error?.code === 'GROUP_PAGING'
                ? ['正在分批核对上游日志，保留上次快照']
                : ['实时分组读取失败，已停止使用上次快照；金额待核对'];
              items.push(live);
            }
          }
        }
      }));
    } finally { budget.dispose(); }
    const counts = new Map();
    for (const item of items) if (item.accountKey) counts.set(item.accountKey, (counts.get(item.accountKey) || 0) + 1);
    return { source: 'upstream_key_group_daily_v1', date: query.from, timezone: query.timezone, currency: 'CNY',
      providerFilter: 'scheduled_enabled', items: items.map(item => counts.get(item.accountKey) > 1
        ? { ...publicItem(item), groupTotals: undefined, complete: false, accountCovered: false, reasons: ['同一个上游账号配置为多个供应商，请先消除重复关联'] }
        : publicItem(item)).sort((a, b) => a.id.localeCompare(b.id)), generatedAt: this.now().toISOString() };
  }

  async read(info, period, query, settings, archive, reportBudget, cached) {
    const budget = new RequestBudget(Math.min(this.timeoutMs,
      reportBudget.deadline - Date.now()), { signal: reportBudget.signal });
    try {
      const connection = this.providers.get(info.id, { forAdapter: true });
      const revision = value => digest([value.base_url, value.adapter_type, value.auth_mode, value.credential_id,
        value.remote_user_id, value.type_config_json]);
      const initialRevision = revision(connection), initialConfigKey = this.configKey(connection);
      // Archive retries reuse already observed values, even when upstream logs have expired.
      const previous = archive && cached?._archived ? cached : null;
      if (previous && previous._configKey !== initialConfigKey) throw new Error('archive configuration changed');
      let context;
      const verify = () => {
        budget.check();
        if (!this.allowed(query.from, query.timezone, archive)) throw new AppError('HISTORY_FETCH_FORBIDDEN', 'Finance day changed', { status: 409 });
        const latest = this.providers.get(info.id, { forAdapter: true });
        if (!latest.enabled || revision(latest) !== initialRevision) throw new AppError('CONFIG_CHANGED', 'Provider changed', { status: 409 });
        context?.verifyCredentials();
      };
      const http = { signal: budget.signal, requestJson: (url, options = {}) => {
        verify();
        return budget.run(() => this.http.requestJson(url, { ...options, retries: 0, signal: budget.signal,
          timeoutMs: Math.max(1, Math.min(this.config.queryTimeoutMs || 30000, budget.deadline - Date.now())) }));
      } };
      context = this.providers.adapterContext(connection, http);
      const refresh = context.withCredentialsRefresh, saveCredentials = context.onCredentialsUpdated;
      context.withCredentialsRefresh = operation => refresh(() => budget.run(operation));
      context.onCredentialsUpdated = updated => { verify(); return saveCredentials(updated); };
      const adapter = createAdapter(connection.adapter_type, context);
      const configuredCatalog = previous?._catalog || this.catalog(info.id);
      const currentCatalog = previous ? configuredCatalog : this.catalog(info.id);
      // If the last active Key was removed during the finance day, there is no
      // current catalog to iterate. We can still verify the account total and
      // retain the previously confirmed non-zero rows as retired history.
      const retiredOnly = !archive && !previous && currentCatalog.length === 0 &&
        Array.isArray(cached?.keys) && cached.keys.some(key => key.upstreamAmount !== null &&
          key.complete === true && (Number(key.upstreamAmount) > 0 || Number(key.requests) > 0));
      const catalog = retiredOnly ? [] : configuredCatalog;
      if (catalog.length > 500 || (!catalog.length && !retiredOnly)) throw new Error('incomplete catalog');
      const day = { date: query.from, timezone: query.timezone, fromAt: period.from, toAt: period.to };
      let snapshot = null, snapshotError = null;
      if (!archive && adapter.getDailyGroupUsageSnapshot) {
        try {
          snapshot = await budget.run(() => adapter.getDailyGroupUsageSnapshot({ ...day,
            previous: cached?._configKey === initialConfigKey ? cached._usageSnapshot : null }));
        } catch (error) {
          snapshotError = error;
        }
      }
      const account = snapshot?.account || previous?._account || await budget.run(() => adapter.getDailyUsageSummary(day));
      if (account.scope !== 'account' || !account.subjectId || typeof account.amount !== 'number' || !Number.isFinite(account.amount) ||
          account.amount < 0 || !/^[A-Z][A-Z0-9_-]{0,11}$/.test(account.currency) ||
          !(account.requests === null || (Number.isSafeInteger(account.requests) && account.requests >= 0))) throw new Error('invalid summary');
      const observed = cached?._account;
      if (observed && (String(account.subjectId) !== String(observed.subjectId) || account.currency !== observed.currency ||
          (account.requests !== null && observed.requests !== null && account.requests < observed.requests) ||
          decreased(observed.amount, account.amount))) {
        throw new Error('account day no longer covers the saved usage');
      }
      const scanLogs = archive && connection.adapter_type === 'new-api';
      if (scanLogs && !previous?._pagesVerified) {
        this.db.prepare('DELETE FROM provider_group_page_progress WHERE timezone=? AND date<?').run(query.timezone, query.from);
        snapshot = await readAccountPages({ db: this.db, adapter, providerId: info.id, query, period,
          account, configKey: initialConfigKey, budget, verify });
      }
      let groupTotals = previous?.groupTotals;
      if (!snapshot && !groupTotals && adapter.getAccountDailyGroups) {
        try {
          const groups = await budget.run(() => adapter.getAccountDailyGroups({ ...day, account }));
          const computedAt = this.now().toISOString();
          const valued = groups.map(row => ({ groupRef: row.groupRef, requests: row.requests, upstreamAmount: row.amount,
            cost: this.dailyCosts.valueCost(connection, { ...row, fetched_at: computedAt }, period, settings).cost }));
          if (valued.length && valued.every(g => g.cost !== null)) groupTotals = valued;
        } catch {
          // A supplier may support only the per-Key endpoint.
          verify();
        }
      }
      const keys = [];
      let cursor = 0;
      await Promise.all(Array.from({ length: Math.min(this.groupKeyConcurrency, catalog.length) }, async () => {
        while (cursor < catalog.length) {
          const key = catalog[cursor++];
          let metadata;
          try { metadata = JSON.parse(key.metadata_json); } catch { metadata = {}; }
          if (!metadata || typeof metadata !== 'object') metadata = {};
          const base = { id: key.id, name: key.name, maskedKey: key.masked_key,
            identity: /^[a-f0-9]{64}$/.test(metadata.costKeyIdentity || '') ? metadata.costKeyIdentity : null };
          try {
            const saved = previous?.keys.filter(k => k.id === key.id);
            if (saved?.length && saved.every(k => !k.retained && k.upstreamAmount !== null)) {
              keys.push(...saved.map(k => {
                if (k.cost !== null) return k;
                const valuation = this.dailyCosts.valueCost(connection, { amount: k.upstreamAmount, currency: account.currency,
                  fetched_at: previous.computedAt }, period, settings);
                return { ...k, cost: valuation.cost, complete: valuation.cost !== null && k.groupRef !== null,
                  reasons: [...valuation.reasons, ...(k.groupRef === null ? ['已核验零消费，历史分组未观察，不按当前目录倒推'] : [])] };
              }));
              continue;
            }
            if (!snapshot && (scanLogs || !adapter.getKeyDailyGroupUsage || budget.deadline - Date.now() <= 0)) throw new Error('defer key');
            const rows = snapshot ? [...(snapshot.keys.get(String(key.remote_id)) || [])]
              : await budget.run(() => adapter.getKeyDailyGroupUsage({ key, date: query.from,
                timezone: query.timezone, fromAt: period.from, toAt: period.to }));
            if (!rows.length) {
              const observed = cached?.keys.filter(k => k.id === key.id && k.identity === base.identity && k.upstreamAmount !== null);
              // Zero usage has no log group; historical membership requires an observation from that day.
              if (archive && observed?.some(k => k.upstreamAmount > 0 || k.requests > 0)) throw new Error('historical usage decreased');
              const historical = observed?.length && observed.every(k => k.groupRef !== null) && new Set(observed.map(k => k.groupRef)).size === 1
                ? observed[0] : null;
              rows.push({ groupRef: archive ? historical?.groupRef ?? null : key.primary_group_ref,
                groupName: archive ? historical?.groupName ?? null : key.group_name, amount: 0, requests: 0, currency: account.currency });
            }
            if (rows.length > 1000 || new Set(rows.map(r => String(r.groupRef))).size !== rows.length) throw new Error('invalid groups');
            const entries = rows.map(row => {
              const unassignedZero = archive && row.groupRef === null && row.amount === 0 && row.requests === 0 && rows.length === 1;
              if ((!row.groupRef && !unassignedZero) || typeof row.amount !== 'number' || !Number.isFinite(row.amount) || row.amount < 0 ||
                  !Number.isSafeInteger(row.requests) || row.requests < 0 || row.currency !== account.currency) throw new Error('invalid');
              const valuation = this.dailyCosts.valueCost(connection, { amount: row.amount, currency: row.currency,
                fetched_at: this.now().toISOString() }, period, settings);
              return { ...base, groupRef: unassignedZero ? null : String(row.groupRef),
                groupName: unassignedZero ? null : String(row.groupName || key.group_name || row.groupRef).slice(0, 200),
                upstreamAmount: row.amount, cost: valuation.cost, requests: row.requests, complete: valuation.cost !== null && !unassignedZero,
                reasons: [...valuation.reasons, ...(unassignedZero ? ['已核验零消费，历史分组未观察，不按当前目录倒推'] : [])] };
            });
            keys.push(...entries);
          } catch {
            const known = cached?.keys.filter(k => k.id === key.id && k.identity === base.identity && k.upstreamAmount !== null);
            if (archive && known?.some(k => k.upstreamAmount > 0 || k.requests > 0)) {
              keys.push(...known.map(k => ({ ...k, complete: false, retained: true, reasons: ['历史归档读取失败，保留上次已知小计'] })));
            } else {
              keys.push({ ...base, groupRef: archive ? null : key.primary_group_ref, groupName: archive ? null : key.group_name,
                upstreamAmount: null, cost: null, requests: null, complete: false, reasons: ['该 Key 的日分组消费无法完整核验'] });
            }
          }
        }
      }));
      // Keep a successfully verified same-day row when its Key was deleted or
      // rotated after consuming. It remains historical for this day only.
      if (!archive && cached?.keys && Array.isArray(cached.keys)) {
        const currentIds = new Set(catalog.map(key => String(key.id)));
        const retired = cached.keys.filter(key => !currentIds.has(String(key.id)) &&
          key.upstreamAmount !== null && key.complete === true &&
          (Number(key.upstreamAmount) > 0 || Number(key.requests) > 0));
        for (const key of retired) {
          keys.push({ ...key, retired: true,
            reasons: [...new Set([...(key.reasons || []), 'Key 已删除或轮换，保留当日已核验消费'])] });
        }
      }
      verify();
      if (keys.length > 1000) throw new Error('group row limit exceeded');
      // A stable account total can hide a missing or shortened Key. Compare each
      // prior group too, allowing only floating point noise from live summation.
      if (archive && cached?.keys.some(old => {
        if (!(old.upstreamAmount > 0 || old.requests > 0)) return false;
        const row = keys.find(k => k.id === old.id && k.identity === old.identity && k.groupRef === old.groupRef);
        return !row || row.requests < old.requests || decreased(old.upstreamAmount, row.upstreamAmount);
      })) {
        throw new Error('usage decreased below the last observation');
      }
      const total = keys.reduce((sum, key) => sum + (key.upstreamAmount ?? 0), 0);
      const requests = keys.reduce((sum, key) => sum + (key.requests ?? 0), 0);
      const covered = keys.every(k => !k.retained && k.upstreamAmount !== null) && Math.abs(total - account.amount) <= Math.max(1e-7, Math.abs(account.amount) * 1e-10) &&
        (account.requests === null || account.requests === requests);
      const result = { id: info.id, name: info.name, complete: covered && keys.every(k => k.cost !== null), accountCovered: covered,
        ...(groupTotals ? { groupTotals } : {}),
        accountKey: crypto.createHmac('sha256', this.config.secret).update(JSON.stringify([connection.adapter_type,
          new URL(connection.base_url).origin, String(account.subjectId)])).digest('hex'),
        keys, reasons: covered ? [] : ['Key 消费合计未覆盖上游账号日汇总，不认定分组消费完整',
          ...(snapshotError ? [`账号分组快照读取失败，已改用逐 Key/账号分组兼容读取（${snapshotError.code || 'unknown'}）`] : [])],
        computedAt: this.now().toISOString(), _configKey: this.configKey(this.providers.get(info.id, { forAdapter: true })),
        _archived: archive, _pagesVerified: scanLogs && keys.every(k => !k.retained && k.upstreamAmount !== null),
        _catalog: catalog, _account: account, _usageSnapshot: snapshot?.state || null, _settingsKey: digest(settings) };
      this.db.prepare(`INSERT INTO provider_group_daily_costs VALUES(?,?,?,?,?) ON CONFLICT(provider_id,date,timezone)
        DO UPDATE SET payload=excluded.payload,fetched_at=excluded.fetched_at`)
        .run(info.id, query.from, query.timezone, JSON.stringify(result), result.computedAt);
      if (archive && connection.adapter_type === 'new-api') {
        this.db.prepare('DELETE FROM provider_group_page_progress WHERE provider_id=? AND date=? AND timezone=?')
          .run(info.id, query.from, query.timezone);
      }
      return result;
    } finally { budget.dispose(); }
  }
}

module.exports = { GroupDailyCostService };
