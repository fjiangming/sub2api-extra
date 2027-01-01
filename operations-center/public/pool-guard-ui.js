'use strict';

window.PoolGuardUi = (() => {
  const tabs = {
    overview: ['总览','activity'], accounts: ['OAuth 账号','gauge'], quota: ['额度提醒','bell-ring'],
    policy: ['调度策略','sliders-horizontal'], quality: ['质量巡检','scan-line'],
    simulate: ['模拟回放','history'], audit: ['消息审计','list-checks']
  };
  const categories = { quota:'额度与重置', revoked:'401 撤销', wallet:'供应商与到期', service:'分组故障与恢复',
    quality:'质量异常', action:'调度与接管', source:'采集中断' };
  const modes = { advice:'仅建议', review:'人工审核', auto:'自动执行' };
  const actionNames = { enable:'启用冷备', tune:'调优', restore:'回收冷备', revert:'撤回调优', disable:'关闭调度' };
  const receipts = { sent:'已送达', skipped:'未发送', pending:'待投递', failed:'投递失败', uncertain:'送达未知', sending:'投递中' };
  const clock = new Intl.DateTimeFormat('zh-CN', { timeZone:'Asia/Shanghai', month:'2-digit', day:'2-digit',
    hour:'2-digit', minute:'2-digit', second:'2-digit', hourCycle:'h23' });
  const date = at => at ? clock.format(at) : '未知';
  const checked = on => on ? ' checked' : '';
  const disabled = off => off ? ' disabled' : '';
  const pct = n => n == null ? '未知' : n + '%';
  const read = (value, key) => key.split('.').reduce((node, field) => node?.[field], value);
  const write = (value, key, next) => {
    const parts = key.split('.'), field = parts.pop();
    parts.reduce((node, name) => node[name], value)[field] = next;
  };

  function create({ api, icon, escapeHtml: esc, refreshIcons, toast, setPageMeta, setConnection, isActive, openChannels }) {
    const root = document.getElementById('pg-root');
    const initial = () => ({ tab:'overview', filter:'all', group:'', selectedGroups:[], selectedAccounts:[], scope:'', selectedScopes:[], platform:'all', accountFilter:'all', search:'', topic:'', scenario:'current',
      requests:100, failure:30, results:null, draft:null, dirty:false, selectionDirty:false, busy:false, tick:0, page:0, accountHiddenColumns:[],
      listPage:{ accounts:0, quota:0, policy:0, quality:0 },
      listSize:{ accounts:50, quota:50, policy:50, quality:50 },
      listSort:{ accounts:{ key:'name', dir:'asc' }, quota:{ key:'name', dir:'asc' },
        policy:{ key:'name', dir:'asc' }, quality:{ key:'name', dir:'asc' } } });
    let s = initial(), data = null, timer = 0, sequence = 0, requestController = null, accounts = new Map(), groups = new Map();
    const hasPendingChanges = () => s.dirty || s.selectionDirty;
    const active = () => groups.get(s.group);
    const selectedGroupIds = () => [...new Set((s.selectedGroups.length ? s.selectedGroups : s.group ? [s.group] : [])
      .filter(id => groups.has(id)))];
    const selectedReports = () => {
      const selected = selectedGroupIds();
      const ids = [s.group, ...selected.filter(id => id !== s.group)].filter(id => selected.includes(id));
      return ids.map(id => groups.get(id)).filter(Boolean);
    };
    const selectedOAuthMembers = () => {
      const members = new Map();
      for (const report of selectedReports()) for (const member of report.members || []) {
        const account = accounts.get(member.id);
        if (!account?.oauth) continue;
        const current = members.get(member.id);
        if (!current) members.set(member.id, { ...member, groupIds:[report.id], groupNames:[report.name], sourceGroupId:report.id });
        else {
          current.groupIds = [...new Set([...current.groupIds, report.id])];
          if (!current.groupNames.includes(report.name)) current.groupNames.push(report.name);
        }
      }
      return [...members.values()];
    };
    const memberInEverySelectedGroup = member => selectedGroupIds().every(id => member.groupIds?.includes(id));
    // The account table is a union across selected groups. Per-group save filtering
    // keeps an account scoped to the groups it actually belongs to.
    const memberInSelectedGroup = member => selectedGroupIds().some(id => member.groupIds?.includes(id));
    const memberGroups = member => member.groupNames?.join('、') || '当前分组';
    const selectedScopeIds = () => {
      const ids = s.selectedScopes.length ? s.selectedScopes : s.scope ? [s.scope] : [];
      return [...new Set(ids.filter(id => groups.has(id)))];
    };
    const hasOAuth = group => Boolean(group?.members?.some(member =>
      member.oauth || accounts.get(member.id)?.oauth));
    const oauthGroups = () => data.reports.filter(hasOAuth);
    const oauthOnlyTab = () => ['quota', 'policy', 'quality', 'simulate'].includes(s.tab);
    const visibleGroups = () => (oauthOnlyTab() ? oauthGroups() : data.reports)
      .filter(r => s.platform === 'all' || r.platform === s.platform);
    const scopeSet = () => {
      const ids = selectedScopeIds();
      return ids.length ? new Set(ids) : null;
    };
    const inScope = (account, selected = scopeSet()) => {
      return !selected || account.groupIds?.some(id => selected.has(id));
    };
    const eventInScope = (event, selected = scopeSet()) => {
      return !selected || selected.has(event.groupId) || event.affected?.some(id => selected.has(id));
    };
    const policy = id => data.groups[id] || data.defaults;
    const config = () => s.tab === 'global' ? data.global : policy(s.group);
    const draft = () => s.draft || config();
    const guard = () => ({ scope:data.scope, revision:data.revision });
    const badge = (value, tone = '') => `<span class="pg-tag ${tone}">${esc(value)}</span>`;
    const note = (value, tone = '') => `<div class="pg-note ${tone}">${esc(value)}</div>`;
    const empty = message => `<div class="pg-empty">${esc(message)}</div>`;
    const heading = (title, extra = '') => `<div class="pg-head"><h3>${esc(title)}</h3>${extra}</div>`;
    const platformName = value => ({ openai:'OpenAI', claude:'Claude', gemini:'Gemini', grok:'Grok' }[value] || value || '未知平台');
    const demoHead = (title, description, actions = '') => `<div class="page-head"><div><h1>${esc(title)}</h1><p>${esc(description)}</p></div><div class="page-actions">${actions}</div></div>${demoPlatforms()}`;
    const demoPanel = (title, description, body, actions = '') => `<section class="panel"><div class="panel-head"><div><h2>${esc(title)}</h2>${description ? `<p>${esc(description)}</p>` : ''}</div><div class="panel-tools">${actions}</div></div>${body}</section>`;
    const btn = (action, name, glyph, style = 'secondary', attrs = '') =>
      `<button type="button" class="button compact ${style}" data-pg="${action}" ${attrs}>${glyph ? icon(glyph) : ''}<span>${esc(name)}</span></button>`;
    const tool = (action, name, glyph, attrs = '') =>
      `<button type="button" class="icon-button" title="${esc(name)}" aria-label="${esc(name)}" data-pg="${action}" ${attrs}>${icon(glyph)}</button>`;
    const jump = (tab, id, name) => `<button type="button" class="pg-link" data-pg="jump" data-tab="${tab}" data-id="${id}">${esc(name)}</button>`;
    const options = (items, value) => items.map(([id,name]) =>
      `<option value="${esc(id)}"${value === id ? ' selected' : ''}>${esc(name)}</option>`).join('');
    const select = (key, name, items, value, filter = false) =>
      `<label class="field">${esc(name)}<select ${filter ? 'data-filter' : 'data-field'}="${key}">${options(items,value)}</select></label>`;
    const field = (key, name, min, max, step = 1) => {
      const constraints = [min == null ? '' : `min="${min}"`, max == null ? '' : `max="${max}"`]
        .filter(Boolean).join(' ');
      return `<label class="field">${esc(name)}<input type="number" data-field="${key}"${constraints ? ' ' + constraints : ''} step="${step}" value="${esc(read(draft(),key) ?? '')}" required></label>`;
    };
    const check = (key, name, reflow = false, off = false) =>
      `<label class="checkline pg-check"><input type="checkbox" data-field="${key}"${checked(read(draft(),key))}${disabled(off)}${reflow ? ' data-reflow' : ''}>${esc(name)}</label>`;
    const multi = (key, id, label, off = false) =>
      `<label class="checkline pg-check"><input type="checkbox" data-list="${key}" value="${esc(id)}"${checked(read(draft(),key)?.includes(id))}${disabled(off)} aria-label="${esc(label)}">${esc(label)}</label>`;
    const table = (heads, rows, none = '暂无匹配记录', className = '') => `<div class="table-wrap ${className}"><table${className.includes('account-table') ? ' class="account-table"' : ''}><thead><tr>${heads.map(title => '<th>' + title + '</th>').join('')}</tr></thead>
      <tbody>${rows || `<tr><td colspan="${heads.length}" class="empty-row">${esc(none)}</td></tr>`}</tbody></table></div>`;
    const accountColumnDefs = [
      { key:'select', label:'选择', head:'', hideable:false },
      { key:'name', label:'账号（完整名称）', head:'账号（完整名称）', hideable:false },
      { key:'platform', label:'平台 / 分组', head:'平台 / 分组', hideable:true },
      { key:'status', label:'调度 / 状态', head:'调度 / 状态', hideable:true },
      { key:'quota5h', label:'5h 剩余', head:'5h 剩余', hideable:true },
      { key:'quota7d', label:'7d 剩余', head:'7d 剩余', hideable:true },
      { key:'pelican', label:'鹈鹕检测', head:'鹈鹕检测<br><small>质量权重 40%</small>', hideable:true },
      { key:'fingerprint', label:'指纹检测', head:'指纹检测<br><small>质量权重 40%</small>', hideable:true },
      { key:'priority', label:'优先级', head:'优先级<br><small>质量高优先，其次额度与重置</small>', hideable:true },
      { key:'finance', label:'购买成本 / 用户扣费 / 利润 / 利润率', head:'购买成本 / 用户扣费 / 利润 / 利润率<br><small>全历史请求，排除管理员 #1</small>', hideable:true }
    ];
    const accountColumnVisible = key => !s.accountHiddenColumns.includes(key);
    const accountCell = (key, label, content) => `<td data-account-column="${key}"${accountColumnVisible(key) ? '' : ' hidden'} data-label="${esc(label)}">${content}</td>`;
    const accountHeader = column => {
      const attrs = `data-account-column="${column.key}"${accountColumnVisible(column.key) ? '' : ' hidden'}`;
      if (column.key === 'select') return `<th ${attrs}>${column.head}</th>`;
      const sort = `<button type="button" class="pg-sort-button" data-pg="list-sort" data-list-tab="accounts" data-sort-key="${column.key}" title="按${esc(column.label)}排序">${column.head}${listSortIcon('accounts',column.key)}</button>`;
      const hide = column.hideable ? `<button type="button" class="pg-account-column-head" data-pg="account-hide-column" data-column="${column.key}" title="隐藏${esc(column.label)}" aria-label="隐藏${esc(column.label)}">${icon('eye-off')}</button>` : '';
      return `<th ${attrs}><div class="pg-list-head">${sort}${hide}</div></th>`;
    };
    const accountColumnMenu = () => `<div class="pg-account-column-control">${btn('account-columns','列设置','columns-3','secondary','aria-controls="pg-account-column-menu" aria-expanded="false"')}
      <div class="pg-account-column-menu" id="pg-account-column-menu" data-account-column-menu hidden><strong>显示列</strong>
        ${accountColumnDefs.filter(column => column.hideable).map(column => `<label class="checkline"><input type="checkbox" data-account-column-toggle="${column.key}"${checked(accountColumnVisible(column.key))}>${esc(column.label)}</label>`).join('')}
        <small>点击表头的隐藏图标可快速隐藏列</small></div></div>`;
    const listPageSizes = [50, 100, 200, 500, 0];
    const listNames = { accounts:'OAuth 账号', quota:'额度提醒', policy:'调度策略', quality:'质量巡检' };
    const listSize = tab => Number(s.listSize?.[tab] ?? 50);
    const listPage = tab => Number(s.listPage?.[tab] ?? 0);
    const listPageCount = (tab, total) => {
      const size = listSize(tab);
      return size ? Math.max(1, Math.ceil(total / size)) : 1;
    };
    const listPageRows = (tab, rows) => {
      const pages = listPageCount(tab, rows.length);
      if (s.listPage[tab] >= pages) s.listPage[tab] = pages - 1;
      const size = listSize(tab), page = listPage(tab);
      return size ? rows.slice(page * size, page * size + size) : rows;
    };
    const compareListValues = (left, right) => {
      const leftMissing = left == null || left === '';
      const rightMissing = right == null || right === '';
      if (leftMissing || rightMissing) return leftMissing === rightMissing ? 0 : leftMissing ? 1 : -1;
      if (typeof left === 'number' || typeof right === 'number') {
        const a = Number(left), b = Number(right);
        if (Number.isFinite(a) && Number.isFinite(b)) return a - b;
      }
      return String(left).localeCompare(String(right), 'zh-Hans-CN', { numeric:true, sensitivity:'base' });
    };
    const listSortRows = (tab, rows, value) => {
      const sort = s.listSort?.[tab] || { key:'name', dir:'asc' };
      return rows.map((row, index) => ({ row, index })).sort((a, b) => {
        const result = compareListValues(value(a.row, sort.key), value(b.row, sort.key));
        return result ? (sort.dir === 'desc' ? -result : result) : a.index - b.index;
      }).map(item => item.row);
    };
    const listSortIcon = (tab, key) => {
      const sort = s.listSort?.[tab];
      return sort?.key === key ? icon(sort.dir === 'asc' ? 'arrow-up' : 'arrow-down') : icon('arrow-up-down');
    };
    const listHeader = (tab, column) => {
      const label = column.label || column.key;
      const sort = column.sort === false ? '' : `<button type="button" class="pg-sort-button" data-pg="list-sort" data-list-tab="${tab}" data-sort-key="${column.key}" title="按${esc(label)}排序">${column.head || esc(label)}${listSortIcon(tab,column.key)}</button>`;
      const bulk = column.bulk ? `<button type="button" class="pg-bulk-button" data-pg="list-bulk" data-list-tab="${tab}" data-list-key="${column.bulk}" title="批量设置${esc(label)}" aria-label="批量设置${esc(label)}">${icon('list-checks')}</button>` : '';
      return `<th><div class="pg-list-head">${sort}${bulk}</div></th>`;
    };
    const listCell = (label, content) => `<td data-label="${esc(label)}">${content}</td>`;
    const listPager = (tab, total) => {
      const size = listSize(tab), page = listPage(tab), pages = listPageCount(tab,total);
      const start = total && size ? page * size + 1 : total ? 1 : 0;
      const end = total && size ? Math.min(total, (page + 1) * size) : total;
      const range = size ? `显示 ${start}-${end} / 共 ${total} 条` : `单页全部 ${total} 条`;
      return `<div class="pg-pager pg-list-pager"><span>${esc(range)} · 第 ${page + 1} / ${pages} 页</span>
        <label>每页<select data-pg-list-size="${tab}" aria-label="${esc(listNames[tab])}每页条数">${listPageSizes.map(value => `<option value="${value}"${value === size ? ' selected' : ''}>${value || '全部'}</option>`).join('')}</select></label>
        <div>${tool('list-prev','上一页','chevron-left',`data-list-tab="${tab}" ${disabled(!page)}`)}${tool('list-next','下一页','chevron-right',`data-list-tab="${tab}" ${disabled(page + 1 >= pages)}`)}</div></div>`;
    };
    const listTable = (tab, columns, rows, total, none = '暂无匹配记录') =>
      `<div class="table-wrap pg-list-table"><table><thead><tr>${columns.map(column => listHeader(tab,column)).join('')}</tr></thead>
        <tbody>${rows || `<tr><td colspan="${columns.length}" class="empty-row">${esc(none)}</td></tr>`}</tbody></table></div>${listPager(tab,total)}`;
    const listBulkLabels = {
      quota:{ quotaIds:'监控范围' }, policy:{ reserveIds:'冷备启用', tuneIds:'常开调优', lockedIds:'人工锁定' },
      quality:{ 'probe.ids':'巡检授权' }
    };
    function bulkListCanApply(tab, row, key, checked) {
      const a = row.account, m = row.member, p = row.policy, current = read(p,key) || [], selected = current.includes(row.id);
      if (!a || !m) return false;
      if (tab === 'quota') return memberInEverySelectedGroup(m);
      if (tab === 'quality') {
        if (selected) return true;
        return memberInSelectedGroup(m) && a.direct && !a.shadow &&
          (!a.shared || a.type === 'oauth' && a.groupIds?.length > 1) && !m.locked;
      }
      if (tab !== 'policy' || !memberInEverySelectedGroup(m)) return false;
      if (key === 'lockedIds') return true;
      if (selected) return true;
      const off = !a.direct || a.shadow || a.shared && !(a.type === 'oauth' && a.groupIds?.length > 1);
      if (off || !checked) return false;
      if (key === 'reserveIds') return !a.schedulable && !p.tuneIds.includes(row.id);
      if (key === 'tuneIds') return a.schedulable && !p.reserveIds.includes(row.id);
      return false;
    }
    function applyBulkList(tab, key, scope, checked) {
      if (!s.draft) s.draft = structuredClone(config());
      const all = sortedListRows(tab), targets = scope === 'page' ? listPageRows(tab, all) : all;
      let current = read(s.draft,key);
      if (key === 'quotaIds' && current === null) {
        if (checked) { toast('该范围当前已经是全部 OAuth 账号'); return; }
        current = all.map(row => row.id);
      }
      const ids = targets.filter(row => bulkListCanApply(tab,row,key,checked)).map(row => row.id);
      if (!ids.length) { toast('当前范围没有可修改的账号', 'error'); return; }
      const values = new Set(current || []);
      if (checked) ids.forEach(id => values.add(id)); else ids.forEach(id => values.delete(id));
      const removeFrom = otherKey => {
        const other = read(s.draft,otherKey);
        if (Array.isArray(other)) write(s.draft,otherKey,other.filter(id => !ids.includes(id)));
      };
      if (checked && key === 'reserveIds') removeFrom('tuneIds');
      if (checked && key === 'tuneIds') removeFrom('reserveIds');
      write(s.draft,key,[...values]);
      s.dirty=true; s.results=null; render();
      toast(`已对${scope === 'page' ? '当前页' : '全部数据'}${checked ? '勾选' : '取消勾选'} ${ids.length} 个账号`);
    }
    function openBulkList(tab, key) {
      const label = listBulkLabels[tab]?.[key] || key;
      const all = sortedListRows(tab), pageRows = listPageRows(tab, all);
      const dialog = document.createElement('dialog');
      dialog.className = 'pg-bulk-dialog';
      dialog.innerHTML = `<form method="dialog"><header><div><h2>批量设置${esc(label)}</h2><p>${esc(listNames[tab])} · 只处理当前已选分组中的账号</p></div><button type="button" class="icon-button" data-bulk-cancel title="关闭" aria-label="关闭">${icon('x')}</button></header>
        <div class="pg-bulk-body"><p class="pg-bulk-note">全量数据指当前分组范围、筛选和账号类型下的全部 ${all.length} 条记录，不会修改列表之外的账号。</p>
          <fieldset><legend>生效范围</legend><label><input type="radio" name="bulk-scope" value="page" checked>当前页（${pageRows.length} 条）</label><label><input type="radio" name="bulk-scope" value="all">全部数据（${all.length} 条）</label></fieldset>
          <fieldset><legend>设置为</legend><label><input type="radio" name="bulk-value" value="on" checked>勾选</label><label><input type="radio" name="bulk-value" value="off">取消勾选</label></fieldset>
          <p class="pg-bulk-count" data-bulk-count role="status"></p></div>
          <footer><button type="button" class="button secondary" data-bulk-cancel>取消</button><button type="submit" class="button primary">${icon('check')}应用设置</button></footer></form>`;
      const count = dialog.querySelector('[data-bulk-count]');
      const updateCount = () => {
        const scope = dialog.querySelector('[name="bulk-scope"]:checked').value;
        const checked = dialog.querySelector('[name="bulk-value"]:checked').value === 'on';
        const rows = scope === 'page' ? pageRows : all;
        count.textContent = `当前选择可修改 ${rows.filter(row => bulkListCanApply(tab,row,key,checked)).length} 个账号`;
      };
      dialog.querySelectorAll('input').forEach(input => input.addEventListener('change',updateCount));
      dialog.querySelectorAll('[data-bulk-cancel]').forEach(button => button.addEventListener('click',() => dialog.close()));
      dialog.querySelector('form').addEventListener('submit',event => {
        event.preventDefault();
        applyBulkList(tab,key,dialog.querySelector('[name="bulk-scope"]:checked').value,
          dialog.querySelector('[name="bulk-value"]:checked').value === 'on');
        dialog.close();
      });
      dialog.addEventListener('click',event => { if (event.target === dialog) dialog.close(); });
      dialog.addEventListener('close',() => dialog.remove(),{ once:true });
      document.body.append(dialog); refreshIcons(); dialog.showModal(); updateCount();
    }
    const groupOptions = () => data.reports.map(r => [r.id, r.name + ' #' + r.id]);
    const platformOptions = () => [...new Set((oauthOnlyTab() ? oauthGroups() : data.reports)
      .map(r => r.platform).filter(Boolean))].sort();
    const demoPlatforms = () => `<div class="platform-strip" role="tablist" aria-label="平台筛选">
      <button type="button" class="platform-tab${s.platform==='all'?' active':''}" data-pg="platform" data-platform="all">全部平台 <span class="sub">${[...accounts.values()].filter(a=>a.oauth).length} 个 OAuth</span></button>
      ${platformOptions().map(p => `<button type="button" class="platform-tab${s.platform===p?' active':''}" data-pg="platform" data-platform="${esc(p)}"><i class="platform-dot" style="--platform:${esc(p === 'openai' ? '#147d73' : p === 'claude' ? '#b55c35' : p === 'gemini' ? '#2767a9' : '#6d5aa8')}"></i>${esc(platformName(p))}<span class="sub">${[...accounts.values()].filter(a=>a.oauth && a.platform===p).length} 个</span></button>`).join('')}</div>`;
    const groupCards = (key, value, name, all = false, oauthOnly = false) => {
      const source = oauthOnly ? oauthGroups() : data.reports;
      const list = source.filter(r => s.platform === 'all' || r.platform === s.platform);
      const listed = new Set(list.map(r => r.id));
      const selected = (key === 'group' ? selectedGroupIds() : selectedScopeIds())
        .filter(id => listed.has(id));
      const allSelected = all && !selected.length;
      const selectedLabel = allSelected ? '全部分组' : `${selected.length} 组`;
      const allCard = all ? `<label class="group-option${allSelected ? ' selected' : ''}">
          <input type="checkbox" data-group-choice="scope" value=""${allSelected ? ' checked' : ''}>
          <span><strong>全部分组</strong><small>不限定分组范围</small></span></label>` : '';
      return `<section class="group-picker"><div class="picker-actions"><strong>${esc(name)} · 已选 ${esc(key==='group' ? `${selected.length} 组` : selectedLabel)}</strong>
          ${key==='group' ? btn('group-all','全选当前平台','check-square','secondary',`data-group-key="group"`) : ''}
          ${key==='group' ? btn('group-none','清空','square','secondary',`data-group-key="group"`) : ''}
          <span class="sub">${oauthOnly ? '仅展示含 OAuth 账号的分组；保存时应用到勾选分组' : '按平台分组展示，不使用下拉框'}</span></div>
        <div class="group-options">${allCard}${list.map(r => `<label class="group-option${selected.includes(r.id) ? ' selected' : ''}">
          <input type="checkbox" data-group-choice="${esc(key)}" value="${esc(r.id)}"${selected.includes(r.id) ? ' checked' : ''}>
          <span><strong>${esc(r.name)}</strong><small><span class="platform-label"><i class="platform-dot" style="--platform:${esc(r.platform === 'openai' ? '#147d73' : r.platform === 'claude' ? '#b55c35' : r.platform === 'gemini' ? '#2767a9' : '#6d5aa8')}"></i>${esc(platformName(r.platform))}</span> · ${esc(policy(r.id).model || '全模型')} · OAuth ${r.oauthReady}/${r.coverage?.total || r.members.length} 可用</small></span></label>`).join('') || empty('暂无分组')}</div></section>`;
    };
    const picker = () => groupCards('group', s.group, '维护分组', false, true);
    const allGroups = () => groupCards('scope', s.scope, '分组范围', true);
    function normalizeGroupSelection() {
      if (!oauthOnlyTab()) return;
      if (s.platform !== 'all' && !platformOptions().includes(s.platform)) s.platform = 'all';
      const list = visibleGroups(), ids = new Set(list.map(r => r.id));
      s.selectedGroups = s.selectedGroups.filter(id => ids.has(id));
      if (!ids.has(s.group)) s.group = list[0]?.id || '';
      if (s.group && !s.selectedGroups.length) s.selectedGroups = [s.group];
    }
    const model = () => `<label class="field">目标模型<input data-field="model" maxlength="100" placeholder="未指定 · 全组观察" value="${esc(draft().model)}"></label>`;
    const nameCell = a => `<strong>${esc(a.name)}</strong><small>#${a.id} · ${esc(a.platform || '未知平台')} · ${esc(a.type === 'apikey' ? 'Key' : a.type.toUpperCase())}${a.plan ? ' / ' + esc(a.plan) : ''}</small>`;
    const mode = id => badge(modes[policy(id).mode], policy(id).mode === 'auto' ? 'blue' : '');
    const actionText = plan => plan ? actionNames[plan.kind] + ' #' + plan.id +
      (['tune','revert'].includes(plan.kind) ? ` · ${plan.from} → ${plan.to}` : '') : '无变更';
    const status = r => !r.enabled ? badge(r.status === 'active' ? '监控暂停' : '已停用') :
      !data.current ? badge('待采样','amber') : r.cause ? badge(r.cause,'red') :
        !r.ready ? badge('容量观察','amber') : r.cold ? badge('兜底中','blue') :
          !r.health.fresh ? badge('缺少终态','amber') : badge('运行正常','green');
    const assigned = (m, a) => a.revoked ? badge('已撤销','red') : m?.problem ? badge(m.problem,'amber') :
      m?.managed ? badge('托管中','blue') : !a.schedulable ? badge('关调度') :
        a.status !== 'active' ? badge('状态异常','amber') : badge('开调度','green');
    const oauth401Accounts = () => [...accounts.values()].filter(a => a.type === 'oauth' && !a.shadow)
      .sort((a,b) => Number(a.id) - Number(b.id));
    const quality = q => !q ? badge('未验证') : q.valid ? badge(q.score + ' 分','green') :
      badge(q.reason || '未通过',q.failed ? 'red' : 'amber');
    const issues = () => data.events.filter(e => e.category === 'revoked' && !e.acknowledged &&
      accounts.get(e.accountId)?.revoked);
    const low = r => r.members.filter(m => m.monitored && m.readings?.stage);
    const totalFailed = () => ['failed','skipped','uncertain'].reduce((n,k) => n + (data.status.stats[k] || 0),0);

    function toolbar() {
      const global = data.global;
      return `<aside class="sidebar pg-demo-sidebar" aria-label="号池维护功能">
        <div class="sidebar-title">号池维护功能</div>
        <nav aria-label="号池维护页面">${Object.entries(tabs).map(([key,[name,glyph]], index) =>
          `<button type="button" class="nav-button${s.tab===key ? ' active' : ''}" data-pg="tab" data-tab="${key}" aria-current="${s.tab===key ? 'page' : 'false'}"><span class="nav-key">${String(index + 1).padStart(2,'0')}</span>${name}</button>`).join('')}</nav>
        <div class="sidebar-foot"><strong>${global.frozen ? '变更冻结' : '安全模式'}</strong>
          <span>${global.execute && !global.frozen ? '允许受限调度变更' : '只读建议，未连接主站'}</span>
          <span>${global.send ? '通知走现有运营渠道' : '通知仅记录'}</span>
          <span>${global.probe && !global.frozen ? '今日巡检已用 ' + data.status.spent + ' 次目标请求 · 不限额' : '主动巡检暂停'}</span></div>
      </aside>`;
    }

    function overview() {
      const reports = data.reports, enabled = reports.filter(r => r.enabled);
      const risk = enabled.filter(r => r.cause);
      const lowGroups = enabled.filter(r => low(r).length);
      const revoked = [...accounts.values()].filter(a => a.revoked && !a.shadow);
      const open = new Set(issues().map(e => e.accountId));
      const tiles = [
        ['all','监控分组',enabled.length,'共 ' + reports.length + ' 组','layers','green'],
        ['risk','服务告警',risk.length,'冷备在用 ' + enabled.reduce((n,r) => n+r.cold,0),'activity','red'],
        ['low','OAuth低额',new Set(lowGroups.flatMap(r => low(r).map(m=>m.id))).size,lowGroups.length + ' 个分组','battery-low','amber'],
        ['revoked','凭据撤销',revoked.length,open.size + ' 个待确认','key-round','red'],
        ['gaps','保障缺口',enabled.filter(r => r.gaps.length).length,'无可用 OAuth ' + enabled.filter(r=>!r.oauthReady).length,'shield-alert','blue']
      ];
      const list = reports.filter(r => s.filter === 'all' || s.filter === 'risk' && r.cause ||
        s.filter === 'low' && low(r).length || s.filter === 'revoked' && r.members.some(m => accounts.get(m.id).revoked) ||
        s.filter === 'gaps' && r.enabled && r.gaps.length);
      const tone = id => id === 'risk' || id === 'revoked' ? 'alert' : id === 'gaps' ? 'info' : id === 'all' ? 'good' : '';
      const groupCards = list.map(r => {
        const h = r.health || {}, p = policy(r.id);
        const health = r.cause ? ['bad','容量风险'] : !r.ready ? ['warn','需要关注'] : ['good','服务正常'];
        return `<article class="group-card" style="--platform:${esc(r.platform === 'openai' ? '#147d73' : r.platform === 'claude' ? '#b55c35' : r.platform === 'gemini' ? '#2767a9' : '#6d5aa8')}">
          <h3>${jump('policy',r.id,r.name)}<span><span class="platform-label"><i class="platform-dot" style="--platform:inherit"></i>${esc(platformName(r.platform))}</span> · ${esc(p.model || r.platform)}</span></h3>
          <div class="group-stats"><div class="group-stat"><b>${r.oauthReady}/${p.minReady}</b><span>OAuth 可用 / 保底</span></div><div class="group-stat"><b>${h.total ? pct(h.percent) : '无样本'}</b><span>近窗口错误率</span></div><div class="group-stat"><b>${low(r).length}</b><span>低额账号</span></div></div>
          <div style="margin-top:10px">${badge(health[1],health[0])}<small>最近采样 ${date(r.at || data.at)}</small></div></article>`;
      }).join('') || `<div class="empty">暂无匹配分组</div>`;
      return demoHead('OAuth 号池维护总览','按平台和分组查看 OAuth 账号可用性、额度风险与调度建议。',btn('jump','查看调度建议','sliders-horizontal','primary',`data-tab="policy" data-id="${esc(s.group)}"`)) +
        `<div class="metric-grid">${tiles.map(([id,title,num,hint,glyph]) =>
        `<button type="button" class="metric metric-card-action ${tone(id)}" data-pg="filter" data-key="${id}" aria-pressed="${s.filter === id}"><span class="metric-label">${icon(glyph)}${title}</span>
          <strong class="metric-value">${num}</strong><span class="metric-sub">${esc(hint)}</span></button>`).join('')}</div>
        ${(!data.status.telemetry || totalFailed()) ? `<div class="notice">${!data.status.telemetry ? '请求终态未接入，容量与订阅监控独立运行。' : ''}
          ${totalFailed() ? jump('audit','','未送达或待核实 ' + totalFailed() + ' 条') : ''}</div>` : ''}
        <div class="grid-2"><section class="panel"><div class="panel-head"><div><h2>平台 / 分组可用性</h2><p>每个平台独立统计，避免不同平台互相掩盖故障。</p></div>${btn('jump','查看账号','gauge','secondary',`data-tab="accounts"`)}</div><div class="group-board">${groupCards}</div></section>
        <section class="panel"><div class="panel-head"><div><h2>实时提醒</h2><p>OAuth 401、额度和调度事件实时记录。</p></div>${btn('jump','查看全部','list-checks','secondary',`data-tab="audit"`)}</div><div class="event-list">${eventList((s.filter==='revoked' ? issues() : data.events).slice(0,5))}</div></section></div>
        <section class="panel"><div class="panel-head"><div><h2>当前调度原则</h2><p>只从已授权冷备范围中选账号，质量高优先；不会启用未勾选账号。</p></div>${btn('jump','查看质量证据','scan-line','secondary',`data-tab="quality"`)}</div>
          <div class="grid-3"><div class="notice">第一顺位：质量分 ≥ 90，指纹通过，最近 24 小时证据有效。</div><div class="notice">第二顺位：额度余量高、即将重置的账号优先。</div><div class="notice warn">硬门槛：401 撤销、人工锁定、质量未知账号不自动启用。</div></div></section>`;
    }

    function meter(window) {
      if (!window || window.left == null) return '未知';
      return `<div class="pg-meter ${window.stage>1 ? 'critical' : window.stage ? 'low':''}"><strong>${pct(window.left)}</strong>
        <meter max="100" value="${window.left}"></meter></div><small>重置 ${date(window.resetAt)}</small>`;
    }

    function inventory() {
      const projection = accountProjection();
      const count = accountCount(projection);
      const filter = (id, name) => `<button type="button" class="button compact ${s.accountFilter===id?'primary':'secondary'}" data-pg="account-filter" data-filter="${id}">${esc(name)}</button>`;
      return demoHead('OAuth 账号维护','完整显示账号名称；按平台和分组查看，批量操作只作用于当前勾选的 OAuth 账号。',
        `${btn('account-bulk-enable','启用选中调度','play','secondary',disabled(!s.selectedAccounts.length))}${btn('account-bulk-disable','关闭选中调度','pause','danger',disabled(!s.selectedAccounts.length))}`) +
        `<section class="panel"><div class="toolbar-row"><label class="pg-demo-search">搜索完整账号名称或账号 ID<input type="search" data-search value="${esc(s.search)}" autocomplete="off" placeholder="搜索完整名称或账号 ID"></label>
          ${filter('all','全部')}${filter('low','低额')}${filter('revoked','401 撤销')}${filter('standby','冷备')}</div>
          <div class="selected-summary"><strong>批量范围：</strong>请在表格第一列勾选账号。不会包含 API Key，也不会跨平台隐式扩大范围。当前显示 ${count} 个 OAuth 账号。</div></section>
        <section class="panel"><div class="panel-head"><div><h2>${s.platform === 'all' ? '全部平台' : esc(platformName(s.platform))} OAuth 账号列表</h2><p>账号名称完整展示，不再只显示邮箱。</p></div><div class="panel-tools">${accountColumnMenu()}<label class="checkline"><input type="checkbox" data-pg="select-visible" ${count && count === s.selectedAccounts.length ? 'checked' : ''}>全选当前列表</label></div></div>
          <div data-account-table>${accountTable(projection)}</div></section>`;
    }

    function accountProjection() {
      const lookup = new Map(), low = new Set(), selected = scopeSet();
      for (const r of data.reports) {
        if (selected && !selected.has(r.id)) continue;
        for (const m of r.members) {
          if (!lookup.has(m.id) || m.readings?.stage > lookup.get(m.id).readings?.stage) lookup.set(m.id,m);
          if (m.readings?.stage) low.add(m.id);
        }
      }
      const matches = [...accounts.values()].filter(a => a.oauth && inScope(a, selected) &&
        (s.platform === 'all' || a.platform === s.platform) &&
        (a.name + ' #' + a.id).toLowerCase().includes(s.search.trim().toLowerCase()) &&
        (s.accountFilter === 'all' || s.accountFilter === 'low' && low.has(a.id) ||
          s.accountFilter === 'revoked' && a.revoked || s.accountFilter === 'standby' && !a.schedulable));
      return { matches, lookup };
    }

    function listRowsFor(tab) {
      if (tab === 'accounts') {
        const projection = accountProjection();
        return projection.matches.map(account => ({ id:account.id, account, member:projection.lookup.get(account.id) }));
      }
      if (tab === 'quota') {
        const policyValue = draft();
        return selectedOAuthMembers().filter(member => accounts.get(member.id)?.paid)
          .map(member => ({ id:member.id, member, account:accounts.get(member.id), policy:policyValue }));
      }
      if (tab === 'policy') {
        const policyValue = draft();
        return selectedOAuthMembers().map(member => ({ id:member.id, member, account:accounts.get(member.id), policy:policyValue }));
      }
      if (tab === 'quality') {
        const report = active(), policyValue = draft();
        return selectedOAuthMembers().map(member => {
          const source = groups.get(member.sourceGroupId) || report;
          const qualityValue = member.quality, health = source?.health?.accounts?.[member.id];
          return { id:member.id, member, account:accounts.get(member.id), policy:policyValue, quality:qualityValue,
            health, fingerprint:qualityValue?.fingerprint };
        });
      }
      return [];
    }
    function listSortValue(tab, row, key) {
      const a = row.account, m = row.member, p = row.policy;
      if (tab === 'accounts') {
        const q = m?.readings, qualityValue = m?.quality, finance = a.finance || {};
        return ({
          name:a.name, platform:a.platform, status:a.revoked ? '已撤销' : a.status,
          quota5h:q?.windows[0]?.left, quota7d:q?.windows[1]?.left,
          pelican:qualityValue?.pelican?.firstMs, fingerprint:qualityValue?.fingerprint?.pass ? 1 : 0,
          priority:a.priority, finance:finance.profit
        })[key];
      }
      if (tab === 'quota') {
        const q = m?.readings;
        return ({ scope:p.quotaIds === null ? 1 : p.quotaIds.includes(a.id) ? 2 : 0, name:a.name,
          status:a.revoked ? '已撤销' : a.status, quota5h:q?.windows[0]?.left, quota7d:q?.windows[1]?.left,
          last:a.quota?.at })[key];
      }
      if (tab === 'policy') {
        const qualityValue = m?.quality;
        return ({ name:a.name, status:a.schedulable ? 1 : 0, priority:a.priority,
          quality:qualityValue?.score, reserve:p.reserveIds.includes(a.id) ? 1 : 0,
          tune:p.tuneIds.includes(a.id) ? 1 : 0, locked:p.lockedIds.includes(a.id) ? 1 : 0,
          admission:m.lease ? 2 : m.reserved ? 1 : m.tune ? 0 : -1 })[key];
      }
      if (tab === 'quality') {
        const q = row.quality;
        return ({ probe:p.probe.ids.includes(a.id) ? 1 : 0, name:a.name,
          requests:row.health?.failed ?? 0, pelican:q?.pelican?.firstMs,
          fingerprint:row.fingerprint?.pass ? 1 : 0, quality:q?.score, last:q?.at })[key];
      }
      return null;
    }
    const sortedListRows = tab => listSortRows(tab, listRowsFor(tab), (row,key) => listSortValue(tab,row,key));

    function accountCount(projection = accountProjection()) {
      return projection.matches.length;
    }

    function accountTable(projection = accountProjection()) {
      const rows = listSortRows('accounts', projection.matches.map(account => ({ id:account.id, account, member:projection.lookup.get(account.id) })),
        (row,key) => listSortValue('accounts',row,key));
      const visible = listPageRows('accounts', rows);
      const qualityCell = (value, kind) => {
        if (!value) return badge('未检测','amber');
        const passed = kind === 'pelican' ? value.verdict === 'normal' : value.pass;
        return badge(passed ? '通过' : '未通过', passed ? 'green' : 'red') +
          `<small>${esc(kind === 'pelican' ? ((value.firstMs ?? '未知') + ' ms') : (value.rounds?.at(-1)?.candidate || '未匹配'))}</small>`;
      };
      const money = value => value == null ? '待采集' : Number(value).toFixed(4);
      const body = visible.map(row => {
          const a = row.account, m = row.member, q = m?.readings, quality = m?.quality, f = a.finance || {};
          const inputValue = f.cost == null ? '' : String(f.cost);
          const charge = f.charge == null ? '待采集' : money(f.charge);
          const profit = f.profit == null ? '待录入成本' : money(f.profit);
          const margin = f.margin == null ? '待计算' : f.margin + '%';
          const costHint = f.costSource === 'account_notes' ? '默认取主站账号备注；修改后覆盖' :
            f.costSource === 'manual' ? '运营中心手工成本；留空恢复备注默认值' : '主站备注未提供有效成本';
          return `<tr>${accountCell('select', '选择', `<input type="checkbox" data-account-toggle="${esc(a.id)}" ${s.selectedAccounts.includes(a.id) ? 'checked' : ''} aria-label="选择 ${esc(a.name)}">`)}
          ${accountCell('name', '完整账号名称', `${nameCell(a)}<small>${a.shared && a.groupIds.length ? '共享或影子' : ''}</small>`)}
          ${accountCell('platform', '平台 / 分组', `${esc(platformName(a.platform || ''))}<small>${a.groupIds.filter(id => groups.has(id)).map(id=>jump('policy',id,groups.get(id).name)).join('<br>') || '未绑定'}`)}
          ${accountCell('status', '调度 / 状态', `${assigned(m,a)}<small>${a.blockedUntil>data.now ? '至 ' + date(a.blockedUntil) : a.quota ? '采样 ' + date(a.quota.at) : ''}</small>`)}
          ${accountCell('quota5h', '5h 剩余', meter(q?.windows[0]))}${accountCell('quota7d', '7d 剩余', meter(q?.windows[1]))}
          ${accountCell('pelican', '鹈鹕检测', qualityCell(quality?.pelican, 'pelican'))}${accountCell('fingerprint', '指纹检测', qualityCell(quality?.fingerprint, 'fingerprint'))}
          ${accountCell('priority', '优先级', `<strong>${a.priority ?? '未知'}</strong><small>${quality?.score != null ? '质量分 ' + quality.score : '待质量评分'}</small>`)}
          ${accountCell('finance', '购买成本 / 用户扣费 / 利润 / 利润率', `<div class="pg-finance-cell">
            <label class="pg-cost-editor"><span>购买成本</span><input type="number" min="0" max="1000000000000" step="0.0001" inputmode="decimal" data-cost-input="${esc(a.id)}" value="${esc(inputValue)}" aria-label="${esc(a.name)}购买成本"><small>${esc(costHint)}</small></label>
            <small>用户扣费 ${charge}<br>利润 ${profit}<br>利润率 ${margin}</small>
          </div>`)}</tr>`;
        }).join('');
      const html = body || `<tr><td colspan="${accountColumnDefs.length}" class="empty-row">暂无匹配的 OAuth 账号</td></tr>`;
      return `<div class="table-wrap account-table-wrap"><table class="account-table"><thead><tr>${accountColumnDefs.map(accountHeader).join('')}</tr></thead><tbody>${html}</tbody></table></div>` + listPager('accounts', rows.length);
    }

    async function saveAccountCost(input) {
      const id = String(input.dataset.costInput || '');
      const raw = input.value.trim();
      const cost = raw === '' ? null : Number(raw);
      if (cost != null && (!Number.isFinite(cost) || cost < 0 || cost > 1000000000000)) {
        input.setCustomValidity('购买成本必须是大于等于 0 的数字');
        input.reportValidity();
        input.setCustomValidity('');
        return;
      }
      input.disabled = true;
      try {
        const result = await api('/api/pool-guard/accounts/' + encodeURIComponent(id) + '/cost', {
          method: 'PUT', body: JSON.stringify({ ...guard(), cost })
        });
        const account = accounts.get(id);
        if (account) account.finance = result.finance;
        if (isActive() && root.querySelector('[data-account-table]')) {
          root.querySelector('[data-account-table]').innerHTML = accountTable();
          refreshIcons();
        }
        toast(cost == null ? '已清除该账号购买成本' : '账号购买成本已保存');
      } catch (error) {
        toast(error.message, 'error');
        await load().catch(() => {});
      } finally {
        input.disabled = false;
      }
    }

    function pager(n) {
      return `<div class="pg-pager">共 ${n} 条${tool('prev','上一页','chevron-left',disabled(!s.page))} ${s.page+1} / ${Math.max(1,Math.ceil(n/50))} ${tool('next','下一页','chevron-right',disabled((s.page+1)*50>=n))}</div>`;
    }

    function nullable(key, label, first, second) {
      return `<label class="field">${label}<select data-nullable="${key}">${options([['inherit',first],['own',second]],draft()[key]===null ? 'inherit':'own')}</select></label>`;
    }

    function channels(selected, inherited = false) {
      const items = data.channels?.items || [], selectedIds = selected ?? data.global.channelIds;
      const missing = selectedIds.filter(id => !items.some(c => c.id === id));
      return `<div class="pg-choices">${items.map(c =>
        multi('channelIds',c.id, c.name + ' · ' + c.type + (!c.enabled ? ' · 停用' : ''), inherited || !c.enabled && !selectedIds.includes(c.id))
          .replace('type="checkbox"', 'type="checkbox"' + (inherited && selectedIds.includes(c.id) ? ' checked' : ''))).join('')}
        ${missing.map(id => multi('channelIds',id,'不可用 · ' + id,inherited)).join('')}</div>
        ${!data.channels?.available ? note('渠道目录不可用，现有 ID 保留。','amber') :
          !selectedIds.some(id => items.some(c => c.id === id && c.enabled)) ? note('没有可投递的渠道，不自动转投其他收件人。','amber') : ''}`;
    }

    const quotaFields = () => `<div class="pg-fields">
      ${field('quota.low5h','5h 低额 ≤ %',1,99)}${field('quota.low7d','7d 低额 ≤ %',1,99)}
      ${field('quota.urgent','紧急 ≤ %',0,99)}${field('quota.floor','常开订阅余量保底',0,100)}
      ${field('quota.leadMinutes','重置提前量 · 分钟',0,1440)}${check('quota.reset','重置预告与确认')}</div>`;
    const channelLink = () => btn('channels','管理渠道与分时提醒','settings-2');
    function quotaForm() {
      const p = draft(), r = active(), q = p.quota || data.global.quota;
      const rows = sortedListRows('quota'), visible = listPageRows('quota', rows);
      const selected = rows.filter(row=>p.quotaIds===null || p.quotaIds.includes(row.id));
      const columns = [
        { key:'scope', label:'监控范围', bulk:'quotaIds' }, { key:'name', label:'账号' },
        { key:'status', label:'当前状态' }, { key:'quota5h', label:'5h 剩余' },
        { key:'quota7d', label:'7d 剩余' }, { key:'last', label:'最近采样' }
      ];
      const body = visible.map(row => {
        const a = row.account, m = row.member, editable = memberInEverySelectedGroup(m);
        return `<tr>${listCell('监控范围',p.quotaIds===null ? badge('全部') : multi('quotaIds',a.id,'#' + a.id,!editable))}
          ${listCell('账号',`${nameCell(a)}<small>分组：${esc(memberGroups(m))}${editable ? '' : ' · 仅该分组'}</small>`)}${listCell('当前状态',assigned(m,a))}
          ${listCell('5h 剩余',meter(m.readings?.windows[0]))}${listCell('7d 剩余',meter(m.readings?.windows[1]))}${listCell('最近采样',date(a.quota?.at))}</tr>`;
      }).join('');
      return demoHead('额度提醒','勾选多个分组时合并展示全部 OAuth 账号并自动去重；每个账号独立判断 5h、7d、积分和重置时间。',btn('save','保存额度规则','save','primary',disabled(!hasPendingChanges()))) +
        demoPanel('额度提醒规则','额度提醒只记录和通知，不直接启用冷备账号。',`<div class="pg-demo-form-block">${picker()}<div class="pg-filters">${check('quotaEnabled','本组额度提醒')}
        ${nullable('quota','提醒阈值','继承全站阈值','本组自定义')}
        ${nullable('quotaIds','OAuth 范围','本组全部 OAuth 账号','指定 OAuth 账号')}</div>
        ${p.quota ? quotaFields() : note(`5h ≤ ${q.low5h}% 或 7d ≤ ${q.low7d}% 报低额，紧急线 ${q.urgent}%，余量保底 ${q.floor} 个，${q.reset ? '提前 ' + q.leadMinutes + ' 分钟预告重置' : '不报重置'}。`)}
        ${heading('投递渠道',channelLink())}
        <div class="pg-filters">${nullable('channelIds','本组路由','继承全站渠道','仅指定渠道')}
          ${badge(data.global.send && data.global.categories.includes('quota') && p.quotaEnabled && p.enabled ? '已允许投递' : '当前仅记录','blue')}</div>
        ${channels(p.channelIds,p.channelIds===null)}
        ${heading('OAuth 账号',badge(`范围 ${selected.length} / ${rows.length} · ${selectedGroupIds().length} 个分组`))}
        ${listTable('quota',columns,body,rows.length,'本组没有可识别的 OAuth 账号')}
        ${heading('消息预览',badge('不投递','blue'))}
        <div class="pg-preview">${quotaPreview(selected.map(row => row.member),q)}</div></div>`);
    }

    function quotaPreview(list,q) {
      const valid = list.filter(m=>m.readings && !m.shadow);
      const first = valid.find(m => m.readings.windows.some(w => w.left !== null && w.left <= q['low'+w.key])) || valid[0];
      if (!first) return '无有效订阅样本。401 撤销独立走全站渠道。';
      const low = first.readings.windows.filter(w => w.left != null && w.left<=q['low'+w.key]);
      const warm = valid.filter(m=>accounts.get(m.id)?.oauth && m.schedulable && !m.managed);
      const safe = warm.filter(m=>m.readings.windows.every(w=>w.left>q['low'+w.key]));
      const unknown = warm.filter(m=>m.readings.windows.some(w=>w.left==null) && !m.readings.windows.some(w=>w.left!=null && w.left<=q['low'+w.key]));
      const urgent = low.some(w=>w.left<=q.urgent) || warm.length>unknown.length && safe.length+unknown.length<q.floor;
      const title = low.length ? (urgent ? 'P1' : 'P2') + ' · ' + low.map(w=>w.key+' 剩余 '+pct(w.left)).join(' / ') : '当前未触发低额';
      return esc([`【号池维护 · ${title}】`,`已选 ${selectedGroupIds().length} 个分组 / ${accounts.get(first.id).name} #${first.id}`,
        ...first.readings.windows.map(w=>w.key + ' 剩余 ' + pct(w.left) + ' · 重置 ' + date(w.resetAt)),
        `常开 OAuth 余量充足 ${safe.length}/${warm.length} · 保底 ${q.floor} · 额度提醒不直接启用冷备。`].join('\n'));
    }

    function recommendation(r) {
      const p = r.plan;
      const warning = r.cause ? 'red' : '';
      return `<div class="pg-advice ${warning}"><div>${status(r)} <strong>${esc(actionText(p))}</strong>
        <small>${esc([p?.reason,...r.gates].filter(Boolean).join(' · ') || (r.stable ? '主力稳定' : '持续观察中'))}</small></div>
        ${r.proposal ? btn('approve', ['restore','revert'].includes(p?.kind) ? '复核并恢复' : '审核执行','check','primary',disabled(hasPendingChanges() || !data.current)) : ''}
        </div>`;
    }

    const triggers = () => `<div class="pg-fields">${field('windowSeconds','请求窗口 · 秒',30,300)}
      ${field('minRequests','最低请求数',1,100000)}${field('errorPercent','失败率 ≥ %',0.01,100,0.01)}
      ${field('consecutive','连续失败次数',1,100)}${field('minReady','可用账号保底',1,1000)}
      ${field('graceSeconds','容量观察 · 秒',0,600)}${field('cooldownSeconds','变更冷却 · 秒',30,3600)}
      ${field('maxStandby','在用冷备上限',1,20)}${field('recoverPercent','恢复失败率 ≤ %',0,99,0.01)}
      ${field('stableSeconds','主力稳定 · 秒',60,86400)}${field('minQuality','质量门槛',1,100)}${field('maxRate','最高倍率',0,1000,0.01)}</div>`;

    function policyForm() {
      const r = active(), p = draft();
      const rows = sortedListRows('policy'), visible = listPageRows('policy', rows);
      const columns = [
        { key:'name', label:'账号' }, { key:'status', label:'调度状态' }, { key:'priority', label:'优先级' },
        { key:'quality', label:'质量' }, { key:'reserve', label:'冷备启用', bulk:'reserveIds' },
        { key:'tune', label:'常开调优', bulk:'tuneIds' }, { key:'locked', label:'人工锁定', bulk:'lockedIds' },
        { key:'admission', label:'当前准入 / 托管' }
      ];
      const body = visible.map(row => {
        const m = row.member, a = row.account, editable = memberInEverySelectedGroup(m);
        const off = !editable || !a.direct || a.shadow || a.shared && !(a.type === 'oauth' && a.groupIds?.length > 1);
        return `<tr>${listCell('账号',`${nameCell(a)}<small>分组：${esc(memberGroups(m))}</small>`)}${listCell('调度状态',assigned(m,a))}
          ${listCell('优先级',a.priority)}${listCell('质量',quality(m.quality))}
          ${listCell('冷备启用',multi('reserveIds',m.id,'可启用',!p.reserveIds.includes(m.id) && (off || a.schedulable || p.tuneIds.includes(m.id))))}
          ${listCell('常开调优',multi('tuneIds',m.id,'可调优',!p.tuneIds.includes(m.id) && (off || !a.schedulable || p.reserveIds.includes(m.id))))}
          ${listCell('人工锁定',multi('lockedIds',m.id,'锁定',!editable))}
          ${listCell('当前准入 / 托管',m.lease ? badge(m.lease.conflict ? '待核实' : '已托管',m.lease.conflict?'red':'blue') + ' ' +
            btn('release','人工接管','lock-keyhole','secondary',`data-id="${m.id}" ${disabled(hasPendingChanges())}`) :
            esc(m.reserved ? m.skip || '合格冷备' : m.tune ? m.tuneSkip || '可调优' : off ? (editable ? a.shared ? '共享或影子' : '仅观测' : '仅该分组') : '未授权') + `<small>分组：${esc(memberGroups(m))}</small>`)}</tr>`;
      }).join('');
      return demoHead('调度策略','勾选多个分组时合并展示全部 OAuth 账号并自动去重；跨组 OAuth 的调度开关按账号级同步全部绑定分组。',`${btn('trial','模拟当前策略','play')}${btn('save','保存策略','save','primary',disabled(!hasPendingChanges()))}`) +
        demoPanel('分组调度策略','配置范围、质量门槛、故障触发和恢复条件。',`<div class="pg-demo-form-block"><div class="pg-filters">${picker()}${model()}${select('mode','执行方式',Object.entries(modes),p.mode)}
        ${check('enabled','分组监控')}${btn('trial','试算当前策略','play')}</div>
        ${recommendation(r)}
        ${heading('账号授权',jump('quality',s.group,'质量巡检'))}
        ${listTable('policy',columns,body,rows.length,'本组没有可识别的 OAuth 账号')}
        ${heading('故障触发与恢复')}${triggers()}
        ${heading('供应商与优先级')}
        <div class="pg-fields">${select('currency','供应商币种',['USD','CNY','HKD','EUR','JPY'].map(k=>[k,k]),p.currency)}
          ${field('minBalance','准入保留额 >',0,10000000,0.01)}${field('lowBalance','余额预警 ≤',0,10000000,0.01)}
          ${check('tune','质量领先时调优')}${field('minGap','最小质量分差',1,100)}${field('step','优先级下调步长',1,100)}</div></div>`);
    }

    function qualityForm() {
      const r = active(), p = draft(), q = p.probe;
      const rows = sortedListRows('quality'), visible = listPageRows('quality', rows);
      const available = data.status.detector && data.global.probe && !data.global.frozen && data.current;
      const count = Number(q.pelican) + (q.fingerprint ? 3*q.rounds : 0);
      const columns = [
        { key:'probe', label:'巡检授权', bulk:'probe.ids' }, { key:'name', label:'账号' },
        { key:'requests', label:'业务请求 / 失败' }, { key:'pelican', label:'鹈鹕 / 首字' },
        { key:'fingerprint', label:'指纹候选 / 轮数' }, { key:'quality', label:'质量准入' },
        { key:'last', label:'最近巡检' }
      ];
      const body = visible.map(row => {
        const a = row.account, m = row.member, v = row.quality, fp = row.fingerprint, editable = memberInSelectedGroup(m);
        return `<tr>${listCell('巡检授权',multi('probe.ids',a.id,'巡检',!editable || !q.ids.includes(a.id) && (!a.direct || a.shadow || a.shared && !(a.type === 'oauth' && a.groupIds?.length > 1) || m.locked)))}
          ${listCell('账号',`${nameCell(a)}<small>分组：${esc(memberGroups(m))}${editable ? '' : ' · 仅该分组'}</small>`)}
          ${listCell('业务请求 / 失败',row.health ? row.health.total+' / '+row.health.failed : '无样本')}
          ${listCell('鹈鹕 / 首字',v?.pelican ? (v.pelican.verdict==='normal'?'通过':'异常')+' / '+ (v.pelican.firstMs ?? '未知')+' ms' : '未检测')}
          ${listCell('指纹候选 / 轮数',fp ? badge(fp.pass?'候选相符':'未通过',fp.pass?'green':'red') + '<small>' + esc((fp.rounds.at(-1)?.candidate || '未知')+' · '+fp.rounds.length+' 轮') + '</small>' : '未检测')}
          ${listCell('质量准入',!editable ? badge('仅展示') : a.shadow || !a.direct || a.shared && !(a.type === 'oauth' && a.groupIds?.length > 1) ? badge('仅观测') : quality(v))}
          ${listCell('最近巡检',`${date(v?.at)}<small>${esc(v?.source || '')}</small>`)}</tr>`;
      }).join('');
      return demoHead('质量巡检','勾选多个分组时合并展示全部 OAuth 账号并自动去重；鹈鹕与指纹检测结果分别记录。',`${btn('probe','检测选中账号','play','primary',disabled(!available || !q.ids.length || hasPendingChanges()))}${btn('save','保存巡检计划','save','secondary',disabled(!hasPendingChanges()))}`) +
        demoPanel('质量巡检计划',data.global.autoDisableQuality
          ? '质量证据会影响调度准入；明确巡检不通过的已开启账号会按全站设置自动关闭调度。'
          : '质量证据会影响调度准入；默认只阻止后续调度，不自动关闭已开启账号。',`<div class="pg-demo-form-block"><div class="pg-filters">${picker()}${model()}${check('probe.enabled','定时轮询')}
        ${data.status.pendingProbe ? btn('cancelProbe','停止当前巡检','square','danger') :
          btn('probe','检测下一个','play','primary',disabled(!available || !q.ids.length || hasPendingChanges()))}
        ${btn('global','全局题目','settings-2')}</div>
        ${note(data.status.detector
          ? 'OAuth 账号通过 Provider Monitor 内网代理取样；未配置代理 Secret 时会安全拒绝主动检测。'
          : '未配置降智检测定向授权。Key 与 OAuth 账号都不会发起主动检测；OAuth 账号还需要 Provider Monitor 代理 Secret。',
          data.status.detector ? 'blue' : 'amber')}
        <div class="pg-line">${check('probe.pelican','鹈鹕检测',true)}${check('probe.fingerprint','指纹检测',true)}
        ${badge('单号预留 ' + count + ' 次目标请求','blue')}${badge('今日已用 ' + data.status.spent + ' 次目标请求 · 不限额','blue')}</div>
        ${note('已取消全站与单组日请求预算限制；质量巡检只受账号范围、间隔、暂停时段和服务可用性约束。','blue')}
        <div class="pg-fields">${field('probe.intervalMinutes','轮询间隔 · 分钟',5,1440)}
        ${field('probe.timeoutSeconds','任务超时 · 秒',15)}
        ${field('probe.maxAgeMinutes','证据时效 · 分钟',0,10080)}
        ${q.pelican ? field('probe.minPelican','最低鹈鹕样本',1,5) : ''}
        ${q.fingerprint ? field('probe.rounds','指纹轮数 · 每轮 3 次',1,10) : ''}
        <label>暂停开始 · 北京时间<input type="time" data-field="probe.quietStart" value="${esc(q.quietStart || '')}"></label>
        <label>暂停结束 · 北京时间<input type="time" data-field="probe.quietEnd" value="${esc(q.quietEnd || '')}"></label></div>
        ${heading('定向巡检范围',badge('已选 ' + q.ids.length + ' 个 · ' + selectedGroupIds().length + ' 个分组'))}
        ${q.enabled && !q.ids.length ? note('已开启定时轮询，但尚未选择账号；请在下方勾选至少一个 OAuth 账号后再保存。','amber') : ''}
        ${listTable('quality',columns,body,rows.length,'本组没有可识别的 OAuth 账号')}
        ${heading('最近巡检')}
        ${table(['时间','账号','预留请求','指纹库 · SDK / 参考版本','结论'],data.jobs.filter(j=>j.gid===r.id).slice(0,10).map(j =>
            `<tr><td>${date(j.at)}</td><td>#${j.aid}</td><td>${j.cost}</td><td title="${esc(j.library || '')}">${esc(j.library?.slice(0,25) || '未使用')}</td>
            <td>${esc(j.reason || (j.state==='pending'?'进行中':'已完成'))}</td></tr>`).join(''))}</div>`);
    }

    function globalForm() {
      const g=draft(), t=data.status;
      return `${heading('全站监控与通知',btn('back','返回号池','arrow-left'))}
        <div class="pg-line">${check('enabled','后台采集')}${check('send','真实投递')}
          ${badge(t.integration?'供应商监控已授权':'未配置后台集成',t.integration?'green':'amber')}
          ${badge(t.verified?'渠道回执已验证':'尚无 24 小时内的变更回执',t.verified?'green':'')}
          ${btn('confirmChannels','验证变更渠道','send','secondary',disabled(s.dirty || !data.global.send || !t.integration))}</div>
        ${heading('全站渠道',channelLink())}${channels(g.channelIds)}
        ${heading('提醒类别')}<div class="pg-choices">${Object.entries(categories).map(([key,name])=>multi('categories',key,name)).join('')}</div>
        ${heading('OAuth 401 实时提醒')}
        <div class="pg-filters">${check('oauth401EveryRequest','每一次 OAuth 401 都单独提醒')}
          ${nullable('oauth401AccountIds','提醒范围','全部正常 OAuth 账号','仅指定 OAuth 账号')}</div>
        ${g.oauth401AccountIds === null ? note('默认监控所有已加入启用分组的 OAuth 账号。') :
          `<div class="pg-choices">${oauth401Accounts().map(a=>multi('oauth401AccountIds',a.id,'#'+a.id+' · '+a.name)).join('')}</div>`}
        <div class="pg-fields">${field('pollSeconds','采集间隔 · 秒',10,300)}${field('repeatMinutes','撤销复报 · 分钟，0 关闭',0,1440)}
          ${field('maxAgeMinutes','额度时效 · 分钟',5,1440)}${field('creditsLow','可消费积分预警 ≤',0,10000000,0.01)}
          ${field('expiryHours','账号及卡到期前 · 小时',0,720)}</div>
        ${heading('订阅默认提醒线')}${quotaFields()}
        ${heading('变更与巡检授权')}
        <div class="pg-line">${check('frozen','全站冻结')}${check('execute','允许真实调度',false,!t.writer && !g.execute)}
          ${badge(t.writer ? (t.writerOAuthAll ? 'OAuth 全量授权已配置' : '条件写已配置') : '条件写未授权',t.writer?'green':'')}
          ${check('autoDisableQuality','巡检不通过自动关闭调度',false,!t.writer && !g.autoDisableQuality)}
          ${check('probe','允许质量巡检',false,!t.detector && !g.probe)}${badge(t.detector?'定向服务已配置':'定向服务未授权',t.detector?'green':'')}</div>
        <div class="pg-fields">${field('maxAffectedGroups','同时异常暂停扩容 ≥ 组',1,1000)}</div>
        ${note('已取消每分钟变更上限、24 小时变更上限和巡检日请求预算；达到同时异常组数阈值时仍暂停扩容并发送提醒。','blue')}
        <label>全局鹈鹕提示词<textarea data-field="prompt" rows="4" required minlength="5" maxlength="4000">${esc(g.prompt)}</textarea></label>`;
    }

    function simulation() {
      const trial = s.results;
      return demoHead('模拟回放','用历史窗口演练“发现故障 → 选择 OAuth 冷备 → 复核 → 回收”，不写入主站。',btn('run','运行模拟','play','primary')) +
        demoPanel('模拟输入与结果','只读试算，不会执行调度变更。',`<div class="pg-demo-form-block"><div class="pg-filters">${picker()}
        ${select('scenario','试算输入',[['current','当前快照'],['failure','请求故障'],['capacity','常开容量归零'],['revoked','订阅凭据撤销'],['replay','历史策略回放']],s.scenario,true)}
        ${s.scenario==='failure' ? `<label>请求数<input type="number" min="1" max="100000" required data-sim="requests" value="${s.requests}"></label>
          <label>失败率 %<input type="number" min="0" max="100" required data-sim="failure" value="${s.failure}"></label>` : ''}
        ${btn('run','重新试算','play','primary')}${btn('strategy','返回策略','arrow-left')}</div>
        ${heading('对照参数',badge('只读试算 · 不执行','blue'))}
        <div class="pg-fields">${field('errorPercent','失败率 ≥ %',0.01,100,0.01)}${field('consecutive','连续失败次数',1,100)}
        ${field('minReady','可用账号保底',1,1000)}${field('minQuality','质量门槛',1,100)}${field('maxRate','最高倍率',0,1000,0.01)}</div>
        <div class="pg-choices">${active().members.filter(m => {
          const a = accounts.get(m.id);
          return a.oauth && !m.schedulable && a.direct && !a.shadow &&
            (!a.shared || a.type === 'oauth' && a.groupIds?.length > 1);
        })
          .map(m=>multi('reserveIds',m.id,'冷备 #' + m.id)).join('')}</div>
        ${trial ? heading(s.scenario==='replay'?'历史窗口对照':'试算结果',badge(trial.length + ' 个窗口')) +
          table(['采样时间','失败 / 请求','原策略','试算策略','试算可选与排除'],trial.map(row =>
            `<tr><td>${date(row.at)}</td><td>${row.health.failed} / ${row.health.total}</td>
            ${[row.before,row.after].map(r => `<td><strong>${esc(actionText(r.plan))}</strong>
              <small>${esc(r.cause || '未触发故障')} · 可用 ${r.ready} · 合格 ${r.qualified}</small><small>${esc(r.gates.join('，'))}</small></td>`).join('')}
              <td>${row.after.candidates.map(a=>esc('#'+a.id+' '+(a.skip || a.score+' 分'))).join('<br>') || '未授权'}</td></tr>`).join(''),
            '本组还没有可回放的业务或故障窗口') : empty('尚未试算')}</div>`);
    }

    function eventList(list) {
      return list.length ? `<div class="pg-events">${list.map(e=>{
        const level=e.level==='P1'?'red':e.level==='P2'?'amber':e.level==='恢复'?'green':'blue';
        const retry=e.deliveries.some(d=>['failed','skipped','uncertain'].includes(d.status));
        const ack=e.category==='revoked' && !e.acknowledged && accounts.get(e.accountId)?.revoked;
        return `<article><div class="pg-line">${badge(e.level,level)}<strong>${esc(e.title)}</strong>
          <small>${date(e.at)} · #${e.id}${e.actor?' · 操作人 '+esc(e.actor):''}</small>
          ${e.acknowledged?badge('已确认','green'):''}${ack?btn('ack','确认撤销告警','check','secondary',`data-id="${e.id}"`):''}
          ${retry?btn('retry','重试失败渠道','rotate-cw','secondary',`data-id="${e.id}"`):''}</div>
          <div class="pg-message">${esc(e.message)}</div>
          <div class="pg-line">${e.deliveries.map(d=>badge((d.name || d.channel)+' · '+receipts[d.status]+' ×'+d.attempts+(d.reason?' · '+d.reason:''),
            d.status==='sent'?'green':d.reason?'red':'')).join('') || (e.level!=='记录'?badge('仅记录'):'')}</div></article>`;
      }).join('')}</div>` : empty('暂无匹配事件');
    }

    function audit() {
      const stats = data.status.stats;
      const selected = scopeSet();
      const list = data.events.filter(e => eventInScope(e, selected) &&
        (!s.topic || e.category===s.topic || s.topic==='failed' && e.deliveries.some(d=>['failed','uncertain','skipped'].includes(d.status))));
      return demoHead('消息审计','查看 OAuth 额度、重置、401 与调度建议的投递状态；渠道沿用运营中心现有配置。',channelLink()) +
        demoPanel('提醒渠道与事件','P1 OAuth 401 每次单独保留；P2 额度和质量事件按分时渠道规则投递。',`<div class="pg-demo-form-block"><div class="pg-filters">${allGroups()}${select('topic','事件类别',[['','全部类别'],...Object.entries(categories),
        ['config','策略与操作记录'],['failed','未送达或待核实']],s.topic,true)}
        ${badge('待投递 ' + (stats.pending || 0))}${badge('未送达或待核实 ' + totalFailed(),totalFailed()?'red':'')}
        ${channelLink()}</div>${eventList(list.slice(s.page*50,s.page*50+50))}${pager(list.length)}</div>`);
    }

    function render() {
      if (!data || !isActive()) return;
      const renderers = { overview, accounts:inventory, quota:quotaForm, policy:policyForm, quality:qualityForm,
        simulate:simulation, audit, global:globalForm };
      const grouped = ['policy','quality','quota','simulate'].includes(s.tab);
      const editable = ['global','policy','quality','quota'].includes(s.tab);
      const content = grouped && !active() ? empty('当前没有可配置的分组') : renderers[s.tab]();
      const bar = editable && (!grouped || active()) ? `<div class="pg-save"><span data-dirty>${hasPendingChanges()?'有未保存修改':'已保存 · v'+data.revision}</span>
        ${btn('discard','放弃修改','undo-2','secondary',disabled(!hasPendingChanges()))}
        ${btn('save',s.tab==='global'?'保存全站设置':'保存本组设置','save','primary',disabled(!hasPendingChanges()))}</div>` : '';
      const global = data.global;
      const statusBar = `<div class="pg-demo-statusbar"><div class="pg-demo-status-actions">${tool('scan','重新采集账号快照','refresh-cw',disabled(!global.enabled))}
        ${global.frozen ? badge('变更冻结','amber') : btn('freeze','全站冻结','pause','danger')}
        ${btn('global','全站设置','settings-2',s.tab === 'global' ? 'primary' : 'secondary')}</div>
        <div class="pg-demo-status-strip">${badge(global.enabled ? '监控 · ' + global.pollSeconds + ' 秒' : '监控暂停',data.current ? 'green':'amber')}
        ${badge(global.send ? '全站渠道 ' + global.channelIds.length : '通知关闭',global.send && !global.channelIds.length ? 'amber':'')}
        ${badge(global.execute && !global.frozen ? '允许真实变更' : '只读调度',global.execute && !global.frozen ? 'amber':'')}
        ${badge(global.probe && !global.frozen ? '今日巡检已用 ' + data.status.spent + ' 次目标请求 · 不限额' : '主动巡检暂停')}
        <span>${data.at ? '采样 ' + date(data.at) : '尚无采样'} · 北京时间 · v${data.revision}</span></div></div>
        ${data.error ? note(data.error,'red') : !data.current && global.enabled ? note('当前快照不可用，已阻止依赖该快照的变更。','amber') : ''}
        ${!global.enabled ? note('全站采集已暂停，账号数据为上次快照。','amber') : ''}`;
      root.innerHTML = `<div class="pg-demo-shell">${toolbar()}<div class="pg-demo-main">${statusBar}<form class="pg-body">${content}${bar}</form></div></div>`;
      root.querySelector('form').addEventListener('submit',e=>e.preventDefault());
      root.toggleAttribute('inert',s.busy);
      setPageMeta('全站 ' + groups.size + ' 组 · ' + [...accounts.values()].filter(a => a.oauth).length + ' 个 OAuth 账号');
      setConnection(data.current, data.error ? '采集中断' : data.current ? '采集正常' : data.global.enabled ? '等待采样' : '采集暂停');
      refreshIcons();
    }

    function discard() { s.draft=null; s.dirty=false; s.selectionDirty=false; s.results=null; }
    function allowLeave() { return !s.dirty || window.confirm('放弃尚未保存的号池维护设置？'); }
    function changeView(tab, id='') {
      if (!allowLeave()) return;
      discard();
      if (tab==='global' && s.tab!=='global') s.back=s.tab;
      s.tab=tab;
      if (id && groups.has(id)) {
        s.group=id; s.selectedGroups=[id];
      }
      normalizeGroupSelection();
      if (['accounts','audit'].includes(tab)) {
        s.selectedScopes = id && groups.has(id) ? [id] : [];
        s.scope = id && groups.has(id) ? id : '';
      } else {
        s.selectedScopes = [];
        s.scope = '';
      }
      s.topic='';
      s.page=0;
      if (s.listPage[tab] != null) s.listPage[tab]=0;
      render();
      window.scrollTo({ top:0, behavior:'auto' });
    }

    function startTimer() {
      clearTimeout(timer);
      if (!isActive()) return;
      timer=setTimeout(async () => {
        if (document.hidden || hasPendingChanges() || s.busy || s.tab==='simulate' || root.contains(document.activeElement) &&
          document.activeElement.matches('input,select,textarea')) { startTimer(); return; }
        try { await load({ silent:true }); } catch { setConnection(false,'刷新失败'); }
      }, 10000);
    }

    async function load({ silent=false }={}) {
      if (!isActive()) return;
      if (hasPendingChanges()) {
        if (silent || !allowLeave()) return;
        discard();
      }
      const request = ++sequence;
      const directory = !silent || !data || Date.now()-s.tick>60000;
      if (!data) root.innerHTML=empty('正在读取分组与账号…');
      requestController?.abort();
      const controller = new AbortController();
      requestController = controller;
      try {
        const value=await api('/api/pool-guard' + (directory?'?directory=1':''), { signal: controller.signal });
        if (!isActive() || sequence!==request || hasPendingChanges()) return;
        if (data && data.scope!==value.scope) { s=initial(); data=null; }
        if (directory) s.tick=Date.now();
        data={ ...value,channels:value.channels || data?.channels };
        accounts=new Map(data.accounts.map(row=>[row.id,row]));
        groups=new Map(data.reports.map(row=>[row.id,row]));
        if (!active()) s.group=data.reports[0]?.id || '';
        normalizeGroupSelection();
        if (!s.selectedGroups.length && s.group) s.selectedGroups=[s.group];
        s.selectedGroups=[...new Set(s.selectedGroups.filter(id=>groups.has(id)))];
        s.selectedScopes=[...new Set(s.selectedScopes.filter(id=>groups.has(id)))];
        if (s.scope && !groups.has(s.scope)) s.scope='';
        if (!s.selectedScopes.length && s.scope && groups.has(s.scope)) s.selectedScopes=[s.scope];
        render();
      } catch(error) {
        if (error.name === 'AbortError') return;
        if (request===sequence && !data) root.innerHTML=empty(error.message);
        throw error;
      } finally {
        if (requestController === controller) requestController = null;
        if (sequence===request) startTimer();
      }
    }

    async function post(endpoint, payload, method='POST') {
      return api('/api/pool-guard/'+endpoint,{ method, body:JSON.stringify({ ...guard(), ...payload }) });
    }
    // The action handler temporarily marks the module inert while a request is running.
    // Unlock it for native constraint validation so an invalid field is focused and
    // reported instead of making Save/Run appear to do nothing.
    function validateForm() {
      const form = root.querySelector('form');
      if (!form) return true;
      const wasInert = root.inert;
      if (wasInert) root.inert = false;
      const valid = form.reportValidity();
      if (!valid) {
        const invalid = form.querySelector(':invalid');
        invalid?.focus();
        toast(invalid?.validationMessage || '请检查必填字段和数值范围', 'error');
      } else if (wasInert) {
        root.inert = true;
      }
      return valid;
    }
    async function run() {
      if (!validateForm()) return;
      const result=await post('simulate',{ groupId:s.group,policy:draft(),scenario:s.scenario,requests:s.requests,errorPercent:s.failure });
      s.results=result.results;
      render();
    }
    function groupValueForSave(value, groupId) {
      const memberIds = new Set((groups.get(groupId)?.members || []).map(member => member.id));
      const next = structuredClone(value);
      let filtered = false;
      const restrict = (ids, setter) => {
        const kept = ids.filter(id => memberIds.has(id));
        if (kept.length !== ids.length) filtered = true;
        setter(kept);
      };
      if (next.quotaIds !== null) restrict(next.quotaIds, kept => { next.quotaIds = kept; });
      restrict(next.reserveIds, kept => { next.reserveIds = kept; });
      restrict(next.tuneIds, kept => { next.tuneIds = kept; });
      restrict(next.lockedIds, kept => { next.lockedIds = kept; });
      const probeIdsBefore = next.probe.ids.length;
      restrict(next.probe.ids, kept => { next.probe.ids = kept; });
      // The table is a union across selected groups. If the active plan has
      // accounts that do not exist in a target group, filtering can leave that
      // group's probe range empty. Keep the server invariant (enabled polling
      // must have at least one account) by disabling polling for that group;
      // an actually empty user selection still fails validation as before.
      if (next.probe.enabled && probeIdsBefore && !next.probe.ids.length) {
        next.probe.enabled = false;
        filtered = true;
      }
      return { value:next, filtered };
    }
    async function save() {
      if (!validateForm()) return;
      const global = s.tab==='global';
      const v = draft();
      if (global && (v.send || v.probe || v.execute || v.autoDisableQuality) && !window.confirm('确认全站设置？' +
        (v.send ? '\n告警将真实发送到已选择的渠道。' : '') +
        (!v.frozen && v.probe ? '\n轮询会产生真实推理费用。' : '') +
        (!v.frozen && v.execute ? '\n自动组可按名单修改主站账号。' : '') +
        (v.autoDisableQuality ? '\n明确巡检不通过的已开启账号会自动关闭调度；跨组 OAuth 会同步影响全部绑定分组。' : ''))) return;
      if (!global && (v.mode==='auto' || v.probe.enabled) &&
        !window.confirm('确认保存分组 #' + s.group + '？\n自动调度和 OAuth 质量轮询受全站开关、授权、账号范围和并发状态限制。')) return;
      let filtered = false;
      if (global) await post('settings',{ kind:'global', value:v },'PUT');
      else {
        const groupIds = (s.selectedGroups.length ? s.selectedGroups : [s.group]).filter(id => groups.has(id));
        for (const groupId of groupIds) {
          const scoped = groupValueForSave(v, groupId);
          filtered ||= scoped.filtered;
          const result = await post('settings',{ kind:'group', groupId, value:scoped.value },'PUT');
          if (data) data.revision = result.revision;
        }
        if (filtered) toast('已按各分组账号范围保存；未属于对应分组的账号设置已忽略，没有巡检账号的分组已关闭定时轮询');
      }
      discard();
      if (global) toast('号池维护配置已保存');
      else if (!filtered) toast('号池维护配置已保存');
      await load();
    }

    async function command(kind, id) {
      if (hasPendingChanges() && !allowLeave()) return;
      const extra = {};
      const prompts = {
        ack:'确认此告警并停止本次撤销复报？不会清错或恢复调度。',
        retry:'仅重试该事件未送达的渠道？结果未知的消息有重复送达的可能。',
        probe:'将向下一授权 OAuth 账号发起真实的质量检测请求。启用鹈鹕时，合成作品将提交给降智检测所配置的分类服务。确认继续？',
        cancelProbe:'中止巡检？已发出的请求仍可能计费。',
        release:'确认接管该账号并加人工锁？保留主站现状，不回滚调度或优先级。',
        confirmChannels:'向已选全站渠道真实发送一条变更通道验证消息？',
        freeze:'冻结新变更及质量巡检？已发出的请求可能仍在进行。'
      };
      if (kind==='ack' || kind==='retry') extra.event=id;
      if (kind==='probe' || kind==='approve' || kind==='release') extra.groupId=s.group;
      if (kind==='approve') {
        const r=active();
        extra.proposal=r.proposal;
        prompts.approve='向主站提交「'+actionText(r.plan)+'」？\n'+r.name+' #'+r.id+'，'+r.plan.reason+'。' +
          (r.plan.kind==='restore'?'\n请确认已无在途请求或粘性会话，回收后主力仍可承接。':'');
      }
      if (kind==='release') {
        extra.accountId=id;
        extra.actionId=active().members.find(m=>m.id===id).lease.actionId;
      }
      if (prompts[kind] && !window.confirm(prompts[kind])) return;
      discard();
      await post('commands',{ kind,...extra });
      toast(({ ack:'告警已确认', retry:'已加入重试队列', probe:'巡检已提交', scan:'采集已完成',
        approve:'主站已返回变更回执', freeze:'已冻结', release:'已转人工管理', confirmChannels:'验证消息已入队' })[kind] || '操作已提交');
      await load();
    }

    root.addEventListener('click',async e=>{
      const b=e.target.closest('[data-pg]');
      if (!b || s.busy || !data) return;
      const { pg:key, tab, id }=b.dataset;
      if (key==='tab' || key==='jump') return changeView(tab,id);
      if (key==='platform') {
        s.platform = b.dataset.platform || 'all';
        const valid = new Set(visibleGroups().map(r => r.id));
        s.selectedGroups = s.selectedGroups.filter(id => valid.has(id));
        if (s.group && !valid.has(s.group)) s.group = s.selectedGroups[0] || data.reports.find(r => valid.has(r.id))?.id || '';
        s.selectedScopes = s.selectedScopes.filter(id => valid.has(id));
        s.scope = s.selectedScopes.length === 1 ? s.selectedScopes[0] : '';
        s.page = 0; if (s.listPage[s.tab] != null) s.listPage[s.tab] = 0; render(); return;
      }
      if (key==='group-all' || key==='group-none') {
        if (!allowLeave()) return;
        discard();
        const list = visibleGroups().map(r => r.id);
        s.selectedGroups = key === 'group-all' ? list : [];
        s.group = s.selectedGroups[0] || '';
        if (s.group) {
          s.draft=structuredClone(policy(s.group));
          s.selectionDirty=true;
        }
        s.page = 0; if (s.listPage[s.tab] != null) s.listPage[s.tab] = 0; render(); return;
      }
      if (key==='account-bulk-enable' || key==='account-bulk-disable') {
        const targetGroup = [...s.selectedAccounts].map(accountId => accounts.get(accountId)?.groupIds || []).flat().find(groupId => groups.has(groupId)) || s.group;
        toast((key==='account-bulk-enable' ? '已载入启用调度审核' : '已载入关闭调度审核') + '，请在调度策略中确认后保存');
        return changeView('policy', targetGroup);
      }
      if (key==='list-sort') {
        const tab = b.dataset.listTab, sortKey = b.dataset.sortKey, current = s.listSort[tab] || { key:sortKey, dir:'asc' };
        s.listSort[tab] = current.key === sortKey ? { key:sortKey, dir:current.dir === 'asc' ? 'desc' : 'asc' } : { key:sortKey, dir:'asc' };
        s.listPage[tab]=0; render(); return;
      }
      if (key==='list-bulk') { openBulkList(b.dataset.listTab,b.dataset.listKey); return; }
      if (key==='list-prev' || key==='list-next') {
        const tab = b.dataset.listTab, pages = listPageCount(tab,sortedListRows(tab).length);
        s.listPage[tab] = Math.max(0,Math.min(pages - 1,listPage(tab) + (key === 'list-prev' ? -1 : 1)));
        render(); return;
      }
      if (key==='global') return changeView('global');
      if (key==='back') return changeView(s.back || 'overview');
      if (key==='channels') return openChannels();
      if (key==='filter') { s.filter=s.filter===b.dataset.key?'all':b.dataset.key; render(); return; }
      if (key==='account-filter') { s.accountFilter=b.dataset.filter || 'all'; s.listPage.accounts=0; render(); return; }
      if (key==='account-columns') {
        const menu=root.querySelector('[data-account-column-menu]');
        if (menu) {
          menu.hidden=!menu.hidden;
          b.setAttribute('aria-expanded',String(!menu.hidden));
        }
        return;
      }
      if (key==='account-hide-column') {
        const column=accountColumnDefs.find(item=>item.key===b.dataset.column && item.hideable);
        if (!column) return;
        s.accountHiddenColumns=[...new Set([...s.accountHiddenColumns,column.key])];
        render();
        return;
      }
      if (key==='prev' || key==='next') { s.page+=key==='prev'?-1:1; render(); return; }
      if (key==='discard') { discard(); render(); return; }
      if (key==='strategy') { s.tab='policy'; render(); return; }
      if (key==='trial') {
        if (!validateForm()) return;
        s.tab='simulate'; s.scenario='current'; s.results=null; render();
      }
      s.busy=true;
      root.setAttribute('aria-busy','true'); root.inert=true;
      try {
        if (key==='trial' || key==='run') await run();
        else if (key==='save') await save();
        else await command(key,id);
      } catch(error) {
        toast(error.message,'error');
        if (!s.dirty && isActive()) await load().catch(()=>{});
      } finally {
        s.busy=false; root.removeAttribute('aria-busy'); root.inert=false;
      }
    });

    function update(target) {
      if (target.dataset.pgListSize) {
        const tab = target.dataset.pgListSize;
        s.listSize[tab] = Number(target.value);
        s.listPage[tab] = 0;
        render();
        return;
      }
      if (target.dataset.accountToggle) {
        const id = target.dataset.accountToggle;
        s.selectedAccounts = target.checked ? [...new Set([...s.selectedAccounts, id])] : s.selectedAccounts.filter(item => item !== id);
        render();
        return;
      }
      if (target.dataset.pg === 'select-visible') {
        const visible = accountProjection().matches;
        const selected = new Set(s.selectedAccounts);
        visible.forEach(a => target.checked ? selected.add(a.id) : selected.delete(a.id));
        s.selectedAccounts = [...selected];
        render();
        return;
      }
      if (target.dataset.groupChoice) {
        if (!allowLeave()) { render(); return; }
        discard();
        if (target.dataset.groupChoice === 'group') {
          const selected = new Set(selectedGroupIds());
          if (target.checked) selected.add(target.value); else selected.delete(target.value);
          s.selectedGroups = [...selected];
          if (target.checked) s.group = target.value;
          else if (target.value === s.group) s.group = s.selectedGroups[0] || '';
          if (s.group && s.selectedGroups.length) {
            s.draft=structuredClone(policy(s.group));
            s.selectionDirty=true;
          }
        } else {
          const selected = new Set(selectedScopeIds());
          if (!target.value) selected.clear();
          else if (target.checked) selected.add(target.value); else selected.delete(target.value);
          s.selectedScopes = [...selected];
          s.scope = s.selectedScopes.length === 1 ? s.selectedScopes[0] : '';
        }
        s.page = 0;
        render();
        return;
      }
      if (target.hasAttribute('data-search')) {
        s.search=target.value; s.page=0; s.listPage.accounts=0;
        root.querySelector('[data-account-table]').innerHTML=accountTable(); refreshIcons(); return;
      }
      const { field, list, nullable:modeKey, filter, sim }=target.dataset;
      if (filter) {
        if (filter==='group') {
          if (!allowLeave()) { target.value=s.group; return; }
          discard();
        }
        s[filter]=target.value; s.page=0; if (s.listPage[s.tab] != null) s.listPage[s.tab]=0; s.results=null; render(); return;
      }
      if (sim) { s[sim]=Number(target.value); s.results=null; return; }
      if (!field && !list && !modeKey) return;
      if (!s.draft) s.draft=structuredClone(config());
      if (modeKey) s.draft[modeKey]=target.value==='inherit' ? null :
        modeKey==='quota' ? structuredClone(data.global.quota) : [];
      if (field) write(s.draft,field,target.type==='checkbox'?target.checked:target.type==='number'?
        target.value===''?null:Number(target.value):target.type==='time'?target.value || null:target.value);
      if (list) {
        const items=new Set(read(s.draft,list) || []);
        if (target.checked) items.add(target.value); else items.delete(target.value);
        write(s.draft,list,[...items]);
      }
      s.dirty=true;
      s.results=null;
      if (target.type==='checkbox' || modeKey || target.tagName==='SELECT') render();
      else {
        const dirty=root.querySelector('[data-dirty]');
        if (dirty) dirty.textContent='有未保存修改';
        for (const node of root.querySelectorAll('[data-pg="save"],[data-pg="discard"]')) node.disabled=false;
        for (const node of root.querySelectorAll('[data-pg="approve"],[data-pg="probe"],[data-pg="confirmChannels"],[data-pg="release"]')) node.disabled=true;
      }
    }
    root.addEventListener('input',e=>{
      if (e.target.type!=='checkbox' && e.target.tagName!=='SELECT') update(e.target);
    });
    root.addEventListener('change',e=>{
      if (e.target.dataset.costInput) { saveAccountCost(e.target); return; }
      if (e.target.dataset.accountColumnToggle) {
        const column=accountColumnDefs.find(item=>item.key===e.target.dataset.accountColumnToggle && item.hideable);
        if (!column) return;
        const hidden=new Set(s.accountHiddenColumns);
        if (e.target.checked) hidden.delete(column.key); else hidden.add(column.key);
        s.accountHiddenColumns=[...hidden];
        render();
        return;
      }
      if (e.target.dataset.groupChoice || e.target.type==='checkbox' || e.target.tagName==='SELECT') update(e.target);
      else if (s.tab==='quota' && s.dirty && root.querySelector('form')?.checkValidity()) {
        root.querySelector('.pg-preview').innerHTML=quotaPreview(selectedOAuthMembers().filter(m=>accounts.get(m.id).paid &&
          (draft().quotaIds===null || draft().quotaIds.includes(m.id))),draft().quota || data.global.quota);
      }
    });
    window.addEventListener('beforeunload',e=>{ if (isActive() && hasPendingChanges()) { e.preventDefault(); e.returnValue=''; } });
    function leave() {
      if (!allowLeave()) return false;
      sequence++; requestController?.abort(); requestController=null; clearTimeout(timer); discard();
      return true;
    }
    function reset() {
      sequence++; requestController?.abort(); requestController=null; clearTimeout(timer); data=null; accounts.clear(); groups.clear(); s=initial(); root.replaceChildren();
    }
    return { load, leave, reset };
  }
  return { create };
})();
