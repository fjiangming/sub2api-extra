'use strict';

const platforms = {
  claude: { name: 'Claude', color: '#b55c35' },
  openai: { name: 'OpenAI', color: '#147d73' },
  gemini: { name: 'Gemini', color: '#2767a9' },
  grok: { name: 'Grok', color: '#6d5aa8' }
};

const groups = [
  { id: 'claude-main', platform: 'claude', name: 'Claude 主力池', model: 'claude-sonnet-4.5', health: 'good', total: 4, ready: 3, low: 1, errors: 0.8, last: '刚刚' },
  { id: 'claude-cold', platform: 'claude', name: 'Claude 冷备池', model: 'claude-opus-4.5', health: 'warn', total: 3, ready: 2, low: 1, errors: 4.6, last: '18 秒前' },
  { id: 'openai-main', platform: 'openai', name: 'OpenAI 生产池', model: 'gpt-5.2', health: 'good', total: 5, ready: 5, low: 0, errors: 0.4, last: '刚刚' },
  { id: 'gemini-main', platform: 'gemini', name: 'Gemini 代码池', model: 'gemini-3.1-pro', health: 'bad', total: 4, ready: 2, low: 2, errors: 12.2, last: '43 秒前' },
  { id: 'grok-main', platform: 'grok', name: 'Grok 创作池', model: 'grok-4.1', health: 'good', total: 3, ready: 3, low: 0, errors: 1.1, last: '刚刚' }
];

const accounts = [
  { id: 'claude-001', platform: 'claude', group: 'claude-main', name: 'Claude Team · 北京主号 · alice@example.com', status: 'active', schedulable: true, quality: 97, priority: 10, q5: 78, q7: 64, reset: '今天 21:30', auth: '正常', last: '刚刚' },
  { id: 'claude-002', platform: 'claude', group: 'claude-main', name: 'Claude Team · 上海备用 · bob@example.com', status: 'active', schedulable: true, quality: 93, priority: 20, q5: 42, q7: 58, reset: '明天 02:10', auth: '正常', last: '刚刚' },
  { id: 'claude-003', platform: 'claude', group: 'claude-main', name: 'Claude Pro · 华南低额 · carol@example.com', status: 'low', schedulable: true, quality: 89, priority: 30, q5: 12, q7: 31, reset: '今天 19:05', auth: '正常', last: '1 分钟前' },
  { id: 'claude-004', platform: 'claude', group: 'claude-main', name: 'Claude Team · 西区冷备 · dan@example.com', status: 'standby', schedulable: false, quality: 96, priority: 40, q5: 91, q7: 88, reset: '明天 05:40', auth: '正常', last: '2 分钟前' },
  { id: 'claude-005', platform: 'claude', group: 'claude-cold', name: 'Claude Team · 北区冷备 · eve@example.com', status: 'standby', schedulable: false, quality: 95, priority: 20, q5: 86, q7: 82, reset: '明天 04:20', auth: '正常', last: '2 分钟前' },
  { id: 'claude-006', platform: 'claude', group: 'claude-cold', name: 'Claude Pro · 运营专用 · frank@example.com', status: 'revoked', schedulable: false, quality: 88, priority: 30, q5: null, q7: null, reset: '未知', auth: '401 已撤销', last: '3 分钟前' },
  { id: 'claude-007', platform: 'claude', group: 'claude-cold', name: 'Claude Team · 夜间备用 · grace@example.com', status: 'active', schedulable: true, quality: 91, priority: 40, q5: 66, q7: 71, reset: '明天 01:55', auth: '正常', last: '1 分钟前' },
  { id: 'openai-001', platform: 'openai', group: 'openai-main', name: 'OpenAI Plus · 主账号 · henry@example.com', status: 'active', schedulable: true, quality: 98, priority: 10, q5: 83, q7: 76, reset: '今天 23:10', auth: '正常', last: '刚刚' },
  { id: 'openai-002', platform: 'openai', group: 'openai-main', name: 'OpenAI Team · 东区主力 · iris@example.com', status: 'active', schedulable: true, quality: 96, priority: 20, q5: 71, q7: 69, reset: '明天 00:40', auth: '正常', last: '刚刚' },
  { id: 'openai-003', platform: 'openai', group: 'openai-main', name: 'OpenAI Team · 西区备用 · jack@example.com', status: 'standby', schedulable: false, quality: 94, priority: 30, q5: 92, q7: 90, reset: '明天 03:00', auth: '正常', last: '2 分钟前' },
  { id: 'openai-004', platform: 'openai', group: 'openai-main', name: 'OpenAI Plus · 测试账号 · kate@example.com', status: 'low', schedulable: true, quality: 90, priority: 40, q5: 9, q7: 34, reset: '今天 20:25', auth: '正常', last: '1 分钟前' },
  { id: 'openai-005', platform: 'openai', group: 'openai-main', name: 'OpenAI Team · 长上下文 · leo@example.com', status: 'active', schedulable: true, quality: 92, priority: 50, q5: 60, q7: 62, reset: '明天 01:20', auth: '正常', last: '刚刚' },
  { id: 'gemini-001', platform: 'gemini', group: 'gemini-main', name: 'Gemini Workspace · 华东主号 · mia@example.com', status: 'low', schedulable: true, quality: 91, priority: 10, q5: 8, q7: 28, reset: '今天 18:50', auth: '正常', last: '43 秒前' },
  { id: 'gemini-002', platform: 'gemini', group: 'gemini-main', name: 'Gemini Workspace · 华南主号 · nick@example.com', status: 'revoked', schedulable: false, quality: 86, priority: 20, q5: null, q7: null, reset: '未知', auth: '401 已撤销', last: '43 秒前' },
  { id: 'gemini-003', platform: 'gemini', group: 'gemini-main', name: 'Gemini Code · 冷备一号 · olivia@example.com', status: 'standby', schedulable: false, quality: 94, priority: 30, q5: 88, q7: 81, reset: '明天 02:00', auth: '正常', last: '2 分钟前' },
  { id: 'gemini-004', platform: 'gemini', group: 'gemini-main', name: 'Gemini Code · 冷备二号 · paul@example.com', status: 'standby', schedulable: false, quality: 90, priority: 40, q5: 77, q7: 75, reset: '明天 03:30', auth: '正常', last: '2 分钟前' },
  { id: 'grok-001', platform: 'grok', group: 'grok-main', name: 'Grok Premium · 创作主号 · quinn@example.com', status: 'active', schedulable: true, quality: 95, priority: 10, q5: 74, q7: 69, reset: '明天 00:20', auth: '正常', last: '刚刚' },
  { id: 'grok-002', platform: 'grok', group: 'grok-main', name: 'Grok Premium · 夜间主号 · riley@example.com', status: 'active', schedulable: true, quality: 92, priority: 20, q5: 55, q7: 61, reset: '明天 01:10', auth: '正常', last: '刚刚' },
  { id: 'grok-003', platform: 'grok', group: 'grok-main', name: 'Grok Premium · 冷备账号 · sam@example.com', status: 'standby', schedulable: false, quality: 90, priority: 30, q5: 93, q7: 89, reset: '明天 04:00', auth: '正常', last: '2 分钟前' }
];

