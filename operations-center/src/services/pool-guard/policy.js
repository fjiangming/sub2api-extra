'use strict';

const WINDOWS = ['5h', '7d'];

function fresh(at, now, maxAge) {
  return Boolean(at && at <= now && now - at <= maxAge);
}

function readings(account, rules, settings, now) {
  if (!account.quota || account.revoked) return null;
  const q = account.quota;
  const valid = fresh(q.at, now, settings.maxAgeMinutes * 60000);
  const windows = WINDOWS.map(key => {
    const { left, resetAt } = q[key];
    const low = rules['low' + key];
    const known = valid && left != null && (!resetAt || resetAt > now);
    const stage = !known ? null : left === 0 ? 3 : left <= rules.urgent ? 2 : left <= low ? 1 : 0;
    return { key, left: known ? left : null, resetAt, stage, low, at: q.at };
  });
  const stage = Math.max(...windows.map(w => w.stage || 0));
  return { windows, stage, unknown: windows.some(w => w.stage == null),
    creditsKnown: fresh(q.creditsAt, now, settings.maxAgeMinutes * 60000) };
}

function modelMatches(account, model) {
  return !model || !account.unknownModels && (!account.models.length || account.models.includes(model) ||
    account.models.some(name => name.endsWith('*') && model.startsWith(name.slice(0, -1))));
}

function unavailable(a, model, now) {
  if (a.revoked) return '401 凭据撤销';
  if (a.status !== 'active' || a.ownerUnavailable) return '账号或母号异常';
  if (a.expiresAt && a.expiresAt <= now) return '已过期';
  if (a.concurrency <= 0) return '无并发容量';
  if (a.blockedUntil > now) return '限流或冷却';
  if (!modelMatches(a, model)) return '模型不匹配';
  return null;
}

function admission(account, member, p, now) {
  if (member.locked) return '人工锁定';
  const crossGroupOAuth = account.type === 'oauth' && account.shared && !account.hasChildren && account.groupIds?.length > 1;
  if (account.shadow || account.shared && !crossGroupOAuth) return '共享或影子账号';
  if (crossGroupOAuth && member.tune) return '跨组 OAuth 账号不能按单组调优';
  if (member.problem) return member.problem;
  if (!account.direct) return '无可验证的定向通道';
  if (account.rate == null || account.rate < 0 || account.rate > p.maxRate) return '倍率未知或超限';
  // OAuth subscriptions have no supplier wallet. Keep wallet validation for
  // supplier API keys without blocking OAuth admission.
  if (account.type === 'apikey') {
    const wallet = account.wallet;
    if (!wallet || wallet.currency !== p.currency || !fresh(wallet.at, now, 3600000)) return '钱包未验证或币种不符';
    if (wallet.available <= p.minBalance) return '余额不足';
  }
  // Quality is an optional gate. Once a group enables active polling, only
  // explicitly authorised accounts with fresh passing evidence are admitted;
  // a read-only OAuth setup can still keep serving while the detector is off.
  if (p.probe.enabled || p.probe.ids.length || member.reserved || member.tune) {
    if (!p.probe.ids.includes(account.id)) return '未授权巡检';
    if (!member.quality?.valid) return member.quality?.reason || '等待质量证据';
    if (member.quality.score < p.minQuality) return '质量低于门槛';
  }
  return null;
}

function rank(a, b) {
  return (b.quality?.score ?? -1) - (a.quality?.score ?? -1) || (a.rate ?? 0) - (b.rate ?? 0) || a.priority - b.priority ||
    a.id.localeCompare(b.id, 'en', { numeric: true });
}

function coverage(members, floor) {
  const active = members.filter(m => m.monitored && m.schedulable && !m.managed && m.readings && !m.shadow);
  const safe = active.filter(m => !m.readings.unknown && !m.readings.stage).length;
  const unknown = active.filter(m => m.readings.unknown && !m.readings.stage).length;
  return { total: active.length, safe, unknown, floor,
    short: active.length > unknown && safe + unknown < floor };
}

function healthyDuration(previous, key, condition, now, linked) {
  return condition ? linked && previous?.[key] || now : null;
}

