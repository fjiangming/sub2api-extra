'use strict';

const browserSession = typeof sessionStorage === 'undefined'
  ? { getItem: () => '', setItem: () => {}, removeItem: () => {} }
  : sessionStorage;

const state = {
  csrfToken: '',
  sessionToken: browserSession.getItem('operations-center.session') || '',
  user: null,
  authentication: null,
  authConfig: null,
  currentView: 'overview',
  charts: new Map(),
  preview: null,
  policy: null,
  runPoller: null,
  settings: null,
  costProviders: [],
  costIncomes: [],
  costExpenses: [],
  costCaveats: [],
  costNotices: [],
  costMainPageMeta: '',
  costReportRequestId: 0,
  costProfitTimer: null,
  costAutomaticIncome: {
    active: false,
    query: null,
    users: [],
    userSearch: '',
    userPage: 1,
    userPageSize: 20,
    userPagination: null,
    userRequestId: 0,
    selectedUserKey: null,
    recordPage: 1,
    recordPageSize: 20,
    recordPagination: null,
    recordRequestId: 0
  }
};

const titles = {
  overview: '运营概览',
  usage: '用量分析',
  latency: '慢请求',
  errors: '错误分析',
  'group-monitor': '分组监控',
  'pool-guard': '号池维护',
  users: '用户分析',
  profiles: '用户画像',
  messages: '用户消息',
  domains: '域名访问',
  conversations: '对话日志',
  billing: '计费核查',
  finance: '收款与入账',
  costs: '成本分析',
  storage: '存储容量',
  retention: '数据清理',
  maintenance: '维护状态',
  settings: '系统设置'
};

const $ = (id) => document.getElementById(id);
const escapeHtml = (value) => String(value ?? '')
  .replaceAll('&', '&amp;')
  .replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;')
  .replaceAll("'", '&#039;');

function icon(name) {
  return `<i data-lucide="${escapeHtml(name)}"></i>`;
}

function refreshIcons() {
  window.lucide?.createIcons({ attrs: { 'stroke-width': 1.8 } });
}

function formatInteger(value) {
  return new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 0 }).format(Number(value || 0));
}

function formatDecimal(value, digits = 4) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 'N/A';
  return new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 0, maximumFractionDigits: digits }).format(number);
}

function formatTokens(value) {
  const tokens = Number(value ?? 0);
  if (!Number.isFinite(tokens)) return 'N/A';
  if (Math.abs(tokens) >= 1e9) return `${formatDecimal(tokens / 1e9, 2)} B`;
  if (Math.abs(tokens) >= 1e6) return `${formatDecimal(tokens / 1e6, 2)} M`;
  return formatInteger(tokens);
}

function formatMoney(value, currency = '', digits = 2) {
  const amount = formatDecimal(value, digits);
  return currency ? `${amount} ${currency}` : amount;
}

function formatPercent(value) {
  return value == null || !Number.isFinite(Number(value)) ? 'N/A' : `${formatDecimal(value, 2)}%`;
}

function formatBytes(value) {
  let bytes = Number(value);
  if (!Number.isFinite(bytes)) return 'N/A';
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  let index = 0;
  while (Math.abs(bytes) >= 1024 && index < units.length - 1) {
    bytes /= 1024;
    index += 1;
  }
  return `${formatDecimal(bytes, index === 0 ? 0 : 2)} ${units[index]}`;
}

function formatDuration(ms) {
  const value = Number(ms);
  if (!Number.isFinite(value)) return 'N/A';
  return value >= 1000 ? `${formatDecimal(value / 1000, 2)} s` : `${formatDecimal(value, 0)} ms`;
}

function formatDateTime(value, timezone = '') {
  if (!value) return 'N/A';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  const options = { hour12: false };
  if (timezone) options.timeZone = timezone;
  return date.toLocaleString('zh-CN', options);
}

function todayString() {
  const now = new Date();
  const offset = now.getTimezoneOffset() * 60000;
  return new Date(now.getTime() - offset).toISOString().slice(0, 10);
}

