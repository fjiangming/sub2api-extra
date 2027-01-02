'use strict';

const { AppError } = require('../../errors');
const { fail } = require('../../pool-guard-store');
const { readWallets, label } = require('./source');
const { groupSchema, saveSchema, commandSchema, simulateSchema, accountCostSchema, parse } = require('./settings');
const { evaluate, simulate } = require('./policy');
const { scanAlerts, routes, event } = require('./alerts');
const { PoolGuardSignals } = require('./signals');
const { GuardNotifications } = require('./notifications');
const { DetectorClient, GuardQuality, qualityView, profile } = require('./quality');
const { ConditionalWriter, GuardActions, readLeases } = require('./actions');

function validateMembers(value, existing, frame) {
  if (!frame) fail('分组不在当前主站，或尚无有效采样');
  const map = new Map(frame.accounts.map(a => [a.id, a]));
  for (const id of value.quotaIds || []) if (!map.get(id)?.paid) fail('额度范围包含非本组订阅');
  for (const id of value.lockedIds) if (!map.has(id)) fail('人工锁定范围不是本组成员');
  for (const name of ['reserveIds', 'tuneIds', 'probe']) {
    const ids = name === 'probe' ? value.probe.ids : value[name];
    for (const id of ids) {
      const a = map.get(id);
      const crossGroupOAuth = a?.type === 'oauth' && a.shared && !a.hasChildren && a.groupIds?.length > 1;
      if (!a || a.shadow || a.hasChildren || a.shared && (!crossGroupOAuth || name === 'tuneIds') || !a.direct) {
        fail('账号 #' + id + ' 不是可全局控制的 OAuth，或不是独立、可定向的本组 Key');
      }
      if (name === 'reserveIds' && a.schedulable && !existing.reserveIds.includes(id)) fail('仅可新增已关闭调度的冷备');
      if (name === 'tuneIds' && !a.schedulable && !existing.tuneIds.includes(id)) fail('仅可新增常开调优账号');
    }
  }
}

function purchaseFinance(finance, cost, costSource = null) {
  const value = { ...(finance || {}), cost: cost == null ? null : cost,
    costSource: cost == null ? null : costSource || 'manual' };
  const charge = Number(value.charge);
  if (!Number.isFinite(charge) || cost == null) {
    value.profit = null;
    value.margin = null;
    return value;
  }
  value.profit = Math.round((charge - cost) * 100000000) / 100000000;
  // Keep the existing margin convention: profit divided by user revenue.
  value.margin = charge ? Math.round(value.profit / charge * 10000) / 100 : null;
  return value;
}

class PoolGuardService {
  constructor({ config, store, source, telemetry, provider, now = Date.now, signals, detector, writer }) {
    Object.assign(this, { config, store, source, telemetry, provider, now });
    this.signals = signals || new PoolGuardSignals({ now, exclude: config.poolGuard?.exclude });
    const isCurrent = site => !this.stopping && this.source.scope() === site;
    const onFinish = () => this.schedule(2000);
    this.notifications = new GuardNotifications({ store, provider, isCurrent });
    this.detector = detector || new DetectorClient(config.poolGuard, { now });
    this.writer = writer || new ConditionalWriter(config, { now });
    this.quality = new GuardQuality({ store, detector: this.detector, now, isCurrent, onFinish });
    this.actions = new GuardActions({ store, detector: this.detector, writer: this.writer,
      notifications: this.notifications, now, isCurrent, latest: gid => this.current.get(gid), onFinish,
      probing: () => Boolean(this.quality?.pending) });
    this.pendingOAuth401 = [];
    this.blockedGroups = new Map();
    this.backgroundRequested = false;
    this.changeSite();
  }

  changeSite() {
    const site = this.source.scope();
    if (this.site === site) return site;
    this.quality.cancel();
    this.signals.reset();
    this.actions.tickets.clear();
    this.blockedGroups?.clear();
    this.current = new Map();
    this.wallets = null;
    this.inventory = null;
    this.lastError = null;
    this.lastAt = null;
    this.lastPrune = null;
    this.site = site;
    this.store.config(site);
    return site;
  }