// Demo-only financial values make the account-level economics visible without reading production data.
const platformCostBase = { claude: 0.52, openai: 0.46, gemini: 0.34, grok: 0.39 };
accounts.forEach((item, index) => {
  const usageFactor = 0.78 + ((index * 13) % 37) / 100;
  item.cost = Number((platformCostBase[item.platform] * usageFactor).toFixed(2));
  item.charge = Number((item.cost * (1.58 + (item.quality % 8) / 100)).toFixed(2));
  item.profit = Number((item.charge - item.cost).toFixed(2));
  item.margin = item.charge ? Number((item.profit / item.charge * 100).toFixed(1)) : 0;
  item.pelican = item.status === 'revoked' ? null : Math.max(60, Math.min(100, item.quality + [1, -2, 0, 2][index % 4]));
  item.fingerprint = item.status === 'revoked' ? null : Math.max(60, Math.min(100, item.quality + [0, 2, -1, 1, -2][index % 5]));
});

const events = [
  { tone: 'red', title: 'OAuth 401 · 每次请求单独提醒', detail: 'Gemini Workspace · 华南主号 · nick@example.com 收到 Token revoked（401），已停止调度。', at: '15:00:42' },
  { tone: 'warn', title: '额度低额提醒 · P2', detail: 'Claude Pro · 华南低额 · carol@example.com：5h 剩余 12%，预计 19:05 重置。', at: '14:59:18' },
  { tone: 'info', title: '调度建议待审核', detail: 'Gemini 代码池可启用 Gemini Code · 冷备一号 · olivia@example.com，质量 94 分。', at: '14:57:03' },
  { tone: 'good', title: '额度重置已确认', detail: 'OpenAI Plus · 主账号 · henry@example.com 新窗口已恢复，解除低额状态。', at: '14:54:26' }
];

const state = {
  view: 'overview', platform: 'all', search: '', accountFilter: 'all',
  configGroups: new Set(['claude-main', 'openai-main']),
  quotaAccounts: new Set(['claude-003', 'gemini-001']),
  policyAccounts: new Set(['claude-004', 'openai-003', 'gemini-003']),
  qualityAccounts: new Set(['claude-001', 'openai-001', 'gemini-003']),
  running: true, lastAction: ''
};

