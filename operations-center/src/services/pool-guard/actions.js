'use strict';

const { randomUUID, createHash } = require('node:crypto');
const { fail } = require('../../pool-guard-store');
const { routes, event } = require('./alerts');

const names = { enable: '启用冷备', tune: '优先级调优', restore: '回收冷备', revert: '撤回调优', disable: '关闭调度' };
const field = kind => ['enable', 'restore', 'disable'].includes(kind) ? 'schedulable' : 'priority';
const isSharedOAuth = account => Boolean(account?.type === 'oauth' && account.shared && !account.shadow && !account.hasChildren &&
  Array.isArray(account.groupIds) && account.groupIds.length > 1);
const scopeFor = (account, kind) => isSharedOAuth(account) && ['enable', 'restore', 'disable'].includes(kind) ? 'account' : 'group';
const fixed = value => String(value).replace(/\.(\d{1,6})Z$/, (_, digits) => '.' + digits.padEnd(6, '0') + 'Z')
  .replace(/(T\d\d:\d\d:\d\d)Z$/, '$1.000000Z');

class ConditionalWriter {
  constructor(config, { request = fetch, now = Date.now } = {}) {
    Object.assign(this, { config, request, now });
  }

  configured() {
    const o = this.config.poolGuard;
    return Boolean(o?.writerUrl && o.writerUrl === this.config.sub2apiBaseUrl && o.writerKey &&
      (o.grants.length || o.oauthAll));
  }

  allowed(gid, aid, model, kind, account = null, scope = 'group') {
    if (!this.configured()) return false;
    if (!['enable', 'restore', 'tune', 'revert', 'disable'].includes(kind)) return false;
    const o = this.config.poolGuard;
    const accountScope = scope === 'account' && ['enable', 'restore', 'disable'].includes(kind);
    if (o.oauthAll && account?.type === 'oauth' && !account.shadow && !account.hasChildren && account.groupIds?.includes(gid) &&
      (!account.shared || accountScope && account.groupIds.length > 1)) return true;
    // An explicit group grant cannot silently become an all-groups grant. Shared
    // OAuth accounts only enter the account-scoped path through oauthAll.
    if (scope === 'account' && account?.shared) return false;
    return o.grants.some(g => g.groupId === gid && g.accountId === aid &&
      g.model === model && g.fields.includes(field(kind)) && Date.parse(g.expires) > this.now() + 30000);
  }

  async change(action, account, model) {
    if (!this.allowed(action.gid, action.aid, model, action.kind, account, action.scope || 'group')) fail('未授予该账号的条件写权限');
    const { writerUrl, writerKey } = this.config.poolGuard;
    const request = {
      group_id: action.gid, platform: account.platform, type: account.type, model,
      expected_updated_at: account.version, expected_priority: account.priority, expected_schedulable: account.schedulable,
      valid_until: new Date(this.now() + 15000).toISOString(), [field(action.kind)]: action.to
    };
    const result = await this.request(writerUrl + '/api/v1/admin/accounts/' + action.aid + '/conditional-update', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
      headers: { 'content-type': 'application/json', 'x-api-key': writerKey, 'Idempotency-Key': action.actionId },
      body: JSON.stringify(request)
    });
    if (!result.ok) throw new Error('conditional write rejected');
    const ack = (await result.json()).data;
    if (ack?.id !== action.aid || ack.action_id !== action.actionId || !Number.isFinite(Date.parse(ack.updated_at)) ||
      fixed(ack.updated_at) === fixed(account.version) || ack.priority !== (request.priority ?? account.priority) ||
      ack.schedulable !== (request.schedulable ?? account.schedulable)) throw new Error('receipt mismatch');
    return fixed(ack.updated_at);
  }
}

// last_used_at writes also advance updated_at. They must not revoke a lease or
// relax the exact version comparison on a subsequent conditional write.
function control(a) {
  return createHash('sha256').update(JSON.stringify([a.platform, a.type, a.status, a.name, a.direct, a.concurrency,
    a.priority, a.schedulable, a.rate, a.expiresAt, a.unknownModels, [...a.models].sort(), a.groupIds])).digest('hex');
}