  start() {
    if (this.running) return;
    this.running = true;
    if (this.telemetry) this.telemetry.onTerminals = items => {
      if (this.site === this.source.scope()) this.signals.record(items);
    };
    if (this.telemetry) this.telemetry.onOAuth401 = items => this.recordOAuth401(items);
    this.schedule(50);
  }

  schedule(ms) {
    if (!this.running || this.stopping) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(async () => {
      this.timer = null;
      let interval = 15000;
      try {
        await this.scan(true);
        interval = this.store.config(this.changeSite()).global.pollSeconds * 1000;
      } catch { this.lastError = '采样中断，已停止本轮执行'; }
      if (!this.timer) this.schedule(interval);
    }, ms);
    this.timer.unref?.();
  }

  async stop() {
    this.stopping = true;
    clearTimeout(this.timer);
    this.running = false;
    if (this.telemetry) this.telemetry.onTerminals = null;
    if (this.telemetry) this.telemetry.onOAuth401 = null;
    this.quality.cancel();
    await Promise.allSettled([this.pending, this.quality.pending, this.actions.pending, this.notifications.pending, this.walletPending]);
  }

  updateWallets(site) {
    if (!this.provider?.integrationToken || this.walletPending || this.wallets && this.now() - this.wallets.at < 60000) return;
    this.walletPending = readWallets(this.provider, this.now()).then(items => {
      if (this.source.scope() === site) this.wallets = { at: this.now(), items, available: true };
    }).catch(() => {
      if (this.source.scope() === site) this.wallets = { at: this.now(), items: new Map(), available: false };
    }).finally(() => { this.walletPending = null; });
  }

  scan(background = false) {
    if (this.stopping) return;
    if (background) this.backgroundRequested = true;
    if (!this.pending) this.pending = this.collect(background).finally(() => { this.pending = null; });
    return this.pending;
  }

  flush(site) {
    this.notifications.drain(site).catch(() => { this.lastError = '投递队列暂不可用'; });
  }

