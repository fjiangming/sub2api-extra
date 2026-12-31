'use strict';

const levelMeta = {
  active: { label: '普通', short: '普通', className: 'level-active' },
  timeSensitive: { label: '时效性', short: '时效性', className: 'level-timeSensitive' },
  critical: { label: '重要警告', short: '重要', className: 'level-critical' },
  passive: { label: '静默收件', short: '静默', className: 'level-passive' }
};
const typeMeta = {
  iq: { label: '智商检测', short: '智商', icon: 'brain', className: 'type-iq' },
  fingerprint: { label: '指纹检测', short: '指纹', icon: 'fingerprint', className: 'type-fingerprint' }
};
const channelIcon = { bark: 'smartphone', wecom: 'message-circle', webhook: 'webhook' };
const demoStorageKey = 'degradation-alert-demo-v1';

const initialState = {
  tab: 'overview',
  savedAt: null,
  now: '2026-12-30T21:36',
  simulation: { groupId: 'openai-main', type: 'iq', outcome: 'fail', at: '2026-12-30T21:36', detail: '检测分数低于当前分组阈值' },
  settings: {
    enabled: true,
    timezone: 'Asia/Shanghai',
    defaultLevel: 'active',
    cooldownMinutes: 30,
    recoveryEnabled: false,
    periods: [
      { start: '00:00', end: '08:00', level: 'critical' },
      { start: '08:00', end: '18:00', level: 'timeSensitive' },
      { start: '18:00', end: '24:00', level: 'active' }
    ]
  },
  channels: [
    { id: 'bark', name: '运营 iPhone', type: 'Bark', kind: 'bark', enabled: true, target: '设备已配置', note: '支持分时提醒级别' },
    { id: 'wecom', name: '值班群机器人', type: '企业微信', kind: 'wecom', enabled: true, target: '检测告警群', note: '用于白天值班接收' },
    { id: 'webhook', name: '事件总线', type: 'Webhook', kind: 'webhook', enabled: true, target: 'https://ops.example.test/degradation', note: '仅演示地址，不会请求' }
  ],
  groups: [
    { id: 'openai-main', name: 'OpenAI 主力', subtitle: 'gpt-5.6-luna · 生产主力', enabled: true, types: ['iq', 'fingerprint'], channelIds: ['bark', 'wecom'], overrideLevel: 'schedule', cooldownMinutes: 30, recoveryEnabled: false },
    { id: 'anthropic-backup', name: 'Anthropic 备用', subtitle: 'claude-sonnet · 故障切换', enabled: true, types: ['iq'], channelIds: ['wecom'], overrideLevel: 'timeSensitive', cooldownMinutes: 60, recoveryEnabled: true },
    { id: 'long-context', name: '长上下文评测', subtitle: '128k 评测组 · 低频', enabled: false, types: ['iq', 'fingerprint'], channelIds: ['webhook'], overrideLevel: 'schedule', cooldownMinutes: 120, recoveryEnabled: false },
    { id: 'fingerpoint-lab', name: 'Fingerpoint 评测组', subtitle: 'lmfpd-data-v1 · 专项', enabled: true, types: ['fingerprint'], channelIds: ['bark'], overrideLevel: 'critical', cooldownMinutes: 15, recoveryEnabled: false }
  ],
  events: [
    { id: 'evt-01', at: '2026-12-30 21:12', groupId: 'openai-main', type: 'fingerprint', outcome: 'fail', detail: '通过样本 2 / 3，低于分组阈值', reminder: 'delivered', level: 'active' },
    { id: 'evt-02', at: '2026-12-30 20:48', groupId: 'anthropic-backup', type: 'iq', outcome: 'pass', detail: '评分 96，连续正常', reminder: 'none', level: null },
    { id: 'evt-03', at: '2026-12-30 20:31', groupId: 'fingerpoint-lab', type: 'fingerprint', outcome: 'fail', detail: '指纹相似度 0.41，低于 0.70', reminder: 'delivered', level: 'active' },
    { id: 'evt-04', at: '2026-12-30 19:55', groupId: 'openai-main', type: 'iq', outcome: 'unknown', detail: '上游流中断，无法形成有效评分', reminder: 'none', level: null }
  ],
  audit: [
    { id: 'aud-01', at: '2026-12-30 21:12:04', groupId: 'openai-main', type: 'fingerprint', level: 'active', channels: ['bark', 'wecom'], status: 'delivered', reason: '首次失败' },
    { id: 'aud-02', at: '2026-12-30 20:31:22', groupId: 'fingerpoint-lab', type: 'fingerprint', level: 'active', channels: ['bark'], status: 'delivered', reason: '首次失败' },
    { id: 'aud-03', at: '2026-12-30 18:09:10', groupId: 'openai-main', type: 'iq', level: 'timeSensitive', channels: ['bark', 'wecom'], status: 'deduped', reason: '冷却窗口内重复失败' }
  ],
  lastPreview: null
};

