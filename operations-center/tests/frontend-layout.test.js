'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
const script = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
const styles = fs.readFileSync(path.join(__dirname, '..', 'public', 'styles.css'), 'utf8');

test('primary modules use an accessible top tab bar', () => {
  assert.match(html, /<header class="module-header">/);
  assert.match(html, /<nav id="main-nav" class="module-tabs"[^>]*role="tablist">/);
  assert.equal((html.match(/class="module-tab(?: active)?"/g) || []).length, 18);
  assert.match(html, /data-view="domains"[^>]*role="tab"/);
  assert.match(html, /data-view="group-monitor"[^>]*role="tab"/);
  assert.match(html, /data-view="pool-guard"[^>]*role="tab"/);
  assert.match(html, /id="view-pool-guard"/);
  assert.match(script, /poolGuardUi\.load\(options\)/);
  assert.doesNotMatch(html, /class="sidebar"|id="mobile-menu"/);
});

test('pool maintenance keeps the operations shell and uses the demo interaction layout inside the tab', () => {
  const poolUi = fs.readFileSync(path.join(__dirname, '..', 'public', 'pool-guard-ui.js'), 'utf8');
  const poolStyles = fs.readFileSync(path.join(__dirname, '..', 'public', 'pool-guard.css'), 'utf8');
  assert.match(html, /data-view="pool-guard"[^>]*role="tab"/);
  assert.match(poolUi, /class="page-head"/);
  assert.match(poolUi, /class="platform-strip"/);
  assert.match(poolUi, /class="group-option/);
  assert.match(poolUi, /const hasOAuth = group =>/);
  assert.match(poolUi, /const oauthOnlyTab = \(\) => \['quota', 'policy', 'quality', 'simulate'\]/);
  assert.match(poolUi, /groupCards\('group', s\.group, '维护分组', false, true\)/);
  assert.match(poolUi, /pg-demo-sidebar/);
  assert.match(poolUi, /pg-demo-main/);
  assert.match(poolUi, /账号（完整名称）/);
  assert.match(poolUi, /5h 剩余/);
  assert.match(poolUi, /7d 剩余/);
  assert.match(poolUi, /鹈鹕检测/);
  assert.match(poolUi, /指纹检测/);
  assert.match(poolUi, /成本 \/ 用户扣费 \/ 利润 \/ 利润率/);
  assert.match(poolUi, /accountColumnMenu/);
  assert.match(poolUi, /data-pg="account-hide-column"/);
  assert.match(poolUi, /data-account-column-toggle/);
  assert.match(poolUi, /selectedScopes/);
  assert.match(poolUi, /selectionDirty/);
  assert.match(poolUi, /hasPendingChanges/);
  assert.match(poolUi, /selectedOAuthMembers/);
  assert.match(poolUi, /memberInEverySelectedGroup/);
  assert.match(poolUi, /const memberInSelectedGroup = member => selectedGroupIds\(\)\.some/);
  assert.match(poolUi, /groupValueForSave/);
  const qualityStart = poolUi.indexOf('function qualityForm()');
  const globalStart = poolUi.indexOf('function globalForm()');
  const qualityUi = poolUi.slice(qualityStart, globalStart);
  assert.match(qualityUi, /const editable=memberInSelectedGroup\(m\)/);
  assert.doesNotMatch(qualityUi, /memberInEverySelectedGroup\(m\)/);
  assert.match(poolUi, /function validateForm\(\)/);
  assert.match(poolUi, /invalid\?\.focus\(\)/);
  assert.match(poolUi, /已取消全站与单组日请求预算限制/);
  assert.match(poolUi, /已取消每分钟变更上限、24 小时变更上限/);
  assert.doesNotMatch(poolUi, /field\('probe\.dailyBudget'/);
  assert.doesNotMatch(poolUi, /field\('maxChanges'/);
  assert.doesNotMatch(poolUi, /field\('maxDailyChanges'/);
  assert.doesNotMatch(poolUi, /field\('probeBudget'/);
  assert.match(poolUi, /new AbortController\(\)/);
  assert.match(poolUi, /eventInScope/);
  assert.match(poolStyles, /\.pg-demo-account-table/);
  assert.match(poolStyles, /@media \(max-width: 540px\)/);
});

test('cost analysis exposes reporting plus editable income and expense ledgers', () => {
  assert.match(html, /data-view="costs"/);
  assert.match(html, /id="cost-analysis-filter"/);
  assert.match(html, /<option value="day" selected>按日<\/option>/);
  assert.match(script, /setCurrentMonthDefaults\('cost-analysis-filter'\)/);
  assert.match(script, /form\.elements\.start\.value = `\$\{today\.slice\(0, 7\)\}-01`/);
  assert.match(script, /form\.elements\.granularity\.value = 'day'/);
  assert.match(html, /id="cost-income-add"/);
  assert.match(html, /id="cost-income-form"/);
  assert.match(html, /id="cost-income-breakdown"/);
  assert.match(html, /id="cost-incomes"/);
  assert.match(html, /id="cost-expense-form"/);
  assert.match(html, /<details id="cost-analysis-caveats" class="cost-caveats" hidden>/);
  assert.match(html, /<summary class="cost-caveats-summary">/);
  assert.match(html, /id="cost-analysis-operational-notices"/);
  assert.match(script, /caveats\.hidden = state\.costCaveats\.length === 0/);
  assert.match(styles, /\.cost-caveats:not\(\[open\]\) \.cost-caveats-list \{ display: none; \}/);
  assert.match(html, /id="cost-provider-sync"/);
  assert.match(html, /id="cost-daily-profits"/);
  assert.match(html, /id="cost-daily-profit-summary"/);
  assert.doesNotMatch(html, /id="cost-periods"|<h2>周期明细<\/h2>/);
  assert.match(html, /<script src="\/cost-analysis-ui\.js\?v=[^"]+" defer><\/script>[\s\S]*<script src="\/app\.js\?v=[^"]+" defer><\/script>/);
  assert.match(script, /api\(`\/api\/cost-analysis\?\$\{search\}&include_consumption=0`\)/);
  assert.match(html, /<h2>真实收入趋势<\/h2>/);
  assert.doesNotMatch(html, /余额消费与实际利润趋势/);
  assert.match(script, /api\(`\/api\/cost-analysis\/incomes\?\$\{search\}`\)/);
  assert.match(script, /api\('\/api\/cost-analysis\/providers\?refresh=true'\)/);
  assert.match(script, /\/api\/cost-analysis\/incomes/);
  assert.match(script, /method: id \? 'PUT' : 'POST'/);
  assert.match(script, /method: 'DELETE'/);
  assert.match(script, /CostAnalysisUi\.entryEditorCurrency\(entry\)/);
  assert.match(script, /CostAnalysisUi\.focusLedgerEntryFilter/);
  assert.match(script, /report\.summary\.automaticRevenue/);
  assert.match(script, /report\.summary\.manualRevenue/);
  assert.match(script, /report\.summary\.userBalance/);
  assert.match(script, /report\.summary\.actualProfit/);
  assert.match(script, /report\.summary\.actualMargin/);
  assert.match(script, /overview\.usage\.spend_month_complete/);
  assert.match(script, /actual_cost · 不含 ID 1/);
  assert.match(script, /metricCard\('用户总余额'/);
  assert.match(script, /metricCard\('实际利润'/);
  assert.match(html, /<th class="numeric">入账额度总额<\/th>/);
  assert.match(html, /<th class="numeric">主站消费<\/th>/);
  assert.match(html, /<th class="numeric">供应商消费<\/th>/);
  assert.match(html, /id="cost-auto-income-page"/);
  assert.match(html, /id="cost-auto-user-search"/);
  assert.match(html, /id="cost-auto-users"/);
  assert.match(html, /id="cost-auto-records"/);
  assert.match(script, /data-cost-auto-income-open/);
  assert.match(script, /\/api\/cost-analysis\/accounting\/credits/);
  assert.match(script, /\/api\/cost-analysis\/automatic-income/);
  assert.match(script, /data-cost-auto-user-detail/);
  assert.match(script, /refreshCostAnalysisAfterMutation/);
  assert.doesNotMatch(script, /updateCostProviderCurrency/);
});

test('system settings exposes guarded database setup and cleanup configuration', () => {
  assert.match(html, /data-view="settings"/);
  assert.match(html, /id="database-provision-form"/);
  assert.match(html, /id="database-test-button"/);
  assert.match(html, /id="cleanup-settings-form"/);
  assert.match(html, /id="sub2api-credential-form"/);
  assert.match(script, /api\('\/api\/settings\/database\/provision'/);
  assert.match(script, /api\('\/api\/settings\/sub2api-credentials'/);
  assert.match(script, /settings\.setupRequired \? 'settings'/);
});

test('supplier settings live in cost analysis and daily provider details', () => {
  const accountingUi = fs.readFileSync(path.join(__dirname, '..', 'public', 'cost-accounting-ui.js'), 'utf8');
  assert.match(html, /<h2>消息提醒渠道<\/h2>/);
  assert.match(html, /id="notification-channel-list"/);
  assert.match(html, /id="notification-channel-form"/);
  assert.match(html, /name="barkScheduleTimezone"/);
  assert.match(html, /data-bark-add-period/);
  assert.match(script, /loadNotificationChannels\(\)/);
  assert.match(script, /\/api\/settings\/notification-channels/);
  assert.doesNotMatch(html, /supplier-group-ui\.js/);
  assert.match(accountingUi, /data-supplier-settings/);
  assert.match(accountingUi, /供应商简称会参与主站账号名称匹配/);
  assert.match(accountingUi, /上游超出主站消费时提醒（全部供应商）/);
  assert.match(accountingUi, /收益率低于阈值时发送提醒（全部供应商）/);
  assert.match(accountingUi, /marginAlertChannels/);
  assert.match(accountingUi, /\/api\/cost-analysis\/supplier-groups\/settings/);
  assert.match(accountingUi, /supplier-group-low-margin/);
  assert.match(accountingUi, /共享 Key/);
  assert.match(accountingUi, /let content = ''/);
  assert.doesNotMatch(accountingUi, /SupplierGroupUi\?\.create/);
  assert.doesNotMatch(accountingUi, /data-tab="groups"/);
});

test('navigation keeps tab selection state and keyboard controls in sync', () => {
  assert.match(script, /setAttribute\('aria-selected', String\(active\)\)/);
  assert.match(script, /\['ArrowLeft', 'ArrowRight', 'Home', 'End'\]/);
  assert.match(script, /function revealActiveTab\(\)[\s\S]*nav\.scrollLeft/);
  assert.doesNotMatch(script, /\.nav-item|mobile-menu|menu-open/);
});

test('retention view separates automatic status from guarded manual cleanup', () => {
  assert.match(html, /id="automatic-cleanup-summary"/);
  assert.match(html, /<h2>自动清理<\/h2>/);
  assert.match(html, /<h2>手动清理<\/h2>/);
  assert.match(script, /api\('\/api\/retention\/automation'\)/);
});

test('embedded access exchanges the Sub2API token for a local session', () => {
  assert.match(script, /query\.get\('token'\).*query\.get\('access_token'\)/);
  assert.match(script, /api\('\/api\/auth\/sso'/);
  assert.match(script, /query\.delete\('token'\)[\s\S]*history\.replaceState/);
  assert.match(script, /authorization: `Session \$\{state\.sessionToken\}`/);
  assert.match(script, /browserSession\.setItem\('operations-center\.session'/);
  assert.match(html, /id="sub2api-login-link"[^>]*target="_top"/);
  assert.match(script, /payload\?\.error\?\.code === 'AUTH_REQUIRED'/);
  assert.match(script, /AUTH_UPSTREAM_UNAVAILABLE: '运营中心无法连接 Sub2API/);
});