  async collect(background) {
    const site = this.changeSite();
    const cfg = this.store.config(site);
    const { global } = cfg;
    if (!global.enabled) { this.current.clear(); return; }
    if (!this.store.acquire(site)) { this.lastError = '另一实例正在采集，本实例只读'; return; }
    const started = this.now();
    this.updateWallets(site);
    let inventory;
    try { inventory = await this.source.snapshot(); }
    catch {
      if (this.stopping || this.source.scope() !== site || this.store.config(site).revision !== cfg.revision) return;
      this.lastError = '主站账号采集失败，保留上次快照，不推断故障或恢复';
      this.actions.tickets.clear();
      this.store.atomic(() => {
        const runtime = this.store.runtime(site);
        if (!runtime.sourceDown) this.store.append(site, { ...event('source', 'P1', '主站快照无法读取', this.lastError),
          channelIds: routes(global, null, 'source') });
        runtime.sourceDown = true;
        runtime.memory = {};
        this.store.runtime(site, runtime);
      });
      this.flush(site);
      return;
    }
    const purchaseCosts = this.store.accountCosts(site);
    for (const account of inventory.accounts) {
      const manual = purchaseCosts.has(account.id);
      const cost = manual ? purchaseCosts.get(account.id) : account.finance?.cost;
      account.finance = purchaseFinance(account.finance, cost, manual ? 'manual' : account.finance?.costSource);
    }
    if (this.stopping || this.source.scope() !== site || this.store.config(site).revision !== cfg.revision ||
      !this.store.acquire(site)) return;
    const now = this.now();
    const items = this.wallets?.available && now - this.wallets.at <= 120000 ? this.wallets.items : new Map();
    for (const a of inventory.accounts) {
      if (a.type === 'apikey') a.wallet = items.get(a.id) || null;
    }
    const runtime = this.store.runtime(site);
    const leases = this.store.atomic(() => readLeases(this.store, site, inventory, cfg, now));
    const traffic = this.signals.snapshot(now, Boolean(this.telemetry?.db && !this.telemetry.lastError));
    const jobs = this.store.jobs(site);
    const accounts = new Map(inventory.accounts.map(a => [a.id, a]));
    const frames = [], reports = [], policies = {}, memory = {};
    const fallback = groupSchema.parse({});
    for (const group of inventory.groups) {
      const policy = policies[group.id] = cfg.groups[group.id] || fallback;
      const health = traffic.group(group.id, policy);
      const groupAccounts = group.ids.map(id => accounts.get(id)).filter(Boolean);
      const sharedIds = new Set(groupAccounts.filter(a => a.type === 'oauth' && a.shared && !a.hasChildren && a.groupIds?.length > 1)
        .map(a => a.id));
      const quality = qualityView(jobs, group.id, global, policy, health, now, sharedIds);
      const frame = { group, now, policy, health, quality, revision: cfg.revision, leases: leases[group.id] || {},
        accounts: groupAccounts,
        qualityProfile: policy.probe.ids.length ? profile(global, policy) : null,
        global: { enabled: global.enabled, frozen: global.frozen, execute: global.execute,
          autoDisableQuality: global.autoDisableQuality,
          pollSeconds: global.pollSeconds, maxAgeMinutes: global.maxAgeMinutes, quota: global.quota },
        before: runtime.memory?.[group.id] || {} };
      const report = evaluate(frame);
      memory[group.id] = report.memory;
      if (now - started > 10000) report.gates.push('采集时间过长');
      frames.push(frame);
      reports.push(report);
    }
    const { events, next } = scanAlerts({ ...inventory, global, policies, reports, now, previous: runtime.latches });
    if (runtime.sourceDown) events.push({ ...event('source', '恢复', '主站快照已恢复', '已重新取得一致的账号与分组快照。'),
      channelIds: routes(global, null, 'source') });
    const common = reports.filter(r => r.enabled && r.cause).length >= global.maxAffectedGroups;
    const ids = routes(global, null, 'action');
    const channelsOk = Boolean(this.provider?.integrationToken && ids.length && ids.every(id => this.store.channelConfirmed(site, id)));
    const current = new Map();
    this.actions.begin(frames, reports);
    this.store.atomic(() => {
      for (const e of events) this.store.append(site, e);
      let count = 0;
      for (const [index, frame] of frames.entries()) {
        const report = reports[index];
        this.actions.prepare(site, cfg, frame, report, common, channelsOk);
        current.set(report.id, { report, frame });
        if (report.enabled && (frame.health.total || report.cause || frame.policy.mode !== 'advice') &&
          (frame.before.frameAt == null || now - frame.before.frameAt >= 30000 || frame.before.cause !== report.cause) && count++ < 100) {
          this.store.frame(site, frame);
          report.memory.frameAt = now;
        } else report.memory.frameAt = frame.before.frameAt;
        report.memory.cause = report.cause;
      }
      this.store.runtime(site, { memory, latches: next });
    });
    this.current = current;
    this.inventory = inventory;
    if (this.pendingOAuth401.length) {
      const pending = this.pendingOAuth401.splice(0);
      this.recordOAuth401(pending);
    }
    this.lastAt = now;
    this.lastError = null;
    this.lastRevision = cfg.revision;
    if (!this.lastPrune || now - this.lastPrune > 300000) { this.store.prune(site); this.lastPrune = now; }
    this.flush(site);
    const runBackground = Boolean(background || this.backgroundRequested);
    this.backgroundRequested = false;
    if (!runBackground || global.frozen || this.stopping) return;
    if (!this.actions.pending && global.execute) {
      // Finish notifications emitted by this scan before checking the channel
      // verification gate. A newly queued alert is otherwise still `pending`
      // when an automatic action checks the most recent channel receipt.
      await this.notifications.drain(site);
      const nowMs = this.now();
      const candidates = reports.filter(r => r.proposal && policies[r.id].mode === 'auto' &&
        ['enable', 'tune', 'disable'].includes(r.plan?.kind));
      const target = candidates.find(r => {
        const blocked = this.blockedGroups.get(r.id);
        return !blocked || nowMs - blocked.at >= 300000;
      }) || candidates[0];
      if (target) this.actions.apply(site, cfg, target.id, target.proposal).catch(error => this.recordBlock(site, target, error));
    }
    if (!this.actions.pending) this.quality.next(site, cfg, frames);
  }

