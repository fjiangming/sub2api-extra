(function(root) {
  'use strict';
  function create({ container, api, escapeHtml: esc, icon, refreshIcons, isActive }) {
    const base = '/api/conversation-logs/push/billing/settlements';
    const $ = id => container.querySelector('[data-cls="' + id + '"]');
    const money = value => value === null ? '待定价' : '¥' + Number(value).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 6 });
    const time = at => at === null ? '首批之前全部' : new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(at);
    const tool = (glyph, title, attrs) => `<button type="button" class="icon-button" title="${esc(title)}" aria-label="${esc(title)}" ${attrs}>${icon(glyph)}</button>`;
    let epoch = 0, sequence = 0, controller = new AbortController(), busy = false, page = 1, pages = 0, rows = [], preview = null, submission = null, editing = null, repricing = false;
    container.innerHTML = `<div class="cl-section-heading"><h2>时间段结算</h2><span>人民币 · 北京时间 · 按确认送达时间</span></div>
      <div class="cl-filters clpp-billing-filters"><label>结算平台<select data-cls="platform"><option value="">全部平台（仅查看）</option></select></label><div class="clp-actions">${tool('refresh-cw', '刷新结算记录', 'data-cls-action="refresh"')}</div></div>
      <div data-cls="stats" class="clpp-billing-stats"></div><div data-cls="reprice" class="cl-notice amber" role="status" hidden></div><div data-cls="notice" class="cl-notice" role="status"></div>
      <form data-cls="form" class="cls-form"><div class="cl-policy-grid"><label>结算截止时间（北京时间，不含该时刻）<input data-cls="cutoff" type="datetime-local" step="1" required></label>
        <label>实际结算金额（元）<input data-cls="amount" type="number" inputmode="decimal" min="0" max="999999999.99" step="0.01" required></label>
        <label>备注<input data-cls="note" maxlength="1000"></label></div><div class="clp-actions"><button type="submit" class="button secondary" data-cls="preview-button">${icon('scan-search')}预览本批结算</button><button type="button" class="button secondary" data-cls="cancel-edit" data-cls-action="cancel-edit" hidden>取消更正</button></div></form>
      <div data-cls="preview" class="cls-preview" hidden></div>
      <div class="table-wrap clpp-billing-table cls-table"><table><thead><tr><th>平台 / 结算区间</th><th>容量 / 文件</th><th>系统金额（元）</th><th>实结金额（元）</th><th>差额（实结 − 系统）</th><th>备注</th><th></th></tr></thead><tbody data-cls="rows"></tbody></table></div>
      <div class="cl-pagination"><span data-cls="pages"></span><div>${tool('chevron-left', '上一页结算', 'data-cls="prev" data-cls-action="prev"')}${tool('chevron-right', '下一页结算', 'data-cls="next" data-cls-action="next"')}</div></div>`;
    function notice(text = '', bad = false) { $('notice').textContent = text; $('notice').classList.toggle('amber', bad); }
    function controls() {
      $('form').querySelectorAll('input,button').forEach(node => { node.disabled = busy || !$('platform').value || repricing && !editing; });
      $('cutoff').disabled = busy || !$('platform').value || Boolean(editing) || repricing;
      $('platform').disabled = busy;
      container.querySelectorAll('[data-cls-edit],[data-cls-action="confirm"],[data-cls-action="refresh"]').forEach(node => { node.disabled = busy; });
      const confirm = container.querySelector('[data-cls-action="confirm"]'); if (confirm) confirm.disabled = busy || repricing;
      $('prev').disabled = busy || page <= 1;
      $('next').disabled = busy || page >= pages;
    }
    function clearPreview() { preview = null; submission = null; $('preview').hidden = true; $('preview').innerHTML = ''; }
    function resetEdit() {
      editing = null; clearPreview(); $('cutoff').disabled = false; $('cutoff').value = ''; $('amount').value = ''; $('note').value = '';
      $('preview-button').innerHTML = icon('scan-search') + '预览本批结算'; $('cancel-edit').hidden = true; controls(); refreshIcons();
    }
    function addPlatforms(platforms) {
      const selected = $('platform').value;
      for (const row of platforms) if (![...$('platform').options].some(option => option.value === row.id)) $('platform').add(new Option(row.name, row.id));
      $('platform').value = selected;
      controls();
    }
    async function load() {
      const current = epoch, seq = ++sequence, platform = $('platform').value;
      const value = await api(base + '?' + new URLSearchParams({ ...(platform ? { platform } : {}), page }), { signal: controller.signal });
      if (current !== epoch || seq !== sequence || !isActive()) return;
      addPlatforms(value.platforms); rows = value.items; pages = value.pages; repricing = value.repricingActive;
      $('reprice').hidden = !repricing; $('reprice').textContent = repricing ? '历史价格尚未核对完成，当前系统金额为临时结果；实际收款不变，完成后可继续结算。' : '';
      const sum = value.summary;
      $('stats').innerHTML = `<div><span>累计实际结算</span><strong>${esc(money(sum.actualAmount))}</strong><small>${value.total} 批</small></div><div><span>已结算批次当前系统金额</span><strong>${esc(money(sum.systemAmount))}</strong><small>${sum.settledUnpricedFiles ? `${sum.settledUnpricedFiles} 份待定价 · 已知 ${esc(money(sum.knownSystemAmount))}` : '差额 ' + esc(money(sum.difference))}</small></div><div><span>尚未结算系统金额</span><strong>${esc(money(sum.unsettledAmount))}</strong><small>${sum.unsettledFiles} 份凭证 · ${sum.unpricedFiles} 份未定价</small></div>`;
      $('rows').innerHTML = rows.map(row => `<tr><td>${esc(row.platformName)}<small>${esc(time(row.startAt))}</small><small>至 ${esc(time(row.endAt))}（不含）</small></td><td>${esc(row.terabytes)} TB<small>${row.files} 份${row.lateFiles ? ' · 前期迟到 ' + row.lateFiles + ' 份' : ''}</small></td><td class="clp-money">${esc(money(row.systemAmount))}${row.priceAdjustments ? `<small>结算时 ${esc(money(row.originalSystemAmount))}</small>` : ''}${row.unpricedFiles ? `<small>${row.unpricedFiles} 份待定价</small>` : ''}</td><td class="clp-money">${esc(money(row.actualAmount))}</td><td class="clp-money">${esc(money(row.difference))}</td><td class="cls-note">${esc(row.note)}<small>版本 ${row.version}</small></td><td>${tool('pencil', '更正实际结算金额', 'data-cls-edit="' + esc(row.id) + '"')}</td></tr>`).join('') || '<tr><td colspan="7" class="cl-muted">暂无结算批次</td></tr>';
      $('pages').textContent = `${value.total} 批 · ${page} / ${Math.max(1, value.pages)} 页`;
      controls(); refreshIcons();
    }
    function input() { return { platform: $('platform').value, cutoff: $('cutoff').value.replace(/^(.*T\d{2}:\d{2})$/, '$1:00') + '+08:00' }; }
    async function makePreview() {
      if (busy || repricing && !editing || !$('form').reportValidity() || !$('platform').value) return;
      if (editing) return saveCorrection();
      clearPreview(); busy = true; controls(); const current = epoch;
      try {
        const value = await api(base + '/preview', { method: 'POST', body: JSON.stringify(input()), signal: controller.signal });
        if (current !== epoch || !isActive()) return;
        preview = value;
        $('preview').innerHTML = `<strong>${esc(time(value.startAt))} 至 ${esc(time(value.endAt))}（不含）</strong><div>系统金额 ${esc(money(value.systemAmount))} · 实结金额 ${esc(money($('amount').value))}</div><div>${value.files} 份凭证 · ${esc(value.terabytes)} TB${value.lateFiles ? ' · 包含前期迟到凭证 ' + value.lateFiles + ' 份' : ''}</div>${value.files === 0 ? '<div class="cl-muted">当前区间无留存送达凭证，系统金额不代表完整历史收入。</div>' : ''}${value.unpricedFiles ? '<div class="cl-notice amber">存在未定价凭证，请先在下方补记定价。</div>' : `<button type="button" class="button" data-cls-action="confirm">${icon('check')}确认记录结算</button>`}`;
        if (value.startAt === null && value.files) $('preview').insertAdjacentHTML('beforeend','<div class="cl-muted">首批系统金额仅包含当前留存凭证，不含已清空且未恢复的历史凭证。</div>');
        $('preview').hidden = false; notice(); refreshIcons();
      } finally { if (current === epoch) { busy = false; controls(); } }
    }
    async function confirm() {
      if (busy || repricing || !preview || preview.unpricedFiles) return;
      submission ||= { ...input(), previewToken: preview.previewToken, actualAmount: $('amount').value, note: $('note').value, requestId: crypto.randomUUID() };
      busy = true; controls(); const current = epoch;
      try {
        await api(base, { method: 'POST', body: JSON.stringify(submission), signal: controller.signal });
        if (current !== epoch || !isActive()) return;
        resetEdit(); notice('结算已记录'); page = 1; await load();
      } finally { if (current === epoch) { busy = false; controls(); } }
    }
    function edit(id) {
      const row = rows.find(item => item.id === id); if (!row || busy) return;
      resetEdit(); editing = row; $('platform').value = row.platform;
      $('amount').value = Number(row.actualAmount).toFixed(2); $('note').value = row.note;
      $('cutoff').value = new Date(row.endAt + 8 * 3600000).toISOString().slice(0, 19);
      $('cutoff').disabled = true; $('preview-button').innerHTML = icon('save') + '保存更正'; $('cancel-edit').hidden = false;
      controls(); notice('本次只更正实际收款与备注，不改变结算归属'); $('amount').focus(); refreshIcons();
    }
    async function saveCorrection() {
      const row = editing, current = epoch; busy = true; controls();
      try {
        await api(base + '/' + encodeURIComponent(row.id), { method: 'PATCH', body: JSON.stringify({ version: row.version, actualAmount: $('amount').value, note: $('note').value }), signal: controller.signal });
        if (current !== epoch || !isActive()) return;
        resetEdit(); notice('实际结算金额已更正'); await load();
      } finally { if (current === epoch) { busy = false; controls(); } }
    }
    function run(task) { const current = epoch; Promise.resolve().then(task).catch(error => { if (current === epoch && isActive() && error.name !== 'AbortError') notice(error.message, true); }); }
    $('form').addEventListener('submit', event => { event.preventDefault(); run(makePreview); });
    $('form').addEventListener('input', clearPreview);
    $('platform').addEventListener('change', () => { page = 1; resetEdit(); run(load); });
    container.addEventListener('click', event => {
      const node = event.target.closest('button'); if (!node || node.disabled || busy) return;
      if (node.dataset.clsEdit) return edit(node.dataset.clsEdit);
      const action = node.dataset.clsAction;
      if (action === 'confirm') run(confirm);
      if (action === 'refresh') run(load);
      if (action === 'cancel-edit') resetEdit();
      if (action === 'next' || action === 'prev') { page += action === 'next' ? 1 : -1; run(load); }
    });
    return { load, addPlatforms, leave() { ++epoch; ++sequence; controller.abort(); }, };
  }
  root.ConversationSettlementsUi = { create };
})(window);