let state = clone(initialState);
let toastTimer = null;

function clone(value) { return JSON.parse(JSON.stringify(value)); }
function escapeHtml(value) {
  return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function byId(id) { return state.groups.find(group => group.id === id); }
function channelById(id) { return state.channels.find(channel => channel.id === id); }
function typeBadge(type) {
  const meta = typeMeta[type] || typeMeta.iq;
  return `<span class="type-badge ${meta.className}"><i data-lucide="${meta.icon}"></i>${meta.short}</span>`;
}
function levelBadge(level) {
  const meta = levelMeta[level] || levelMeta.active;
  return `<span class="level-badge ${meta.className}">${meta.label}</span>`;
}
function statusBadge(status) {
  const labels = { delivered: ['delivered', '已投递'], deduped: ['deduped', '已去重'], skipped: ['skipped', '未触发'], failed: ['critical', '投递失败'] };
  const [className, label] = labels[status] || labels.skipped;
  return `<span class="status-badge ${className}">${label}</span>`;
}
function formatTime(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return String(value || '');
  return new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(date);
}
function localDateText(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return String(value || '');
  const parts = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(date);
  const map = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${map.year}-${map.month}-${map.day} ${map.hour}:${map.minute}:${map.second}`;
}
function formatPeriod(period) { return `${period.start}–${period.end}`; }
function minutes(value) { const [hour, minute] = String(value || '').split(':').map(Number); return hour * 60 + minute; }
function resolveLevel(nowValue = state.now, settings = state.settings) {
  const time = String(nowValue || '').slice(11, 16);
  const current = minutes(time);
  const period = settings.periods.find(entry => {
    const start = minutes(entry.start); const end = minutes(entry.end);
    return start < end ? current >= start && current < end : current >= start || current < end;
  });
  return { level: period?.level || settings.defaultLevel, period: period || null, time: time || '--:--' };
}
function currentGroupLabel(groupId) { return byId(groupId)?.name || groupId; }
function activeChannels(group) { return group.channelIds.map(channelById).filter(channel => channel?.enabled); }
function nowStamp() { return localDateText(`${state.now}:00+08:00`); }
function showToast(message) {
  const toast = document.querySelector('#toast');
  if (!toast) return;
  toast.textContent = message; toast.hidden = false; toast.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { toast.hidden = true; toast.classList.remove('show'); }, 2300);
}
function refreshIcons() { if (window.lucide) window.lucide.createIcons({ attrs: { 'stroke-width': 1.8 } }); }

function render() {
  document.querySelectorAll('[data-tab]').forEach(button => button.setAttribute('aria-selected', String(button.dataset.tab === state.tab)));
  const app = document.querySelector('#app');
  if (state.tab === 'groups') app.innerHTML = renderGroups();
  else if (state.tab === 'channels') app.innerHTML = renderChannels();
  else if (state.tab === 'simulate') app.innerHTML = renderSimulate();
  else app.innerHTML = renderOverview();
  refreshIcons();
}

function renderOverview() {
  const enabledGroups = state.groups.filter(group => group.enabled).length;
  const delivered = state.audit.filter(item => item.status === 'delivered').length;
  const failures = state.events.filter(item => item.outcome === 'fail').length;
  const current = resolveLevel();
  const events = state.events.slice(0, 7).map(event => {
    const group = byId(event.groupId);
    const outcome = event.outcome === 'fail' ? '<span class="event-state state-danger"><i data-lucide="circle-x"></i>未通过</span>'
      : event.outcome === 'pass' ? '<span class="event-state state-ok"><i data-lucide="circle-check"></i>通过</span>'
        : '<span class="event-state state-warning"><i data-lucide="circle-help"></i>无法判定</span>';
    return `<div class="event-row"><span class="event-time">${escapeHtml(event.at.slice(11))}</span><div class="event-main">${typeBadge(event.type)}<strong>${escapeHtml(group?.name || event.groupId)}</strong></div><div class="event-sub"><strong>${escapeHtml(event.detail)}</strong><small>${event.reminder === 'delivered' ? '已发送提醒' : event.reminder === 'none' ? '不触发提醒' : '已去重'}</small></div>${outcome}</div>`;
  }).join('');
  return `<section class="notice"><i data-lucide="info"></i><div><strong>这是隔离演示。</strong>所有检测结果、通道和投递回执均为本地虚构数据，不会请求模型、Provider Monitor 或任何外部通知服务。</div></section>
    <div class="stats-grid"><div class="stat-card"><span class="stat-label"><i data-lucide="bell-ring"></i>当前提醒级别</span><strong class="stat-value">${escapeHtml(levelMeta[current.level].short)}</strong><span class="stat-detail">${escapeHtml(current.period ? formatPeriod(current.period) : '使用默认级别')} · ${escapeHtml(state.settings.timezone)}</span></div><div class="stat-card"><span class="stat-label"><i data-lucide="users-round"></i>接收提醒分组</span><strong class="stat-value">${enabledGroups}<small class="faint"> / ${state.groups.length}</small></strong><span class="stat-detail">按分组独立选择检测类型和渠道</span></div><div class="stat-card"><span class="stat-label"><i data-lucide="triangle-alert"></i>今日未通过</span><strong class="stat-value">${failures}</strong><span class="stat-detail">智商与指纹检测合计</span></div><div class="stat-card"><span class="stat-label"><i data-lucide="send"></i>已投递提醒</span><strong class="stat-value">${delivered}</strong><span class="stat-detail">演示回执 · 真实接入后可重试</span></div></div>
    <div class="grid-2"><section class="surface pad"><div class="section-heading"><div><h2>最近检测结果</h2><p>明确“不通过”才触发提醒；无法判定不自动升级为告警</p></div><button class="button subtle small" type="button" data-action="go-simulate"><i data-lucide="flask-conical"></i>模拟一次</button></div><div class="list">${events || `<div class="empty"><i data-lucide="inbox"></i><span>暂无检测记录</span></div>`}</div></section><section class="surface pad"><div class="section-heading"><div><h2>生效策略</h2><p>当前时间 ${escapeHtml(current.time)} · 预览级别实时计算</p></div><button class="button small" type="button" data-action="go-channels"><i data-lucide="settings-2"></i>调整</button></div><div class="summary-list"><div class="summary-line"><span>全局开关</span><strong>${state.settings.enabled ? '<span class="status-badge enabled">已启用</span>' : '<span class="status-badge disabled">已停用</span>'}</strong></div><div class="summary-line"><span>分组范围</span><strong>${enabledGroups} 个分组接收</strong></div><div class="summary-line"><span>默认级别</span><strong>${levelBadge(state.settings.defaultLevel)}</strong></div><div class="summary-line"><span>当前时段</span><strong>${current.period ? `${formatPeriod(current.period)} · ${levelMeta[current.level].label}` : '未命中时段'}</strong></div><div class="summary-line"><span>重复冷却</span><strong>${state.settings.cooldownMinutes} 分钟</strong></div><div class="summary-line"><span>恢复提醒</span><strong>${state.settings.recoveryEnabled ? '开启' : '关闭（默认）'}</strong></div></div></section></div>`;
}

function renderGroups() {
  const enabledCount = state.groups.filter(group => group.enabled).length;
  const rows = state.groups.map(group => {
    const channels = activeChannels(group);
    return `<tr><td><div class="group-name"><span class="group-icon"><i data-lucide="${group.id === 'fingerpoint-lab' ? 'fingerprint' : 'git-branch'}"></i></span><div><strong>${escapeHtml(group.name)}</strong><small>${escapeHtml(group.subtitle)}</small></div></div></td><td><label class="toggle" title="${group.enabled ? '停用提醒' : '启用提醒'}"><input type="checkbox" data-group-toggle="${group.id}" ${group.enabled ? 'checked' : ''}><span></span></label></td><td><div class="badges">${group.types.map(typeBadge).join('')}</div></td><td><div class="badges">${channels.length ? channels.map(channel => `<span class="channel-chip"><i data-lucide="${channelIcon[channel.kind] || 'bell'}"></i>${escapeHtml(channel.name)}</span>`).join('') : '<span class="faint">无可用通道</span>'}</div></td><td>${group.overrideLevel === 'schedule' ? '<span class="status-badge enabled">跟随分时</span>' : levelBadge(group.overrideLevel)}</td><td class="numeric">${group.cooldownMinutes} 分钟</td><td><button class="table-action" type="button" data-action="edit-group" data-group-id="${group.id}">编辑策略</button></td></tr>`;
  }).join('');
  return `<section class="surface pad"><div class="section-heading"><div><h2>分组提醒策略</h2><p>已启用 ${enabledCount} / ${state.groups.length} 个分组。每个分组可单独指定检测类型、通知通道、级别覆盖和去重冷却。</p></div><span class="status-badge enabled"><i data-lucide="shield-check"></i>失败必达规则已开启</span></div><div class="notice"><i data-lucide="route"></i><div>判定为“未通过”后先按分组筛选，再按当前时段解析提醒级别；同一分组 + 检测类型在冷却窗口内只保留一条提醒。<strong>无法判定、取消或正常通过不会发送失败提醒。</strong></div></div><div class="filter-row"><p>分组策略只影响提醒，不改变检测计划、评分阈值或模型凭据。</p><button class="button subtle small" type="button" data-action="go-channels"><i data-lucide="radio-tower"></i>管理通道</button></div><div class="table-scroll"><table class="group-table"><thead><tr><th>分组</th><th>提醒</th><th>检测类型</th><th>通知通道</th><th>提醒级别</th><th>去重冷却</th><th>操作</th></tr></thead><tbody>${rows}</tbody></table></div></section>`;
}

function renderChannels() {
  const current = resolveLevel();
  const periodError = validatePeriods(state.settings.periods);
  const channelCards = state.channels.map(channel => `<article class="channel-card"><div class="channel-card-header"><div class="channel-title"><span><i data-lucide="${channelIcon[channel.kind] || 'bell'}"></i></span><div><h3>${escapeHtml(channel.name)}</h3><p>${escapeHtml(channel.type)} · ${escapeHtml(channel.target)}</p></div></div><label class="toggle" title="启用通道"><input type="checkbox" data-channel-toggle="${channel.id}" ${channel.enabled ? 'checked' : ''}><span></span></label></div><div class="channel-card-footer"><small class="muted">${escapeHtml(channel.note)}</small><button class="button small" type="button" data-action="test-channel" data-channel-id="${channel.id}"><i data-lucide="send"></i>测试</button></div></article>`).join('');
  const periods = state.settings.periods.map((period, index) => `<div class="schedule-row" data-period-row="${index}"><input type="time" data-period-field="start" value="${escapeHtml(period.start)}" aria-label="时段 ${index + 1} 开始"><span class="schedule-arrow">至</span><input type="time" data-period-field="end" value="${escapeHtml(period.end)}" aria-label="时段 ${index + 1} 结束"><select data-period-field="level" aria-label="时段 ${index + 1} 提醒级别">${Object.entries(levelMeta).map(([value, meta]) => `<option value="${value}" ${period.level === value ? 'selected' : ''}>${meta.label}</option>`).join('')}</select><button class="schedule-remove" type="button" data-action="remove-period" data-index="${index}" title="删除时段" aria-label="删除时段" ${state.settings.periods.length === 1 ? 'disabled' : ''}><i data-lucide="trash-2"></i></button></div>`).join('');
  return `<section class="surface pad"><div class="section-heading"><div><h2>通知通道目录</h2><p>沿用供应商监控的通道抽象；生产接入时通过共享目录按 ID 投递，不复制凭据。</p></div><span class="status-badge enabled">${state.channels.filter(channel => channel.enabled).length} 个已启用</span></div><div class="channel-grid">${channelCards}</div></section><section class="surface pad schedule-layout"><div><div class="section-heading"><div><h2>分时提醒级别</h2><p>支持时区、跨午夜时段和重叠校验；未覆盖时间使用默认级别。</p></div><span class="status-badge enabled">${escapeHtml(state.settings.timezone)}</span></div><div class="schedule-toolbar"><label class="field"><span>提醒时区</span><select data-setting="timezone"><option value="Asia/Shanghai" ${state.settings.timezone === 'Asia/Shanghai' ? 'selected' : ''}>Asia/Shanghai（北京时间）</option><option value="UTC" ${state.settings.timezone === 'UTC' ? 'selected' : ''}>UTC</option><option value="America/Los_Angeles" ${state.settings.timezone === 'America/Los_Angeles' ? 'selected' : ''}>America/Los_Angeles</option></select></label><label class="field"><span>未覆盖时的默认级别</span><select data-setting="defaultLevel">${Object.entries(levelMeta).map(([value, meta]) => `<option value="${value}" ${state.settings.defaultLevel === value ? 'selected' : ''}>${meta.label}</option>`).join('')}</select></label><button class="button small" type="button" data-action="add-period" ${state.settings.periods.length >= 8 ? 'disabled' : ''}><i data-lucide="plus"></i>增加时段</button></div><div class="global-options"><label class="check-label"><input type="checkbox" data-global-enabled ${state.settings.enabled ? 'checked' : ''}><span>全局提醒已启用</span></label><label class="field compact-field"><span>全局重复冷却（分钟）</span><input type="number" min="1" max="10080" value="${state.settings.cooldownMinutes}" data-setting-number="cooldownMinutes"></label><label class="check-label"><input type="checkbox" data-recovery-enabled ${state.settings.recoveryEnabled ? 'checked' : ''}><span>允许恢复提醒</span></label></div>${periodError ? `<p class="validation-error"><i data-lucide="circle-alert"></i>${escapeHtml(periodError)}</p>` : ''}<div class="schedule-list">${periods}</div><p class="schedule-note">结束时间早于开始时间表示跨午夜，例如 22:00–08:00；结束时刻不包含在时段内。最多 8 个时段，不能重叠。</p></div><aside class="schedule-preview"><h3>当前级别预览</h3><div class="clock-box"><div><span class="faint">模拟时间</span><strong>${escapeHtml(current.time)}</strong></div><input type="time" value="${escapeHtml(current.time)}" data-action="clock" aria-label="模拟当前时间"></div><div class="effective-level"><p>本次失败将使用</p><strong>${levelBadge(current.level)}</strong><small>${current.period ? `命中 ${formatPeriod(current.period)}` : '未命中时段，回退默认级别'}</small></div><div class="mini-rule"><i data-lucide="shield-check"></i><span>通道凭据由供应商监控统一加密管理；本 Demo 只展示渠道名称和投递回执，不保存或回显任何密钥。</span></div></aside></section>`;
}

function renderSimulate() {
  const simulation = state.simulation || { groupId: 'openai-main', type: 'iq', outcome: 'fail', at: state.now, detail: '检测分数低于当前分组阈值' };
  const groupOptions = state.groups.map(group => `<option value="${group.id}" ${simulation.groupId === group.id ? 'selected' : ''}>${escapeHtml(group.name)}${group.enabled ? '' : '（提醒停用）'}</option>`).join('');
  const preview = state.lastPreview;
  const audit = state.audit.slice().reverse().slice(0, 6).map(item => `<tr><td class="numeric">${escapeHtml(item.at.slice(11))}</td><td>${escapeHtml(currentGroupLabel(item.groupId))}</td><td>${typeBadge(item.type)}</td><td>${levelBadge(item.level)}</td><td>${item.channels.map(id => `<span class="channel-chip">${escapeHtml(channelById(id)?.name || id)}</span>`).join(' ') || '<span class="faint">—</span>'}</td><td>${statusBadge(item.status)}<small class="faint">${escapeHtml(item.reason)}</small></td></tr>`).join('');
  return `<div class="simulate-layout"><section class="surface pad"><div class="section-heading"><div><h2>模拟一次检测</h2><p>选择结果后观察提醒路由、分时级别和去重行为。</p></div><span class="status-badge enabled">纯本地演练</span></div><div class="sim-form"><div class="field-grid"><label class="field"><span>检测分组</span><select id="sim-group">${groupOptions}</select></label><label class="field"><span>检测类型</span><select id="sim-type"><option value="iq" ${simulation.type === 'iq' ? 'selected' : ''}>智商检测</option><option value="fingerprint" ${simulation.type === 'fingerprint' ? 'selected' : ''}>指纹检测</option></select></label><label class="field"><span>结果</span><select id="sim-outcome"><option value="fail" ${simulation.outcome === 'fail' ? 'selected' : ''}>不通过（触发提醒）</option><option value="pass" ${simulation.outcome === 'pass' ? 'selected' : ''}>通过（不提醒）</option><option value="unknown" ${simulation.outcome === 'unknown' ? 'selected' : ''}>无法判定（不提醒）</option></select></label><label class="field"><span>模拟时间</span><input id="sim-time" type="datetime-local" value="${escapeHtml(simulation.at)}"></label></div><label class="field"><span>失败原因（仅用于消息正文预览）</span><input id="sim-detail" value="${escapeHtml(simulation.detail)}" maxlength="120"></label><div class="sim-actions"><button class="button primary" type="button" data-action="run-simulation"><i data-lucide="play"></i>运行模拟</button><button class="button" type="button" data-action="clear-preview"><i data-lucide="eraser"></i>清空预览</button></div></div></section><section class="surface pad sim-result"><div class="preview-head"><div><h2>投递预览</h2><p class="muted">消息标题、级别、通道和去重键</p></div>${preview ? statusBadge(preview.status) : '<span class="status-badge skipped">等待模拟</span>'}</div>${preview ? `<pre class="json-box">${escapeHtml(JSON.stringify(preview, null, 2))}</pre>` : '<div class="empty"><i data-lucide="send"></i><span>运行一次“不通过”模拟，查看完整投递载荷</span></div>'}</section></div><section class="surface pad" style="margin-top:16px"><div class="section-heading"><div><h2>消息审计</h2><p>按事件 ID 留存投递状态；冷却窗口内的重复失败会标记为已去重。</p></div><span class="muted">最近 ${Math.min(6, state.audit.length)} 条</span></div><div class="table-scroll"><table class="audit-table"><thead><tr><th>时间</th><th>分组</th><th>类型</th><th>级别</th><th>通道</th><th>状态</th></tr></thead><tbody>${audit || '<tr><td colspan="6"><div class="empty">暂无审计记录</div></td></tr>'}</tbody></table></div></section>`;
}

function validatePeriods(periods) {
  const segments = [];
  for (const [index, period] of periods.entries()) {
    if (!/^\d{2}:\d{2}$/.test(period.start) || !/^\d{2}:\d{2}$/.test(period.end)) return `第 ${index + 1} 个时段时间无效`;
    const start = minutes(period.start); const end = minutes(period.end);
    if (start === end) return `第 ${index + 1} 个时段的开始和结束时间不能相同`;
    if (start < end) segments.push([start, end]); else { segments.push([start, 1440]); segments.push([0, end]); }
  }
  const ordered = segments.sort((a, b) => a[0] - b[0]);
  for (let index = 1; index < ordered.length; index += 1) if (ordered[index][0] < ordered[index - 1][1]) return '提醒时段不能重叠，请调整开始或结束时间';
  return null;
}
function updatePeriodField(row, field, value) {
  const index = Number(row.dataset.periodRow); if (!Number.isInteger(index) || !state.settings.periods[index]) return;
  state.settings.periods[index][field] = value;
}
function openGroupDialog(groupId) {
  const group = byId(groupId); if (!group) return;
  const dialog = document.querySelector('#group-dialog');
  document.querySelector('#group-dialog-kicker').textContent = '分组提醒策略';
  document.querySelector('#group-dialog-title').textContent = group.name;
  document.querySelector('#group-dialog-subtitle').textContent = group.subtitle;
  document.querySelector('#group-dialog-body').innerHTML = `<input type="hidden" name="groupId" value="${escapeHtml(group.id)}"><section class="dialog-section"><h3>提醒开关</h3><label class="check-label"><input name="enabled" type="checkbox" ${group.enabled ? 'checked' : ''}><span>该分组检测不通过时发送提醒</span></label><small class="muted">关闭后仍保留检测记录，但不会产生消息事件。</small></section><section class="dialog-section"><h3>提醒范围</h3><div class="choice-row"><label class="choice"><input name="type" value="iq" type="checkbox" ${group.types.includes('iq') ? 'checked' : ''}><span><strong>智商检测</strong><small>评分低于阈值</small></span></label><label class="choice"><input name="type" value="fingerprint" type="checkbox" ${group.types.includes('fingerprint') ? 'checked' : ''}><span><strong>指纹检测</strong><small>Fingerpoint 未通过</small></span></label></div><small class="muted">“不通过”是唯一必达失败触发条件；无法判定不自动发送。</small></section><section class="dialog-section"><h3>通知通道</h3><div class="check-row">${state.channels.map(channel => `<label class="check-label"><input name="channelId" value="${channel.id}" type="checkbox" ${group.channelIds.includes(channel.id) ? 'checked' : ''} ${channel.enabled ? '' : 'disabled'}><span>${escapeHtml(channel.name)}${channel.enabled ? '' : '（已停用）'}</span></label>`).join('')}</div></section><section class="dialog-section"><h3>级别与去重</h3><label class="field"><span>提醒级别</span><select name="overrideLevel"><option value="schedule" ${group.overrideLevel === 'schedule' ? 'selected' : ''}>跟随全局分时策略</option>${Object.entries(levelMeta).map(([value, meta]) => `<option value="${value}" ${group.overrideLevel === value ? 'selected' : ''}>固定 · ${meta.label}</option>`).join('')}</select></label><label class="field"><span>重复失败冷却（分钟）</span><input name="cooldownMinutes" type="number" min="1" max="10080" value="${group.cooldownMinutes}"><small>同一分组 + 检测类型在窗口内只保留一条提醒。</small></label><label class="check-label"><input name="recoveryEnabled" type="checkbox" ${group.recoveryEnabled ? 'checked' : ''}><span>恢复正常时另发一条恢复提醒</span></label></section>`;
  dialog.showModal(); refreshIcons();
}

function runSimulation() {
  const group = byId(document.querySelector('#sim-group')?.value); const type = document.querySelector('#sim-type')?.value || 'iq'; const outcome = document.querySelector('#sim-outcome')?.value || 'fail';
  const at = document.querySelector('#sim-time')?.value || state.now; const detail = document.querySelector('#sim-detail')?.value?.trim() || '检测未通过';
  state.simulation = { groupId: group?.id || 'openai-main', type, outcome, at, detail };
  if (!group) return;
  state.now = at;
  const event = { id: `evt-${Date.now()}`, at: localDateText(`${at}:00+08:00`), groupId: group.id, type, outcome, detail, reminder: 'none', level: null };
  if (outcome !== 'fail') {
    state.events.unshift(event); state.lastPreview = { status: 'skipped', reason: outcome === 'pass' ? '检测通过，不触发失败提醒' : '无法判定，不触发失败提醒', eventId: event.id, group: group.name, type: typeMeta[type].label };
    render(); showToast(outcome === 'pass' ? '检测通过，未发送提醒' : '无法判定，未发送提醒'); return;
  }
  state.events.unshift({ ...event, reminder: 'pending' });
  const current = resolveLevel(at);
  const channels = activeChannels(group);
  const effectiveLevel = group.overrideLevel === 'schedule' ? current.level : group.overrideLevel;
  const dedupeKey = `${group.id}:${type}:failure`;
  const now = new Date(`${at}:00+08:00`).getTime();
  const latest = state.audit.find(item => item.groupId === group.id && item.type === type && item.status === 'delivered');
  const latestTime = latest ? new Date(`${latest.at.replace(' ', 'T')}+08:00`).getTime() : NaN;
  const cooldown = Number(group.cooldownMinutes) || state.settings.cooldownMinutes;
  const inCooldown = Number.isFinite(now) && Number.isFinite(latestTime) && Math.abs(now - latestTime) < cooldown * 60 * 1000;
  let status = 'delivered'; let reason = '首次失败';
  if (!state.settings.enabled) { status = 'skipped'; reason = '全局提醒已停用'; }
  else if (!group.enabled) { status = 'skipped'; reason = '该分组提醒已停用'; }
  else if (!group.types.includes(type)) { status = 'skipped'; reason = `该分组未订阅${typeMeta[type].label}`; }
  else if (!channels.length) { status = 'skipped'; reason = '没有可用的已启用通知通道'; }
  else if (inCooldown) { status = 'deduped'; reason = `冷却窗口内重复失败（${cooldown} 分钟）`; }
  const audit = { id: `aud-${Date.now()}`, at: event.at, groupId: group.id, type, level: effectiveLevel, channels: channels.map(channel => channel.id), status, reason };
  state.audit.unshift(audit);
  state.events[0].reminder = status;
  state.events[0].level = effectiveLevel;
  const message = `【降智检测提醒】${group.name} · ${typeMeta[type].label}未通过\n${detail}`;
  state.lastPreview = { status, eventId: event.id, dedupeKey, group: group.name, type: typeMeta[type].label, title: `${group.name} · ${typeMeta[type].label}未通过`, level: levelMeta[effectiveLevel].label, channels: channels.map(channel => channel.name), message, reason, at: event.at };
  render();
  showToast(status === 'delivered' ? '已生成提醒投递预览' : status === 'deduped' ? '命中冷却窗口，已去重' : reason);
}

function saveDraft() { const periodError = validatePeriods(state.settings.periods); if (periodError) { showToast(periodError); return; } state.savedAt = localDateText(new Date()); localStorage.setItem(demoStorageKey, JSON.stringify(state)); showToast('演示草稿已保存到本机浏览器'); render(); }
function resetDemo() { state = clone(initialState); localStorage.removeItem(demoStorageKey); render(); showToast('已恢复示例配置'); }
function loadSaved() { try { const saved = JSON.parse(localStorage.getItem(demoStorageKey) || 'null'); if (saved?.settings && saved?.groups) state = { ...clone(initialState), ...saved, tab: 'overview' }; } catch { /* ignore corrupt demo state */ } }

document.addEventListener('click', event => {
  const tab = event.target.closest('[data-tab]'); if (tab) { state.tab = tab.dataset.tab; render(); return; }
  const action = event.target.closest('[data-action]'); if (!action) return;
  const name = action.dataset.action;
  if (name === 'theme') { const root = document.documentElement; root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark'; return; }
  if (name === 'reset') { resetDemo(); return; }
  if (name === 'save') { saveDraft(); return; }
  if (name === 'edit-group') { openGroupDialog(action.dataset.groupId); return; }
  if (name === 'close-dialog') { document.querySelector('#group-dialog')?.close(); return; }
  if (name === 'go-simulate') { state.tab = 'simulate'; render(); return; }
  if (name === 'go-channels') { state.tab = 'channels'; render(); return; }
  if (name === 'add-period') { if (state.settings.periods.length < 8) { state.settings.periods.push({ start: '00:00', end: '01:00', level: 'active' }); render(); } return; }
  if (name === 'remove-period') { const index = Number(action.dataset.index); state.settings.periods.splice(index, 1); render(); return; }
  if (name === 'run-simulation') { runSimulation(); return; }
  if (name === 'clear-preview') { state.lastPreview = null; render(); return; }
  if (name === 'test-channel') { showToast(`已生成 ${channelById(action.dataset.channelId)?.name || '通道'} 的测试回执（Demo 未发送）`); return; }
});

document.addEventListener('change', event => {
  const target = event.target;
  if (target.id === 'sim-group' || target.id === 'sim-type' || target.id === 'sim-outcome' || target.id === 'sim-time' || target.id === 'sim-detail') {
    const key = { 'sim-group': 'groupId', 'sim-type': 'type', 'sim-outcome': 'outcome', 'sim-time': 'at', 'sim-detail': 'detail' }[target.id];
    state.simulation[key] = target.value;
    if (target.id === 'sim-time') state.now = target.value;
    return;
  }
  if (target.dataset.groupToggle) { const group = byId(target.dataset.groupToggle); if (group) group.enabled = target.checked; render(); return; }
  if (target.dataset.channelToggle) { const channel = channelById(target.dataset.channelToggle); if (channel) channel.enabled = target.checked; render(); return; }
  if (target.dataset.globalEnabled !== undefined) { state.settings.enabled = target.checked; render(); return; }
  if (target.dataset.recoveryEnabled !== undefined) { state.settings.recoveryEnabled = target.checked; render(); return; }
  if (target.dataset.settingNumber) { state.settings[target.dataset.settingNumber] = Math.max(1, Math.min(10080, Number(target.value) || state.settings.cooldownMinutes)); render(); return; }
  if (target.dataset.setting) { state.settings[target.dataset.setting] = target.value; render(); return; }
  if (target.dataset.action === 'clock') { state.now = `${state.now.slice(0, 11)}${target.value}`; render(); return; }
  if (target.dataset.periodField) { updatePeriodField(target.closest('[data-period-row]'), target.dataset.periodField, target.value); render(); return; }
});

document.querySelector('#group-form').addEventListener('submit', event => {
  event.preventDefault();
  const form = new FormData(event.currentTarget); const group = byId(form.get('groupId')); if (!group) return;
  group.enabled = form.get('enabled') === 'on';
  group.types = form.getAll('type');
  group.channelIds = form.getAll('channelId');
  group.overrideLevel = form.get('overrideLevel') || 'schedule';
  group.cooldownMinutes = Math.max(1, Math.min(10080, Number(form.get('cooldownMinutes')) || state.settings.cooldownMinutes));
  group.recoveryEnabled = form.get('recoveryEnabled') === 'on';
  document.querySelector('#group-dialog').close(); render(); showToast(`已更新「${group.name}」提醒策略`);
});

loadSaved(); render();