  recordOAuth401(items) {
    if (!Array.isArray(items) || !items.length || this.stopping) return;
    const site = this.changeSite();
    const cfg = this.store.config(site);
    if (!cfg.global.enabled || !cfg.global.oauth401EveryRequest) return;
    if (!this.inventory) {
      this.pendingOAuth401.push(...items.slice(0, 1000));
      if (this.pendingOAuth401.length > 1000) this.pendingOAuth401.splice(0, this.pendingOAuth401.length - 1000);
      return;
    }
    const accounts = new Map(this.inventory.accounts.map(a => [a.id, a]));
    const groups = new Map(this.inventory.groups.map(g => [g.id, g]));
    const allowed = cfg.global.oauth401AccountIds;
    const events = [];
    for (const item of items) {
      const account = accounts.get(String(item.accountId));
      if (!account || account.type !== 'oauth' || account.shadow || allowed && !allowed.includes(account.id)) continue;
      const groupIds = account.groupIds.filter(id => groups.get(id)?.status === 'active' && cfg.groups[id]?.enabled !== false);
      if (!groupIds.length) continue;
      const affected = groupIds.map(id => groups.get(id).name + ' #' + id).join('、');
      const groupId = groupIds.length === 1 ? groupIds[0] : null;
      events.push({ ...event('revoked', 'P1', 'OAuth 账号发生 401',
        `账号 #${account.id}（${account.name}）收到一次上游 OAuth 401。\n影响分组：${affected}\n请求 ${item.requestId}${item.attemptId ? ' · 尝试 ' + item.attemptId : ''}。请立即复核令牌；本提醒不自动恢复账号。`,
        groupId, account.id), perRequest: true, requestId: item.requestId, attemptId: item.attemptId,
        channelIds: routes(cfg.global, null, 'revoked') });
    }
    if (!events.length) return;
    this.store.atomic(() => { for (const value of events) this.store.append(site, value); });
    this.flush(site);
  }

  recordBlock(site, report, error) {
    if (this.stopping || site !== this.source.scope()) return;
    const reason = error instanceof AppError ? error.message : '执行前检查未通过';
    const key = report.id + ':' + reason;
    const now = this.now();
    this.blockedGroups.set(report.id, { key, at: now });
    if (this.lastBlock?.key === key && now - this.lastBlock.at < 300000) return;
    this.lastBlock = { key, at: now };
    const cfg = this.store.config(site);
    this.store.atomic(() => this.store.append(site, { ...event('action', 'P2', '自动变更受阻', reason,
      report.id, report.plan.id), channelIds: routes(cfg.global, null, 'action') }));
    this.flush(site);
  }

  currentFrame(gid, cfg) {
    const frame = this.current.get(gid)?.frame;
    if (!cfg.global.enabled || !frame || frame.revision !== cfg.revision || this.lastError ||
      this.now() - frame.now > (cfg.global.pollSeconds * 2 + 5) * 1000) fail('未取得当前策略的新鲜快照，请刷新');
    return frame;
  }

  async report(token = null, directory = false) {
    const site = this.changeSite();
    const cfg = this.store.config(site);
    if (cfg.global.enabled && (!this.lastAt && !this.lastError || this.lastRevision !== cfg.revision && !this.lastError)) {
      await this.scan();
    }
    const channels = directory ? await this.notifications.channels(token) : undefined;
    if (site !== this.source.scope()) fail();
    this.store.config(site, cfg);
    const globalChannels = routes(cfg.global, null, 'action');
    const now = this.now();
    const day = Math.floor((now + 28800000) / 86400000) * 86400000 - 28800000;
    const jobs = this.store.jobs(site);
    const spent = jobs.filter(job => job.at >= day).reduce((sum, row) => sum + row.cost, 0);
    const stats = this.store.deliveryStats(site);
    const frames = [...this.current.values()].map(entry => entry.frame);
    const probeDiagnostics = this.quality.diagnose(site, cfg, frames);
    return { ...cfg, defaults: groupSchema.parse({}), now, at: this.lastAt, error: this.lastError,
      current: cfg.global.enabled && this.lastRevision === cfg.revision && !this.lastError &&
        this.lastAt != null && now - this.lastAt <= (cfg.global.pollSeconds * 2 + 5) * 1000,
      channels, status: {
        integration: Boolean(this.provider?.integrationToken), writer: this.writer.configured(),
        writerOAuthAll: Boolean(this.config.poolGuard?.oauthAll),
        detector: this.detector.configured(), telemetry: Boolean(this.telemetry?.db && !this.telemetry.lastError),
        lastTerminal: this.signals.lastAt, wallets: this.wallets?.available ?? null,
        verified: globalChannels.length > 0 && globalChannels.every(id => this.store.channelConfirmed(site, id)),
        pendingProbe: Boolean(this.quality.pending), pendingAction: Boolean(this.actions.pending), spent, stats,
        probeDiagnostics
      },
      accounts: (this.inventory?.accounts || []).map(({ version, models, unknownModels, ...row }) => row),
      reports: [...this.current.values()].map(({ report, frame }) => ({
        ...report, name: frame.group.name, platform: frame.group.platform, status: frame.group.status
      })),
      jobs: jobs.slice(0, 50).map(({ id, gid, aid, at, cost, result }) => ({ id, gid, aid, at, cost,
        state: !result ? 'pending' : result.failed ? 'failed' : 'done', reason: result?.reason || null,
        pelican: result?.pelican || null, fingerprint: result?.fingerprint || null, library: result?.library || null })),
      events: this.store.events(site) };
  }