const $ = selector => document.querySelector(selector);
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const platform = id => platforms[id] || { name: id, color: '#687681' };
const group = id => groups.find(item => item.id === id);
const account = id => accounts.find(item => item.id === id);
const visibleGroups = () => state.platform === 'all' ? groups : groups.filter(item => item.platform === state.platform);
const visibleAccounts = () => accounts.filter(item => (state.platform === 'all' || item.platform === state.platform) &&
  (!state.search || `${item.name} ${item.id}`.toLowerCase().includes(state.search.toLowerCase())) &&
  (state.accountFilter === 'all' || state.accountFilter === 'low' && item.status === 'low' || state.accountFilter === 'revoked' && item.status === 'revoked' || state.accountFilter === 'standby' && !item.schedulable));
const toast = message => { const node = $('#toast'); node.textContent = message; node.hidden = false; clearTimeout(toast.timer); toast.timer = setTimeout(() => { node.hidden = true; }, 2600); };
const status = (value, label) => `<span class="status ${value}">${esc(label)}</span>`;
const score = value => `<span class="score ${value >= 90 ? 'good' : value >= 80 ? 'warn' : 'bad'}">${value} 分</span>`;
const quota = value => value == null ? '<span class="sub">未知</span>' : `<div class="quota-value"><span>${value}%</span><span class="quota-bar"><i class="${value <= 10 ? 'bad' : value <= 20 ? 'warn' : ''}" style="width:${value}%"></i></span></div>`;
const statusFor = item => item.status === 'revoked' ? status('bad', '401 已撤销') : item.status === 'low' ? status('warn', '低额') : item.schedulable ? status('good', '调度中') : status('info', '冷备关闭');
const platformTag = id => `<span class="platform-label"><i class="platform-dot" style="--platform:${platform(id).color}"></i>${esc(platform(id).name)}</span>`;
const detector = value => value == null ? `${status('bad', '跳过')}<small>401 撤销</small>` : `${score(value)}<small>${value >= 90 ? '通过' : '待复核'}</small>`;

const navItems = [
  ['overview', '总览', '01'], ['accounts', '账号维护', '02'], ['quota', '额度提醒', '03'],
  ['policy', '调度策略', '04'], ['quality', '质量巡检', '05'], ['replay', '模拟回放', '06'], ['audit', '消息审计', '07']
];

function renderNav() {
  $('#nav').innerHTML = navItems.map(([id, label, key]) => `<button class="nav-button ${state.view === id ? 'active' : ''}" data-view="${id}"><span class="nav-key">${key}</span>${label}</button>`).join('');
}

function renderPlatformTabs() {
  return `<div class="platform-strip" role="tablist" aria-label="平台筛选">
    <button class="platform-tab ${state.platform === 'all' ? 'active' : ''}" data-platform="all">全部平台 <span class="sub">${accounts.length} 个 OAuth</span></button>
    ${Object.entries(platforms).map(([id, value]) => `<button class="platform-tab ${state.platform === id ? 'active' : ''}" data-platform="${id}"><i class="platform-dot" style="--platform:${value.color}"></i>${value.name}<span class="sub">${accounts.filter(item => item.platform === id).length} 个</span></button>`).join('')}
  </div>`;
}

function pageHead(title, description, actions = '') {
  return `<div class="page-head"><div><h1>${title}</h1><p>${description}</p></div><div class="page-actions">${actions}</div></div>${renderPlatformTabs()}`;
}

function groupPicker(setName = 'configGroups', title = '选择分组') {
  const selected = state[setName];
  const list = visibleGroups();
  return `<section class="group-picker"><div class="picker-actions"><strong>${title} · 已选 ${selected.size} 组</strong>
    <button class="button small" data-group-action="all" data-set="${setName}">全选当前平台</button>
    <button class="button small" data-group-action="none" data-set="${setName}">清空</button>
    <span class="sub">按平台分组展示，不使用下拉框</span></div>
    <div class="group-options">${list.length ? list.map(item => `<label class="group-option"><input type="checkbox" data-group-toggle="${item.id}" data-set="${setName}" ${selected.has(item.id) ? 'checked' : ''}>
      <span><strong>${esc(item.name)}</strong><small>${platformTag(item.platform)} · ${esc(item.model)} · OAuth ${item.ready}/${item.total} 可用</small></span></label>`).join('') : '<div class="empty">当前平台没有分组</div>'}</div></section>`;
}

function metric(label, value, sub, tone = '') { return `<article class="metric ${tone}"><span class="metric-label">${esc(label)}</span><strong class="metric-value">${value}</strong><span class="metric-sub">${esc(sub)}</span></article>`; }

