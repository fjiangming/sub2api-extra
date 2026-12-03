(function(root) {
  'use strict';
  function create({ container, api, escapeHtml: esc, icon, refreshIcons, isActive, onSaved = () => {} }) {
    const base = '/api/conversation-logs/push/billing/rates';
    const $ = id => container.querySelector('[data-clr="' + id + '"]');
    const time = at => at === 0 ? '原基础价表' : new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit',
      day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(at);
    const localTime = at => new Date(at + 8 * 3600000).toISOString().slice(0, 19);
    const tool = (glyph, title, attrs) => `<button type="button" class="icon-button" title="${esc(title)}" aria-label="${esc(title)}" ${attrs}>${icon(glyph)}</button>`;
    let state = null, page = 1, busy = false, blocked = false, epoch = 0, seq = 0, submission = null, cancelling = null, loadedAt = 0, nextPoll = 0;
    let replacing = null, auditId = '', auditPage = 1, auditPages = 0, auditSeq = 0;
    const controller = new AbortController(); let readController, auditController;
    container.innerHTML = `<div class="cl-section-heading"><h2>分时定价</h2><span>人民币 / TB · 北京时间 · 按完整送达时间</span></div>
      <div class="cl-filters clpp-billing-filters"><label>定价平台<select data-clr="platform" aria-label="定价平台"></select></label><div class="clp-actions">
        ${tool('refresh-cw', '刷新分时价表', 'data-clr-action="refresh"')}<button type="button" class="button secondary" data-clr-action="add">${icon('plus')}新增价表</button></div></div>
      <div data-clr="current" class="cl-notice"></div><div data-clr="notice" class="cl-notice" role="status"></div>
      <form data-clr="form" class="clr-form" hidden><div class="cl-section-heading"><h3 data-clr="form-title">新增时段价表</h3>${tool('x', '取消编辑价表', 'data-clr-action="close"')}</div>
        <div class="cl-policy-grid"><label>生效时间（北京时间，含该时刻）<input data-clr="effective" type="datetime-local" step="1" required></label>
          <label>备注<input data-clr="note" maxlength="300"></label></div>
        <div class="clp-actions"><button type="button" class="button secondary" data-clr-action="add-rate">${icon('plus')}添加模型</button></div>
        <div class="table-wrap"><table class="clpp-rates"><thead><tr><th>模型名称</th><th>单价（元 / TB）</th><th></th></tr></thead><tbody data-clr="rates"></tbody></table></div>
        <label class="clp-check clr-confirm"><input data-clr="ack" type="checkbox" required>确认按完整送达时间重算此时段历史计费；未列模型待定价，实际收款不变</label>
        <div class="clp-actions"><button type="submit" class="button" data-clr="save">${icon('save')}保存价表</button></div></form>
      <div data-clr="cancel" class="cls-preview" hidden></div><div data-clr="detail" class="clr-detail" hidden></div>
      <div data-clr="audit" class="clr-detail clr-audit" hidden></div>
      <div class="table-wrap clpp-billing-table clr-table"><table><thead><tr><th>生效区间（不含结束时刻）</th><th>状态 / 版本</th><th>模型数</th><th>备注</th><th></th></tr></thead><tbody data-clr="rows"></tbody></table></div>
      <div class="cl-pagination"><span data-clr="pages"></span><div>${tool('chevron-left', '上一页价表', 'data-clr-action="prev" data-clr="prev"')}${tool('chevron-right', '下一页价表', 'data-clr-action="next" data-clr="next"')}</div></div>`;
    function notice(value = '', bad = false) { $('notice').textContent = value; $('notice').classList.toggle('amber', bad); }
    function controls() {
      const locked = busy || blocked || !state?.editable || state.pricingActive;
      $('platform').disabled = busy;
      container.querySelectorAll('button,input').forEach(node => { node.disabled = busy; });
      container.querySelector('[data-clr-action="add"]').disabled = locked;
      $('form').querySelectorAll('input,button').forEach(node => { node.disabled = locked; });
      $('effective').disabled = locked || Boolean(replacing);
      container.querySelectorAll('[data-clr-copy],[data-clr-edit],[data-clr-cancel],[data-clr-action="confirm-cancel"]').forEach(node => { node.disabled = locked; });
      $('prev').disabled = busy || page <= 1; $('next').disabled = busy || !state || page >= state.pages;
      const prev = container.querySelector('[data-clr-action="audit-prev"]'), next = container.querySelector('[data-clr-action="audit-next"]');
      if (prev) prev.disabled = busy || auditPage <= 1;
      if (next) next.disabled = busy || auditPage >= auditPages;
    }
    function resetForm() { submission = null; replacing = null; $('form').hidden = true; $('ack').checked = false; }
    function readRates() {
      return [...$('rates').querySelectorAll('tr')].map(row => ({ model: row.querySelector('[data-model]').value.trim(), price: row.querySelector('[data-price]').value.trim() }));
    }
    function renderRates(rates) {
      $('rates').innerHTML = rates.map((row, index) => `<tr><td><input data-model value="${esc(row.model)}" maxlength="160" required aria-label="第 ${index + 1} 行定价模型"></td>
        <td><input data-price value="${esc(row.price)}" type="number" min="0" max="999999999.9999" step="0.0001" required aria-label="第 ${index + 1} 行定价单价"></td>
        <td>${tool('trash-2', '删除第 ' + (index + 1) + ' 行模型定价', 'data-clr-remove="' + index + '"')}</td></tr>`).join('');
      controls(); refreshIcons();
    }
    function open(book = state.current, edit = false) {
      if (busy || blocked || !state?.editable || state.pricingActive) return;
      submission = null; replacing = edit ? book.id : null; $('form').hidden = false; $('ack').checked = false; $('note').value = edit ? book.note : '';
      $('form-title').textContent = edit ? '更正时段价表' : '新增时段价表';
      $('effective').value = localTime(edit ? book.effectiveAt : Math.ceil((state.now + Date.now() - loadedAt) / 60000) * 60000);
      $('detail').hidden = true; $('cancel').hidden = true; cancelling = null;
      renderRates(book.rates.length ? book.rates : [{ model: '', price: '' }]);
      $('effective').focus();
    }
    function detail(id) {
      const book = state.items.find(row => row.id === id); if (!book) return;
      $('detail').innerHTML = `<div class="cl-section-heading"><h3>${esc(time(book.effectiveAt))} · v${book.version}</h3>${tool('x', '关闭价表明细', 'data-clr-action="close-detail"')}</div>
        <div class="table-wrap"><table><thead><tr><th>模型名称</th><th>单价（元 / TB）</th></tr></thead><tbody>${book.rates.map(row => `<tr><td>${esc(row.model)}</td><td class="clp-money">${esc(row.price)}</td></tr>`).join('') || '<tr><td colspan="2">无模型定价</td></tr>'}</tbody></table></div>`;
      $('detail').hidden = false; refreshIcons();
    }
    async function audit() {
      const current = epoch, sequence = ++auditSeq;
      auditController?.abort(); auditController = new AbortController();
      const value = await api(base + '/repricing/' + auditId + '?' + new URLSearchParams({ page: auditPage }), { signal: auditController.signal });
      if (current !== epoch || sequence !== auditSeq || !isActive()) return;
      auditPages = value.pages;
      const money = amount => amount === null ? '待定价' : '¥' + amount;
      $('audit').innerHTML = `<div class="cl-section-heading"><h3>历史调价记录 · ${value.status === 'done' ? '已完成' : '重算中'}</h3>${tool('x', '关闭调价记录', 'data-clr-action="close-audit"')}</div>
        <p>已调整 ${value.total} 份 · 原已知金额 ${esc(money(value.previousAmount))} · 新已知金额 ${esc(money(value.amount))} · ${value.unpriced} 份待定价</p>
        <div class="table-wrap"><table><thead><tr><th>模型 / 完整送达时间</th><th>原单价 / 金额</th><th>新单价 / 金额</th><th>结算归属</th></tr></thead>
        <tbody>${value.items.map(row => `<tr><td>${esc(row.model)}<small>${esc(time(row.deliveredAt))}</small></td><td>${esc(row.previousRate ?? '待定价')}<small>${esc(money(row.previousAmount))}</small></td>
          <td>${esc(row.rate ?? '待定价')}<small>${esc(money(row.amount))}</small></td><td>${row.settlementId ? '已结算批次 · 实收不变' : '未结算'}</td></tr>`).join('') || '<tr><td colspan="4">暂无已调整凭证</td></tr>'}</tbody></table></div>
        <div class="cl-pagination"><span>${value.total} 份 · ${auditPage} / ${Math.max(1, value.pages)} 页</span><div>${tool('chevron-left', '上一页调价记录', 'data-clr-action="audit-prev"')}${tool('chevron-right', '下一页调价记录', 'data-clr-action="audit-next"')}</div></div>`;
      $('audit').hidden = false; controls(); refreshIcons();
    }
    async function load() {
      if (!isActive()) return;
      const current = epoch, sequence = ++seq, platform = $('platform').value;
      readController?.abort(); readController = new AbortController();
      const value = await api(base + '?' + new URLSearchParams({ ...(platform ? { platform } : {}), page }), { signal: readController.signal });
      if (current !== epoch || sequence !== seq || !isActive()) return;
      state = value;
      loadedAt = Date.now();
      nextPoll = loadedAt + Math.min(15000, ...value.items.filter(row => !row.cancelledAt && row.effectiveAt > value.now).map(row => row.effectiveAt - value.now + 50));
      $('platform').innerHTML = value.platforms.map(row => `<option value="${esc(row.id)}">${esc(row.name)}</option>`).join('');
      $('platform').value = value.platform;
      $('current').textContent = value.platform ? `${value.billingEnabled ? '计费已启用' : '计费未启用'} · 当前 ${time(value.current.effectiveAt)} · ${value.current.rates.length} 个模型${value.pricingActive ? ' · 调价重算或补记进行中' : ''}` : '暂无定价平台';
      $('rows').innerHTML = value.items.map(row => `<tr><td>${esc(time(row.effectiveAt))}<small>${row.cancelledAt ? row.supersededBy ? '已由更正价表替代' : '已撤销，不参与定价' : '至 ' + (row.endAt === null ? '后续调价前' : esc(time(row.endAt)))}</small></td>
        <td>${row.cancelledAt ? row.supersededBy ? '已更正' : '已撤销' : row.effectiveAt > value.now ? '待生效' : row.id === value.current.id ? '生效中' : '历史'}<small>v${row.version}</small>${row.revaluation ? `<small>${row.revaluation.status === 'done' ? '历史已重算' : '历史重算中'}</small>` : ''}</td><td>${row.rates.length}</td><td class="cls-note">${esc(row.note)}</td>
        <td><div class="clp-actions">${tool('eye', '查看模型价表', 'data-clr-detail="' + row.id + '"')}${tool('copy', '复制此价表并新增时段', 'data-clr-copy="' + row.id + '"')}${!row.cancelledAt && row.effectiveAt ? tool('pencil', '更正此时段价表并重算历史', 'data-clr-edit="' + row.id + '"') : ''}${row.revaluation ? tool('history', '查看历史调价记录', 'data-clr-audit="' + row.revaluation.id + '"') : ''}${!row.cancelledAt && row.effectiveAt > value.now ? tool('circle-x', '撤销未生效价表', 'data-clr-cancel="' + row.id + '"') : ''}</div></td></tr>`).join('') || '<tr><td colspan="5" class="cl-muted">尚未配置分时价表，使用平台默认价表</td></tr>';
      $('pages').textContent = `${value.total} 份价表 · ${page} / ${Math.max(1, value.pages)} 页`;
      controls(); refreshIcons();
    }
    async function save() {
      if (busy || blocked || !state?.editable || state.pricingActive || !$('form').reportValidity()) return;
      const rates = readRates();
      if (!rates.length || new Set(rates.map(row => row.model)).size !== rates.length) throw new Error('至少配置一个模型，且同一价表不能重复配置同名模型');
      submission ||= { platform: state.platform, version: state.version, requestId: crypto.randomUUID(),
        effectiveAt: $('effective').value.replace(/^(.*T\d{2}:\d{2})$/, '$1:00') + '+08:00', rates, note: $('note').value, ...(replacing ? { replaces: replacing } : {}) };
      busy = true; controls(); const current = epoch;
      try {
        const value = await api(base, { method: 'POST', body: JSON.stringify(submission), signal: controller.signal });
        if (current !== epoch || !isActive()) return;
        resetForm(); page = 1; notice(value.book.cancelledAt ? '该价表已撤销或更正' : '分时价表已保存' + (value.pricing && value.pricing.status !== 'done' ? '，历史计费正在后台重算' : '')); await load(); await onSaved();
      } finally { if (current === epoch) { busy = false; controls(); } }
    }
    function askCancel(id) {
      cancelling = state.items.find(row => row.id === id); if (!cancelling) return;
      $('cancel').innerHTML = `<strong>撤销 ${esc(time(cancelling.effectiveAt))} 的价表？</strong><div class="clp-actions"><button type="button" class="button secondary" data-clr-action="confirm-cancel">${icon('circle-x')}确认撤销</button><button type="button" class="button secondary" data-clr-action="keep">保留</button></div>`;
      $('cancel').hidden = false; controls(); refreshIcons();
    }
    async function cancel() {
      if (!cancelling || busy || blocked || state.pricingActive) return;
      busy = true; controls(); const current = epoch;
      try {
        await api(base + '/' + cancelling.id + '/cancel', { method: 'POST', body: JSON.stringify({ version: state.version }), signal: controller.signal });
        if (current !== epoch || !isActive()) return;
        cancelling = null; $('cancel').hidden = true; notice('未生效价表已撤销'); await load();
      } finally { if (current === epoch) { busy = false; controls(); } }
    }
    function run(task) { const current = epoch; Promise.resolve().then(task).catch(error => { if (current === epoch && isActive() && error.name !== 'AbortError') notice(error.message, true); }); }
    $('form').addEventListener('submit', event => { event.preventDefault(); run(save); });
    $('form').addEventListener('input', () => { submission = null; });
    $('platform').addEventListener('change', () => { page = 1; resetForm(); $('detail').hidden = true; $('cancel').hidden = true; $('audit').hidden = true; ++auditSeq; cancelling = null; run(load); });
    container.addEventListener('click', event => {
      const node = event.target.closest('button'); if (!node || node.disabled || busy) return;
      if (node.dataset.clrDetail) return detail(node.dataset.clrDetail);
      if (node.dataset.clrCopy) return open(state.items.find(row => row.id === node.dataset.clrCopy));
      if (node.dataset.clrEdit) return open(state.items.find(row => row.id === node.dataset.clrEdit), true);
      if (node.dataset.clrAudit) { auditId = node.dataset.clrAudit; auditPage = 1; return run(audit); }
      if (node.dataset.clrCancel) return askCancel(node.dataset.clrCancel);
      if (node.dataset.clrRemove !== undefined) { const rates = readRates(); rates.splice(Number(node.dataset.clrRemove), 1); submission = null; renderRates(rates); return; }
      const action = node.dataset.clrAction;
      if (action === 'refresh') run(load);
      if (action === 'add') open();
      if (action === 'close') resetForm();
      if (action === 'close-detail') $('detail').hidden = true;
      if (action === 'close-audit') { $('audit').hidden = true; ++auditSeq; auditController?.abort(); }
      if (action === 'audit-prev' || action === 'audit-next') { auditPage += action === 'audit-next' ? 1 : -1; run(audit); }
      if (action === 'add-rate') { const rates = readRates(); if (rates.length < 200) { rates.push({ model: '', price: '' }); submission = null; renderRates(rates); $('rates').lastElementChild.querySelector('input').focus(); } }
      if (action === 'keep') { cancelling = null; $('cancel').hidden = true; }
      if (action === 'confirm-cancel') run(cancel);
      if (action === 'prev' || action === 'next') { page += action === 'next' ? 1 : -1; run(load); }
    });
    controls();
    return { load, poll() { if (!busy && Date.now() >= nextPoll) return load(); },
      setBlocked(value) { blocked = value; controls(); }, leave() { ++epoch; ++seq; ++auditSeq; controller.abort(); readController?.abort(); auditController?.abort(); } };
  }
  root.ConversationRatesUi = { create };
})(window);