  async memberFrame(gid, cfg) {
    const existing = this.current.get(gid)?.frame;
    if (existing && existing.revision === cfg.revision && !this.lastError) return existing;
    if (this.lastError) fail('未取得当前策略的新鲜快照，请刷新');
    let inventory = this.inventory;
    if (!inventory) {
      try {
        inventory = await this.source.snapshot();
        if (this.source.scope() === this.site) this.inventory = inventory;
      } catch {
        fail('分组不在当前主站，或尚无有效采样');
      }
    }
    const group = inventory.groups.find(row => row.id === gid);
    if (!group) fail('分组不在当前主站，或尚无有效采样');
    const byId = new Map(inventory.accounts.map(row => [row.id, row]));
    return { group, accounts: group.ids.map(id => byId.get(id)).filter(Boolean) };
  }

  hasActiveAutoProbe(cfg) {
    if (!cfg.global.enabled || cfg.global.frozen || !cfg.global.probe || !this.detector.configured()) return false;
    return Object.values(cfg.groups || {}).some(p => p?.enabled && p?.model && p?.probe?.enabled && p?.probe?.ids?.length);
  }

  shouldCancelProbe(input, updated) {
    const running = this.quality.currentJob;
    if (!running) return false;
    if (input.kind === 'global') {
      const g = updated.global;
      const p = updated.groups[running.gid] || groupSchema.parse({});
      return g.frozen || !g.enabled || !g.probe || profile(g, p) !== running.profile;
    }
    const touched = input.kind === 'groups'
      ? input.items.some(item => item.groupId === running.gid)
      : input.groupId === running.gid;
    if (!touched) return false;
    const p = updated.groups[running.gid] || groupSchema.parse({});
    return !p.enabled || !p.probe.ids.includes(running.aid) || profile(updated.global, p) !== running.profile;
  }