function renderOverview() {
  const list = visibleAccounts();
  const low = list.filter(item => item.status === 'low').length;
  const revoked = list.filter(item => item.status === 'revoked').length;
  const ready = list.filter(item => item.schedulable && item.status !== 'revoked').length;
  const avgQuality = Math.round(list.reduce((sum, item) => sum + item.quality, 0) / list.length);
  const watched = visibleGroups();
  return pageHead('OAuth 号池维护总览', '这是运营中心中的“号池维护”页签；只维护 OAuth 账号，原有运营中心模块保持不变。', '<button class="button primary" data-open-view="policy">查看调度建议</button>') +
    `<div class="metric-grid">${metric('监控 OAuth 账号', list.length, '按当前平台筛选', 'info')}${metric('当前可调度', ready, '状态正常且已启用', 'good')}${metric('低额账号', low, '触发额度提醒', low ? 'alert' : '')}${metric('401 撤销', revoked, '每次请求单独提醒', revoked ? 'alert' : '')}${metric('平均质量分', avgQuality, '鹈鹕 + 指纹 + 业务样本', 'info')}</div>
    <div class="grid-2"><section class="panel"><div class="panel-head"><div><h2>平台 / 分组可用性</h2><p>每个平台独立统计，避免不同平台互相掩盖故障。</p></div><button class="button small" data-open-view="accounts">查看账号</button></div>
      <div class="group-board">${watched.map(item => `<article class="group-card" style="--platform:${platform(item.platform).color}"><h3>${esc(item.name)}<span>${platformTag(item.platform)} · ${esc(item.model)}</span></h3>
        <div class="group-stats"><div class="group-stat"><b>${item.ready}/${item.total}</b><span>OAuth 可用</span></div><div class="group-stat"><b>${item.errors}%</b><span>近 5 分钟错误率</span></div><div class="group-stat"><b>${item.low}</b><span>低额账号</span></div></div>
        <div style="margin-top:10px">${item.health === 'good' ? status('good', '服务正常') : item.health === 'warn' ? status('warn', '需要关注') : status('bad', '容量风险')}<small>最近采样 ${item.last}</small></div></article>`).join('')}</div></section>
      <section class="panel"><div class="panel-head"><div><h2>实时提醒</h2><p>当前示例按照“每次 OAuth 401 都提醒”展示。</p></div><button class="button small" data-open-view="audit">查看全部</button></div><div class="event-list">${events.slice(0, 4).map(eventMarkup).join('')}</div></section></div>
    <section class="panel"><div class="panel-head"><div><h2>当前调度原则</h2><p>只从已授权冷备范围中选账号，质量高优先；不会启用未勾选账号。</p></div><button class="button small" data-open-view="quality">查看质量证据</button></div>
      <div class="grid-3"><div class="notice">第一顺位：质量分 ≥ 90，指纹通过，最近 24 小时证据有效。</div><div class="notice">第二顺位：额度余量高、即将重置的账号优先。</div><div class="notice warn">硬门槛：401 撤销、人工锁定、质量未知账号不自动启用。</div></div></section>`;
}

function accountRow(item, checkSet = null, label = '') {
  const checked = checkSet?.has(item.id) ? 'checked' : '';
  return `<tr><td data-label="选择">${checkSet ? `<input type="checkbox" data-account-toggle="${item.id}" data-set="${label}" ${checked} aria-label="选择 ${esc(item.name)}">` : ''}</td>
    <td data-label="完整账号名称"><strong>${esc(item.name)}</strong><small>${item.id} · ${platformTag(item.platform)}</small></td><td data-label="所属分组">${esc(group(item.group)?.name || '')}<small>分组按平台隔离</small></td><td data-label="调度 / 令牌">${statusFor(item)}<small>${esc(item.auth)}</small></td>
    <td data-label="5h 剩余">${quota(item.q5)}</td><td data-label="7d 剩余">${quota(item.q7)}</td><td data-label="最近重置">${esc(item.reset)}</td>
    <td data-label="鹈鹕检测">${detector(item.pelican)}</td><td data-label="指纹检测">${detector(item.fingerprint)}</td><td data-label="优先级"><strong>P${item.priority}</strong><small>质量高优先</small></td>
    <td data-label="成本 / 用户扣费 / 利润 / 利润率"><strong>成本 ${item.cost.toFixed(2)} USD</strong><small>用户扣费 ${item.charge.toFixed(2)} USD</small><small class="profit-line">利润 ${item.profit.toFixed(2)} USD · 利润率 ${item.margin.toFixed(1)}%</small></td></tr>`;
}