function evaluate(input) {
  const { group, accounts, global, policy: p, now, health, quality = {}, leases = {}, before = {} } = input;
  const rules = p.quota || global.quota;
  const members = accounts.map(a => {
    const q = readings(a, rules, global, now);
    let problem = unavailable(a, p.model, now);
    if (!problem && q?.stage === 3) problem = '额度耗尽';
    if (!problem && a.wallet && a.wallet.available <= 0 && fresh(a.wallet.at, now, 3600000)) problem = '钱包耗尽';
    const lease = leases[a.id];
    const item = { id: a.id, priority: a.priority, schedulable: a.schedulable, rate: a.rate, type: a.type,
      problem, ready: Boolean(!problem && a.schedulable), quality: quality[a.id] || null, shadow: a.shadow,
      readings: q, monitored: Boolean(a.oauth && (p.quotaIds === null || p.quotaIds.includes(a.id))),
      managed: lease?.kind === 'enable', locked: p.lockedIds.includes(a.id),
      reserved: p.reserveIds.includes(a.id), tune: p.tuneIds.includes(a.id), oauth: Boolean(a.oauth),
      walletId: a.wallet?.id || null, lease: lease || null };
    const reason = lease ? '已托管或待人工核对' : admission(a, item, p, now);
    item.skip = !item.reserved ? '未授权冷备' : a.schedulable ? '已开调度' : reason;
    item.tuneSkip = !item.tune ? '未授权调优' : !item.ready ? '非可用常开账号' : reason;
    return item;
  });
  const ready = members.filter(m => m.ready);
  const primary = ready.filter(m => !m.managed);
  const cold = members.filter(m => m.managed);
  const warmKeys = primary.filter(m => m.type === 'apikey');
  const subscribed = primary.filter(m => m.monitored);
  const walletIds = new Set(ready.map(m => m.walletId).filter(Boolean));
  for (const member of members) {
    if (!member.skip && walletIds.has(member.walletId)) member.skip = '与当前可用线路共用钱包';
  }
  const candidates = members.filter(m => !m.skip).sort(rank);
  const linked = Boolean(before.at && now >= before.at && now - before.at <= (global.pollSeconds * 3 + 5) * 1000);
  const low = ready.length < p.minReady;
  const lowSince = healthyDuration(before, 'lowSince', low, now, linked);
  const enabled = global.enabled && p.enabled && group.status === 'active';
  const sampleAlert = health.total >= p.minRequests && health.percent >= p.errorPercent;
  const consecutive = health.consecutive >= p.consecutive;
  const revoked = accounts.some(a => a.revoked);
  const shortage = low && (revoked || now - lowSince >= p.graceSeconds * 1000);
  const cause = !enabled ? '' : shortage ? '容量低于保底' : consecutive ? '连续失败' : sampleAlert ? '错误率过高' : '';
  const clean = Boolean(enabled && !cause && !low && health.fresh && health.total > 0 &&
    health.percent <= p.recoverPercent && health.consecutive === 0);
  const primaryVerified = primary.filter(m => health.accounts[m.id]?.lastSuccess >= now - p.windowSeconds * 1000);
  const stableSince = healthyDuration(before, 'stableSince', clean && primaryVerified.length >= p.minReady, now, linked);
  const stable = Boolean(stableSince && now - stableSince >= p.stableSeconds * 1000);
  const winner = members.filter(m => !m.tuneSkip).sort(rank);
  const best = winner[0];
  const tuneLead = !cause && !cold.length && best && best.priority > 0 &&
    winner.some(m => m.id !== best.id && m.priority <= best.priority &&
      (best.quality?.score ?? -1) - (m.quality?.score ?? -1) >= p.minGap);
  const winnerId = tuneLead ? best.id : null;
  const wins = winnerId ? (linked && before.winnerId === winnerId ? before.wins + 1 : 1) : 0;
  const memory = { at: now, lowSince, stableSince, winnerId, wins };
  // Only a detector result with a verified stamp is actionable. Transport,
  // timeout, and quota failures are recorded as failed evidence too, but do
  // not prove the account is bad and therefore must not close live scheduling.
  const qualityDisable = global.autoDisableQuality && enabled && members
    .filter(m => m.schedulable && !m.locked && !m.lease?.conflict && m.quality &&
      (m.quality.failed && m.quality.verified ||
        m.quality.valid && m.quality.verified && Number.isFinite(m.quality.score) && m.quality.score < p.minQuality))
    .sort(rank)[0];
  const gaps = [];
  if (group.status !== 'active') gaps.push('分组停用');
  else if (!enabled) gaps.push('已暂停监控');
  if (!health.complete && !qualityDisable) gaps.push('请求窗口不完整');
  else if (!health.fresh) gaps.push('近期无有效终态');
  if (!primary.some(m => m.oauth)) gaps.push('无常开 OAuth');
  if (!candidates.length) gaps.push('无合规冷备');
  if (p.mode === 'advice') gaps.push('仅建议');
  const gates = [];
  if (!enabled) gates.push('当前未启用');
  if (!p.model) gates.push('未指定目标模型');
  if (!health.fresh && !qualityDisable) gates.push('缺少新鲜完整的业务窗口');
  if (cause && !shortage && !health.upstream) gates.push('无上游失败证据');
  if (Object.values(leases).some(l => l.conflict)) gates.push('存在待核对变更');
  let plan = qualityDisable ? {
    kind: 'disable', id: qualityDisable.id, from: true, to: false,
    reason: '质量巡检未通过：' + (qualityDisable.quality.reason ||
      (qualityDisable.quality.score != null ? '质量分低于门槛' : '巡检失败'))
  } : null;
  if (!plan && cause) {
    if (!candidates.length) gates.push('无合规冷备');
    else if (cold.length >= p.maxStandby) gates.push('已达到在用冷备上限');
    else plan = { kind: 'enable', id: candidates[0].id, from: false, to: true, reason: cause };
  } else if (!plan && enabled && stable) {
    // Returning traffic to a recovered primary is a separate, operator-reviewed step.
    const returnable = cold.find(m => !m.locked && m.reserved && m.ready && !m.lease.conflict &&
      !health.accounts[m.id]?.total && ready.length - 1 >= p.minReady);
    const tuned = members.find(m => !m.locked && m.tune && m.lease?.kind === 'tune' && !m.lease.conflict);
    if (returnable) {
      plan = { kind: 'restore', id: returnable.id, from: true, to: false, reason: '主力稳定，待人工确认排空' };
    } else if (tuned) {
      plan = { kind: 'revert', id: tuned.id, from: tuned.priority, to: tuned.lease.from, reason: '优先级复核，可撤回' };
    } else if (p.tune && wins >= 2 && !Object.keys(leases).length) {
      plan = { kind: 'tune', id: best.id, from: best.priority, to: Math.max(0, best.priority - p.step), reason: '质量连续领先' };
    }
  }
  const cover = coverage(members, rules.floor);
  return { id: group.id, enabled, ready: ready.length, primary: primary.length, warmKeys: warmKeys.length,
    oauthReady: primary.filter(m => m.oauth).length,
    paid: subscribed.length, cold: cold.length, oauthCold: cold.filter(m => m.oauth).length,
    qualified: candidates.length, oauthQualified: candidates.filter(m => m.oauth).length, members, cause,
    coverage: cover, gaps, memory, stable, plan, gates, health };
}