function addDays(value, days) {
  const date = new Date(`${value}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function setDefaultDates(formId, days = 30) {
  const form = $(formId);
  const today = todayString();
  form.elements.end.value = today;
  form.elements.start.value = addDays(today, -(days - 1));
}

function setCurrentMonthDefaults(formId) {
  const form = $(formId);
  const today = todayString();
  form.elements.start.value = `${today.slice(0, 7)}-01`;
  form.elements.end.value = today;
  form.elements.granularity.value = 'day';
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    credentials: 'same-origin',
    headers: {
      accept: 'application/json',
      ...(options.body ? { 'content-type': 'application/json' } : {}),
      ...(state.sessionToken ? { authorization: `Session ${state.sessionToken}` } : {}),
      ...(state.csrfToken && options.method && options.method !== 'GET' ? { 'x-csrf-token': state.csrfToken } : {}),
      ...(options.headers || {})
    }
  });
  const type = response.headers.get('content-type') || '';
  const payload = response.status === 204
    ? null
    : type.includes('application/json') ? await response.json() : await response.text();
  if (response.status === 401 && payload?.error?.code === 'AUTH_REQUIRED') {
    state.sessionToken = '';
    state.csrfToken = '';
    browserSession.removeItem('operations-center.session');
    showLogin();
    throw new Error('登录已失效');
  }
  if (!response.ok) {
    const error = new Error(payload?.error?.message || `请求失败 (${response.status})`);
    error.code = payload?.error?.code;
    error.details = payload?.error?.details;
    throw error;
  }
  return payload;
}

function toast(message, type = '') {
  const node = document.createElement('div');
  node.className = `toast ${type}`.trim();
  node.textContent = message;
  $('toast-region').append(node);
  setTimeout(() => node.remove(), 4500);
}

function setPageMeta(text) {
  $('page-meta').textContent = text;
}

function setConnection(ok, text) {
  $('connection-dot').className = `status-dot ${ok ? 'ok' : 'bad'}`;
  $('connection-label').textContent = text;
}

function bindModuleSwitcher() {
  const opener = $('module-switcher'), list = $('module-list');
  const nav = $('main-nav');
  if (!opener || !list || !nav?.querySelectorAll) return;
  const toggle = open => {
    list.hidden = !open;
    opener.setAttribute('aria-expanded', String(open));
    if (!open) return;
    for (const item of list.children) {
      if (item.dataset.module === state.currentView) item.setAttribute('aria-current', 'page');
      else item.removeAttribute('aria-current');
    }
    list.querySelector('[aria-current]')?.focus();
  };
  for (const tab of nav.querySelectorAll('.module-tab')) {
    const item = document.createElement('button');
    item.type = 'button';
    item.dataset.module = tab.dataset.view;
    item.innerHTML = tab.innerHTML;
    item.addEventListener('click', () => { toggle(false); opener.focus(); navigate(tab.dataset.view); });
    list.append(item);
  }
  opener.addEventListener('click', () => toggle(list.hidden));
  document.addEventListener('click', event => {
    if (!list.hidden && !opener.contains(event.target) && !list.contains(event.target)) toggle(false);
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !list.hidden) { toggle(false); opener.focus(); }
  });
}
bindModuleSwitcher();

function revealActiveTab() {
  requestAnimationFrame(() => {
    const nav = $('main-nav');
    const active = nav.querySelector('.module-tab.active');
    if (!active) return;
    const navRect = nav.getBoundingClientRect();
    const activeRect = active.getBoundingClientRect();
    if (activeRect.left < navRect.left + 8) nav.scrollLeft -= navRect.left + 8 - activeRect.left;
    if (activeRect.right > navRect.right - 8) nav.scrollLeft += activeRect.right - navRect.right + 8;
  });
}

function alertHtml(type, message) {
  const icons = { info: 'info', warning: 'triangle-alert', error: 'circle-x', success: 'circle-check' };
  return `<div class="alert ${type}">${icon(icons[type] || 'info')}<div>${escapeHtml(message)}</div></div>`;
}

function metricCard(label, value, foot = '', tone = '') {
  return `<article class="metric-card ${tone}"><div class="metric-label">${escapeHtml(label)}</div><div class="metric-value">${escapeHtml(value)}</div><div class="metric-foot">${escapeHtml(foot)}</div></article>`;
}

function automaticIncomeMetricCard(value, foot) {
  return `<button class="metric-card metric-card-action green" type="button" data-cost-auto-income-open aria-label="查看自动收入用户与兑换明细"><div class="metric-label">自动收入</div><div class="metric-value">${escapeHtml(value)}</div><div class="metric-foot">${escapeHtml(foot)}</div>${icon('chevron-right')}</button>`;
}

function emptyRow(columns, text = '暂无数据') {
  return `<tr><td colspan="${columns}" class="empty-row">${escapeHtml(text)}</td></tr>`;
}

function badge(status) {
  const mapping = {
    completed: ['success', '已完成'], running: ['warning', '执行中'], queued: ['neutral', '等待中'],
    pending: ['neutral', '等待中'], partial: ['warning', '部分完成'], canceled: ['neutral', '已取消'],
    failed: ['error', '失败'], blocked: ['error', '已阻断'], skipped: ['neutral', '已跳过'],
    started: ['success', '已启动'], disabled: ['neutral', '未启用'], ready: ['success', '已就绪'],
    available: ['success', '可用'], missing: ['error', '缺失'], passed: ['success', '通过'],
    warning: ['warning', '需处理']
  };
  const [tone, label] = mapping[status] || ['neutral', status || '未知'];
  return `<span class="badge ${tone}">${escapeHtml(label)}</span>`;
}

function showLogin(message = '') {
  if (window.CostAccountingUi && typeof accountingUi !== 'undefined') accountingUi?.leave();
  ++state.costReportRequestId;
  clearTimeout(state.costProfitTimer);
  profilesUi.reset();
  messagesUi.reset();
  latencyUi.reset();
  requestErrorsUi.reset();
  groupMonitorUi.reset();
  poolGuardUi.reset();
  $('notification-channel-dialog').close();
  state.notificationChannels = [];
  $('notification-channel-list').replaceChildren();
  domainAccessUi.reset();
  conversationLogsUi.reset();
  billingUi.reset();
  if (state.runPoller) clearInterval(state.runPoller);
  state.runPoller = null;
  state.csrfToken = '';
  state.user = null;
  $('app-shell').hidden = true;
  $('login-view').hidden = false;
  $('login-password').value = '';
  $('login-error').textContent = message;
  $('login-error').hidden = !message;
  setTimeout(() => $('login-username').focus(), 0);
  refreshIcons();
}

function showApp(session) {
  if (session.sessionToken) {
    state.sessionToken = session.sessionToken;
    browserSession.setItem('operations-center.session', session.sessionToken);
  }
  state.csrfToken = session.csrfToken;
  state.user = session.user;
  state.authentication = session.authentication || null;
  $('admin-name').textContent = session.user.name;
  $('login-view').hidden = true;
  $('app-shell').hidden = false;
  refreshIcons();
}

function ssoErrorMessage(code) {
  const messages = {
    AUTH_FAILED: 'Sub2API 登录状态无效或已过期，请返回 Sub2API 重新登录后再打开。',
    ADMIN_REQUIRED: '当前 Sub2API 账号不是管理员，无法访问运营中心。',
    AUTH_UPSTREAM_TIMEOUT: '运营中心暂时无法连接 Sub2API，请稍后重试。',
    AUTH_UPSTREAM_UNAVAILABLE: '运营中心无法连接 Sub2API。请检查部署配置中的 Sub2API 地址、容器网络或反向代理。',
    AUTH_UPSTREAM_INVALID_RESPONSE: 'Sub2API 认证接口返回了无法识别的响应，请检查反向代理目标。',
    SUB2API_SESSION_BINDING_INCOMPATIBLE: 'Sub2API 已开启会话绑定，无法由运营中心校验登录状态。请关闭会话绑定并重新登录，或改用本地认证模式。',
    SSO_DISABLED: '当前运营中心未启用 Sub2API 单点登录。'
  };
  return messages[code] || 'Sub2API 单点登录失败，请重新从管理员自定义菜单打开。';
}

function chart(id, option) {
  if (!window.echarts) return;
  let instance = state.charts.get(id);
  if (!instance) {
    instance = window.echarts.init($(id), null, { renderer: 'canvas' });
    state.charts.set(id, instance);
  }
  instance.setOption({
    animationDuration: 250,
    textStyle: { fontFamily: 'Inter, Segoe UI, Microsoft YaHei, sans-serif', color: '#4b554f' },
    tooltip: { trigger: 'axis', borderColor: '#dfe2dc', backgroundColor: '#fff', textStyle: { color: '#1e2420' } },
    grid: { left: 58, right: 24, top: 30, bottom: 44 },
    ...option
  }, true);
  return instance;
}

function lineSeries(name, data, color, yAxisIndex = 0) {
  return {
    name,
    type: 'line',
    data,
    yAxisIndex,
    smooth: false,
    symbol: 'circle',
    symbolSize: 5,
    connectNulls: false,
    lineStyle: { width: 2, color },
    itemStyle: { color },
    areaStyle: { color, opacity: 0.06 }
  };
}

async function loadOverview() {
  setPageMeta('正在读取运营汇总');
  $('overview-metrics').innerHTML = Array.from({ length: 5 }, (_, i) => metricCard('读取中', '...', '', ['green', 'blue', 'amber'][i % 3])).join('');
  const [overview, usage] = await Promise.all([api('/api/overview'), api('/api/metrics/usage')]);
  const spendMonthMeta = overview.usage.spend_month_complete === false
    ? 'actual_cost · 不含 ID 1 · 明细不完整'
    : 'actual_cost · 不含 ID 1';
  $('overview-metrics').innerHTML = [
    metricCard('今日用量活跃', formatInteger(overview.activity.dau), `${overview.timezones.usage} 自然日`, 'green'),
    metricCard('本月用量活跃', formatInteger(overview.activity.mau), '自然月去重', 'blue'),
    metricCard('今日请求', formatInteger(overview.usage.requests_today), overview.usage.metrics_today_complete === false ? '已保留明细 · 不完整' : '不含 ID 1', 'amber'),
    metricCard('本月用户消费', formatDecimal(overview.usage.spend_month, 4), spendMonthMeta, 'red'),
    metricCard('当前可用用户', formatInteger(overview.users.available_users), `本月新增 ${formatInteger(overview.users.new_month)}`, 'green')
  ].join('');
  $('overview-usage-meta').textContent = `${usage.timezone} · ${usage.range.start} 至 ${usage.range.end} · 不含 ID 1`;
  chart('overview-chart', {
    legend: { top: 2, right: 10, data: ['请求数', '用户消费'] },
    xAxis: { type: 'category', data: usage.trend.map((row) => row.date.slice(5)), axisLabel: { color: '#69716b' } },
    yAxis: [
      { type: 'value', name: '请求', splitLine: { lineStyle: { color: '#edf0eb' } } },
      { type: 'value', name: '消费', splitLine: { show: false } }
    ],
    series: [
      lineSeries('请求数', usage.trend.map((row) => row.available === false || row.metrics_complete === false ? null : row.total_requests), '#176b4d'),
      lineSeries('用户消费', usage.trend.map((row) => row.available === false || row.actual_cost_complete === false ? null : row.actual_cost), '#b05a3c', 1)
    ]
  });
  $('overview-finance-zone').textContent = `${overview.timezones.finance} · 不含 ID 1`;
  $('overview-payments').innerHTML = overview.payments.length ? overview.payments.map((item) => `
    <div class="compact-row"><div class="grow"><strong>${escapeHtml(item.currency)}</strong><span>${formatInteger(item.orders_month)} 笔成功支付</span></div><strong class="amount">${escapeHtml(formatMoney(item.paid_month, item.currency))}</strong></div>
  `).join('') : '<div class="compact-row"><div class="grow"><strong>本月暂无支付</strong><span>paid_at 口径</span></div></div>';
  const alerts = [];
  if (!overview.coverage.daily_from) alerts.push(alertHtml('warning', '日汇总当前没有可用数据。'));
  if (overview.usage.spend_month_complete === false) alerts.push(alertHtml('warning', '本月请求与消费不含 ID 1；明细不完整，仅统计已保留的用户用量，可能少计。'));
  if (usage.trend.some((row) => row.available === false)) alerts.push(alertHtml('warning', '所选范围存在无汇总桶日期；它们显示为空缺，不会自动当作 0。'));
  if (usage.summary.metrics_complete === false) alerts.push(alertHtml('warning', '近 30 天用量不含 ID 1；部分日期的明细不完整，对应请求与消费趋势显示为空缺。'));
  $('overview-alerts').innerHTML = alerts.join('');
  setPageMeta(`更新于 ${formatDateTime(overview.generatedAt)} · 用量 ${overview.timezones.usage} · 资金 ${overview.timezones.finance}`);
  refreshIcons();
}

function formRange(formId) {
  const form = $(formId);
  return { start: form.elements.start.value, end: form.elements.end.value };
}

async function loadUsage() {
  setPageMeta('全部用户指标不含 ID 1 管理员');
  const range = formRange('usage-filter');
  const dimension = $('usage-filter').elements.dimension.value;
  const usage = await api(`/api/metrics/usage?${new URLSearchParams(range)}`);
  const spendMeta = usage.summary.metrics_complete === false
    ? '不含 ID 1 · 明细不完整'
    : '不含 ID 1';
  $('usage-metrics').innerHTML = [
    metricCard('请求记录数', formatInteger(usage.summary.total_requests), usage.summary.metrics_complete === false ? '已保留明细 · 不完整' : `${usage.range.days} 天 · 不含 ID 1`, 'green'),
    metricCard('区间活跃用户', formatInteger(usage.summary.active_users), '所选自然日去重', 'green'),
    metricCard('输入 Token', formatTokens(usage.summary.input_tokens), '不含缓存读取', 'blue'),
    metricCard('输出 Token', formatTokens(usage.summary.output_tokens), '', 'amber'),
    metricCard('总 Token', formatTokens(usage.summary.total_tokens), '输入 + 输出', 'blue'),
    metricCard('用户消费', formatDecimal(usage.summary.actual_cost, 4), spendMeta, 'red'),
    metricCard('标准计价', formatDecimal(usage.summary.total_cost, 4), 'total_cost', 'blue'),
    metricCard('账号成本', formatDecimal(usage.summary.account_cost, 4), 'account_cost', 'amber'),
    metricCard('平均耗时', formatDuration(usage.summary.average_duration_ms), '总耗时 / 请求数', 'green'),
    metricCard('汇总桶', formatInteger(usage.coverage.stored_buckets), `${usage.coverage.available_from || 'N/A'} 起`, 'blue')
  ].join('');
  $('usage-zone').textContent = `${usage.timezone} 日桶 · ${range.start} 至 ${range.end} · 不含 ID 1`;
  $('usage-notices').innerHTML = [
    ...usage.limitations.map((message) => alertHtml('warning', message)),
    ...(usage.trend.some((row) => row.available === false) ? [alertHtml('warning', '空缺日期没有被填成业务零值。')] : [])
  ].join('');
  chart('usage-chart', {
    legend: { top: 2, right: 10, data: ['请求数', '总 Token', '用户消费'] },
    xAxis: { type: 'category', data: usage.trend.map((row) => row.date), axisLabel: { hideOverlap: true } },
    yAxis: [
      { type: 'value', name: '请求 / Token', axisLabel: { formatter: formatTokens }, splitLine: { lineStyle: { color: '#edf0eb' } } },
      { type: 'value', name: '消费', splitLine: { show: false } }
    ],
    series: [
      lineSeries('请求数', usage.trend.map((row) => row.available === false || row.metrics_complete === false ? null : row.total_requests), '#176b4d'),
      {
        ...lineSeries('总 Token', usage.trend.map((row) => row.available === false || row.metrics_complete === false ? null : row.total_tokens), '#2d5ea8'),
        tooltip: { valueFormatter: formatTokens }
      },
      lineSeries('用户消费', usage.trend.map((row) => row.available === false || row.actual_cost_complete === false ? null : row.actual_cost), '#ae3636', 1)
    ]
  });
  const detailRetentionDays = Number(usage.detailRetentionDays || 30);
  const detailCutoff = addDays(todayString(), -(detailRetentionDays - 1));
  if (usage.range.days > detailRetentionDays || range.start < detailCutoff) {
    $('usage-dimensions').innerHTML = emptyRow(7, '该范围超出请求明细保证期，维度分布不可恢复');
  } else {
    try {
      const params = new URLSearchParams({ ...range, dimension });
      const details = await api(`/api/metrics/usage/dimensions?${params}`);
      $('usage-dimensions').innerHTML = details.rows.length ? details.rows.map((row) => `
        <tr><td>${escapeHtml(row.label)}</td><td class="numeric">${formatInteger(row.requests)}</td><td class="numeric">${formatTokens(row.input_tokens)}</td><td class="numeric">${formatTokens(row.output_tokens)}</td><td class="numeric">${formatTokens(row.total_tokens)}</td><td class="numeric">${formatDecimal(row.actual_cost, 4)}</td><td class="numeric">${formatDuration(row.average_duration_ms)}</td></tr>
      `).join('') : emptyRow(7);
    } catch (error) {
      $('usage-dimensions').innerHTML = emptyRow(7, error.message);
    }
  }
  refreshIcons();
}

async function loadUsers() {
  setPageMeta('用量活跃口径，不等同登录活跃');
  const range = formRange('users-filter');
  const data = await api(`/api/metrics/users?${new URLSearchParams(range)}`);
  $('users-metrics').innerHTML = [
    metricCard('区间活跃用户', formatInteger(data.summary.active_users), '区间内去重', 'green'),
    metricCard('新增注册', formatInteger(data.summary.new_users), data.timezone, 'blue'),
    metricCard('首次观测活跃', formatInteger(data.summary.first_observed_users), '受历史覆盖限制', 'amber'),
    metricCard('7 日激活率', data.activation7d.rate == null ? 'N/A' : `${formatDecimal(data.activation7d.rate * 100, 1)}%`, `${formatInteger(data.activation7d.activated_7d)} / ${formatInteger(data.activation7d.mature_registrations)}`, 'red'),
    metricCard('当前保留用户', formatInteger(data.summary.retained_users), '未物理删除', 'blue'),
    metricCard('当前可用用户', formatInteger(data.summary.available_users), 'status=active', 'green')
  ].join('');
  $('users-zone').textContent = `${data.timezone} 自然日 · 不含 ID 1 · 缺失活跃桶显示为空`;
  chart('users-chart', {
    legend: { top: 2, right: 10, data: ['活跃用户', '新增注册'] },
    xAxis: { type: 'category', data: data.trend.map((row) => row.date), axisLabel: { hideOverlap: true } },
    yAxis: { type: 'value', minInterval: 1, splitLine: { lineStyle: { color: '#edf0eb' } } },
    series: [
      lineSeries('活跃用户', data.trend.map((row) => row.activeUsers), '#176b4d'),
      { ...lineSeries('新增注册', data.trend.map((row) => row.newUsers), '#2d5ea8'), type: 'bar', barMaxWidth: 18, areaStyle: undefined }
    ]
  });
  const now = todayString();
  $('users-cohorts').innerHTML = data.cohorts.length ? data.cohorts.slice().reverse().map((row) => {
    const rate = (value, days) => addDays(row.cohort_date, days) > now ? '未成熟' : (row.registered ? `${formatDecimal(value / row.registered * 100, 1)}%` : 'N/A');
    return `<tr><td>${escapeHtml(row.cohort_date)}</td><td class="numeric">${formatInteger(row.registered)}</td><td class="numeric">${rate(row.retained_d1, 1)}</td><td class="numeric">${rate(row.retained_d7, 7)}</td><td class="numeric">${rate(row.retained_d30, 30)}</td></tr>`;
  }).join('') : emptyRow(5);
}

async function loadFinance() {
  setPageMeta('现金与额度分账展示');
  const range = formRange('finance-filter');
  const data = await api(`/api/metrics/finance?${new URLSearchParams(range)}`);
  const cards = data.summary.flatMap((row) => [
    metricCard(`${row.currency} ${row.order_type} 实收`, formatMoney(row.gross_received, row.currency), `${formatInteger(row.orders)} 笔`, 'green'),
    metricCard(`${row.currency} ${row.order_type} 净额`, formatMoney(row.netReceived, row.currency), `退款估算 ${formatMoney(row.estimated_cash_refund, row.currency)}`, 'blue')
  ]);
  cards.push(metricCard('数据异常项', formatInteger(Object.values(data.anomalies).reduce((sum, value) => sum + Number(value || 0), 0)), '需要人工核对', 'amber'));
  $('finance-metrics').innerHTML = cards.join('') || metricCard('区间实收', '0', '', 'green');
  $('finance-notices').innerHTML = data.caveats.map((message) => alertHtml('info', message)).join('');
  $('finance-zone').textContent = `${data.timezone} · 不含 ID 1 · 退款为系统字段比例估算`;
  const dates = [...new Set([...data.payments.map((row) => row.date), ...data.refunds.map((row) => row.date)])].sort();
  const currencies = [...new Set([...data.payments.map((row) => row.currency), ...data.refunds.map((row) => row.currency)])];
  const series = [];
  currencies.forEach((currency, index) => {
    const colors = ['#176b4d', '#2d5ea8', '#9b6518', '#704c9b'];
    series.push(lineSeries(`${currency} 实收`, dates.map((date) => data.payments.filter((row) => row.date === date && row.currency === currency).reduce((sum, row) => sum + row.gross_received, 0)), colors[index % colors.length]));
    series.push(lineSeries(`${currency} 退款`, dates.map((date) => data.refunds.filter((row) => row.date === date && row.currency === currency).reduce((sum, row) => sum + row.estimated_cash_refund, 0)), '#ae3636'));
  });
  chart('finance-chart', {
    legend: { top: 2, right: 10 },
    xAxis: { type: 'category', data: dates, axisLabel: { hideOverlap: true } },
    yAxis: { type: 'value', splitLine: { lineStyle: { color: '#edf0eb' } } },
    series
  });
  $('finance-summary').innerHTML = data.summary.length ? data.summary.map((row) => `
    <tr><td>${escapeHtml(row.currency)}</td><td>${escapeHtml(row.order_type)}</td><td class="numeric">${formatInteger(row.orders)}</td><td class="numeric">${formatMoney(row.gross_received)}</td><td class="numeric">${formatMoney(row.estimated_cash_refund)}</td><td class="numeric">${formatMoney(row.netReceived)}</td></tr>
  `).join('') : emptyRow(6);
  $('finance-credits').innerHTML = data.credits.length ? data.credits.map((row) => `
    <tr><td>${escapeHtml(row.date)}</td><td>${escapeHtml(row.source)}</td><td class="numeric">${formatInteger(row.events)}</td><td class="numeric">${formatDecimal(row.credited_amount, 4)}</td></tr>
  `).join('') : emptyRow(4);
  refreshIcons();
}

function costKindLabel(kind) {
  return kind === 'provider' ? '供应商' : '自定义';
}

function renderCostProviders(payload) {
  state.costProviders = payload.items || [];
  const form = $('cost-expense-form');
  const selected = form.elements.providerId.value;
  form.elements.providerId.innerHTML = state.costProviders.length
    ? state.costProviders.map((provider) => `<option value="${escapeHtml(provider.id)}">${escapeHtml(provider.name)}</option>`).join('')
    : '<option value="">暂无已同步供应商</option>';
  if (state.costProviders.some((provider) => provider.id === selected)) form.elements.providerId.value = selected;

  const sync = payload.sync || {};
  $('cost-provider-meta').textContent = !payload.configured
    ? '未配置服务地址'
    : sync.syncedAt ? `${formatDateTime(sync.syncedAt)}${sync.status === 'error' ? ' · 同步异常' : ''}` : '等待首次同步';
  $('cost-providers').innerHTML = state.costProviders.length ? state.costProviders.map((provider) => `
    <tr>
      <td><strong>${escapeHtml(provider.name)}</strong><div class="muted">${escapeHtml(provider.currency)}</div></td>
      <td>${escapeHtml(provider.adapterType)}</td>
      <td>${provider.enabled ? '<span class="badge success">启用</span>' : '<span class="badge neutral">停用</span>'}</td>
      <td class="numeric"><button class="table-icon-button" type="button" data-cost-action="add-provider" data-provider-id="${escapeHtml(provider.id)}" title="录入供应商成本" aria-label="录入 ${escapeHtml(provider.name)} 的成本">${icon('plus')}</button></td>
    </tr>
  `).join('') : emptyRow(4, payload.configured ? '暂无供应商' : '未配置供应商监控');
}

function renderCostIncomes(items, currency, customItems = []) {
  state.costIncomes = items;
  $('cost-income-names').innerHTML = customItems
    .map((name) => `<option value="${escapeHtml(name)}"></option>`)
    .join('');
  $('cost-income-count').textContent = `${formatInteger(items.length)} 笔`;
  $('cost-incomes').innerHTML = items.length ? items.map((entry) => `
    <tr>
      <td>${escapeHtml(entry.date)}</td>
      <td><strong>${escapeHtml(entry.name)}</strong></td>
      <td class="cost-note">${escapeHtml(entry.note || '-')}</td>
      <td class="numeric">${escapeHtml(formatMoney(entry.amount, entry.currency || currency))}</td>
      <td class="numeric table-actions">
        <button class="table-icon-button" type="button" data-income-action="edit" data-entry-id="${escapeHtml(entry.id)}" title="编辑收入" aria-label="编辑收入">${icon('pencil')}</button>
        <button class="table-icon-button danger-text" type="button" data-income-action="delete" data-entry-id="${escapeHtml(entry.id)}" title="删除收入" aria-label="删除收入">${icon('trash-2')}</button>
      </td>
    </tr>
  `).join('') : emptyRow(5, '所选范围暂无手工收入');
}

function renderCostExpenses(items, currency, customItems = []) {
  state.costExpenses = items;
  $('cost-custom-names').innerHTML = customItems
    .map((name) => `<option value="${escapeHtml(name)}"></option>`)
    .join('');
  $('cost-expense-count').textContent = `${formatInteger(items.length)} 笔`;
  $('cost-expenses').innerHTML = items.length ? items.map((entry) => `
    <tr>
      <td>${escapeHtml(entry.date)}</td>
      <td><strong>${escapeHtml(entry.name)}</strong></td>
      <td>${escapeHtml(costKindLabel(entry.kind))}</td>
      <td class="cost-note">${escapeHtml(entry.note || '-')}</td>
      <td class="numeric">${escapeHtml(formatMoney(entry.amount, entry.currency || currency))}</td>
      <td class="numeric table-actions">
        <button class="table-icon-button" type="button" data-cost-action="edit" data-entry-id="${escapeHtml(entry.id)}" title="编辑支出" aria-label="编辑支出">${icon('pencil')}</button>
        <button class="table-icon-button danger-text" type="button" data-cost-action="delete" data-entry-id="${escapeHtml(entry.id)}" title="删除支出" aria-label="删除支出">${icon('trash-2')}</button>
      </td>
    </tr>
  `).join('') : emptyRow(6, '所选范围暂无支出');
}

function renderCostAnalysisNotices(providers) {
  const operationalNotices = state.costNotices.map((message) => alertHtml('warning', message));
  if (providers.sync?.status === 'error') {
    operationalNotices.push(alertHtml('warning', `供应商同步失败，当前使用上次快照：${providers.sync.error}`));
  }
  const operationalContainer = $('cost-analysis-operational-notices');
  operationalContainer.innerHTML = operationalNotices.join('');
  operationalContainer.hidden = operationalNotices.length === 0;

  const caveats = $('cost-analysis-caveats');
  $('cost-analysis-caveat-count').textContent = `${formatInteger(state.costCaveats.length)} 条`;
  $('cost-analysis-caveat-list').innerHTML = state.costCaveats
    .map((message) => alertHtml('info', message))
    .join('');
  caveats.hidden = state.costCaveats.length === 0;
  if (caveats.hidden) caveats.open = false;
}

function costAnalysisQuery() {
  const form = $('cost-analysis-filter');
  const query = {
    ...formRange('cost-analysis-filter'),
    granularity: form.elements.granularity.value,
    currency: form.elements.currency.value.trim().toUpperCase()
  };
  form.elements.currency.value = query.currency;
  return query;
}

function automaticIncomeUserLabel(user) {
  if (user.missing) return '关联用户缺失';
  return user.username || user.email || `用户 ${user.userId}`;
}

function automaticIncomeUserMeta(user) {
  const values = [];
  if (user.userId) values.push(`ID ${user.userId}`);
  if (user.email && user.username && user.email !== user.username) values.push(user.email);
  if (user.missing) values.push(user.userId ? '用户记录不存在' : 'used_by 为空');
  return values.join(' · ');
}

function automaticIncomeTypeLabel(type) {
  return type === 'admin_balance' ? '管理员余额调整' : type === 'balance' ? '余额' : type;
}

function setAutomaticIncomePagination(prefix, pagination) {
  const totalPages = Math.max(1, pagination.totalPages || 0);
  const first = pagination.total ? (pagination.page - 1) * pagination.pageSize + 1 : 0;
  const last = Math.min(pagination.page * pagination.pageSize, pagination.total);
  $(`${prefix}-page-label`).textContent = `第 ${pagination.page} / ${totalPages} 页 · ${first}-${last} / ${formatInteger(pagination.total)} 条`;
  $(`${prefix}-previous`).disabled = !pagination.hasPrevious;
  $(`${prefix}-next`).disabled = !pagination.hasNext;
}

function automaticIncomeSearchParams({ page, pageSize, search = '' }) {
  const query = state.costAutomaticIncome.query;
  return new URLSearchParams({
    start: query.start,
    end: query.end,
    currency: query.currency,
    page: String(page),
    pageSize: String(pageSize),
    ...(search ? { search } : {})
  });
}

function showAutomaticIncomeUsers() {
  const drilldown = state.costAutomaticIncome;
  drilldown.selectedUserKey = null;
  drilldown.recordRequestId += 1;
  $('cost-auto-records-view').hidden = true;
  $('cost-auto-users-view').hidden = false;
  $('page-title').textContent = window.CostAccountingUi ? '充值额度明细' : '自动收入复核';
  const query = drilldown.query;
  setPageMeta(`${query.start} 至 ${query.end} · ${query.currency}`);
  window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
}

function closeAutomaticIncomeDrilldown({ restoreHeader = true } = {}) {
  const drilldown = state.costAutomaticIncome;
  if (!drilldown.active) return;
  drilldown.active = false;
  drilldown.query = null;
  drilldown.selectedUserKey = null;
  drilldown.userRequestId += 1;
  drilldown.recordRequestId += 1;
  $('view-costs').classList.remove('cost-drilldown-active');
  $('cost-auto-income-page').hidden = true;
  $('cost-auto-records-view').hidden = true;
  $('cost-auto-users-view').hidden = false;
  if (restoreHeader) {
    $('page-title').textContent = titles.costs;
    setPageMeta(state.costMainPageMeta || '自动收入、手工收入与支出');
    if (window.CostAccountingUi) accountingUi?.load().catch(error => toast(error.message, 'error'));
  }
}

async function loadAutomaticIncomeUsers() {
  const drilldown = state.costAutomaticIncome;
  if (!drilldown.active || !drilldown.query) return;
  const requestId = ++drilldown.userRequestId;
  $('cost-auto-users').innerHTML = emptyRow(6, '正在读取兑换用户');
  $('cost-auto-users-previous').disabled = true;
  $('cost-auto-users-next').disabled = true;
  const search = automaticIncomeSearchParams({
    page: drilldown.userPage,
    pageSize: drilldown.userPageSize,
    search: drilldown.userSearch
  });
  let data;
  try {
    data = await api(`${drilldown.query.archived ? '/api/cost-analysis/accounting/credits' : '/api/cost-analysis/automatic-income'}/users?${search}`);
  } catch (error) {
    if (requestId === drilldown.userRequestId) {
      $('cost-auto-users').innerHTML = emptyRow(6, error.message);
      $('cost-auto-user-summary').textContent = '读取失败';
    }
    throw error;
  }
  if (requestId !== drilldown.userRequestId || !drilldown.active) return;
  if (data.pagination.totalPages > 0 && drilldown.userPage > data.pagination.totalPages) {
    drilldown.userPage = data.pagination.totalPages;
    await loadAutomaticIncomeUsers();
    return;
  }
  drilldown.users = data.items || [];
  drilldown.userPagination = data.pagination;
  $('cost-auto-income-meta').textContent = `${data.timezone} · ${data.range.start} 至 ${data.range.end} · ${data.currency}`;
  $('cost-auto-user-summary').textContent = `${formatInteger(data.summary.users)} 个用户归属 · ${formatInteger(data.summary.transactions)} 笔兑换 · ${formatMoney(data.summary.totalIncome, data.currency, 8)}`;
  $('cost-auto-users').innerHTML = drilldown.users.length ? drilldown.users.map((user) => {
    const status = user.missing
      ? '<span class="badge warning">关联缺失</span>'
      : user.deleted ? '<span class="badge neutral">已删除</span>' : '<span class="badge success">现有用户</span>';
    return `
      <tr>
        <td><strong>${escapeHtml(automaticIncomeUserLabel(user))}</strong><div class="muted">${escapeHtml(automaticIncomeUserMeta(user))}</div></td>
        <td>${status}</td>
        <td class="numeric">${formatInteger(user.transactions)}</td>
        <td>${formatDateTime(user.lastUsedAt, data.timezone)}</td>
        <td class="numeric ${user.totalIncome < 0 ? 'negative-value' : ''}">${escapeHtml(formatMoney(user.totalIncome, data.currency, 8))}</td>
        <td class="numeric"><button class="button secondary compact" type="button" data-cost-auto-user-detail data-user-key="${escapeHtml(user.userKey)}"><span>详情</span>${icon('chevron-right')}</button></td>
      </tr>
    `;
  }).join('') : emptyRow(6, drilldown.userSearch ? '没有匹配的兑换用户' : '所选范围暂无额度入账记录');
  setAutomaticIncomePagination('cost-auto-users', data.pagination);
  $('page-title').textContent = window.CostAccountingUi ? '充值额度明细' : '自动收入复核';
  setPageMeta(`${data.range.start} 至 ${data.range.end} · ${data.currency} · ${formatInteger(data.summary.users)} 个用户归属`);
  refreshIcons();
}

async function openAutomaticIncomeDrilldown() {
  const drilldown = state.costAutomaticIncome;
  const query = costAnalysisQuery();
  drilldown.active = true;
  drilldown.query = { start: query.start, end: query.end, currency: query.currency,
    archived: false };
  drilldown.users = [];
  drilldown.userSearch = '';
  drilldown.userPage = 1;
  drilldown.userPageSize = 20;
  drilldown.selectedUserKey = null;
  drilldown.recordPage = 1;
  drilldown.recordPageSize = 20;
  $('cost-auto-user-search').reset();
  $('cost-auto-user-search').elements.pageSize.value = '20';
  $('view-costs').classList.add('cost-drilldown-active');
  $('cost-auto-income-page').hidden = false;
  showAutomaticIncomeUsers();
  await loadAutomaticIncomeUsers();
}

async function loadAutomaticIncomeRecords() {
  const drilldown = state.costAutomaticIncome;
  if (!drilldown.active || !drilldown.selectedUserKey) return;
  const requestId = ++drilldown.recordRequestId;
  $('cost-auto-records').innerHTML = emptyRow(7, '正在读取兑换明细');
  $('cost-auto-records-previous').disabled = true;
  $('cost-auto-records-next').disabled = true;
  const search = automaticIncomeSearchParams({
    page: drilldown.recordPage,
    pageSize: drilldown.recordPageSize
  });
  let data;
  try {
    data = await api(`${drilldown.query.archived ? '/api/cost-analysis/accounting/credits' : '/api/cost-analysis/automatic-income'}/users/${encodeURIComponent(drilldown.selectedUserKey)}/records?${search}`);
  } catch (error) {
    if (requestId === drilldown.recordRequestId) {
      $('cost-auto-records').innerHTML = emptyRow(7, error.message);
      $('cost-auto-record-summary').textContent = '读取失败';
    }
    throw error;
  }
  if (requestId !== drilldown.recordRequestId || !drilldown.active) return;
  if (data.pagination.totalPages > 0 && drilldown.recordPage > data.pagination.totalPages) {
    drilldown.recordPage = data.pagination.totalPages;
    await loadAutomaticIncomeRecords();
    return;
  }
  drilldown.recordPagination = data.pagination;
  $('cost-auto-record-user').textContent = automaticIncomeUserLabel(data.user);
  $('cost-auto-record-user-meta').textContent = automaticIncomeUserMeta(data.user);
  $('cost-auto-record-summary').textContent = `${formatInteger(data.summary.transactions)} 笔兑换 · ${formatMoney(data.summary.totalIncome, data.currency, 8)} · ${data.timezone}`;
  $('cost-auto-records').innerHTML = data.items.length ? data.items.map((record) => `
    <tr>
      <td>${escapeHtml(record.id)}</td>
      <td>${formatDateTime(record.usedAt, data.timezone)}</td>
      <td>${escapeHtml(automaticIncomeTypeLabel(record.type))}</td>
      <td><code class="redeem-code" title="${escapeHtml(record.code)}">${escapeHtml(record.code)}</code></td>
      <td class="cost-note">${escapeHtml(record.notes || '-')}</td>
      <td>${formatDateTime(record.createdAt, data.timezone)}</td>
      <td class="numeric ${record.value < 0 ? 'negative-value' : ''}">${escapeHtml(formatMoney(record.value, data.currency, 8))}</td>
    </tr>
  `).join('') : emptyRow(7, '所选范围暂无兑换记录');
  setAutomaticIncomePagination('cost-auto-records', data.pagination);
  $('page-title').textContent = '兑换记录详情';
  setPageMeta(`${data.range.start} 至 ${data.range.end} · ${data.currency} · ${formatInteger(data.summary.transactions)} 笔`);
  refreshIcons();
}

async function openAutomaticIncomeRecords(userKey) {
  const drilldown = state.costAutomaticIncome;
  drilldown.selectedUserKey = userKey;
  drilldown.recordPage = 1;
  $('cost-auto-users-view').hidden = true;
  $('cost-auto-records-view').hidden = false;
  window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  await loadAutomaticIncomeRecords();
}

function renderCostDailyProfit(report) {
  const items = report.items || [];
  const currency = report.currency || 'CNY';
  const money = (value) => value == null ? '待核验' : formatMoney(value, currency, 8);
  const labels = { complete: '已核验', site_incomplete: '主站待核验',
     supplier_incomplete: '供应商待核验', lottery_incomplete: '抽奖数据待核验', unsupported_currency: '币种不支持',
    pending_archive: '待统计', archive_failed: '统计失败', live_failed: '实时统计失败', future: '未发生' };
  const summary = report.summary || {};
  $('cost-daily-profit-meta').textContent = `${report.timezone || ''} · ${items.length} 天 · 已核验 ${summary.completeDays || 0} 天 · ${currency} · 上游账号日汇总 · 历史归档 / 当日实时`;
  $('cost-daily-profit-notices').innerHTML = (report.notices || []).map((message) => alertHtml('warning', message)).join('');
  $('cost-daily-profits').innerHTML = items.length ? items.map((row) => `
    <tr>
      <td><strong>${escapeHtml(row.date)}</strong></td>
      <td class="numeric">${escapeHtml(money(row.siteConsumption))}</td>
      <td class="numeric">${escapeHtml(money(row.supplierConsumption))}</td>
      <td class="numeric">${escapeHtml(money(row.lotteryReward))}</td>
      <td class="numeric ${row.profit < 0 ? 'negative-value' : ''}">${escapeHtml(money(row.profit))}</td>
      <td class="numeric">${formatPercent(row.margin)}</td>
      <td class="numeric">${row.siteRequests == null ? 'N/A' : formatInteger(row.siteRequests)}</td>
      <td title="${escapeHtml(row.computedAt ? formatDateTime(row.computedAt, report.timezone) : '')}"><span class="badge ${row.complete ? 'success' : 'warning'}">${row.complete && row.mode ? (row.mode === 'live' ? '今日实时' : '已归档') : labels[row.status] || '待核验'}</span>${row.archiveStatus ? `<small class="muted">${row.archiveStatus === 'retrying' ? '等待重试' : '等待统计 / 重算'}</small>` : ''}</td>
      <td>${row.providers?.length ? `<details class="cost-daily-suppliers"><summary title="查看供应商消费明细">${formatInteger(row.providers.length)} 家${icon('chevron-down')}</summary><ul>${row.providers.map((provider) => `
        <li><strong>${escapeHtml(provider.name)}</strong><span>${escapeHtml(money(provider.cost))}</span>${provider.lastSyncedAt ? `<small>账号汇总 · ${escapeHtml(formatDateTime(provider.lastSyncedAt, report.timezone))}</small>` : ''}${!provider.complete ? `<small>${escapeHtml((provider.reasons || []).join('；') || '上游汇总未核验')}</small>` : ''}</li>
      `).join('')}</ul></details>` : '<span class="muted">暂无可核验数据</span>'}</td>
    </tr>
  `).join('') : emptyRow(9, '所选范围暂无每日收入数据');
  $('cost-daily-profit-summary').innerHTML = items.length ? `
    <tr><th>合计</th><td class="numeric">${escapeHtml(money(summary.siteConsumption))}</td><td class="numeric">${escapeHtml(money(summary.supplierConsumption))}</td><td class="numeric">${escapeHtml(money(summary.lotteryReward))}</td><td class="numeric ${summary.profit < 0 ? 'negative-value' : ''}">${escapeHtml(money(summary.profit))}</td><td class="numeric">${formatPercent(summary.margin)}</td><td colspan="3" class="muted">${summary.completeDays === summary.days ? '全部日期已核验' : '包含待核验日期'}</td></tr>
  ` : '';
}

function renderCostProfitTrend(report) {
  const periods = report.periods || [...(report.items || [])].reverse().map(row => ({ ...row, label: row.date.slice(5) }));
  chart('cost-analysis-chart', {
    legend: { top: 2, right: 10, data: ['主站消费', '供应商消费', '抽奖所得', '真实收入'] },
    xAxis: { type: 'category', data: periods.map(period => period.label), axisLabel: { hideOverlap: true } },
    yAxis: { type: 'value', splitLine: { lineStyle: { color: '#edf0eb' } } },
    series: [
      lineSeries('主站消费', periods.map(period => period.siteConsumption), '#176b4d'),
      { name: '供应商消费', type: 'bar', data: periods.map(period => period.supplierConsumption), itemStyle: { color: '#b05a3c' }, barMaxWidth: 28 },
      { name: '抽奖所得', type: 'bar', data: periods.map(period => period.lotteryReward), itemStyle: { color: '#8a5a9b' }, barMaxWidth: 20 },
      lineSeries('真实收入', periods.map(period => period.profit), '#2d5ea8')
    ]
  });
}

function pollCostDailyProfit(report, query, requestId, attempt = 0) {
  clearTimeout(state.costProfitTimer);
  if (!report.archive?.pendingDays || !report.archive.ready || attempt >= 120) return;
  state.costProfitTimer = setTimeout(async () => {
    if (requestId !== state.costReportRequestId || state.currentView !== 'costs' || state.costAutomaticIncome.active || !state.user) return;
    try {
      const next = await api(`/api/cost-analysis/daily-profit?${new URLSearchParams({ ...query, poll: '1' })}`);
      if (requestId !== state.costReportRequestId || state.currentView !== 'costs' || !state.user) return;
      renderCostDailyProfit(next);
      renderCostProfitTrend(next);
      refreshIcons();
      pollCostDailyProfit(next, query, requestId, attempt + 1);
    } catch {
      if (requestId === state.costReportRequestId) pollCostDailyProfit(report, query, requestId, attempt + 1);
    }
  }, 5000);
}

async function loadCostAnalysis({ refresh = false } = {}) {
  if (window.CostAccountingUi && accountingUi) return accountingUi.load({ refresh });
  const requestId = ++state.costReportRequestId;
  clearTimeout(state.costProfitTimer);
  setPageMeta('正在汇总自动收入、手工收入与支出');
  const query = costAnalysisQuery();
  const search = new URLSearchParams(query);
  const dailySearch = new URLSearchParams(search);
  if (refresh) dailySearch.set('refresh', '1');
  const results = await Promise.all([
    api(`/api/cost-analysis?${search}&include_consumption=0`),
    api(`/api/cost-analysis/incomes?${search}`),
    api(`/api/cost-analysis/expenses?${search}`),
    api('/api/cost-analysis/providers'),
    api(`/api/cost-analysis/daily-profit?${dailySearch}`)
  ]).catch((error) => {
    if (requestId !== state.costReportRequestId) return null;
    throw error;
  });
  if (!results || requestId !== state.costReportRequestId) return;
  const [report, incomes, expenses, providers, dailyProfit] = results;

  const averageAutomaticIncome = report.summary.averageTransaction == null
    ? 'N/A'
    : formatMoney(report.summary.averageTransaction, report.currency);
  const balanceApplies = report.summary.userBalance != null;
  const actualProfit = report.summary.actualProfit;
  $('cost-analysis-metrics').innerHTML = [
    automaticIncomeMetricCard(formatMoney(report.summary.automaticRevenue, report.currency), `${formatInteger(report.summary.transactions)} 笔兑换 · 平均 ${averageAutomaticIncome}`),
    metricCard('手工收入', formatMoney(report.summary.manualRevenue, report.currency), `${formatInteger(report.summary.incomeCount)} 笔`, 'amber'),
    metricCard('总收入', formatMoney(report.summary.revenue, report.currency), '自动收入 + 手工收入', 'blue'),
    metricCard('支出', formatMoney(report.summary.expense, report.currency), `${formatInteger(report.summary.expenseCount)} 笔`, 'red'),
    metricCard('利润', formatMoney(report.summary.profit, report.currency), report.summary.profit >= 0 ? '总收入 - 支出' : '当前为亏损', report.summary.profit >= 0 ? 'blue' : 'red'),
    metricCard('利润率', formatPercent(report.summary.margin), '利润 / 总收入', 'amber'),
    metricCard('用户总余额', balanceApplies ? formatMoney(report.summary.userBalance, report.currency) : 'N/A', balanceApplies ? `${formatInteger(report.summary.balanceUsers)} 位现有用户 · 不含 ID 1` : '仅适用于 CNY', 'amber'),
    metricCard('实际利润', actualProfit == null ? 'N/A' : formatMoney(actualProfit, report.currency), actualProfit == null ? '仅适用于 CNY' : `利润 - 用户余额 · 利润率 ${formatPercent(report.summary.actualMargin)}`, actualProfit != null && actualProfit < 0 ? 'red' : 'blue')
  ].join('');
  $('cost-analysis-zone').textContent = `${report.timezone} · ${report.range.start} 至 ${report.range.end} · ${report.currency}`;
  state.costCaveats = report.caveats || [];
  state.costNotices = report.notices || [];
  renderCostAnalysisNotices(providers);

  renderCostProfitTrend(dailyProfit);

  const incomeBreakdown = report.incomeBreakdown || [];
  $('cost-income-breakdown').innerHTML = incomeBreakdown.length ? incomeBreakdown.map((row) => `
    <tr><td><strong>${escapeHtml(row.name)}</strong></td><td class="numeric">${formatInteger(row.count)}</td><td class="numeric">${escapeHtml(formatMoney(row.amount, report.currency))}</td><td class="numeric">${formatPercent(row.percentage)}</td></tr>
  `).join('') : emptyRow(4, '所选范围暂无手工收入');
  $('cost-breakdown').innerHTML = report.breakdown.length ? report.breakdown.map((row) => `
    <tr><td><strong>${escapeHtml(row.name)}</strong></td><td>${escapeHtml(costKindLabel(row.kind))}</td><td class="numeric">${formatInteger(row.count)}</td><td class="numeric">${escapeHtml(formatMoney(row.amount, report.currency))}</td><td class="numeric">${formatPercent(row.percentage)}</td></tr>
  `).join('') : emptyRow(5, '所选范围暂无成本');
  renderCostDailyProfit(dailyProfit);
  pollCostDailyProfit(dailyProfit, query, requestId);
  renderCostProviders(providers);
  renderCostIncomes(incomes.items || [], report.currency, incomes.customItems || []);
  renderCostExpenses(expenses.items || [], report.currency, expenses.customItems || []);
  state.costMainPageMeta = `更新于 ${formatDateTime(new Date())} · ${report.periods.length} 个统计周期`;
  setPageMeta(state.costMainPageMeta);
  refreshIcons();
}

function openCostIncomeEditor(entry = null) {
  closeCostExpenseEditor();
  const form = $('cost-income-form');
  form.reset();
  form.elements.id.value = entry?.id || '';
  form.elements.name.value = entry?.name || '';
  form.elements.date.value = entry?.date || todayString();
  form.elements.amount.value = entry?.amount ?? '';
  form.elements.currency.value = window.CostAnalysisUi.entryEditorCurrency(entry);
  form.elements.note.value = entry?.note || '';
  $('cost-income-editor-title').textContent = entry ? '编辑收入' : '新增收入';
  $('cost-income-error').hidden = true;
  $('cost-income-editor').hidden = false;
  refreshIcons();
  form.elements.name.focus();
  $('cost-income-editor').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function closeCostIncomeEditor() {
  $('cost-income-editor').hidden = true;
  $('cost-income-form').reset();
  $('cost-income-error').hidden = true;
}

function updateCostExpenseFields() {
  const kind = $('cost-expense-form').elements.kind.value;
  document.querySelectorAll('[data-expense-field="provider"]').forEach((node) => { node.hidden = kind !== 'provider'; });
  document.querySelectorAll('[data-expense-field="custom"]').forEach((node) => { node.hidden = kind !== 'custom'; });
  $('cost-expense-form').elements.providerId.required = kind === 'provider';
  $('cost-expense-form').elements.name.required = kind === 'custom';
}

function openCostExpenseEditor(entry = null, providerId = null) {
  closeCostIncomeEditor();
  const form = $('cost-expense-form');
  form.reset();
  form.elements.id.value = entry?.id || '';
  form.elements.kind.value = entry?.kind || (providerId || state.costProviders.length ? 'provider' : 'custom');
  form.elements.providerId.value = entry?.providerId || providerId || state.costProviders[0]?.id || '';
  form.elements.name.value = entry?.kind === 'custom' ? entry.name : '';
  form.elements.date.value = entry?.date || todayString();
  form.elements.amount.value = entry?.amount ?? '';
  form.elements.currency.value = window.CostAnalysisUi.entryEditorCurrency(entry);
  form.elements.note.value = entry?.note || '';
  $('cost-expense-editor-title').textContent = entry ? '编辑支出' : '新增支出';
  $('cost-expense-error').hidden = true;
  updateCostExpenseFields();
  $('cost-expense-editor').hidden = false;
  refreshIcons();
  form.elements[form.elements.kind.value === 'custom' ? 'name' : 'amount'].focus();
  $('cost-expense-editor').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function closeCostExpenseEditor() {
  $('cost-expense-editor').hidden = true;
  $('cost-expense-form').reset();
  $('cost-expense-error').hidden = true;
}

function costLedgerSavedMessage(label, id, focus) {
  const message = id ? `${label}记录已更新` : `${label}记录已新增`;
  const changes = [];
  if (focus.currencyChanged) changes.push(`已切换至 ${focus.currency}`);
  if (focus.dateChanged) changes.push(`已定位到 ${focus.date}`);
  return changes.length ? `${message}，${changes.join('，')}` : message;
}

async function refreshCostAnalysisAfterMutation(action) {
  try {
    await loadCostAnalysis();
  } catch (error) {
    setPageMeta(`${action}，但数据刷新失败`);
    toast(`${action}，但刷新失败：${error.message}`, 'error');
  }
}

async function saveCostIncome(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  $('cost-income-error').hidden = true;
  const id = form.elements.id.value;
  const payload = {
    name: form.elements.name.value.trim(),
    date: form.elements.date.value,
    amount: Number(form.elements.amount.value),
    currency: form.elements.currency.value.trim().toUpperCase(),
    note: form.elements.note.value.trim()
  };
  let saved = null;
  try {
    saved = await api(id ? `/api/cost-analysis/incomes/${encodeURIComponent(id)}` : '/api/cost-analysis/incomes', {
      method: id ? 'PUT' : 'POST',
      body: JSON.stringify(payload)
    });
  } catch (error) {
    $('cost-income-error').textContent = error.message;
    $('cost-income-error').hidden = false;
  } finally {
    button.disabled = false;
  }
  if (!saved) return;

  const focus = window.CostAnalysisUi.focusLedgerEntryFilter($('cost-analysis-filter').elements, saved);
  const message = costLedgerSavedMessage('收入', id, focus);
  closeCostIncomeEditor();
  toast(message);
  await refreshCostAnalysisAfterMutation(message);
}

async function saveCostExpense(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  $('cost-expense-error').hidden = true;
  const id = form.elements.id.value;
  const payload = {
    kind: form.elements.kind.value,
    providerId: form.elements.kind.value === 'provider' ? form.elements.providerId.value : null,
    name: form.elements.kind.value === 'custom' ? form.elements.name.value.trim() : '',
    date: form.elements.date.value,
    amount: Number(form.elements.amount.value),
    currency: form.elements.currency.value.trim().toUpperCase(),
    note: form.elements.note.value.trim()
  };
  let saved = null;
  try {
    saved = await api(id ? `/api/cost-analysis/expenses/${encodeURIComponent(id)}` : '/api/cost-analysis/expenses', {
      method: id ? 'PUT' : 'POST',
      body: JSON.stringify(payload)
    });
  } catch (error) {
    $('cost-expense-error').textContent = error.message;
    $('cost-expense-error').hidden = false;
  } finally {
    button.disabled = false;
  }
  if (!saved) return;

  const focus = window.CostAnalysisUi.focusLedgerEntryFilter($('cost-analysis-filter').elements, saved);
  const message = costLedgerSavedMessage('支出', id, focus);
  closeCostExpenseEditor();
  toast(message);
  await refreshCostAnalysisAfterMutation(message);
}

async function syncCostProviders() {
  const button = $('cost-provider-sync');
  button.disabled = true;
  try {
    const providers = await api('/api/cost-analysis/providers?refresh=true');
    renderCostProviders(providers);
    renderCostAnalysisNotices(providers);
    if (providers.sync?.status === 'error') throw new Error(providers.sync.error || '供应商同步失败');
    toast(`已同步 ${formatInteger(providers.items.length)} 个供应商`);
    refreshIcons();
  } catch (error) {
    toast(error.message, 'error');
  } finally {
    button.disabled = false;
  }
}

async function handleCostIncomeTableAction(event) {
  const button = event.target.closest('[data-income-action]');
  if (!button) return;
  const entry = state.costIncomes.find((item) => item.id === button.dataset.entryId);
  if (!entry) return;
  if (button.dataset.incomeAction === 'edit') {
    openCostIncomeEditor(entry);
    return;
  }
  if (button.dataset.incomeAction === 'delete' && window.confirm(`确认删除“${entry.name}”的这笔收入？`)) {
    try {
      await api(`/api/cost-analysis/incomes/${encodeURIComponent(entry.id)}`, { method: 'DELETE' });
    } catch (error) {
      toast(error.message, 'error');
      return;
    }
    toast('收入记录已删除');
    await refreshCostAnalysisAfterMutation('收入记录已删除');
  }
}

async function handleCostTableAction(event) {
  const button = event.target.closest('[data-cost-action]');
  if (!button) return;
  if (button.dataset.costAction === 'add-provider') {
    openCostExpenseEditor(null, button.dataset.providerId);
    return;
  }
  const entry = state.costExpenses.find((item) => item.id === button.dataset.entryId);
  if (!entry) return;
  if (button.dataset.costAction === 'edit') {
    openCostExpenseEditor(entry);
    return;
  }
  if (button.dataset.costAction === 'delete' && window.confirm(`确认删除“${entry.name}”的这笔支出？`)) {
    try {
      await api(`/api/cost-analysis/expenses/${encodeURIComponent(entry.id)}`, { method: 'DELETE' });
    } catch (error) {
      toast(error.message, 'error');
      return;
    }
    toast('支出记录已删除');
    await refreshCostAnalysisAfterMutation('支出记录已删除');
  }
}

async function loadStorage(refresh = false) {
  setPageMeta('数据库关系与运行期增长样本');
  const data = await api(`/api/storage${refresh ? '?refresh=true' : ''}`);
  $('storage-metrics').innerHTML = [
    metricCard('数据库总大小', formatBytes(data.database.database_bytes), data.database.database, 'green'),
    metricCard('清理候选关系', formatBytes(data.totals.candidateBytes), '非等同可释放空间', 'amber'),
    metricCard('非清理候选关系', formatBytes(data.totals.protectedBytes), '未知对象也默认保护', 'blue'),
    metricCard('估算日增长', data.growth.available ? formatBytes(data.growth.databaseBytesPerDay) : 'N/A', data.growth.available ? `${data.growth.sampleCount} 个进程内样本` : data.growth.reason, 'red')
  ].join('');
  const notices = [alertHtml('info', data.physicalReleaseNote), alertHtml('warning', data.filesystem.reason)];
  if (data.maintenance.longTransactions?.oldestSeconds > 300) notices.push(alertHtml('warning', `存在超过 5 分钟的事务，最老 ${formatDuration(data.maintenance.longTransactions.oldestSeconds * 1000)}。`));
  for (const slot of data.maintenance.replicationSlots || []) {
    if (slot.retainedWalBytes > 1024 ** 3) notices.push(alertHtml('warning', `复制槽 ${slot.slotName} 保留 WAL ${formatBytes(slot.retainedWalBytes)}。`));
  }
  $('storage-notices').innerHTML = notices.join('');
  $('storage-relations').innerHTML = data.relations.length ? data.relations.map((row) => {
    const properties = [row.cleanupCandidate ? badge('partial').replace('部分完成', '清理候选') : '', row.protected ? '<span class="badge success">受保护</span>' : '', row.parent_table ? `<span class="badge neutral">分区: ${escapeHtml(row.parent_table)}</span>` : ''].filter(Boolean).join(' ');
    return `<tr><td><strong>${escapeHtml(row.table_name)}</strong><br><span class="muted">${escapeHtml(row.schema_name)}</span></td><td>${properties || '<span class="muted">业务表</span>'}</td><td class="numeric">${formatBytes(row.total_bytes)}</td><td class="numeric">${formatBytes(row.heap_bytes)}</td><td class="numeric">${formatBytes(row.index_bytes)}</td><td class="numeric">${formatInteger(row.estimated_live_rows)}</td><td class="numeric">${formatInteger(row.estimated_dead_rows)}</td><td>${formatDateTime(row.last_autovacuum)}</td></tr>`;
  }).join('') : emptyRow(8);
  setPageMeta(`测量于 ${formatDateTime(data.generatedAt)} · 文件系统余量不可从远程数据库推断`);
  refreshIcons();
}

async function loadRetention() {
  setPageMeta('自动调度与手动预览、备份、复核、分批执行');
  const [policy, automation, runs] = await Promise.all([
    api('/api/retention/policy'),
    api('/api/retention/automation'),
    api('/api/retention/runs')
  ]);
  state.policy = policy;
  const status = [];
  status.push(alertHtml(policy.cleanupEnabled ? 'success' : 'warning', policy.cleanupEnabled
    ? '清理执行已启用；所有安全闸门仍会逐项复核。'
    : '当前为只读模式。设置 OPERATIONS_CENTER_ENABLE_CLEANUP=true 并配置独立维护连接后才能执行。'));
  status.push(alertHtml('info', policy.nativeConfiguration.note));
  $('retention-status').innerHTML = status.join('');
  renderAutomaticCleanup(automation, policy);
  $('policy-list').innerHTML = policy.policies.map((item) => `
    <label class="policy-row">
      <input type="checkbox" name="cleanup-target" value="${escapeHtml(item.id)}" checked>
      <span><strong>${escapeHtml(item.label)}</strong><small>${item.tables.map(escapeHtml).join(', ')}</small></span>
      <span class="badge ${item.critical ? 'warning' : 'neutral'}">${formatInteger(item.retentionDays)} 天</span>
      <span class="policy-effect">${escapeHtml(item.effect)}</span>
    </label>
  `).join('');
  renderRuns(runs.items);
  refreshIcons();
}

function renderAutomaticCleanup(automation, policy) {
  const policyById = new Map(policy.policies.map((item) => [item.id, item.label]));
  const displayStatus = !automation.enabled ? 'disabled' : automation.running ? 'running' : automation.ready ? 'ready' : 'blocked';
  $('automatic-cleanup-badge').outerHTML = badge(displayStatus).replace('<span ', '<span id="automatic-cleanup-badge" ');
  const phaseLabels = { idle: '等待计划', preview: '生成预览', backup: '等待备份', execute: '提交清理', cleanup: '分批清理中' };
  const last = automation.lastAttempt;
  const lastStatus = last?.cleanup?.status || last?.status;
  const lastMessage = last?.cleanup?.error?.message || last?.error?.message || last?.reason ||
    (last?.cleanup ? `已删除 ${formatInteger(last.cleanup.deletedRows)} 行` : last?.runId ? `运行 ${last.runId.slice(0, 12)}` : `符合 ${formatInteger(last?.eligibleRows)} 行`);
  const lastDetail = last
    ? `${badge(lastStatus)} <strong>${formatDateTime(last.cleanup?.finishedAt || last.finishedAt || last.startedAt)}</strong><small>${escapeHtml(lastMessage)}</small>`
    : '<strong>尚无自动运行</strong><small>首次执行将在下一个计划时间触发</small>';
  $('automatic-cleanup-summary').innerHTML = `
    <div class="schedule-field"><span>当前状态</span><strong>${escapeHtml(automation.running ? phaseLabels[automation.phase] || automation.phase : automation.ready ? '等待计划' : automation.enabled ? '配置未就绪' : '未启用')}</strong></div>
    <div class="schedule-field"><span>每日时间</span><strong>${escapeHtml(automation.schedule.time)} · ${escapeHtml(automation.schedule.timezone)}</strong></div>
    <div class="schedule-field"><span>下次执行</span><strong>${automation.schedule.nextRunAt ? formatDateTime(automation.schedule.nextRunAt) : 'N/A'}</strong></div>
    <div class="schedule-field"><span>备份等待上限</span><strong>${formatInteger(automation.backupWaitMinutes)} 分钟</strong></div>
    <div class="schedule-field wide"><span>自动目标</span><strong>${automation.targets.map((id) => escapeHtml(policyById.get(id) || id)).join('、')}</strong></div>
    <div class="schedule-field wide"><span>最近尝试</span>${lastDetail}</div>
  `;
}

function renderPreview(preview) {
  state.preview = preview;
  $('preview-panel').hidden = false;
  $('preview-meta').textContent = `预览 ${preview.id.slice(0, 8)} · ${formatDateTime(preview.expiresAt)} 过期`;
  const alerts = [];
  if (preview.blockers.length) preview.blockers.forEach((message) => alerts.push(alertHtml('error', message)));
  else alerts.push(alertHtml('success', '当前预览通过数据侧检查；执行时仍会重新复核。'));
  alerts.push(alertHtml(preview.backup.satisfied ? 'success' : 'warning', preview.backup.satisfied
    ? `最近成功备份：${formatDateTime(preview.backup.latest?.finishedAt)}`
    : preview.backupRequirement));
  if (preview.usageCoverage) alerts.push(alertHtml(preview.usageCoverage.passed ? 'success' : 'error', preview.usageCoverage.passed
    ? `用量原始数据与日汇总核对通过，聚合水位延迟 ${formatDuration(preview.usageCoverage.watermark?.lagSeconds * 1000)}。`
    : `用量聚合核对失败：${preview.usageCoverage.reason}`));
  $('preview-alerts').innerHTML = alerts.join('');
  $('preview-targets').innerHTML = preview.targets.map((target) => `
    <tr><td><strong>${escapeHtml(target.label)}</strong><br><span class="muted">${target.tables.map((table) => escapeHtml(table.table)).join(', ')}</span></td><td>${formatDateTime(target.cutoff)}</td><td class="numeric">${formatInteger(target.eligibleRows)}</td><td class="numeric">${formatBytes(target.estimatedLogicalBytes)}</td><td>${escapeHtml(target.effect)}</td></tr>
  `).join('');
  $('confirmation-phrase').placeholder = preview.confirmationPhrase;
  $('confirmation-phrase').value = '';
  $('confirm-impact').checked = false;
  $('confirm-downstream').checked = false;
  $('execute-button').disabled = !preview.executable || !state.policy?.cleanupEnabled;
  refreshIcons();
  $('preview-panel').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function renderRuns(runs) {
  $('cleanup-runs').innerHTML = runs.length ? runs.map((run) => `
    <div class="run-row">
      <div><strong class="run-id">${escapeHtml(run.id.slice(0, 12))}</strong><div class="muted">${formatDateTime(run.startedAt || run.createdAt)}</div></div>
      <div>${badge(run.status)}</div>
      <div><span class="muted">删除行数</span><br><strong>${formatInteger(run.deletedRows)}</strong></div>
      <div><span class="muted">执行人</span><br><strong>${escapeHtml(run.actor)}</strong></div>
      <div class="run-actions">
        ${['queued', 'running'].includes(run.status) ? `<button class="icon-button cancel-run-button" data-run-id="${escapeHtml(run.id)}" title="停止后续清理批次" aria-label="停止后续清理批次">${icon('circle-stop')}</button>` : ''}
        <button class="icon-button report-button" data-run-id="${escapeHtml(run.id)}" title="下载运行报告" aria-label="下载运行报告">${icon('download')}</button>
      </div>
    </div>
  `).join('') : '<div class="compact-row"><div class="grow"><strong>尚无清理运行</strong><span>生成预览不会删除数据</span></div></div>';
  document.querySelectorAll('.cancel-run-button').forEach((button) => button.addEventListener('click', () => cancelRun(button.dataset.runId)));
  document.querySelectorAll('.report-button').forEach((button) => button.addEventListener('click', () => downloadRun(button.dataset.runId)));
  refreshIcons();
  const active = runs.some((run) => ['queued', 'running'].includes(run.status));
  if (active && !state.runPoller) {
    state.runPoller = setInterval(async () => {
      try {
        const latest = await api('/api/retention/runs');
        renderRuns(latest.items);
        if (!latest.items.some((run) => ['queued', 'running'].includes(run.status))) {
          clearInterval(state.runPoller);
          state.runPoller = null;
          toast('清理运行已结束');
        }
      } catch {}
    }, 3000);
  }
}

async function cancelRun(id) {
  const button = document.querySelector(`.cancel-run-button[data-run-id="${CSS.escape(id)}"]`);
  if (button) button.disabled = true;
  try {
    await api(`/api/retention/runs/${encodeURIComponent(id)}/cancel`, { method: 'POST', body: '{}' });
    toast('已请求停止，当前事务完成后不再启动新批次');
    const runs = await api('/api/retention/runs');
    renderRuns(runs.items);
  } catch (error) {
    toast(error.message, 'error');
    if (button) button.disabled = false;
  }
}

async function downloadRun(id) {
  try {
    const headers = state.sessionToken ? { authorization: `Session ${state.sessionToken}` } : {};
    const response = await fetch(`/api/retention/runs/${encodeURIComponent(id)}/report`, {
      headers,
      credentials: 'same-origin'
    });
    if (!response.ok) throw new Error('报告下载失败');
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `sub2api-cleanup-report-${id}.json`;
    link.click();
    URL.revokeObjectURL(url);
  } catch (error) {
    toast(error.message, 'error');
  }
}

async function createPreview() {
  const targets = [...document.querySelectorAll('input[name="cleanup-target"]:checked')].map((node) => node.value);
  if (!targets.length) return toast('至少选择一个清理目标', 'error');
  $('preview-button').disabled = true;
  try {
    const preview = await api('/api/retention/previews', { method: 'POST', body: JSON.stringify({ targets }) });
    renderPreview(preview);
  } catch (error) {
    toast(error.message, 'error');
  } finally {
    $('preview-button').disabled = false;
  }
}

async function triggerBackup() {
  $('backup-button').disabled = true;
  try {
    await api('/api/retention/backups', { method: 'POST', body: '{}' });
    toast('Sub2API 原生备份已启动，完成后才能执行清理');
  } catch (error) {
    toast(`${error.message}。可在 Sub2API 原生备份页完成备份。`, 'error');
  } finally {
    $('backup-button').disabled = false;
  }
}

async function executeCleanup() {
  if (!state.preview) return;
  $('execute-button').disabled = true;
  try {
    const run = await api('/api/retention/runs', {
      method: 'POST',
      body: JSON.stringify({
        previewId: state.preview.id,
        confirmationPhrase: $('confirmation-phrase').value,
        acknowledgeImpact: $('confirm-impact').checked,
        acknowledgeDownstream: $('confirm-downstream').checked
      })
    });
    toast(`清理任务 ${run.id.slice(0, 8)} 已进入执行队列`);
    state.preview = null;
    $('preview-panel').hidden = true;
    const runs = await api('/api/retention/runs');
    renderRuns(runs.items);
  } catch (error) {
    toast(error.message, 'error');
    $('execute-button').disabled = false;
  }
}

async function loadMaintenance() {
  setPageMeta('版本、数据库结构与执行能力');
  const data = await api('/api/capabilities');
  const existing = Object.values(data.schema.tables).filter((table) => table.exists).length;
  const total = Object.keys(data.schema.tables).length;
  $('maintenance-metrics').innerHTML = [
    metricCard('Schema 兼容', data.schema.compatible ? '通过' : '失败', data.schema.missingRequired.join(', ') || '必要表完整', data.schema.compatible ? 'green' : 'red'),
    metricCard('识别对象', `${existing} / ${total}`, '按白名单探测', 'blue'),
    metricCard('Sub2API 版本', data.version?.version || data.version?.current_version || 'N/A', data.versionError?.message || '', 'amber'),
    metricCard('清理执行', data.cleanupEnabled && data.maintenanceConnectionConfigured ? '可用' : '只读', data.configuredTimezone, data.cleanupEnabled ? 'green' : 'amber')
  ].join('');
  $('schema-checked-at').textContent = formatDateTime(data.schema.checkedAt);
  $('schema-capabilities').innerHTML = Object.entries(data.schema.tables).map(([name, table]) => `
    <tr><td>${escapeHtml(name)}</td><td>${table.exists ? badge('available') : badge('missing')}</td><td>${table.partitioned ? '是' : '否'}</td><td class="numeric">${formatInteger(table.columns.length)}</td></tr>
  `).join('');
  setConnection(data.schema.compatible, data.schema.compatible ? '数据源正常' : 'Schema 不兼容');
  refreshIcons();
}

function settingField(label, value, note = '') {
  return `<div class="schedule-field"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong>${note ? `<small>${escapeHtml(note)}</small>` : ''}</div>`;
}

function renderSettingsStatus(data) {
  state.settings = data;
  const read = data.database.read;
  const maintenance = data.database.maintenance;
  $('settings-metrics').innerHTML = [
    metricCard('统计数据库', read.configured ? '已连接' : '待配置', read.connection?.user || '无读取角色', read.configured ? 'green' : 'red'),
    metricCard('清理数据库', maintenance.configured ? '已隔离' : '未配置', maintenance.connection?.user || '无维护角色', maintenance.configured ? 'green' : 'amber'),
    metricCard('登录模式', data.authentication.mode === 'sub2api' ? 'Sub2API SSO' : '独立登录', data.authentication.persistentAdminCredentialsConfigured ? '含持久 API 凭据' : '交互会话', 'blue'),
    metricCard('自动清理', data.cleanup.automatic.enabled ? '已启用' : '未启用', data.cleanup.automatic.enabled ? `${data.cleanup.automatic.time} / ${data.cleanup.automatic.targets.length} 项` : '默认关闭', data.cleanup.automatic.enabled ? 'amber' : '')
  ].join('');
  const alerts = [];
  if (data.setupRequired) {
    alerts.push(alertHtml('warning', '尚未配置统计数据库。完成下方数据库访问初始化后，运营统计与存储诊断会立即可用。'));
  }
  if (read.configured && !maintenance.configured) {
    alerts.push(alertHtml('info', '当前只具备读取能力；统计功能正常，任何数据删除都会被阻断。'));
  }
  if (data.cleanup.automatic.enabled && !data.authentication.persistentAdminCredentialsConfigured) {
    alerts.push(alertHtml('warning', '自动清理当前依赖浏览器 SSO Token；Token 过期或服务重启后，备份阶段会安全失败且不会删除数据。'));
  }
  $('settings-alerts').innerHTML = alerts.join('');
  $('database-setup-badge').className = `badge ${read.configured ? 'success' : 'warning'}`;
  $('database-setup-badge').textContent = read.configured ? '已配置' : '待初始化';
  $('database-access-summary').innerHTML = [
    settingField('读取来源', read.source === 'managed' ? '页面托管' : read.source === 'environment' ? '部署配置' : '未配置'),
    settingField('数据库', read.connection?.database || 'N/A', read.connection?.host ? `${read.connection.host}:${read.connection.port}` : ''),
    settingField('读取角色', read.connection?.user || 'N/A'),
    settingField('清理角色', maintenance.connection?.user || '未配置')
  ].join('');
  $('sub2api-api-summary').textContent = data.authentication.sub2apiBaseUrlConfigured
    ? `管理 API 已配置${data.authentication.sub2apiPublicUrl ? ` / ${data.authentication.sub2apiPublicUrl}` : ''}`
    : '部署尚未配置 Sub2API 管理 API 地址';
  $('sub2api-credential-badge').className = `badge ${data.authentication.persistentAdminCredentialsConfigured ? 'success' : 'neutral'}`;
  $('sub2api-credential-badge').textContent = data.authentication.persistentAdminCredentialsConfigured ? '持久认证' : '仅会话';
  const credentialForm = $('sub2api-credential-form');
  credentialForm.elements.mode.value = data.authentication.persistentCredentialType || 'session';
  credentialForm.querySelector('button[type="submit"]').disabled = !data.authentication.sub2apiBaseUrlConfigured;
  updateCredentialFields();

  const databaseForm = $('database-provision-form');
  $('database-test-button').disabled = !data.databaseSetupEnabled;
  $('database-provision-button').disabled = !data.databaseSetupEnabled;
  if (read.connection) {
    databaseForm.elements.host.value = read.connection.host || databaseForm.elements.host.value;
    databaseForm.elements.port.value = read.connection.port || databaseForm.elements.port.value;
    databaseForm.elements.database.value = read.connection.database || databaseForm.elements.database.value;
  }
  const cleanupForm = $('cleanup-settings-form');
  cleanupForm.elements.enabled.checked = data.cleanup.enabled;
  cleanupForm.elements.enabled.disabled = !data.cleanup.maintenanceConnectionConfigured && !data.cleanup.enabled;
  cleanupForm.elements.automaticEnabled.checked = data.cleanup.automatic.enabled;
  cleanupForm.elements.automaticTime.value = data.cleanup.automatic.time;
  cleanupForm.elements.backupWaitMinutes.max = Math.max(1, data.cleanup.previewTtlMinutes - 2);
  cleanupForm.elements.backupWaitMinutes.value = data.cleanup.automatic.backupWaitMinutes;
  for (const [name, value] of Object.entries(data.cleanup.retention)) {
    if (cleanupForm.elements[name]) cleanupForm.elements[name].value = value;
  }
  const selected = new Set(data.cleanup.automatic.targets);
  cleanupForm.querySelectorAll('input[name="automaticTargets"]').forEach((input) => {
    input.checked = selected.has(input.value);
  });
  updateCleanupControlState();
  refreshIcons();
}

async function loadSettings() {
  setPageMeta('连接、权限、安全闸门与运行配置');
  const data = await api('/api/settings');
  renderSettingsStatus(data);
  await loadNotificationChannels();
  setConnection(!data.setupRequired, data.setupRequired ? '等待数据库配置' : '配置正常');
  if (!$('settings-checks').children.length) {
    $('settings-checks').innerHTML = emptyRow(3, '尚未运行依赖检查');
  }
}

const notificationChannelLabels = { webhook: 'Webhook', telegram: 'Telegram', gotify: 'Gotify', bark: 'Bark', email: 'Email', wecom: '企业微信', serverchan: 'Server酱', dingtalk: '钉钉', feishu: '飞书' };
const channelEditor = typeof NotificationChannelUi !== 'undefined' && $('notification-channel-form') ? NotificationChannelUi.create($('notification-channel-form'), refreshIcons) : null;
function showNotificationChannelError(message = '') {
  const node = $('notification-channel-error'); node.textContent = message; node.hidden = !message;
}
function renderNotificationChannels(items = []) {
  const root = $('notification-channel-list');
  if (!items.length) { root.innerHTML = '<p class="empty-state">尚未配置消息提醒渠道</p>'; return; }
  root.innerHTML = items.map(channel => `<div class="notification-channel-row"><div><strong>${escapeHtml(channel.name)}</strong><small>${escapeHtml(notificationChannelLabels[channel.type] || channel.type)} · ${channel.enabled ? '已启用' : '已停用'}${channel.type === 'bark' ? ' · ' + escapeHtml(NotificationChannelUi.summary(channel)) : ''}${(channel.credentialFields || []).length ? ` · ${(channel.credentialFields || []).map(field => `${escapeHtml(field.name)}=${escapeHtml(field.masked)}`).join('、')}` : ''}</small></div><div class="notification-channel-actions"><button type="button" class="icon-button" data-notification-action="edit" data-channel-id="${escapeHtml(channel.id)}" title="编辑渠道" aria-label="编辑渠道">${icon('pencil')}</button><button type="button" class="icon-button" data-notification-action="test" data-channel-id="${escapeHtml(channel.id)}" title="发送测试" aria-label="发送测试">${icon('send')}</button><button type="button" class="icon-button" data-notification-action="delete" data-channel-id="${escapeHtml(channel.id)}" title="删除渠道" aria-label="删除渠道">${icon('trash-2')}</button></div></div>`).join('');
  refreshIcons();
}
async function loadNotificationChannels() {
  try { const data = await api('/api/settings/notification-channels'); state.notificationChannels = data.items || []; showNotificationChannelError(); renderNotificationChannels(state.notificationChannels); }
  catch (error) { state.notificationChannels = []; showNotificationChannelError(error.message); renderNotificationChannels([]); }
}
function openNotificationChannelEditor(channel = null) {
  const form = $('notification-channel-form'); form.reset();
  form.elements.id.value = channel?.id || ''; form.elements.name.value = channel?.name || ''; form.elements.type.value = channel?.type || 'webhook';
  form.elements.enabled.checked = channel ? channel.enabled !== false : true;
  form.elements.config.value = JSON.stringify(channel?.config || {}, null, 2);
  form.elements.credentials.value = '';
  channelEditor.open(channel);
  $('notification-channel-title').textContent = channel ? '编辑消息渠道' : '新增消息渠道';
  showSettingsFormError('notification-channel-form-error');
  $('notification-channel-dialog').showModal(); refreshIcons();
}
async function saveNotificationChannel(event) {
  event.preventDefault(); const form = event.currentTarget, button = form.querySelector('[type="submit"]'); button.disabled = true; showSettingsFormError('notification-channel-form-error');
  try {
    const payload = channelEditor.payload();
    const id = form.elements.id.value; await api(`/api/settings/notification-channels${id ? `/${encodeURIComponent(id)}` : ''}`, { method: id ? 'PUT' : 'POST', body: JSON.stringify(payload) });
    $('notification-channel-dialog').close(); toast('消息渠道已保存'); await loadNotificationChannels();
  } catch (error) { showSettingsFormError('notification-channel-form-error', error.message); }
  finally { button.disabled = false; }
}
async function handleNotificationChannelAction(event) {
  const button = event.target.closest('[data-notification-action]'); if (!button) return;
  const channel = (state.notificationChannels || []).find(item => item.id === button.dataset.channelId); if (!channel) return;
  try {
    if (button.dataset.notificationAction === 'edit') return openNotificationChannelEditor(channel);
    if (button.dataset.notificationAction === 'test') { button.disabled = true; await api(`/api/settings/notification-channels/${encodeURIComponent(channel.id)}/test`, { method: 'POST', body: '{}' }); toast('测试通知已发送'); }
    if (button.dataset.notificationAction === 'delete' && window.confirm(`确认删除“${channel.name}”？`)) { await api(`/api/settings/notification-channels/${encodeURIComponent(channel.id)}`, { method: 'DELETE' }); toast('消息渠道已删除'); }
    await loadNotificationChannels();
  } catch (error) { toast(error.message, 'error'); } finally { button.disabled = false; }
}

function databaseSetupPayload() {
  const form = $('database-provision-form');
  return {
    host: form.elements.host.value.trim(),
    port: Number(form.elements.port.value),
    database: form.elements.database.value.trim(),
    username: form.elements.username.value.trim(),
    password: form.elements.password.value,
    sslMode: form.elements.sslMode.value,
    readRole: form.elements.readRole.value.trim(),
    createMaintenance: form.elements.createMaintenance.checked,
    maintenanceRole: form.elements.maintenanceRole.value.trim(),
    grantMonitoring: form.elements.grantMonitoring.checked,
    hardenPublicSchema: form.elements.hardenPublicSchema.checked
  };
}

function showSettingsFormError(id, message = '') {
  const node = $(id);
  node.textContent = message;
  node.hidden = !message;
}

async function testDatabaseAdministrator() {
  const button = $('database-test-button');
  button.disabled = true;
  showSettingsFormError('database-setup-error');
  try {
    const result = await api('/api/settings/database/test', {
      method: 'POST',
      body: JSON.stringify(databaseSetupPayload())
    });
    const status = result.canCreateRoles && result.canGrantCurrentTables && result.publicSchemaAvailable;
    toast(status ? `连接成功：${result.database} / ${result.user}` : '连接成功，但该账号缺少创建角色或授权能力', status ? '' : 'error');
  } catch (error) {
    showSettingsFormError('database-setup-error', error.message);
  } finally {
    button.disabled = false;
  }
}

async function provisionDatabase(event) {
  event.preventDefault();
  const button = $('database-provision-button');
  button.disabled = true;
  showSettingsFormError('database-setup-error');
  try {
    const result = await api('/api/settings/database/provision', {
      method: 'POST',
      body: JSON.stringify(databaseSetupPayload())
    });
    $('database-provision-form').elements.password.value = '';
    toast(result.schemaCompatible ? '受限数据库账号已创建并启用' : '账号已创建，但 Schema 兼容检查未通过', result.schemaCompatible ? '' : 'error');
    await loadSettings();
    await runSettingsChecks();
  } catch (error) {
    showSettingsFormError('database-setup-error', error.message);
  } finally {
    button.disabled = false;
  }
}

async function runSettingsChecks() {
  const button = $('settings-check-button');
  button.disabled = true;
  try {
    const data = await api('/api/settings/checks', { method: 'POST', body: '{}' });
    $('settings-checked-at').textContent = formatDateTime(data.generatedAt);
    $('settings-checks').innerHTML = data.checks.map((check) => `
      <tr><td>${escapeHtml(check.label)}</td><td>${badge(check.status)}</td><td>${escapeHtml(check.detail)}</td></tr>
    `).join('') || emptyRow(3);
    refreshIcons();
  } catch (error) {
    toast(error.message, 'error');
  } finally {
    button.disabled = false;
  }
}

async function saveCleanupSettings(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  showSettingsFormError('cleanup-settings-error');
  const numberField = (name) => Number(form.elements[name].value);
  try {
    await api('/api/settings/cleanup', {
      method: 'PUT',
      body: JSON.stringify({
        enabled: form.elements.enabled.checked,
        automaticEnabled: form.elements.automaticEnabled.checked,
        automaticTime: form.elements.automaticTime.value,
        automaticTargets: [...form.querySelectorAll('input[name="automaticTargets"]:checked')].map((input) => input.value),
        backupWaitMinutes: numberField('backupWaitMinutes'),
        retention: {
          usageLogsDays: numberField('usageLogsDays'),
          usageHourlyDays: numberField('usageHourlyDays'),
          usageDailyDays: numberField('usageDailyDays'),
          systemLogDays: numberField('systemLogDays'),
          errorLogDays: numberField('errorLogDays'),
          opsMetricDays: numberField('opsMetricDays')
        }
      })
    });
    toast('清理与保留设置已保存');
    await loadSettings();
  } catch (error) {
    showSettingsFormError('cleanup-settings-error', error.message);
  } finally {
    button.disabled = false;
  }
}

function updateCredentialFields() {
  const form = $('sub2api-credential-form');
  const mode = form.elements.mode.value;
  form.querySelectorAll('[data-credential-field]').forEach((label) => {
    const visible = label.dataset.credentialField === mode;
    label.hidden = !visible;
    const input = label.querySelector('input');
    if (input) input.required = visible;
  });
}

function updateCleanupControlState() {
  const form = $('cleanup-settings-form');
  const executionEnabled = form.elements.enabled.checked;
  form.elements.automaticEnabled.disabled = !executionEnabled;
  if (!executionEnabled) form.elements.automaticEnabled.checked = false;
}

async function saveSub2ApiCredentials(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  showSettingsFormError('sub2api-credential-error');
  const mode = form.elements.mode.value;
  const payload = mode === 'token'
    ? { mode, token: form.elements.token.value }
    : mode === 'account'
      ? { mode, email: form.elements.email.value.trim(), password: form.elements.password.value }
      : { mode: 'session' };
  try {
    await api('/api/settings/sub2api-credentials', {
      method: 'PUT',
      body: JSON.stringify(payload)
    });
    form.elements.token.value = '';
    form.elements.password.value = '';
    toast(mode === 'session' ? '已改为仅使用当前 SSO 会话' : 'Sub2API 管理凭据已验证并加密保存');
    await loadSettings();
  } catch (error) {
    showSettingsFormError('sub2api-credential-error', error.message);
  } finally {
    button.disabled = false;
  }
}

async function navigateAfterAuthentication(initialView) {
  try {
    const settings = await api('/api/settings');
    const view = settings.setupRequired ? 'settings' : (titles[initialView] ? initialView : 'overview');
    navigate(view);
  } catch {
    navigate(titles[initialView] ? initialView : 'overview');
  }
}

let viewLoadSequence = 0;
async function loadCurrentView(options = {}) {
  const requestedSequence = ++viewLoadSequence;
  const requestedView = state.currentView;
  const loaders = {
    overview: loadOverview,
    usage: loadUsage,
    latency: () => latencyUi.load(options),
    errors: () => requestErrorsUi.load(options),
    'group-monitor': () => groupMonitorUi.load(options),
    'pool-guard': () => poolGuardUi.load(options),
    users: loadUsers,
    profiles: () => profilesUi.load(options),
    messages: () => messagesUi.load(),
    domains: () => domainAccessUi.load(options),
    conversations: () => conversationLogsUi.load(options),
    billing: () => billingUi.load(),
    finance: loadFinance,
    costs: state.costAutomaticIncome.active
      ? (state.costAutomaticIncome.selectedUserKey ? loadAutomaticIncomeRecords : loadAutomaticIncomeUsers)
      : () => loadCostAnalysis(options),
    storage: () => loadStorage(options.refresh),
    retention: loadRetention,
    maintenance: loadMaintenance,
    settings: loadSettings
  };
  try {
    await loaders[requestedView]();
    if (requestedSequence !== viewLoadSequence || requestedView !== state.currentView || !state.user) return;
    if (!['maintenance', 'settings', 'group-monitor', 'pool-guard'].includes(state.currentView)) setConnection(true, '数据源正常');
  } catch (error) {
    if (error.name === 'AbortError' || requestedSequence !== viewLoadSequence || requestedView !== state.currentView || !state.user) return;
    setConnection(false, '数据源异常');
    setPageMeta(error.message);
    toast(error.message, 'error');
  } finally {
    revealActiveTab();
  }
}

function navigate(view) {
  if (state.currentView === 'pool-guard' && !poolGuardUi.leave()) return;
  if (window.CostAccountingUi && accountingUi) accountingUi.leave();
  ++state.costReportRequestId;
  clearTimeout(state.costProfitTimer);
  if (!titles[view]) return;
  if (state.currentView === 'profiles') profilesUi.leave();
  if (state.currentView === 'messages') messagesUi.leave();
  if (state.currentView === 'latency') latencyUi.leave();
  if (state.currentView === 'errors') requestErrorsUi.leave();
  if (state.currentView === 'group-monitor') groupMonitorUi.leave();
  if (state.currentView === 'domains') domainAccessUi.leave();
  if (state.currentView === 'conversations') conversationLogsUi.leave();
  if (state.currentView === 'billing') billingUi.leave();
  if (state.costAutomaticIncome.active) closeAutomaticIncomeDrilldown({ restoreHeader: false });
  state.currentView = view;
  window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  document.querySelectorAll('.view').forEach((node) => node.classList.toggle('active', node.id === `view-${view}`));
  document.querySelectorAll('.module-tab').forEach((node) => {
    const active = node.dataset.view === view;
    node.classList.toggle('active', active);
    node.setAttribute('aria-selected', String(active));
    node.tabIndex = active ? 0 : -1;
  });
  revealActiveTab();
  $('page-title').textContent = titles[view];
  history.replaceState(null, '', `#${view}`);
  return loadCurrentView();
}

async function initialize() {
  setDefaultDates('usage-filter', 30);
  setDefaultDates('users-filter', 30);
  setDefaultDates('finance-filter', 30);
  setCurrentMonthDefaults('cost-analysis-filter');
  const hash = new URLSearchParams(location.hash.replace(/^#/, ''));
  const redirectedSession = hash.get('oc_session');
  const initialView = redirectedSession ? 'overview' : location.hash.slice(1);
  if (redirectedSession) {
    state.sessionToken = redirectedSession;
    browserSession.setItem('operations-center.session', redirectedSession);
    history.replaceState(null, '', `${location.pathname}${location.search}`);
  }

  const query = new URLSearchParams(location.search);
  const ssoError = query.get('sso_error');
  const upstreamToken = query.get('token') || query.get('access_token');
  if (upstreamToken || ssoError) {
    query.delete('token');
    query.delete('access_token');
    query.delete('sso_error');
    const cleanQuery = query.toString();
    history.replaceState(null, '', `${location.pathname}${cleanQuery ? `?${cleanQuery}` : ''}`);
  }
  try {
    state.authConfig = await api('/api/auth/config');
    if (state.authConfig.ssoEnabled) {
      $('login-hint').textContent = '请从已登录的 Sub2API 管理员自定义菜单进入';
      if (state.authConfig.sub2apiUrl) {
        $('sub2api-login-link').href = state.authConfig.sub2apiUrl;
        $('sub2api-login-link').hidden = false;
      }
    }
    if (ssoError) {
      state.sessionToken = '';
      browserSession.removeItem('operations-center.session');
      showLogin(ssoErrorMessage(ssoError));
      return;
    }
    if (upstreamToken) {
      const session = await api('/api/auth/sso', {
        method: 'POST',
        headers: { authorization: `Bearer ${upstreamToken}` },
        body: '{}'
      });
      showApp(session);
      await navigateAfterAuthentication(initialView);
      return;
    }
    const session = await api('/api/auth/me');
    showApp(session);
    await navigateAfterAuthentication(initialView);
  } catch (error) {
    showLogin(ssoError
      ? ssoErrorMessage(ssoError)
      : upstreamToken ? ssoErrorMessage(error.code) : '');
  }
}

$('login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('login-error').hidden = true;
  const button = event.currentTarget.querySelector('button');
  button.disabled = true;
  try {
    const session = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: $('login-username').value, password: $('login-password').value })
    });
    showApp(session);
    await navigateAfterAuthentication(location.hash.slice(1));
  } catch (error) {
    $('login-error').textContent = error.message;
    $('login-error').hidden = false;
  } finally {
    button.disabled = false;
  }
});