  async save(body, actor) {
    const site = this.changeSite();
    const input = parse(saveSchema, body);
    const cfg = this.store.config(site, input);
    if (input.kind === 'groups') {
      const frames = new Map();
      const newlySelectedChannels = new Set();
      for (const item of input.items) {
        const old = cfg.groups[item.groupId] || groupSchema.parse({});
        const frame = await this.memberFrame(item.groupId, cfg);
        validateMembers(item.value, old, frame);
        frames.set(item.groupId, frame);
        for (const id of item.value.channelIds || []) {
          if (!old.channelIds?.includes(id)) newlySelectedChannels.add(id);
        }
      }
      if (newlySelectedChannels.size) {
        const directory = await this.notifications.channels();
        if (!directory.available || [...newlySelectedChannels].some(id =>
          !directory.items.some(row => row.id === id && row.enabled))) {
          fail('新选择的渠道不可用，请刷新目录并检查集成授权');
        }
      }
      if (this.stopping || this.source.scope() !== site) fail();
      const versionsByGroup = new Map();
      for (const item of input.items) {
        const frame = frames.get(item.groupId);
        versionsByGroup.set(item.groupId, new Map((frame?.accounts || [])
          .filter(a => item.value.reserveIds.includes(a.id)).map(a => [a.id, a.version])));
      }
      const updated = this.store.saveGroups(site, input, label(actor), versionsByGroup);
      this.actions.tickets.clear();
      this.blockedGroups.clear();
      if (this.shouldCancelProbe(input, updated)) this.quality.cancel();
      if (this.pending) await this.pending;
      if (updated.global.enabled) await this.scan();
      this.schedule(this.hasActiveAutoProbe(updated) ? 500 : updated.global.pollSeconds * 1000);
      return { revision: updated.revision };
    }
    const old = input.kind === 'global' ? cfg.global : cfg.groups[input.groupId] || groupSchema.parse({});
    const v = input.value;
    const frame = input.kind === 'group' ? await this.memberFrame(input.groupId, cfg) : null;
    if (input.kind === 'group') validateMembers(v, old, frame);
    if (input.kind === 'global' && v.oauth401AccountIds !== null) {
      const oauth = new Set((this.inventory?.accounts || []).filter(a => a.type === 'oauth' && !a.shadow).map(a => a.id));
      if (v.oauth401AccountIds.some(id => !oauth.has(id))) fail('OAuth 401提醒范围包含不存在或非 OAuth 账号');
    }
    if (input.kind === 'global' && v.send && !this.provider?.integrationToken) fail('真实投递需要供应商监控的后台集成授权');
    if (input.kind === 'global' && v.execute && !this.writer.configured()) fail('未配置独立的受限主站条件写入服务');
    if (input.kind === 'global' && v.probe && !this.detector.configured()) fail('未配置降智检测定向服务');
    const selected = v.channelIds || [];
    if (selected.some(id => !old.channelIds?.includes(id))) {
      const directory = await this.notifications.channels();
      if (!directory.available || selected.some(id => !old.channelIds?.includes(id) &&
        !directory.items.some(row => row.id === id && row.enabled))) fail('新选择的渠道不可用，请刷新目录并检查集成授权');
    }
    if (this.stopping || this.source.scope() !== site) fail();
    const versions = input.kind === 'group' ? new Map((frame?.accounts || [])
      .filter(a => v.reserveIds.includes(a.id)).map(a => [a.id, a.version])) : new Map();
    const updated = this.store.save(site, input, label(actor), versions);
    this.actions.tickets.clear();
    this.blockedGroups.clear();
    if (this.shouldCancelProbe(input, updated)) this.quality.cancel();
    if (this.pending) await this.pending;
    if (updated.global.enabled) await this.scan();
    this.schedule(this.hasActiveAutoProbe(updated) ? 500 : updated.global.pollSeconds * 1000);
    return { revision: updated.revision };
  }

  async setAccountCost(body, actor) {
    const site = this.changeSite();
    const input = parse(accountCostSchema, body);
    const cfg = this.store.config(site, input);
    if (!this.inventory) {
      if (cfg.global.enabled) await this.scan();
      else {
        try { this.inventory = await this.source.snapshot(); }
        catch { fail('尚未采集主站账号目录，无法录入购买成本'); }
      }
    }
    const account = this.inventory?.accounts.find(row => row.id === input.accountId);
    if (!account || account.type !== 'oauth') fail('仅支持已采集的 OAuth 账号录入购买成本');
    let cost;
    this.store.atomic(() => {
      cost = this.store.setAccountCost(site, input.accountId, input.cost, label(actor));
      this.store.append(site, {
        ...event('config', '记录', 'OAuth 账号购买成本已更新',
          `账号 #${input.accountId}（${account.name}）` + (cost == null ? '已清除购买成本' : '购买成本 ' + cost) + '。',
          null, input.accountId), actor: label(actor)
      });
    });
    if (cfg.global.enabled) {
      await this.scan();
    } else {
      let noteCost = null;
      if (cost == null) {
        const refreshed = await this.source.snapshot().catch(() => null);
        const match = refreshed?.accounts.find(row => row.id === input.accountId);
        if (match?.finance?.costSource === 'account_notes') noteCost = match.finance.cost;
      }
      const effectiveCost = cost == null ? noteCost : cost;
      const source = cost == null ? (noteCost == null ? null : 'account_notes') : 'manual';
      account.finance = purchaseFinance(account.finance, effectiveCost, source);
    }
    const updated = this.inventory?.accounts.find(row => row.id === input.accountId);
    return { accountId: input.accountId, finance: updated?.finance || purchaseFinance(null, cost) };
  }