function simulate(frame, proposed, scenario, requests, errorPercent) {
  const input = structuredClone(frame);
  if (scenario === 'failure') {
    const failed = Math.round(requests * errorPercent / 100);
    Object.assign(input.health, { total: requests, failed, upstream: failed, percent: failed / requests * 100,
      consecutive: failed === requests ? failed : 0, complete: true, fresh: true });
  }
  if (scenario === 'capacity' || scenario === 'revoked') {
    for (const a of input.accounts) {
      if (scenario === 'capacity' && a.schedulable) a.status = 'error';
      if (scenario === 'revoked' && a.paid && a.schedulable) { a.revoked = true; break; }
    }
    input.before = { at: input.now, lowSince: input.now - 600000 };
  }
  const summarize = result => ({ plan: result.plan, gates: result.gates, cause: result.cause, ready: result.ready,
    qualified: result.qualified, candidates: result.members.filter(m => m.reserved)
      .map(m => ({ id: m.id, skip: m.skip, score: m.quality?.score ?? null })) });
  const computed = evaluate(input);
  const changedInput = { ...input, policy: proposed || frame.policy };
  if (proposed && (proposed.model !== frame.policy.model || proposed.windowSeconds !== frame.policy.windowSeconds)) {
    changedInput.health = { complete: false, fresh: false, accounts: {}, total: 0, failed: 0, consecutive: 0, percent: null };
  }
  return { at: input.now, health: input.health, before: summarize(computed), after: summarize(evaluate(changedInput)) };
}

module.exports = { evaluate, simulate, readings, fresh, unavailable, modelMatches };