function renderAccounts() {
  const list = visibleAccounts();
  return pageHead('OAuth 账号维护', '完整显示账号名称；按平台和分组查看，批量操作只作用于当前勾选的 OAuth 账号。', `<button class="button" data-bulk="enable">启用选中调度</button><button class="button warning" data-bulk="disable">关闭选中调度</button>`) +
    `<section class="panel"><div class="toolbar-row"><input type="search" id="account-search" value="${esc(state.search)}" placeholder="搜索完整账号名称或账号 ID"><button class="button small ${state.accountFilter === 'all' ? 'primary' : ''}" data-account-filter="all">全部</button><button class="button small ${state.accountFilter === 'low' ? 'primary' : ''}" data-account-filter="low">低额</button><button class="button small ${state.accountFilter === 'revoked' ? 'primary' : ''}" data-account-filter="revoked">401 撤销</button><button class="button small ${state.accountFilter === 'standby' ? 'primary' : ''}" data-account-filter="standby">冷备</button></div>
      <div class="selected-summary"><strong>批量范围：</strong>请在表格第一列勾选账号。不会包含 API Key，也不会跨平台隐式扩大范围。当前显示 ${list.length} 个 OAuth 账号。</div></section>
    <section class="panel"><div class="panel-head"><div><h2>${state.platform === 'all' ? '全部平台' : platform(state.platform).name} OAuth 账号列表</h2><p>账号名称完整展示，不再只显示邮箱。</p></div><label class="checkline"><input type="checkbox" id="select-visible">全选当前列表</label></div>
      <div class="table-wrap account-table-wrap"><table class="account-table"><thead><tr><th></th><th>完整账号名称</th><th>所属分组</th><th>调度 / 令牌</th><th>5h 剩余</th><th>7d 剩余</th><th>最近重置</th><th class="score-heading">鹈鹕检测<small>质量权重 40%</small></th><th class="score-heading">指纹检测<small>质量权重 40%</small></th><th>优先级<small>质量高优先，其次额度与重置</small></th><th>成本 / 用户扣费 / 利润 / 利润率</th></tr></thead><tbody>${list.map(item => accountRow(item, state.policyAccounts, 'policyAccounts')).join('') || '<tr><td colspan="11" class="empty">没有匹配的 OAuth 账号</td></tr>'}</tbody></table></div></section>`;
}

function selectedGroupAccounts(setName) {
  const selectedGroups = state[setName];
  return accounts.filter(item => selectedGroups.has(item.group) && (state.platform === 'all' || item.platform === state.platform));
}

function renderQuota() {
  const list = selectedGroupAccounts('configGroups');
  return pageHead('额度提醒', '批量选择分组后统一设置提醒线；每个 OAuth 账号独立判断 5h、7d、积分和重置时间。', '<button class="button" data-save="quota">保存额度规则</button>') +
    `<section class="panel"><div class="panel-head"><div><h2>监控分组范围</h2><p>选择多个分组即可批量套用规则。</p></div></div>${groupPicker('configGroups', '额度提醒分组')}</section>
    <section class="panel"><div class="panel-head"><div><h2>OAuth 额度线</h2><p>额度提醒不直接启用冷备，调度由“调度策略”单独决定。</p></div></div><div class="form-grid">
      <label class="field">5h 低额阈值<input type="number" value="15" min="1" max="99"><small>剩余百分比低于此值触发 P2</small></label>
      <label class="field">7d 低额阈值<input type="number" value="15" min="1" max="99"><small>剩余百分比低于此值触发 P2</small></label>
      <label class="field">紧急阈值<input type="number" value="5" min="0" max="99"><small>达到后升级为 P1</small></label>
      <label class="field">重置提前提醒<input type="number" value="30" min="0" max="1440"><small>距重置分钟数</small></label>
      <label class="field">低额复报冷却<input type="number" value="60" min="0" max="1440"><small>分钟，0 表示关闭重复提醒</small></label>
      <label class="field">额度采样周期<input type="number" value="60" min="10" max="1440"><small>秒</small></label></div>
      <div class="section-divider"><h3>指定 OAuth 账号（可选）</h3><p>不勾选表示监控所选分组的全部 OAuth 账号；勾选后只监控下方账号。</p></div>
      <div class="table-wrap"><table><thead><tr><th></th><th>完整账号名称</th><th>平台 / 分组</th><th>5h 剩余</th><th>7d 剩余</th><th>预计重置</th></tr></thead><tbody>${list.map(item => `<tr><td><input type="checkbox" data-account-toggle="${item.id}" data-set="quotaAccounts" ${state.quotaAccounts.has(item.id) ? 'checked' : ''} aria-label="选择 ${esc(item.name)}"></td><td><strong>${esc(item.name)}</strong><small>${item.id}</small></td><td>${platformTag(item.platform)}<small>${esc(group(item.group)?.name)}</small></td><td>${quota(item.q5)}</td><td>${quota(item.q7)}</td><td>${esc(item.reset)}</td></tr>`).join('') || '<tr><td colspan="6" class="empty">请先选择分组</td></tr>'}</tbody></table></div>
      <div class="section-divider"><h3>提醒渠道与分时级别</h3><p>复用运营中心已有渠道，不在号池模块复制凭据。</p></div><div class="grid-3"><div class="notice">站长手机 · Bark<br><strong>08:00–22:00：P1 / P2</strong></div><div class="notice">运维值班群 · 企业微信<br><strong>全天：P1</strong></div><div class="notice warn">夜间降噪<br><strong>22:00–08:00：P1，P2 汇总</strong></div></div>
      <div class="action-bar"><span>将应用到 ${state.configGroups.size} 个分组、${list.length} 个 OAuth 账号</span><button class="button primary" data-save="quota">保存并生成预览</button></div></section>`;
}