  async command(body, actor) {
    const site = this.changeSite();
    const input = parse(commandSchema, body);
    const cfg = this.store.config(site, input);
    actor = label(actor || '管理员');
    switch (input.kind) {
      case 'freeze':
        this.store.save(site, input, actor);
        this.actions.tickets.clear();
        this.quality.cancel();
        this.store.atomic(() => this.store.append(site, { ...event('action', '提示', '已冻结号池变更和主动巡检',
          '已发出的请求可能仍在执行，现有线路不自动关闭。'), actor, channelIds: routes(cfg.global, null, 'action') }));
        break;
      case 'ack': this.store.ack(site, input, actor); break;
      case 'retry': this.store.retry(site, input, actor); break;
      case 'confirmChannels': {
        const channelIds = routes(cfg.global, null, 'action');
        if (!channelIds.length || !this.provider?.integrationToken) fail('请先启用调度消息并选择全站渠道');
        this.store.atomic(() => this.store.append(site, { ...event('action', '提示', '变更通知通道验证',
          '运营中心发起的渠道验证，未执行任何调度。'), actor, channelIds }));
        break;
      }
      case 'scan':
        if (this.lastAt && this.now() - this.lastAt < 3000) fail('刚刚完成采集，请稍后重试');
        await this.scan();
        break;
      case 'cancelProbe':
        this.quality.cancel();
        break;
      case 'probe': {
        const frame = this.currentFrame(input.groupId, cfg);
        this.quality.next(site, cfg, [frame], input.groupId, actor);
        break;
      }
      case 'approve':
        this.currentFrame(input.groupId, cfg);
        await this.scan();
        if (this.source.scope() !== site) fail();
        await this.actions.apply(site, cfg, input.groupId, input.proposal, actor);
        await this.scan();
        break;
      case 'release': {
        this.store.atomic(() => {
          const active = this.store.activeActions(site).find(a => a.actionId === input.actionId && a.gid === input.groupId && a.aid === input.accountId);
          if (!active || active.status === 'claimed') fail('托管条目已改变或仍在执行');
          const policy = structuredClone(cfg.groups[input.groupId] || groupSchema.parse({}));
          if (!policy.lockedIds.includes(active.aid)) policy.lockedIds.push(active.aid);
          this.store.save(site, { ...input, kind: 'group', value: parse(groupSchema, policy) }, actor);
          this.store.actionStatus(site, active.actionId, 'released');
          this.store.append(site, { ...event('action', '提示', '转人工管理',
            '账号 #' + active.aid + ' 已加人工锁，未改变主站调度开关和优先级。', active.gid, active.aid),
            actor, channelIds: routes(cfg.global, null, 'action') });
        });
        this.actions.tickets.clear();
        break;
      }
    }
    this.flush(site);
    return { ok: true };
  }

  simulate(body) {
    const site = this.changeSite();
    const input = parse(simulateSchema, body);
    const cfg = this.store.config(site, input);
    const frames = input.scenario === 'replay' ? this.store.frames(site, input.groupId) : [this.currentFrame(input.groupId, cfg)];
    return { results: frames.map(frame => {
      const p = input.policy || cfg.groups[input.groupId] || groupSchema.parse({});
      const incompatible = p.model !== frame.policy.model || p.windowSeconds !== frame.policy.windowSeconds;
      const result = simulate(frame, p, input.scenario, input.requests, input.errorPercent);
      if (incompatible) result.after.gates.push('原始窗口与试算的时长或模型不同，未沿用请求样本');
      if (frame.qualityProfile && profile(cfg.global, p) !== frame.qualityProfile) {
        result.after.plan = null;
        result.after.gates.push('检测参数不同，需重新巡检');
      }
      return result;
    }) };
  }
}

module.exports = { PoolGuardService, validateMembers };
