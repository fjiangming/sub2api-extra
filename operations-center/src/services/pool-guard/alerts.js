'use strict';

const { randomUUID } = require('node:crypto');
const { fresh } = require('./policy');

const time = at => at ? new Date(at + 8 * 3600000).toISOString().slice(0, 16).replace('T', ' ') + ' 北京时间' : '未知';

function routes(global, policy, category) {
  if (!global.enabled || !global.send || !global.categories.includes(category)) return [];
  if (category === 'quota' && !policy?.quotaEnabled) return [];
  return category === 'quota' ? policy.channelIds ?? global.channelIds : global.channelIds;
}

function event(category, level, title, message, groupId = null, accountId = null) {
  return { category, level, title, message, groupId, accountId };
}

function scanAlerts({ groups, accounts, reports, global, policies, now, previous = {} }) {
  const accountMap = new Map(accounts.map(a => [a.id, a]));
  const groupMap = new Map(groups.map(g => [g.id, g]));
  const events = [], next = {};
  const state = key => next[key] ??= { ...previous[key] };
  const push = (e, policy) => {
    e.channelIds = routes(global, policy, e.category);
    events.push(e);
  };
  const once = (key, condition, e, policy) => {
    const value = state(key);
    if (condition == null) return;
    if (condition && !value.on) push(e, policy);
    value.on = condition;
  };
  const owners = new Map();
  for (const account of accounts) {
    if (!account.revoked) continue;
    if (!owners.has(account.owner)) owners.set(account.owner, new Set());
    for (const group of account.groupIds) if (groupMap.has(group)) owners.get(account.owner).add(group);
  }
  // A credential revocation is independent of both scheduling state and final request outcome.
  for (const [owner, affected] of owners) {
    const key = 'revoked:' + owner;
    const value = state(key);
    const first = !value.cycle;
    if (first) value.cycle = randomUUID();
    if (first || !value.ack && global.repeatMinutes && now - value.at >= global.repeatMinutes * 60000) {
      value.at = now;
      const groupsText = [...affected].map(id => groupMap.get(id).name + ' #' + id).join('、') || '未绑定在售分组';
      push({ ...event('revoked', 'P1', 'OAuth 凭据已撤销 · 401' + (first ? '' : ' · 未确认'),
        `凭据所属账号 #${owner}，影响：${groupsText.slice(0, 900)}。\n主站已记录 Token revoked (401)，请人工重新授权并复核。确认仅停止复报，不恢复调度。`,
        affected.size === 1 ? [...affected][0] : null, owner), cycle: value.cycle, affected: [...affected] });
    }
  }

  for (const r of reports) {
    if (!r.enabled) continue;
    const p = policies[r.id], group = groupMap.get(r.id);
    const name = group.name + ' #' + group.id + (p.model ? ' / ' + p.model : '');
    const prefix = 'g:' + group.id + ':';
    const rules = p.quota || global.quota;
    const { coverage: c, health: h } = r;
    const cover = `常开订阅余量充足 ${c.safe}/${c.total}，未知 ${c.unknown}，保底 ${c.floor}。`;
    const service = state(prefix + 'service');
    const summary = `${name}\n可用 ${r.ready}，保底 ${p.minReady}，常开 Key ${r.warmKeys}。${p.windowSeconds} 秒失败 ${h.failed}/${h.total}，连续 ${h.consecutive} 次。`;
    if (r.cause && service.cause !== r.cause) {
      const advice = r.plan ? `建议启用 #${r.plan.id}。` : '没有合规冷备，请人工检查。';
      push(event('service', 'P1', r.cause, summary + '\n' + advice + r.gates.join('，'), r.id), p);
      service.cause = r.cause;
    } else if (service.cause && !r.cause && r.stable) {
      push(event('service', '恢复', '主力服务已稳定', summary + '\n主力有独立成功请求，托管账号需复核。', r.id), p);
      delete service.cause;
    }
    let raised = false;
    for (const m of r.members) {
      const a = accountMap.get(m.id);
      const label = name + ' / ' + a.name + ' #' + a.id;
      const accountKey = prefix + a.id + ':';
      const soon = date => Boolean(global.expiryHours && date && date >= now && date - now <= global.expiryHours * 3600000);
      once(accountKey + 'expiry', soon(a.expiresAt),
        event('wallet', 'P2', '账号即将到期', label + '\n到期 ' + time(a.expiresAt), r.id, a.id), p);
      if (a.type === 'apikey') {
        const w = a.wallet;
        if (w && w.currency === p.currency && fresh(w.at, now, 3600000)) {
          once(prefix + 'wallet:' + w.id, w.available <= p.lowBalance,
            event('wallet', w.available <= p.minBalance ? 'P1' : 'P2', '供应商余额偏低',
              `${name} / ${w.name}\n余额 ${w.available} ${w.currency}，提醒线 ${p.lowBalance}，采样 ${time(w.at)}。`, r.id), p);
        }
      }
      if (m.quality) {
        const bad = !m.quality.valid && m.quality.failed || m.quality.valid && m.quality.score < p.minQuality;
        once(accountKey + 'quality', bad ? true : m.quality.valid ? false : null,
          event('quality', 'P2', '巡检质量未达标', label + '\n' + (m.quality.reason || '得分 ' + m.quality.score) + '，已排除新增调度。', r.id, a.id), p);
      }
      if (!m.monitored || !m.readings || m.shadow) continue;
      const q = a.quota;
      once(accountKey + 'credits', m.readings.creditsKnown && q.credits != null ? q.credits <= global.creditsLow : null,
        event('quota', 'P2', '订阅积分偏低', label + '\n可消费积分 ' + q.credits + '，采样 ' + time(q.creditsAt), r.id, a.id), p);
      once(accountKey + 'cards', soon(q.cardExpiry) && q.cards > 0,
        event('quota', 'P2', '重置卡即将到期', label + '\n最早到期 ' + time(q.cardExpiry) + '，当前 ' + q.cards + ' 张。', r.id, a.id), p);
      const low = [], resets = [], upcoming = [];
      for (const w of m.readings.windows) {
        const s = state(accountKey + w.key);
        if (w.stage == null || s.at && w.at < s.at) continue;
        // A moved estimate within the current window isn't evidence of a reset.
        const changed = Boolean(s.reset && w.resetAt > s.reset && w.at >= s.reset && w.at > s.at);
        if (changed && rules.reset && w.left > w.low && w.left > s.left) resets.push(w.key);
        if (changed) s.due = false;
        if (changed || w.left >= Math.min(w.low + 5, 100)) s.peak = 0;
        const due = rules.reset && rules.leadMinutes && w.resetAt && w.resetAt - now <= rules.leadMinutes * 60000;
        if (w.stage > (s.peak || 0)) low.push(w);
        else if (due && !s.due) upcoming.push(w.key);
        if (due) s.due = true;
        Object.assign(s, { peak: Math.max(s.peak || 0, w.stage), at: w.at, left: w.left, reset: w.resetAt || s.reset });
      }
      if (!low.length && !resets.length && !upcoming.length) continue;
      const detail = [label, ...m.readings.windows.map(w =>
        `${w.key} 剩余 ${w.left == null ? '未知' : w.left + '%'}，低额线 ${w.low}%，重置 ${time(w.resetAt)}`),
        cover, '采样 ' + time(q.at) + '。额度预警不自动启用冷备。'];
      if (resets.length) detail.push(resets.join('、') + ' 已确认重置。');
      if (low.length) {
        raised = true;
        const stage = Math.max(...low.map(w => w.stage));
        push(event('quota', stage > 1 || c.short ? 'P1' : 'P2',
          low.map(w => w.key + ' 剩余 ' + w.left + '%').join(' / ') + ' · ' + ['', '低额', '紧急', '耗尽'][stage],
          detail.join('\n'), r.id, a.id), p);
      } else {
        const title = resets.length ? resets.join('、') + ' 已确认重置' : upcoming.join('、') + ' 即将重置';
        push(event('quota', resets.length ? '恢复' : '提示', title, detail.join('\n'), r.id, a.id), p);
      }
    }
    const floor = state(prefix + 'floor');
    if (c.short && !floor.on && !raised) push(event('quota', 'P1', '余量充足订阅低于保底', name + '\n' + cover, r.id), p);
    if (c.short || c.safe >= c.floor) floor.on = c.short;
  }
  const abnormal = reports.filter(r => r.enabled && r.cause);
  const common = abnormal.length >= global.maxAffectedGroups;
  const commonState = state('global:common-abnormal');
  if (common && !commonState.on) {
    const names = abnormal.map(r => {
      const group = groupMap.get(r.id);
      return group ? group.name + ' #' + group.id : '#' + r.id;
    }).slice(0, 50).join('、');
    push(event('service', 'P1', '同时异常，已暂停扩容',
      `当前 ${abnormal.length} 个分组同时异常，已达到阈值 ${global.maxAffectedGroups} 个。\n` +
      `受影响分组：${names}${abnormal.length > 50 ? ' 等' : ''}\n` +
      '已暂停启用冷备和优先级调优，监控、告警和必要的恢复动作继续。'));
  } else if (!common && commonState.on) {
    push(event('service', '恢复', '同时异常解除，恢复扩容评估',
      `当前异常分组 ${abnormal.length} 个，低于阈值 ${global.maxAffectedGroups} 个。\n` +
      '号池已恢复扩容评估，实际变更仍需通过现有授权、渠道和冷却检查。'));
  }
  commonState.on = common;
  return { events, next };
}

module.exports = { scanAlerts, routes, event, time };