function renderPolicy() {
  const list = selectedGroupAccounts('configGroups');
  const recommended = list.filter(item => !item.schedulable && item.status !== 'revoked').sort((a, b) => b.quality - a.quality);
  return pageHead('调度策略', '只维护 OAuth 账号。故障时从明确授权的冷备范围中按质量分数由高到低启用。', '<button class="button" data-run="policy">模拟当前策略</button><button class="button primary" data-save="policy">保存策略</button>') +
    `<section class="panel"><div class="panel-head"><div><h2>策略作用范围</h2><p>分组选择支持批量配置；平台筛选会进一步限制候选账号。</p></div></div>${groupPicker('configGroups', '调度策略分组')}</section>
    <section class="panel"><div class="panel-head"><div><h2>触发条件</h2><p>建议先以“仅建议”运行，确认消息和候选范围后再启用自动执行。</p></div></div><div class="form-grid">
      <label class="field">执行模式<select><option>仅建议</option><option>人工审核</option><option>自动执行（确认后）</option></select></label>
      <label class="field">窗口错误率 ≥ %<input type="number" value="8" min="1" max="100"></label>
      <label class="field">连续失败次数<input type="number" value="4" min="1" max="100"></label>
      <label class="field">OAuth 可用保底<input type="number" value="1" min="1" max="100"></label>
      <label class="field">质量最低分<input type="number" value="85" min="1" max="100"></label>
      <label class="field">变更冷却（秒）<input type="number" value="60" min="30" max="3600"></label></div>
      <div class="section-divider"><h3>可启用账号范围</h3><p>只勾选需要允许被智能调度打开的 OAuth 冷备，不会扫描或启用其余关闭调度账号。</p></div>
      <div class="table-wrap"><table><thead><tr><th></th><th>完整账号名称</th><th>平台 / 分组</th><th>当前状态</th><th>质量</th><th>优先级</th><th>建议</th></tr></thead><tbody>${list.map(item => `<tr><td><input type="checkbox" data-account-toggle="${item.id}" data-set="policyAccounts" ${state.policyAccounts.has(item.id) ? 'checked' : ''} ${item.status === 'revoked' ? 'disabled' : ''} aria-label="选择 ${esc(item.name)}"></td><td><strong>${esc(item.name)}</strong><small>${item.id}</small></td><td>${platformTag(item.platform)}<small>${esc(group(item.group)?.name)}</small></td><td>${statusFor(item)}</td><td>${score(item.quality)}</td><td>${item.priority}</td><td>${state.policyAccounts.has(item.id) ? status('info', '已授权候选') : status('warn', '不参与')}</td></tr>`).join('') || '<tr><td colspan="7" class="empty">请先选择分组</td></tr>'}</tbody></table></div>
      <div class="section-divider"><h3>质量优先排序预览</h3><p>先质量，后额度余量，再比较重置时间；同分按优先级和账号 ID。</p></div><div class="grid-3">${recommended.slice(0, 3).map((item, index) => `<div class="notice ${index === 0 ? '' : 'warn'}"><strong>#${index + 1} · ${esc(item.name)}</strong><br>${score(item.quality)} · 5h ${item.q5}% · 当前冷备</div>`).join('') || '<div class="notice warn">暂无合格冷备候选</div>'}</div>
      <div class="action-bar"><span>策略只作用于 OAuth，不读写 API Key。</span><button class="button primary" data-save="policy">保存策略草稿</button></div></section>`;
}

function renderQuality() {
  const list = selectedGroupAccounts('configGroups');
  return pageHead('质量巡检', '按平台、分组、账号授权范围轮询；鹈鹕与指纹检测只使用离线模拟结果。', '<button class="button" data-run="quality">检测选中账号</button><button class="button primary" data-save="quality">保存巡检计划</button>') +
    `<section class="panel"><div class="panel-head"><div><h2>巡检分组范围</h2><p>选择多个分组后可批量维护巡检范围。</p></div></div>${groupPicker('configGroups', '质量巡检分组')}</section>
    <section class="panel"><div class="panel-head"><div><h2>检测方式</h2><p>指纹库只在降智检测服务更新，运营中心保存证据版本。</p></div></div><div class="form-grid">
      <label class="checkline"><input type="checkbox" checked>鹈鹕检测</label><label class="checkline"><input type="checkbox" checked>指纹检测</label>
      <label class="field">轮询间隔（分钟）<input type="number" value="30" min="5" max="1440"></label>
      <label class="field">单账号超时（秒）<input type="number" value="120" min="15" max="300"></label>
      <label class="field">本组日预算<input type="number" value="60" min="1" max="5000"></label>
      <label class="field full">全局鹈鹕提示词<textarea rows="2">请用独立的 HTML 和内联 SVG 画一只正在骑自行车的鹈鹕，直接返回完整 HTML。</textarea></label></div>
      <div class="section-divider"><h3>指定 OAuth 账号</h3><p>账号名称完整展示。被撤销账号只保留观测，不允许主动检测或调度。</p></div>
      <div class="table-wrap"><table><thead><tr><th></th><th>完整账号名称</th><th>平台 / 分组</th><th>业务样本</th><th>鹈鹕</th><th>指纹</th><th>质量准入</th></tr></thead><tbody>${list.map(item => `<tr><td><input type="checkbox" data-account-toggle="${item.id}" data-set="qualityAccounts" ${state.qualityAccounts.has(item.id) ? 'checked' : ''} ${item.status === 'revoked' ? 'disabled' : ''} aria-label="选择 ${esc(item.name)}"></td><td><strong>${esc(item.name)}</strong><small>${item.id}</small></td><td>${platformTag(item.platform)}<small>${esc(group(item.group)?.name)}</small></td><td>${item.quality >= 90 ? '128 / 1.2%' : '74 / 4.6%'}</td><td>${item.quality >= 90 ? status('good', '通过') : status('warn', '待复核')}</td><td>${item.status === 'revoked' ? status('bad', '跳过') : status('good', '候选相符')}<small>库 v2026.12</small></td><td>${score(item.quality)}</td></tr>`).join('') || '<tr><td colspan="7" class="empty">请先选择分组</td></tr>'}</tbody></table></div>
      <div class="action-bar"><span>已授权 ${state.qualityAccounts.size} 个 OAuth 账号 · 检测请求不会进入业务计费</span><button class="button primary" data-run="quality">运行一次模拟巡检</button></div></section>`;
}

function renderReplay() {
  return pageHead('模拟回放', '用历史窗口演练“发现故障 → 选择 OAuth 冷备 → 复核 → 回收”，不写入主站。', '<button class="button primary" data-run="replay">运行模拟</button>') +
    `<section class="panel"><div class="form-grid"><label class="field">模拟平台<div class="sub">使用顶部平台筛选：${state.platform === 'all' ? '全部平台' : platform(state.platform).name}</div></label><label class="field">模拟场景<select id="replay-scenario"><option>分组错误率升高</option><option>OAuth 401 撤销</option><option>额度触底等待重置</option><option>质量分变化后重排</option></select></label><label class="field">模拟请求数<input type="number" value="320" min="1" max="100000"></label></div>
      <div class="section-divider"><h3>策略回放时间线</h3><p>${state.lastAction || '点击“运行模拟”生成一组只读建议。'}</p></div><div class="timeline">
        <div class="timeline-row alert"><time>14:58:10</time><i></i><div><strong>发现 Gemini 代码池异常</strong><span>60 秒窗口失败 39 / 320，错误率 12.2%，超过 8% 阈值；不把 OAuth 401 当作普通低额。</span></div></div>
        <div class="timeline-row"><time>14:58:12</time><i></i><div><strong>筛选已授权冷备</strong><span>排除 401 撤销、人工锁定、质量未知账号，仅保留 3 个 OAuth 候选。</span></div></div>
        <div class="timeline-row"><time>14:58:14</time><i></i><div><strong>按质量分排序</strong><span>Gemini Code · 冷备一号 · olivia@example.com（94 分）排在第一，建议启用 1 个。</span></div></div>
        <div class="timeline-row"><time>14:59:20</time><i></i><div><strong>复核结果</strong><span>可用 OAuth 2 → 3，错误率降至 1.8%；保持托管，等待主力稳定 120 秒后再建议回收。</span></div></div>
      </div></section>`;
}

function eventMarkup(item) { return `<div class="event ${item.tone}"><i></i><div><strong>${esc(item.title)}</strong><span>${esc(item.detail)}</span></div><time>${esc(item.at)}</time></div>`; }

function renderAudit() {
  return pageHead('消息审计', '查看 OAuth 额度、重置、401 与调度建议的投递状态；渠道沿用运营中心现有配置。', '<button class="button" data-run="notify">发送模拟测试</button>') +
    `<section class="panel"><div class="panel-head"><div><h2>提醒渠道与分时级别</h2><p>可以按时间段降低 P2 噪音，但每次 OAuth 401 仍保留 P1 单独提醒。</p></div><button class="button small" data-save="channels">保存渠道规则</button></div><div class="table-wrap"><table><thead><tr><th>启用</th><th>渠道</th><th>类别</th><th>时间段</th><th>P1</th><th>P2</th><th>最近回执</th></tr></thead><tbody>
      <tr><td><input type="checkbox" checked></td><td><strong>站长手机</strong><small>Bark · channel_bark_owner</small></td><td>额度 / 401 / 调度</td><td>08:00–22:00</td><td>${status('good', '立即')}</td><td>${status('good', '立即')}</td><td>已送达 · 14:59</td></tr>
      <tr><td><input type="checkbox" checked></td><td><strong>运维值班群</strong><small>企业微信 · channel_wecom_ops</small></td><td>401 / 故障</td><td>全天</td><td>${status('good', '立即')}</td><td>${status('info', '关闭')}</td><td>已送达 · 14:58</td></tr>
      <tr><td><input type="checkbox" checked></td><td><strong>夜间汇总</strong><small>邮件 · channel_mail_night</small></td><td>额度 / 重置</td><td>22:00–08:00</td><td>${status('good', '立即')}</td><td>${status('warn', '每小时汇总')}</td><td>已送达 · 14:00</td></tr>
    </tbody></table></div></section><section class="panel"><div class="panel-head"><div><h2>最近事件</h2><p>事件按平台和完整账号名称记录。</p></div><span class="status info">每次 OAuth 401：开启</span></div><div class="event-list">${events.map(eventMarkup).join('')}</div></section>`;
}

function render() {
  renderNav();
  const renderers = { overview: renderOverview, accounts: renderAccounts, quota: renderQuota, policy: renderPolicy, quality: renderQuality, replay: renderReplay, audit: renderAudit };
  $('#app').innerHTML = renderers[state.view]();
}

document.addEventListener('click', event => {
  const viewButton = event.target.closest('[data-view]');
  if (viewButton) { state.view = viewButton.dataset.view; render(); return; }
  const platformButton = event.target.closest('[data-platform]');
  if (platformButton) { state.platform = platformButton.dataset.platform; render(); return; }
  const open = event.target.closest('[data-open-view]');
  if (open) { state.view = open.dataset.openView; render(); return; }
  const groupAction = event.target.closest('[data-group-action]');
  if (groupAction) {
    const setName = groupAction.dataset.set;
    const list = visibleGroups();
    state[setName] = groupAction.dataset.groupAction === 'all' ? new Set(list.map(item => item.id)) : new Set();
    render(); return;
  }
  const filter = event.target.closest('[data-account-filter]');
  if (filter) { state.accountFilter = filter.dataset.accountFilter; render(); return; }
  const bulk = event.target.closest('[data-bulk]');
  if (bulk) {
    const selected = accounts.filter(item => state.policyAccounts.has(item.id));
    selected.forEach(item => { if (bulk.dataset.bulk === 'enable' && item.status !== 'revoked') { item.schedulable = true; if (item.status === 'standby') item.status = 'active'; } if (bulk.dataset.bulk === 'disable' && item.status !== 'revoked') { item.schedulable = false; item.status = 'standby'; } });
    toast(`${bulk.dataset.bulk === 'enable' ? '已启用' : '已关闭'} ${selected.length} 个 OAuth 账号的调度（演示）`); render(); return;
  }
  const run = event.target.closest('[data-run]');
  if (run) { state.lastAction = run.dataset.run === 'policy' ? '模拟完成：Gemini 代码池将优先启用质量 94 分的冷备账号。' : run.dataset.run === 'quality' ? '模拟完成：已轮询 3 个 OAuth 账号，指纹库版本 v2026.12。' : run.dataset.run === 'notify' ? '测试消息已按现有渠道分时规则生成（离线，不真实发送）。' : '模拟完成：只读回放未修改主站。'; toast(state.lastAction); render(); return; }
  const save = event.target.closest('[data-save]');
  if (save) { toast(`已保存${save.dataset.save === 'channels' ? '提醒渠道分时规则' : save.dataset.save === 'quota' ? '额度提醒草稿' : save.dataset.save === 'policy' ? '调度策略草稿' : '巡检计划'}（离线演示）`); return; }
  if (event.target.closest('#refresh')) { toast('已刷新 OAuth 监控快照（离线演示）'); render(); }
});

document.addEventListener('change', event => {
  const groupToggle = event.target.closest('[data-group-toggle]');
  if (groupToggle) { const set = state[groupToggle.dataset.set]; groupToggle.checked ? set.add(groupToggle.dataset.groupToggle) : set.delete(groupToggle.dataset.groupToggle); render(); return; }
  const accountToggle = event.target.closest('[data-account-toggle]');
  if (accountToggle) { const set = state[accountToggle.dataset.set]; accountToggle.checked ? set.add(accountToggle.dataset.accountToggle) : set.delete(accountToggle.dataset.accountToggle); render(); return; }
  if (event.target.id === 'select-visible') { visibleAccounts().forEach(item => event.target.checked ? state.policyAccounts.add(item.id) : state.policyAccounts.delete(item.id)); render(); }
});

document.addEventListener('input', event => {
  if (event.target.id === 'account-search') { state.search = event.target.value; const caret = event.target.selectionStart; render(); const input = $('#account-search'); if (input) { input.focus(); input.setSelectionRange(caret, caret); } }
});

render();