function sameIds(left, right) {
  const a = [...new Set((left || []).map(String))].sort();
  const b = [...new Set((right || []).map(String))].sort();
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function readLeases(store, site, inventory, cfg, now) {
  const leases = {};
  const accounts = new Map(inventory.accounts.map(a => [a.id, a]));
  for (const row of store.activeActions(site)) {
    const a = accounts.get(row.aid);
    const applied = row.status === 'applied';
    const drift = applied && a && fixed(a.version) !== row.version;
    const accountScoped = row.scope === 'account';
    const affectedGroupIds = accountScoped ? (row.affectedGroupIds || [row.gid]) : [row.gid];
    const membershipConflict = accountScoped
      ? !a || !a.shared || a.shadow || a.groupIds.length < 2 || !sameIds(a.groupIds, affectedGroupIds)
      : !a || a.shared || a.groupIds[0] !== row.gid;
    const conflict = applied ? membershipConflict ||
      a[field(row.kind)] !== row.to || control(a) !== row.control ||
      drift && !(fixed(a.version) > row.version && a.lastUsed > (row.lastUsed || 0) && a.lastUsed <= now + 3000) :
      row.status === 'claimed' && now - row.at > 35000;
    const route = routes(cfg.global, null, 'action');
    if (conflict) {
      store.actionStatus(site, row.actionId, 'conflict');
      store.append(site, { ...event('action', 'P1', '托管状态冲突',
        `账号 #${row.aid} 的版本、绑定或调度状态已改变，或动作未收到回执。保留主站现状，暂停本组后续变更。`, row.gid, row.aid),
        actionId: row.actionId, channelIds: route });
    } else if (applied && (!row.observed || drift)) {
      store.actionStatus(site, row.actionId, 'applied', { ...row, observed: row.observed || now,
        version: fixed(a.version), lastUsed: a.lastUsed });
      if (!row.observed) store.append(site, { ...event('action', '提示', '主站已读回托管变更',
        `账号 #${row.aid} 的${names[row.kind]}已在主站数据库核实，实际承接仍以请求终态为准。`, row.gid, row.aid),
        actionId: row.actionId, channelIds: route });
    }
    const lease = { actionId: row.actionId, kind: row.kind, from: row.from, to: row.to, at: row.at, model: row.model,
      scope: accountScoped ? 'account' : 'group', affectedGroupIds,
      conflict: Boolean(conflict || !applied), state: conflict ? 'conflict' : row.status,
      observed: Boolean(row.observed || applied && !conflict) };
    for (const gid of affectedGroupIds) (leases[gid] ??= {})[row.aid] = lease;
  }
  return leases;
}

function proposalKey(frame, report) {
  const p = report.plan;
  if (!p) return null;
  const account = frame.accounts.find(a => a.id === p.id);
  return JSON.stringify([frame.group.id, frame.revision, p, account?.version, frame.quality[p.id]?.jobId, frame.leases[p.id]?.actionId]);
}

class GuardActions {
  constructor({ store, writer, detector, notifications, now = Date.now, isCurrent, latest, onFinish, probing }) {
    Object.assign(this, { store, writer, detector, notifications, now, isCurrent, latest, onFinish, probing });
    this.tickets = new Map();
    this.accountPlans = new Map();
    this.accountPlanAt = null;
    this.batch = null;
  }

  begin(frames, reports) {
    this.accountPlans.clear();
    this.accountPlanAt = frames[0]?.now ?? null;
    this.batch = new Map(reports.map((report, index) => [report.id, { frame: frames[index], report }]));
  }

  prepare(site, cfg, frame, report, common, channelsOk) {
    const gid = report.id;
    const p = report.plan;
    const { global, policy } = frame;
    if (!p) { this.tickets.delete(gid); return; }
    if (global.frozen) report.gates.push('全站冻结');
    if (!global.execute || policy.mode === 'advice') report.gates.push('仅提供建议');
    if (common && ['enable', 'tune'].includes(p.kind)) report.gates.push('多组同时异常，暂停扩容');
    const candidate = frame.accounts.find(account => account.id === p.id);
    const scope = scopeFor(candidate, p.kind);
    p.scope = scope;
    if (scope === 'account') p.affectedGroupIds = [...candidate.groupIds];
    if (!this.writer.allowed(gid, p.id, policy.model, p.kind, candidate, scope)) report.gates.push('条件写未授权');
    if (!channelsOk) report.gates.push('变更渠道未在 24 小时内验证');
    if (!this.detector.configured()) report.gates.push('不能复核巡检版本');
    if (frame.leases[p.id] && frame.leases[p.id].model !== policy.model) report.gates.push('原托管模型已变更');
    if (this.probing?.()) report.gates.push('巡检进行中，等待新结果');
    const gate = this.store.actionGate(site, cfg, gid, p, frame.quality[p.id]?.jobId);
    if (gate) report.gates.push(gate);
    if (report.gates.length) { this.tickets.delete(gid); return; }
    if (scope === 'account' && p.kind === 'restore' && this.batch) {
      const unstable = p.affectedGroupIds.some(id => {
        const item = this.batch.get(id);
        return !item || Boolean(item.report.cause) || !item.report.stable;
      });
      if (unstable) {
        report.gates.push('跨组 OAuth 账号需全部绑定分组稳定后才能回收');
        this.tickets.delete(gid);
        return;
      }
    }
    if (this.accountPlanAt !== frame.now) {
      this.accountPlanAt = frame.now;
      this.accountPlans.clear();
    }
    if (scope === 'account') {
      const owner = this.accountPlans.get(candidate.id);
      if (owner && owner !== gid) {
        report.gates.push('该共享 OAuth 账号已在其他分组生成全局调度建议');
        this.tickets.delete(gid);
        report.plan = null;
        return;
      }
      this.accountPlans.set(candidate.id, gid);
    }
    const key = proposalKey(frame, report);
    let ticket = this.tickets.get(gid);
    if (!ticket || ticket.key !== key || ticket.until <= this.now()) {
      ticket = { id: randomUUID(), key, until: this.now() + 45000 };
      this.tickets.set(gid, ticket);
    }
    report.proposal = ticket.id;
    report.expires = ticket.until;
  }

  async apply(site, cfg, gid, ticketId, actor = null) {
    if (this.pending || this.probing?.()) fail('已有巡检或变更正在核实');
    const ticket = this.tickets.get(gid);
    if (!ticket || ticket.id !== ticketId) fail('建议已更新，请刷新复核');
    this.pending = this.execute(site, cfg, gid, ticket, actor).finally(() => {
      this.pending = null;
      if (this.isCurrent(site) && this.tickets.get(gid) !== ticket) this.onFinish?.();
    });
    return this.pending;
  }

  async execute(site, cfg, gid, ticket, actor) {
    const check = () => {
      if (!this.isCurrent(site) || this.probing?.() || ticket.until <= this.now() || ticket !== this.tickets.get(gid)) fail('建议已失效');
      this.store.config(site, cfg);
      const latest = this.latest(gid);
      if (!latest || latest.report.gates.length || latest.report.proposal !== ticket.id ||
        proposalKey(latest.frame, latest.report) !== ticket.key || this.now() - latest.frame.now > 25000) fail('采样已过期，正在重新评估');
      const { frame, report } = latest;
      if (!actor && (frame.policy.mode !== 'auto' || !['enable', 'tune', 'disable'].includes(report.plan.kind))) fail('操作必须人工审批');
      if (report.plan.scope === 'account' && report.plan.kind === 'restore') {
        const unstable = report.plan.affectedGroupIds.some(id => {
          const item = this.latest(id);
          return !item || Boolean(item.report.cause) || !item.report.stable;
        });
        if (unstable) fail('共享账号的绑定分组尚未全部稳定，未执行全局回收');
      }
      return latest;
    };
    const { frame, report } = check();
    if (!await this.notifications.checked(site, cfg)) fail('请验证所有全站变更渠道');
    const plan = report.plan;
    const account = frame.accounts.find(a => a.id === plan.id);
    const score = frame.quality[plan.id];
    const parent = frame.leases[plan.id]?.actionId || null;
    const parentAction = parent ? this.store.activeActions(site).find(a => a.actionId === parent) : null;
    const sourceJob = !parent && score?.jobId ? this.store.jobs(site).find(j => j.id === score.jobId) : null;
    const expected = parent ? parentAction?.stamp : sourceJob?.result?.stamp;
    const originGroupId = parent ? parentAction?.gid : sourceJob?.gid;
    const inspectGroupId = originGroupId && account.groupIds?.includes(originGroupId) ? originGroupId : gid;
    let validation;
    try {
      validation = await this.detector.requestJob('inspect', randomUUID(), account, inspectGroupId, cfg.global, frame.policy,
        AbortSignal.timeout(6000));
    } catch { fail('无法复核账号或指纹版本，未发起变更'); }
    check();
    if (!expected || validation.stamp !== expected) {
      if (!parent && score?.jobId) this.store.invalidateJob(site, score.jobId);
      this.tickets.delete(gid);
      fail(parent ? '托管线路或检测参数已改变，未回收，请人工接管核实' : '线路、凭据、题目或指纹库已变化，待重新巡检');
    }
    const action = { actionId: randomUUID(), actor, aid: plan.id, gid, kind: plan.kind, from: plan.from, to: plan.to,
      scope: plan.scope || 'group', affectedGroupIds: plan.affectedGroupIds || [gid],
      parent, jobId: score?.jobId || null, revision: cfg.revision, stamp: expected, versionBefore: account.version,
      model: frame.policy.model, control: control({ ...account, [field(plan.kind)]: plan.to }), lastUsed: account.lastUsed };
    this.store.startAction(site, cfg, action);
    this.tickets.delete(gid);
    let version;
    try { version = await this.writer.change(action, account, frame.policy.model); } catch { /* reconcile as unknown */ }
    const body = [`${frame.group.name} #${gid} / ${frame.policy.model} · v${cfg.revision} · ${actor ? '审核' : '自动'}`,
      `${plan.reason}。${frame.policy.windowSeconds} 秒失败 ${frame.health.failed}/${frame.health.total}，可用 ${report.ready}。`,
      `账号 #${plan.id}，质量 ${score?.score ?? '未计分'}，倍率 ${account.rate}，${field(plan.kind)} ${plan.from} → ${plan.to}。` +
        (action.scope === 'account' ? ` 账号级变更，影响分组：${action.affectedGroupIds.join('、')}。` : ''),
      version ? '主站已返回条件写回执，下次采样核实。' : '条件写被拒绝或结果未知，已锁定后续动作，请核对主站。'].join('\n');
    this.store.atomic(() => {
      this.store.actionStatus(site, action.actionId, !version ? 'conflict' : action.parent ? 'released' : 'applied',
        { ...action, version: version || null });
      if (version && action.parent) this.store.actionStatus(site, action.parent, 'released');
      if (version && plan.kind === 'restore') {
        for (const target of action.affectedGroupIds) this.store.pinReserve(site, target, plan.id, version);
      }
      this.store.append(site, { ...event('action', version ? '提示' : 'P1', names[plan.kind] + (version ? '已提交' : '待核实'),
        body, gid, plan.id), actor, actionId: action.actionId, scope: action.scope,
        affectedGroupIds: action.affectedGroupIds, channelIds: routes(cfg.global, null, 'action') });
    });
    if (!version) fail('主站未确认变更，已暂停本组操作，请人工核实');
    return action.actionId;
  }
}

module.exports = { ConditionalWriter, GuardActions, readLeases, proposalKey, scopeFor };