$('logout-button').addEventListener('click', async () => {
  try { await api('/api/auth/logout', { method: 'POST', body: '{}' }); } catch {}
  state.sessionToken = '';
  browserSession.removeItem('operations-center.session');
  showLogin();
});
document.querySelectorAll('.module-tab').forEach((button) => button.addEventListener('click', () => navigate(button.dataset.view)));
$('refresh-button').addEventListener('click', () => loadCurrentView({ refresh: true }));
$('usage-filter').addEventListener('submit', (event) => { event.preventDefault(); loadUsage().catch((error) => toast(error.message, 'error')); });
$('users-filter').addEventListener('submit', (event) => { event.preventDefault(); loadUsers().catch((error) => toast(error.message, 'error')); });
$('finance-filter').addEventListener('submit', (event) => { event.preventDefault(); loadFinance().catch((error) => toast(error.message, 'error')); });
$('cost-analysis-filter').addEventListener('submit', (event) => { event.preventDefault(); loadCostAnalysis().catch((error) => toast(error.message, 'error')); });
$('cost-range-preset').addEventListener('change', (event) => {
  if (event.target.value === 'custom') return;
  const zone = accountingUi?.state.report?.timezone || 'Asia/Shanghai';
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(new Date());
  const form = $('cost-analysis-filter');
  const first = `${today.slice(0, 7)}-01`;
  form.elements.end.value = event.target.value === 'previous' ? addDays(first, -1) : today;
  form.elements.start.value = event.target.value === 'year' ? `${today.slice(0, 4)}-01-01` : `${form.elements.end.value.slice(0, 7)}-01`;
  loadCostAnalysis().catch(error => toast(error.message, 'error'));
});
$('cost-analysis-filter').addEventListener('change', event => {
  if (['start', 'end'].includes(event.target.name)) $('cost-range-preset').value = 'custom';
});
$('cost-analysis-metrics').addEventListener('click', (event) => {
  if (!event.target.closest('[data-cost-auto-income-open]')) return;
  openAutomaticIncomeDrilldown().catch((error) => toast(error.message, 'error'));
});
$('cost-auto-income-close').addEventListener('click', () => closeAutomaticIncomeDrilldown());
$('cost-auto-user-search').addEventListener('submit', (event) => {
  event.preventDefault();
  const drilldown = state.costAutomaticIncome;
  drilldown.userSearch = event.currentTarget.elements.search.value.trim();
  drilldown.userPage = 1;
  loadAutomaticIncomeUsers().catch((error) => toast(error.message, 'error'));
});
$('cost-auto-user-search-reset').addEventListener('click', () => {
  const drilldown = state.costAutomaticIncome;
  $('cost-auto-user-search').elements.search.value = '';
  drilldown.userSearch = '';
  drilldown.userPage = 1;
  loadAutomaticIncomeUsers().catch((error) => toast(error.message, 'error'));
});
$('cost-auto-user-search').elements.pageSize.addEventListener('change', (event) => {
  const drilldown = state.costAutomaticIncome;
  drilldown.userPageSize = Number(event.currentTarget.value);
  drilldown.userPage = 1;
  loadAutomaticIncomeUsers().catch((error) => toast(error.message, 'error'));
});
$('cost-auto-users-previous').addEventListener('click', () => {
  const drilldown = state.costAutomaticIncome;
  if (drilldown.userPage <= 1) return;
  drilldown.userPage -= 1;
  loadAutomaticIncomeUsers().catch((error) => toast(error.message, 'error'));
});
$('cost-auto-users-next').addEventListener('click', () => {
  const drilldown = state.costAutomaticIncome;
  if (!drilldown.userPagination?.hasNext) return;
  drilldown.userPage += 1;
  loadAutomaticIncomeUsers().catch((error) => toast(error.message, 'error'));
});
$('cost-auto-users').addEventListener('click', (event) => {
  const button = event.target.closest('[data-cost-auto-user-detail]');
  if (!button) return;
  openAutomaticIncomeRecords(button.dataset.userKey).catch((error) => toast(error.message, 'error'));
});
$('cost-auto-records-back').addEventListener('click', showAutomaticIncomeUsers);
$('cost-auto-records-previous').addEventListener('click', () => {
  const drilldown = state.costAutomaticIncome;
  if (drilldown.recordPage <= 1) return;
  drilldown.recordPage -= 1;
  loadAutomaticIncomeRecords().catch((error) => toast(error.message, 'error'));
});
$('cost-auto-records-next').addEventListener('click', () => {
  const drilldown = state.costAutomaticIncome;
  if (!drilldown.recordPagination?.hasNext) return;
  drilldown.recordPage += 1;
  loadAutomaticIncomeRecords().catch((error) => toast(error.message, 'error'));
});
$('cost-income-add').addEventListener('click', () => openCostIncomeEditor());
$('cost-income-form').addEventListener('submit', saveCostIncome);
$('cost-income-cancel').addEventListener('click', closeCostIncomeEditor);
$('cost-income-cancel-icon').addEventListener('click', closeCostIncomeEditor);
$('cost-expense-add').addEventListener('click', () => openCostExpenseEditor());
$('cost-expense-form').addEventListener('submit', saveCostExpense);
$('cost-expense-form').elements.kind.addEventListener('change', updateCostExpenseFields);
$('cost-expense-cancel').addEventListener('click', closeCostExpenseEditor);
$('cost-expense-cancel-icon').addEventListener('click', closeCostExpenseEditor);
$('cost-provider-sync').addEventListener('click', syncCostProviders);
$('cost-providers').addEventListener('click', handleCostTableAction);
$('cost-incomes').addEventListener('click', handleCostIncomeTableAction);
$('cost-expenses').addEventListener('click', handleCostTableAction);
$('storage-refresh').addEventListener('click', () => loadStorage(true).catch((error) => toast(error.message, 'error')));
$('preview-button').addEventListener('click', createPreview);
$('backup-button').addEventListener('click', triggerBackup);
$('execute-button').addEventListener('click', executeCleanup);
$('settings-check-button').addEventListener('click', runSettingsChecks);
$('database-test-button').addEventListener('click', testDatabaseAdministrator);
$('database-provision-form').addEventListener('submit', provisionDatabase);
$('cleanup-settings-form').addEventListener('submit', saveCleanupSettings);
$('sub2api-credential-form').addEventListener('submit', saveSub2ApiCredentials);
$('notification-channel-add').addEventListener('click', () => openNotificationChannelEditor());
$('notification-channel-close').addEventListener('click', () => $('notification-channel-dialog').close());
$('notification-channel-cancel').addEventListener('click', () => $('notification-channel-dialog').close());
$('notification-channel-form').addEventListener('submit', saveNotificationChannel);
$('notification-channel-list').addEventListener('click', handleNotificationChannelAction);
$('sub2api-credential-form').elements.mode.addEventListener('change', updateCredentialFields);
$('cleanup-settings-form').elements.enabled.addEventListener('change', updateCleanupControlState);
$('database-provision-form').elements.createMaintenance.addEventListener('change', (event) => {
  $('database-provision-form').elements.maintenanceRole.disabled = !event.currentTarget.checked;
});
window.addEventListener('resize', () => {
  state.charts.forEach((instance) => instance.resize());
  revealActiveTab();
});
window.addEventListener('hashchange', () => {
  const view = location.hash.slice(1);
  if (titles[view] && view !== state.currentView) navigate(view);
});
document.addEventListener('keydown', (event) => {
  const tab = event.target.closest?.('.module-tab[role="tab"]');
  if (!tab || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  const tabs = [...document.querySelectorAll('.module-tab[role="tab"]')].filter((item) => !item.disabled);
  const currentIndex = tabs.indexOf(tab);
  if (currentIndex < 0) return;
  event.preventDefault();
  const offset = event.key === 'ArrowRight' ? 1 : -1;
  let nextIndex = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : currentIndex + offset;
  nextIndex = (nextIndex + tabs.length) % tabs.length;
  tabs[nextIndex].focus();
  tabs[nextIndex].click();
});

const profilesUi = window.UserProfilesUi.create({
  api, escapeHtml, icon, refreshIcons, toast, setPageMeta, setConnection,
  isActive: () => state.currentView === 'profiles' && Boolean(state.user)
});

const messagesUi = window.UserMessagesUi.create({
  api, escapeHtml, icon, refreshIcons, toast, setPageMeta,
  isActive: () => state.currentView === 'messages' && Boolean(state.user)
});

const latencyUi = window.LatencyUi.create({
  api, escapeHtml, icon, refreshIcons, toast, setPageMeta,
  isActive: () => state.currentView === 'latency' && Boolean(state.user)
});

const requestErrorsUi = window.RequestErrorsUi.create({
  api, escapeHtml, icon, refreshIcons, toast, setPageMeta,
  isActive: () => state.currentView === 'errors' && Boolean(state.user)
});

const poolGuardUi = window.PoolGuardUi.create({
  api, escapeHtml, icon, refreshIcons, toast, setPageMeta, setConnection,
  isActive: () => state.currentView === 'pool-guard' && Boolean(state.user),
  openChannels: async () => {
    await navigate('settings');
    if (state.currentView === 'settings') $('notification-channel-panel').scrollIntoView({ block:'start' });
  }
});
$('notification-back-pool').addEventListener('click', () => navigate('pool-guard'));
const groupMonitorUi = window.GroupMonitorUi.create({
  api, escapeHtml, icon, refreshIcons, toast, setPageMeta, setConnection,
  isActive: () => state.currentView === 'group-monitor' && Boolean(state.user)
});

const domainAccessUi = window.DomainAccessUi.create({
  api, escapeHtml, icon, refreshIcons, toast, setPageMeta,
  isActive: () => state.currentView === 'domains' && Boolean(state.user),
  openMessages: () => navigate('messages')
});

const conversationLogsUi = window.ConversationLogsUi.create({
  api, escapeHtml, icon, refreshIcons, toast, setPageMeta,
  isActive: () => state.currentView === 'conversations' && Boolean(state.user)
});

const billingUi = window.BillingRecoveryUi.create({
  api, escapeHtml, icon, refreshIcons, toast, setPageMeta,
  isActive: () => state.currentView === 'billing' && Boolean(state.user)
});

const accountingUi = window.CostAccountingUi?.create({
  api, escapeHtml, icon, refreshIcons, toast, setPageMeta, chart, formatMoney, formatPercent, formatDateTime,
  query: costAnalysisQuery, isActive: () => state.currentView === 'costs' && Boolean(state.user) && !state.costAutomaticIncome.active,
  focusDate: date => {
    const form = $('cost-analysis-filter');
    if (date < form.elements.start.value || date > form.elements.end.value) {
      form.elements.start.value = date; form.elements.end.value = date; $('cost-range-preset').value = 'custom';
    }
  },
  resizeCharts: () => { for (const item of state.charts.values()) item.resize(); },
  openCredits: openAutomaticIncomeDrilldown,
  openFinance: () => {
    const query = costAnalysisQuery();
    $('finance-filter').elements.start.value = query.start;
    $('finance-filter').elements.end.value = query.end;
    navigate('finance');
  }
});

initialize();
