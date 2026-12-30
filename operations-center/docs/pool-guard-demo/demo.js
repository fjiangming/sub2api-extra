'use strict';

function createPoolGuard(root,host = {}) {
  const P = PoolGuard;
  const A = P.alerts;
  const $ = selector => root.querySelector(selector);
  const $$ = selector => [...root.querySelectorAll(selector)];
  const nav = {
    home: ['服务总览', 'layout-dashboard'], pool: ['账号额度', 'layers'],
    quota: ['额度提醒','bell-ring'],
    policy: ['调度策略', 'sliders-horizontal'], quality: ['质量巡检', 'scan-line'],
    replay: ['模拟与回放', 'history'], log: ['消息与审计', 'bell']
  };
  const fpText = { match: '候选相符', mismatch: '候选不符', ranking: '仅排名', none: '未验证' };
  const green = '#128165', blue = '#4876cf', red = '#d84e4e';
  const drawer = $('#drawer');
  let s, page = 'home', gid = 11, running = true, changed = false, sequence = 0;
  let quotaTarget = 0, quotaCase = 'current';
  let accountType = 'all', poolScope = 0, alertOnly = false, searchTerm = '', chartRange = 30;
  let topic = 'all', logGroup = 0, delivery = 'all', logMax = 25, toastTimer, timer, chart, mainChartObserver;
  let probing = null, tester = 'normal', playTimer, run = null, timeMarker = 0;
  let replay = { mode: 'sim', case: 'empty', trace: 0, params: null, seed: null };
  const gNow = () => P.group(s, gid);
  const esc = text => String(text ?? '').replace(/[&<>"']/g, x => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[x]);
  const num = x => x == null ? '未知' : x.toLocaleString('zh-CN');
  const pct = (n, digits = 1) => n == null ? '暂无' : n.toFixed(digits) + '%';
  const val = n => n == null ? '待验证' : n;
  const money = n => n == null ? '未知' : '$' + n.toFixed(2);
  const span = t => t <= 0 ? '已到期' : t < 60 ? Math.ceil(t) + ' 秒' : t < 3600 ? Math.floor(t / 60) + ' 分' :
    t < 86400 ? Math.floor(t / 3600) + ' 时 ' + Math.floor(t % 3600 / 60) + ' 分' : Math.floor(t / 86400) + ' 天 ' + Math.floor(t % 86400 / 3600) + ' 时';
  const ago = t => t === s.time ? '刚刚' : span(s.time - t) + '前';
  const ico = (name, size = 16) => `<i data-lucide="${name}" width="${size}" height="${size}" aria-hidden="true"></i>`;
  const icons = () => window.lucide?.createIcons({ root, attrs: { 'stroke-width': 1.8 } });
  const flag = (text, color = 'muted', dot = false) => `<span class="flag ${color}">${dot ? '<i class="dot"></i>' : ''}${esc(text)}</span>`;
  function btn(action, title, icon = '', cls = '', attrs = '') {
    return `<button type="button" class="btn ${cls}" data-act="${action}" ${attrs}>${icon ? ico(icon) : ''}${esc(title)}</button>`;
  }
  const iconBtn = (action, title, icon, attrs = '') => btn(action, '', icon, 'icon-btn', `title="${esc(title)}" aria-label="${esc(title)}" ${attrs}`);
  const go = g => `data-g="${g.id}"`;
  const ref = (g, a) => `${go(g)} data-a="${a.id}"`;
  function select(name, entries, chosen, title = '', attrs = '') {
    return `<select name="${name}" aria-label="${esc(title || name)}" ${attrs}>${Object.entries(entries).map(([key, text]) =>
      `<option value="${esc(key)}" ${String(chosen) === key ? 'selected' : ''}>${esc(text)}</option>`).join('')}</select>`;
  }
  function groupSelect(name = 'group', selected = gid, any = false) {
    const entries = Object.fromEntries(s.groups.map(g => [g.id, g.name]));
    if (any) entries[0] = '全部分组';
    return select(name, entries, selected, '分组', 'class="group-select"');
  }
  function check(name, text, checked, attrs = '') {
    return `<label class="check"><input type="checkbox" name="${name}" ${checked ? 'checked' : ''} ${attrs}><span>${esc(text)}</span></label>`;
  }
  function toggle(name, title, checked, sub = '') {
    return `<label class="toggle-row"><span>${esc(title)}${sub ? `<small>${esc(sub)}</small>` : ''}</span>
      <input type="checkbox" role="switch" name="${name}" ${checked ? 'checked' : ''}></label>`;
  }
  function field(key, title, input) {
    return `<label class="field" data-field="${key}"><span>${esc(title)}</span>${input}</label>`;
  }
  function number(key, title, value, min, max, unit = '', step = 1) {
    return field(key, title, `<span class="number"><input type="number" name="${key}" aria-label="${esc(title)}" required min="${min}" max="${max}" step="${step}" value="${value}">${unit ? `<small>${esc(unit)}</small>` : ''}</span>`);
  }
  function choices(name, entries, chosen) {
    return `<div class="choices">${Object.entries(entries).map(([key, title]) =>
      `<label><input type="radio" name="${name}" value="${key}" ${chosen === key ? 'checked' : ''}><span>${esc(title)}</span></label>`).join('')}</div>`;
  }
  const desc = (title, sub = '') => `<b>${esc(title)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}`;
  const row = (name, text) => `<div class="kv"><span>${esc(name)}</span><strong>${text}</strong></div>`;
  function dataTable(headers, rows, id = '') {
    return `<div class="table-wrap"><table class="${id}"><thead><tr>${headers.map(h => `<th scope="col">${esc(h)}</th>`).join('')}</tr></thead>
      <tbody>${rows.map(r => `<tr ${r.attrs || ''}>${r.cells.map((c, j) => `<td data-label="${esc(headers[j])}"><div>${c}</div></td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  }
  const empty = title => `<div class="empty">${ico('inbox', 26)}${esc(title)}</div>`;
  function section(title, right = '', left = '') {
    return `<div class="section-head"><div class="inline"><h2>${esc(title)}</h2>${left}</div>${right ? `<div class="inline">${right}</div>` : ''}</div>`;
  }
  function note(title, body, tone = 'info') {
    return `<div class="note ${tone}">${ico(tone === 'danger' || tone === 'warn' ? 'triangle-alert' : tone === 'good' ? 'circle-check' : 'info', 18)}
      <div>${desc(title, body)}</div></div>`;
  }
  function notice(text) {
    clearTimeout(toastTimer);
    $('#toast').hidden = false;
    $('#toast').textContent = text;
    toastTimer = setTimeout(() => { $('#toast').hidden = true; }, 3350);
  }
  function formFooter(label, type = 'save') {
    return `<div class="form-end"><span class="form-feedback" role="alert"></span>
      <button type="submit" class="btn primary">${ico(type)}${esc(label)}</button></div>`;
  }
  function modal(title, subtitle, content, footer = '', wide = false) {
    $('#toast').hidden = true;
    drawer.className = wide ? 'wide' : '';
    drawer.innerHTML = `<header class="dialog-header"><div><h2 id="dialog-title">${esc(title)}</h2><small>${esc(subtitle)}</small></div>
      ${iconBtn('close', '关闭', 'x')}</header><div class="dialog-body">${content}</div>${footer ? `<footer>${footer}</footer>` : ''}`;
    if (!drawer.open) drawer.showModal();
    drawer.querySelector('.dialog-body').scrollTop = 0;
    icons();
  }
  function close() {
    if (drawer.open) drawer.close();
    drawer.innerHTML = '';
  }
  function confirmBox(title, detail, act, label, attrs = '') {
    modal(title, '仅作用于当前离线演示', `<p>${esc(detail)}</p>`,
      btn('close', '取消') + btn(act, label, 'check', 'primary', attrs));
  }
  function renderMast() {
    $('#nav').innerHTML = Object.entries(nav).map(([key, [label, icon]]) => btn('nav', label, icon, 'nav-tab', `data-to="${key}" ${page === key ? 'aria-current="page"' : ''}`)).join('');
    $('#tools').innerHTML = `<span class="demo">${ico('flask-conical', 14)}离线演示</span>
      ${iconBtn('settings', '监控与通知设置', 'settings-2')}${iconBtn('reset', '重置演示', 'rotate-ccw')}`;
  }
  function top() {
    const cfg = ['policy','quality','quota'].includes(page);
    const titles = { home: '全站可用性', pool: '账号与额度', quota:'订阅额度提醒', policy: '智能调度', quality: '服务质量巡检', replay: '模拟与回放', log: '消息与审计' };
    const clock = `<div class="clock"><span class="dot ${running ? 'live' : ''}"></span><span id="ts">${P.fmt(s.time)}</span>
      <span>· ${s.settings.tick}s</span>${iconBtn('pause', running ? '暂停时钟' : '继续时钟', running ? 'pause' : 'play')}
      ${iconBtn('tick', '推进模拟时间 60 秒', 'step-forward')}</div>`;
    let actions = '';
    if (page === 'home' || page === 'policy') actions = btn('freeze', s.frozen ? '解除冻结' : '冻结执行', s.frozen ? 'shield-check' : 'shield-off', s.frozen ? 'warn-btn' : '') +
      btn('incident', '故障演练', 'circle-play', 'primary');
    if (page === 'pool') actions = btn('quota-group', '额度提醒设置', 'bell-ring','',`data-g="${poolScope || gid}"`);
    if (page === 'quota') actions = btn('quota-list','低额清单','list-filter') + btn('settings','全站默认值','settings-2');
    if (page === 'quality') actions = btn('prompt', '全局题目与指纹库', 'settings-2');
    if (page === 'log') actions = btn('send', '模拟通知', 'send') + btn('settings', '通知设置', 'settings-2');
    if (page === 'replay') actions = flag('隔离计算 · 不执行变更', 'info');
    $('#top').innerHTML = `<div class="titlebar"><div class="title-left"><h1>${titles[page]}</h1>
      ${cfg ? groupSelect() : ''}${page !== 'replay' ? clock : ''}</div><div class="actions">${actions}</div></div>
      ${s.frozen ? `<div class="freeze-band">${ico('shield-alert')}全站执行已冻结 · 保留监控，暂停巡检、启用、调优与自动回收。${btn('freeze', '解除冻结', '', 'link')}</div>` : ''}`;
  }
  function stat(label, value, caption, icon, tone = '', extra = '') {
    return `<div class="stat"><div class="stat-head">${ico(icon, 16)}${esc(label)}</div><div class="stat-value ${tone}">${value}</div>
      <div class="caption">${caption}</div>${extra}</div>`;
  }
  const stats = list => `<div class="stats" style="--items:${list.length}">${list.join('')}</div>`;
  function plot(el, option, handler) {
    if (!el || !window.echarts) return;
    chart = echarts.init(el, null, { renderer: 'svg' });
    chart.setOption({
      animation: false, textStyle: { fontFamily: 'Inter, Segoe UI, Microsoft YaHei, sans-serif', color: '#66756f', fontSize: 11 },
      grid: { top: 15, bottom: 26, left: 39, right: 12 },
      tooltip: { trigger: 'axis', confine: true, backgroundColor: '#fff', borderColor: '#dfe7e1', textStyle: { color: '#20332b', fontSize: 12 } },
      ...option
    });
    if (handler) chart.on('click', handler);
    mainChartObserver = new ResizeObserver(() => chart?.resize());
    mainChartObserver.observe(el);
  }
  function dispose() {
    mainChartObserver?.disconnect();
    chart?.dispose();
    chart = mainChartObserver = null;
  }
  const xAxis = (values, interval) => ({ type: 'category', data: values, boundaryGap: false,
    axisLine: { show: false }, axisTick: { show: false }, axisLabel: { interval, hideOverlap: true, fontSize: 11, margin: 11 } });
  const yAxis = (opt = {}) => ({ type: 'value', min: 0, minInterval: 1, splitNumber: 4, axisLabel: { fontSize: 11 },
    splitLine: { lineStyle: { color: '#e8ece9', type: 'dashed' } }, ...opt });
  const line = (name, data, color, fill, extra = {}) => ({ name, type: 'line', data, showSymbol: false,
    smooth: 0.24, color, lineStyle: { width: 2, color }, itemStyle: { color },
    areaStyle: fill ? { color, opacity: fill } : undefined, ...extra });
  function legend(labels) {
    return `<div class="legend">${labels.map(([label, color]) => `<span><i style="--series:${color}"></i>${esc(label)}</span>`).join('')}</div>`;
  }
  function history(g) {
    const bits = [];
    for (let j = 29; j >= 0; j--) {
      const m = P.sum(g.series.slice(-12 * (j + 1), j ? -12 * j : undefined));
      const tone = !g.p.monitor || m.missing || !m.n ? 'muted' : m.rate >= g.p.error ? 'danger' : m.rate > g.p.recover ? 'warn' : 'good';
      bits.push(`<i class="${tone}" title="${P.fmt(s.time - j * 60).slice(0, 5)} · ${tone === 'muted' ? '无数据' : pct(100 - m.rate) + ' 成功'}"></i>`);
    }
    return `<div class="uptime" role="img" aria-label="近 30 分钟每分钟成功率">${bits.join('')}</div>`;
  }
  const acctType = a => a.type === 'key' ? 'API Key' : 'OAuth · ' + a.plan;
  const groupName = g => `<button type="button" class="cell-name" data-act="detail" ${go(g)}>${desc(g.name, g.model)}</button>`;
  const accountName = (g, a) => `<button type="button" class="cell-name" data-act="account" ${ref(g,a)}>${desc(a.name, '#' + a.id + ' · ' + acctType(a))}</button>`;
  const scoreTag = q => `<span class="score ${q.points === null ? 'muted' : q.fp === 'mismatch' ? 'danger' : q.reason ? 'warn' : 'good'}">${q.points ?? '未知'}</span>`;
  const colored = (msg, tone) => `<span class="${tone}">${esc(msg)}</span>`;
  function counts(g, type) {
    const rows = g.accounts.filter(a => a.type === type);
    return rows.length ? `<b>${rows.filter(a => !P.unavailable(g, a)).length}</b><span class="sub"> / ${rows.length}</span>` : '<span class="sub">无</span>';
  }
  function home() {
    const watched = s.groups.filter(g => g.p.monitor);
    const known = watched.filter(g => !P.metrics(g).missing);
    const complete = known.filter(g => !P.metrics(g,300).missing);
    const band = P.sum(complete.flatMap(g => g.series.slice(-60)));
    const healthy = watched.filter(g => P.health(s, g).level === 'good').length;
    const failures = watched.filter(g => P.health(s, g).level === 'danger').length;
    const reserve = known.reduce((n, g) => n + P.decision(s, g).eligible.length, 0);
    const available = [...new Map(known.flatMap(P.ready).map(a => [a.id, a])).values()];
    const leases = s.groups.reduce((n, g) => n + g.leases.filter(l => l.opened).length, 0);
    const lost = P.unique(s).filter(({ a }) => a.auth === 'revoked');
    const pending = lost.filter(({ a }) => !a.ack).length;
    const uncovered = s.groups.filter(g => P.gaps(s,g).length).length;
    const ratio = P.percent(band.own, band.key + band.own);
    const list = [
      stat('正常分组', `${healthy}<em>/ ${s.groups.length}</em>`, `${colored(failures + ' 异常', failures ? 'danger' : 'good')} · ${s.groups.length - known.length} 未覆盖 · ${known.length - healthy - failures} 观察`, 'layers'),
      stat('请求成功率', band.n ? pct(100 - band.rate, 2) : '暂无', `近 5 分钟 · ${complete.length} 组 · ${num(band.n)} 次`, 'activity'),
      stat('自营承接占比', pct(ratio), `成功 ${num(band.own)} · 外采 ${num(band.key)}`, 'chart-pie', '',
        ratio == null ? '' : `<div class="share"><i style="width:${ratio}%"></i></div>`),
      stat('可用账号', available.length, `自营 ${available.filter(a => a.type === 'oauth').length} · 供应商 ${available.filter(a => a.type === 'key').length}`, 'server'),
      stat('合规冷备', reserve, `托管中 ${leases} · 自动策略 ${watched.filter(g => g.p.mode === 'auto').length} 组`, 'shield-check', 'good')
    ];
    const events = s.events.filter(e => !['test', 'config'].includes(e.topic)).slice(0, 4);
    const low = lowSubscriptions();
    const groupTable = dataTable(['分组 / 模型', '状态', '成功率 · 5m', '近 30 分钟', 'OAuth 可用', 'Key 可用', '合规冷备', '执行模式', '操作'], s.groups.map(g => {
      const d = P.decision(s, g), m = P.metrics(g, 300);
      const stale = !g.p.monitor || d.h.m.missing;
      return { attrs: `data-row="${g.id}"`, cells: [groupName(g), flag(d.h.label, d.h.level, true),
        stale || !m.n || m.missing ? '未知' : `<b class="${d.h.level === 'danger' ? 'danger' : ''}">${pct(100 - m.rate, 2)}</b><small>${num(m.n)} 次</small>`,
        history(g), stale ? '未知' : counts(g, 'oauth'), stale ? '未知' : counts(g, 'key'),
        stale ? '未知' : `<b>${d.eligible.length}</b><span class="sub"> / ${g.p.cold.length}</span>`,
        P.modes[g.p.mode], btn('detail', d.h.level === 'danger' ? '查看建议' : '详情', '', d.h.level === 'danger' ? 'tinted compact' : 'link', go(g))] };
    }), 'groups');
    $('#workspace').innerHTML = stats(list) + `<div class="overview-split band">
      <section class="flow">
        ${section('请求趋势', select('range', { 15: '近 15 分钟', 30: '近 30 分钟', 60: '近 1 小时' }, chartRange, '请求趋势时间'), '<span class="sub">次 / 分钟</span>')}
        ${legend([['自营 OAuth', green], ['供应商 Key', blue], ['服务失败', red]])}
        <div id="traffic" class="chart" role="img" aria-label="每分钟自营成功、供应商成功与失败请求数"></div>
      </section>
      <section class="feed">
        ${section('调度动态', btn('to-log', '全部', 'arrow-up-right', 'link reverse'),lost.length ?
          btn('auth-list',pending ? '401 待确认 ' + pending : '待重授权 ' + lost.length,'',pending ? 'alert-link danger' : 'alert-link warn') : '')}
        <div class="feed-list">${events.map(e => {
          const g = P.group(s, e.gid);
          return `<button type="button" class="feed-item" data-act="${e.topic === 'incident' ? 'detail' : 'message'}" data-e="${e.id}" ${g ? go(g) : ''}>
            <span class="feed-icon ${e.level}">${ico(e.topic === 'quota' ? 'gauge' : e.topic === 'quality' ? 'scan-line' : e.level === 'danger' ? 'triangle-alert' : e.level === 'muted' ? 'wifi-off' : 'git-pull-request', 17)}</span>
            <span>${desc(e.title, g?.name || '全站')}</span><time>${P.fmt(e.at)}</time></button>`;
        }).join('') || empty('暂无动态')}</div>
      </section></div>
      <section class="band results">${section('分组健康',
        btn(low.length ? 'quota-list' : 'quota-group',low.length ? '订阅低额 ' + low.length + ' 个' : '额度提醒','bell-ring',low.length ? 'alert-link warn' : 'link') +
        btn('open-policy', '配置策略', 'sliders-horizontal', 'link'),
        flag(watched.length + ' 组监控中', 'muted') + (uncovered ? btn('gaps', '保障缺口 ' + uncovered + ' 组', 'shield-alert', 'alert-link warn') : ''))}${groupTable}</section>`;
    const rows = [];
    for (let i = chartRange - 1; i >= 0; i--) {
      const entries = watched.map(g => g.series.slice(-12 * (i + 1), i ? -i * 12 : undefined)).filter(rs => rs.every(r => !r.missing));
      rows.push(entries.length ? P.sum(entries.flat()) : { own: null, key: null, bad: null });
    }
    plot($('#traffic'), {
      xAxis: xAxis(rows.map((_, i) => P.fmt(s.time - (chartRange - 1 - i) * 60).slice(0, 5)), Math.ceil(chartRange / (innerWidth < 600 ? 4 : 7)) - 1),
      yAxis: yAxis(),
      series: [line('自营 OAuth', rows.map(r => r.own), green, 0.14),
        line('供应商 Key', rows.map(r => r.key), blue, 0.09),
        line('服务失败', rows.map(r => r.bad), red, 0.13)]
    });
  }

  function showGaps() {
    const rows = s.groups.map(g=>({ g,reasons:P.gaps(s,g) })).filter(r=>r.reasons.length);
    modal('保障缺口','当前请求成功，不代表有足够的备用容量',
      dataTable(['分组','执行模式','待处理','操作'],rows.map(({g,reasons})=>({ cells:[
        groupName(g),P.modes[g.p.mode],`<div class="gap-reasons">${reasons.map(esc).join('<br>')}</div>`,
        btn('policy-group','配置策略','','link',go(g))
      ] }))),btn('close','关闭'),true);
  }
  function authList() {
    const list = P.unique(s).filter(({a}) => a.auth === 'revoked').sort((x,y) => Number(x.a.ack) - Number(y.a.ack) || y.a.authAt - x.a.authAt);
    modal('订阅凭据撤销 · 401','仍未复核的账号 · 按凭据归属去重',
      dataTable(['账号','所属分组','发现时间','处理状态','操作'],list.map(({g,a}) => {
        const e = s.events.find(x => x.topic === 'auth' && x.ids.includes(a.id) && x.epoch === a.credentialEpoch);
        return { cells:[accountName(g,a), g.name, P.fmt(a.authAt), a.ack ? flag('待重授权','warn') : flag('P1 待确认','danger'),
          e ? btn('message','告警','','link',`data-e="${e.id}"`) : btn('account','详情','','link',ref(g,a))] };
      })),btn('close','关闭'),true);
  }
  function margin(label, value, end, stale) {
    const level = value <= 10 ? 'danger' : value <= 25 ? 'warn' : 'good';
    if (value == null) return '未知';
    return `<div class="remaining ${stale ? 'muted' : level}"><div><b>${pct(value, 0)}</b><span>${stale ? '历史' : span(end - s.time)}</span></div>
      <progress value="${value}" max="100" aria-label="${label}余量"></progress></div>`;
  }
  function state(g, a) {
    if (a.auth === 'revoked') return flag('凭据撤销 401','danger',true);
    if (P.blocked(a)) return flag(P.blocked(a), 'muted');
    if (a.managed) return flag('托管开启', 'info');
    if (a.on) return g.condition === 'stale' ? flag('未知') : P.unavailable(g, a) ? flag('开 · 不可用', 'warn') : flag('常开', 'good');
    return g.p.cold.includes(a.id) ? flag('白名单冷备', 'info') : flag('调度关闭');
  }
  function pool() {
    const src = poolScope ? P.group(s, poolScope).accounts.map(a => ({ g: P.group(s, poolScope), a })) : P.unique(s);
    const own = src.filter(x => x.a.type === 'oauth'), suppliers = src.filter(x => x.a.type === 'key');
    const summary = [
      stat('自营 OAuth', own.length, `含订阅池 ${own.filter(x => P.isSub(x.a)).length} 个`, 'layers'),
      stat('供应商 Key', suppliers.length, `常开 ${suppliers.filter(x => x.a.on && !x.a.managed).length} · 备用授权 ${suppliers.filter(x => x.g.p.cold.includes(x.a.id)).length}`, 'key-round'),
      stat('账号提醒', src.filter(x => P.warnings(s, x.g, x.a).length).length, '含凭据、额度与过期快照', 'bell-ring', 'warn'),
      stat('即将重置', own.filter(({g,a}) => P.warnings(s,g,a).includes('窗口即将重置')).length, `未来 ${s.settings.resetSoon} 分钟`, 'timer-reset')
    ];
    $('#workspace').innerHTML = stats(summary) + `<section class="band results">
      <div class="bar"><div class="inline">${choices('type', { all: '全部账号', oauth: '自营 OAuth', key: '供应商 Key' }, accountType)}${groupSelect('pool-group', poolScope, true)}</div>
      <div class="inline">${check('alert', '仅看提醒', alertOnly)}
      <label class="search">${ico('search')}<input type="search" aria-label="搜索账号" placeholder="账号、ID 或分组" value="${esc(searchTerm)}"></label></div></div>
      <div id="accounts"></div></section>`;
    renderAccounts(src);
  }
  function renderAccounts(src) {
    src ??= poolScope ? P.group(s, poolScope).accounts.map(a => ({ g: P.group(s, poolScope), a })) : P.unique(s);
    const rows = src.filter(({ g, a }) => (accountType === 'all' || a.type === accountType) &&
      (!alertOnly || P.warnings(s, g, a).length) && `${a.name} ${a.id} ${g.name} ${a.plan} ${a.route}`.toLowerCase().includes(searchTerm.trim().toLowerCase()));
    const headers = ['账号', '分组', '调度 / 优先级', '5h 剩余 · 重置', '7d 剩余 · 重置', '积分 / 余额', '质量', '提醒', '操作'];
    if (accountType === 'key') headers.splice(3, 3, '线路', '采购倍率', '余额');
    if (accountType === 'all') headers.splice(3, 2, '5h 剩余 · 重置 / 线路', '7d 剩余 · 重置 / 倍率');
    $('#accounts').innerHTML = `<div class="summary-line">${rows.length} 个账号 · ${poolScope ? '当前分组' : '跨组去重'} · 最近采样 ${P.fmt(s.time)}</div>` + (rows.length ? dataTable(headers, rows.map(({ g, a }) => {
      const alerts = P.warnings(s, g, a), stale = alerts.includes('快照过期') || !a.active;
      const resource = a.type === 'oauth' ? [
        margin('5h', a.left5, a.reset5, stale), margin('7d', a.left7, a.reset7, stale),
        g.platform === 'OpenAI' ? desc(a.credit == null ? '未知' : a.credit + ' 积分', '重置卡 ' + (a.cards == null ? '未知' : a.cards + ' 张')) : '不适用'
      ] : [a.route, '× ' + a.ratio.toFixed(2), `<b class="${alerts.includes('余额不足') ? 'danger' : ''}">${money(a.balance)}</b><small>USD</small>`];
      return { attrs: `data-aid="${a.id}"`, cells: [accountName(g,a), a.shared ? desc('跨组共享', a.groups.map(id => '#' + id).join(' / ')) : g.name,
        state(g, a) + `<small>优先级 ${a.priority}</small>`, ...resource, scoreTag(P.score(s,g,a)),
        alerts.length ? `<span class="warn">${esc(alerts[0])}${alerts.length > 1 ? ' +' + (alerts.length - 1) : ''}</span>` : colored('无', 'sub'),
        btn('account', '详情', '', 'link', ref(g, a))] };
    }), 'accounts') : empty('没有匹配的账号'));
  }

  function showAccount(g, a) {
    const q = P.score(s, g, a), alerts = P.warnings(s, g, a);
    const stale = alerts.includes('快照过期') || !a.active;
    const next = a.on ? 'adjust' : 'cold';
    const check = P.check(s, g, a, next);
    const predicted = Math.min(a.left5 / a.burn5, a.left7 / a.burn7) * 3600;
    const managed = g.leases.find(l => l.id === a.id);
    const quota = a.type === 'oauth' ?
      row('5h 剩余 / 距重置', margin('5h', a.left5, a.reset5, stale)) +
      row('7d 剩余 / 距重置', margin('7d', a.left7, a.reset7, stale)) +
      row('按当前速度预计耗尽', stale || !a.on || a.left5 == null || a.left7 == null ? '未知' : predicted < Math.min(a.reset5, a.reset7) - s.time ? span(predicted) : '先发生窗口重置') +
      (g.platform === 'OpenAI' ? row('Codex 可消费积分', a.credit == null ? '未知' : a.credit + ' 积分') +
      row('独立重置卡', a.cards == null ? '未知' : a.cards ? `${a.cards} 张 · ${a.cardExpiry <= s.time ? '已到期' : span(a.cardExpiry - s.time) + '后到期'}` : '无') : '') :
      row('供应商 / Key 余额', a.route + ' · ' + money(a.balance)) + row('计费倍率 / 策略上限', '×' + a.ratio.toFixed(2) + ' / ×' + g.p.maxRate) +
      row('原账号地址', esc(a.url)) + row('检测授权', a.direct ? '仅服务端引用 · 未展示凭据' : '未绑定');
    const parts = q.parts.map(([key, points, w]) => row(`${key} · 权重 ${w}`, points.toFixed(1))).join('');
    modal(a.name, `#${a.id} · ${acctType(a)} · ${g.name}`,
      `<div class="inline">${state(g,a)}${a.shared ? flag('影响 ' + a.groups.length + ' 个分组', 'warn') : ''}
      ${flag(P.isSub(a) ? '订阅优先池' : g.platform === 'OpenAI' ? '常规池' : g.platform, 'info')}</div>
      ${a.auth === 'revoked' ? authPanel(g,a) : alerts.length ? note('资源提醒', alerts.join(' · '), 'warn') : ''}
      ${section('额度与限额', '<span class="sub">' + (a.sampled == null ? '待重新采样' : ago(a.sampled) + '采样') + '</span>')}
      ${quota}${row('账号有效期剩余', span(a.expiry - s.time))}
      ${section('调度资格')}${row('并发占用 / 上限', a.inflight + ' / ' + a.capacity)}${row('优先级', String(a.priority))}
      ${row(a.on ? '优先级授权' : '冷备启用授权', g.p[next].includes(a.id) ? '已授权' : '未授权')}
      ${row('门槛评估', managed ? '托管中' : check.reason ? colored(check.reason, 'warn') : colored('通过', 'good'))}
      ${section('质量证据', scoreTag(q))}${row('业务样本 / 首字 P95', num(a.samples) + ' 次 · ' + a.ttft + ' ms')}
      ${row('输出速度', a.tps + ' TPS')}${parts}${row('指纹门槛', fpText[q.fp])}
      ${row('鹈鹕 · 最近 5 次', pct(q.pelican, 0))}${row('探测通道', P.probeBlock(g,a) || (a.type === 'key' ? '原 URL / Key · 模拟' : '主站定向适配 · 模拟'))}
      ${managed ? managedRows(g, [managed]) : ''}`,
      btn('quality-group', '质量巡检', 'scan-line', '', go(g)) + btn('policy-group', '调度范围', 'sliders-horizontal', 'primary', go(g)));
  }

  function authPanel(g, a) {
    if (a?.auth !== 'revoked') return '';
    const bind = `${ref(g,a)} data-epoch="${a.credentialEpoch}"`;
    return note('凭据撤销 · 401 · P1', 'Token revoked (401): Encountered invalidated oauth token for user, failing request','danger') +
      row('网关状态', 'error · 关调度 · 禁止自动重开') + row('告警状态', a.ack ? '已确认 · 待重新授权' : '未确认 · ' + P.fmt(a.authAt)) +
      `<div class="inline">${a.ack ? '' : btn('ack','确认告警','check-check','',bind)}
        ${btn('reauth','演示人工重授权后复核','shield-check','tinted',bind + (s.frozen || a.shared || a.managed ? ' disabled' : ''))}</div>`;
  }
  function candidates(g, rows) {
    if (!rows.length) return empty('本组无关闭调度的账号');
    return dataTable(['关闭调度账号', '质量分', '倍率', '评估结果'], rows.map((r, i) => ({ cells: [
      accountName(g, r.a), scoreTag(r.q), r.a.type === 'oauth' ? '自营' : '×' + r.a.ratio.toFixed(2),
      r.reason ? flag(r.reason, 'muted') : flag(i ? '候选 ' + (i + 1) : '首选', 'good')
    ] })), 'candidates');
  }
  function managedRows(g, leases = g.leases) {
    if (!leases.length) return '';
    return section('托管变更') + leases.map(l => {
      const reason = P.releaseBlock(s, g, l);
      return `<div class="lease"><div>${desc(accountLabel(g, l.id), '动作 #' + l.event + ' · ' + (l.opened ? '冷备启用' : '优先级 ' + l.old + ' → ' + l.priority) + ' · ' + P.fmt(l.deadline) + ' 复核')}
        ${reason ? colored(reason, 'warn') : ''}</div>
        ${btn('undo', '撤回', 'undo-2', 'compact', `${go(g)} data-a="${l.id}" ${reason ? 'disabled' : ''}`)}</div>`;
    }).join('');
  }
  const accountLabel = (g, id) => (P.account(g,id)?.name || '未知') + ' #' + id;
  function showGroup(g) {
    const d = P.decision(s,g), m = d.h.m, p = g.p;
    const targets = d.targets.map(x => accountLabel(g,x.a.id));
    const tune = P.tuning(s,g);
    const labels = [
      ['服务请求', m.missing ? '未知' : num(m.n)], ['失败', m.missing ? '未知' : num(m.bad)],
      ['已剔除客户端错误', num(m.invalid)], ['错误率', m.missing ? '未知' : pct(m.rate)]
    ];
    const action = d.targets.length ? btn('approve', '审核启用 ' + d.targets.length + ' 个冷备', 'power', 'primary', go(g)) :
      tune ? btn('approve-tune', '审核调优', 'list-ordered', 'primary', go(g)) : btn('to-sim', '模拟调度', 'circle-play', 'primary', go(g));
    const evidence = d.h.m.missing ? '等待完整采样' : `订阅池 ${P.ready(g).filter(P.isSub).length} · 常规池 ${P.ready(g).filter(a => !P.isSub(a)).length}`;
    modal(g.name, `#${g.id} · ${g.model} · ${p.win} 秒观测窗口`,
      `<div class="inline">${flag(d.h.label,d.h.level,true)}${flag(P.modes[p.mode])}${flag('策略 v' + g.policyVersion, 'info')}</div>
      <div class="quick">${labels.map(([title, v]) => `<div><small>${title}</small><b>${v}</b></div>`).join('')}</div>
      ${note(d.h.reason, targets.length ? '建议启用 ' + targets.join('、') + '。' + d.eligible.length + ' 个合规候选按质量排序。' :
        tune ? '建议调高 ' + tune.a.name + ' 的调度优先级。' : d.stop !== d.h.reason ? '执行判断：' + d.stop :
        d.opened ? (g.stable == null ? '服务与主力池分别核验，暂不自动回收。' : '主力已稳定 ' + (s.time - g.stable) + ' 秒，目标 ' + p.stable + ' 秒。') :
        d.eligible.length ? '首选冷备：' + d.eligible[0].a.name + ' · ' + d.eligible[0].q.points + ' 分。' : '未配备合规冷备。', d.h.level)}
      ${row('当前可用 / 总数', m.missing ? '未知' : P.ready(g).length + ' / ' + g.accounts.length)}
      ${g.platform === 'OpenAI' ? row('订阅优先 · 新请求', evidence) : ''}
      ${row('单次 / 在用上限', p.batch + ' / ' + p.max + ' 个')}${row('恢复条件', '错误率 ≤ ' + p.recover + '% · ' + span(p.stable))}
      ${managedRows(g)}${section('冷备评估', flag(d.eligible.length + ' 个合规', d.eligible.length ? 'good' : 'warn'))}
      ${candidates(g,d.rows)}
      ${section('常开账号')}${dataTable(['账号', '调度', '质量分', '优先级'], g.accounts.filter(a => a.on && !a.managed).map(a => ({ cells: [accountName(g,a), state(g,a), scoreTag(P.score(s,g,a)), a.priority] })), 'candidates')}`,
      btn('policy-group', '调度策略', 'sliders-horizontal', '', go(g)) + action, true);
  }
  function approval(g, kind) {
    const open = kind === 'open', d = P.decision(s,g);
    const targets = open ? d.targets : [P.tuning(s,g)].filter(Boolean);
    if (!targets.length) return showGroup(g);
    const messages = targets.map(({a,q}) => row(accountLabel(g, a.id),
      `${q.points} 分 · ${open ? '关 → 开' : '调优'} · ${a.priority} → ${!open || g.p.tune && g.p.adjust.includes(a.id) ? Math.max(0, a.priority - g.p.step) : a.priority}`)).join('');
    modal(open ? '审核启用冷备' : '审核优先级调整', g.name + ' · 策略 v' + g.policyVersion + ' · 模拟变更',
      note(open ? '分组异常' : '同池质量优先', d.h.reason, open ? 'warn' : 'info') + messages +
      row('动作后复核', P.fmt(s.time + g.p.lease)) + row('消息渠道', esc(globalRecipients())) +
      row('未授权账号', '保持原状态'),
      btn('detail', '返回', 'arrow-left', '', go(g)) + btn('commit', open ? '确认模拟启用' : '确认模拟调优', 'check', 'primary',
        `${go(g)} data-kind="${kind}" data-sign="${P.signature(g,targets)}"`));
  }

  const selectedIds = (data, key) => data.getAll(key).map(Number);
  const tickBox = (name, a, list, reason, title) => check(name, '', list.includes(a.id),
    `value="${a.id}" aria-label="${esc(a.name + ' · ' + title)}" ${reason ? `disabled title="${esc(reason)}"` : ''}`);
  function monitorLabel(g) {
    return `<span class="sub">#${g.id} · ${g.platform} · ${g.model}</span>`;
  }

  function policy() {
    const g = gNow(), p = g.p;
    const aRows = g.accounts.map(a => {
      const reason = P.blocked(a);
      const q = P.score(s, g, a);
      return { attrs: `data-row-a="${a.id}"`, cells: [
        accountName(g, a), state(g, a), `${scoreTag(q)}<small>${esc(fpText[q.fp])}</small>`, `<b>${a.priority}</b>`,
        tickBox('cold', a, p.cold, reason || a.on && !a.managed && '常开账号', '可启用'),
        tickBox('adjust', a, p.adjust, reason, '可调优'), `<span class="gate" data-gate="${a.id}"></span>`
      ] };
    });
    $('#workspace').innerHTML = `<form id="policy" class="edit-page">
      <div class="band bar"><div class="inline">${monitorLabel(g)}${flag('策略 v' + g.policyVersion, 'info')}${toggle('monitor','监控',p.monitor)}</div>
      <div class="inline">${choices('mode',P.modes,p.mode)}${btn('trial','试算策略', 'play', '', go(g))}</div></div>
      <div class="band editor-grid"><section class="matrix">
        <div id="preview"></div>
        ${section('调度授权范围', btn('clear-cold', '清空冷备授权', 'list-x', 'link'), '<span id="allow-count" class="sub"></span>')}
        ${dataTable(['账号', '调度状态', '质量', '优先级', '可启用', '可调优', '资格判断'], aRows, 'policy-table')}
        <div class="subline">${ico('lock-keyhole', 15)}未勾选的账号不变更 · 手工锁定、停用、跨组共享始终排除</div>
        <div id="lease-list">${managedRows(g)}</div>
        ${g.platform === 'OpenAI' ? gatewayNote(g) : ''}
      </section>
      <aside class="settings-column">
        ${section('触发条件', '<span class="sub">任一命中</span>')}
        <div class="grid2">
          ${field('win','滚动窗口', select('win',{30:'30 秒',60:'60 秒',120:'2 分钟',300:'5 分钟'},p.win,'滚动窗口'))}
          ${number('n','最少有效请求',p.n,1,1000,'次')}
          ${number('error','错误率达到',p.error,0.1,100,'%',0.1)}
          ${number('streak','连续失败',p.streak,1,200,'次')}
          ${number('empty','无可用容量持续',p.empty,5,600,'秒',5)}
          ${number('cool','动作冷却',p.cool,5,1800,'秒',5)}
        </div>
        ${g.platform === 'OpenAI' && g.accounts.some(P.isSub) ? `${section('订阅凭据撤销 · 401')}
        ${toggle('authNotify','单账号即时提醒',p.authNotify,'独立于分组错误率与冷备授权')}
        ${number('floor','撤销后保底可用数',p.floor,0,20,'个')}` : '<input type="hidden" name="floor" value="0">'}
        ${section('冷备与质量门槛')}
        <div class="grid2">
          ${number('batch','单次最多启用',p.batch,1,10,'个')}
          ${number('max','同时托管上限',p.max,1,30,'个')}
          ${number('minScore','最低质量分',p.minScore,0,100,'分')}
          ${number('reserve','自营窗口保留',p.reserve,0,99,'%')}
          ${number('minBalance','Key 余额保留',p.minBalance,0,10000,'USD',0.1)}
          ${number('maxRate','Key 倍率上限',p.maxRate,0,100,'倍',0.01)}
        </div>
        ${section('优先级与回收')}
        ${toggle('tune','质量优先调优',p.tune,'仅授权账号 · 数值越小越优先')}
        <div class="grid2">
          ${number('step','单次提升',p.step,1,30,'级')}
          ${number('lease','托管复核期',p.lease,60,86400,'秒',5)}
          ${number('recover','恢复错误率上限',p.recover,0,99,'%',0.1)}
          ${number('stable','连续稳定时长',p.stable,10,3600,'秒',5)}
        </div>
      </aside></div>${formFooter('保存分组策略')}</form>`;
    previewPolicy();
  }
  function gatewayNote(g) {
    const own = g.accounts.filter(a => a.on && P.isSub(a));
    const other = g.accounts.filter(a => a.on && !P.isSub(a));
    return `<div class="native">${section('网关选路', btn('route', '规则详情', 'arrow-up-right', 'link', go(g)), flag('订阅优先', 'good'))}
      <div class="path"><div>${desc('① 订阅池 · ' + own.length, own.map(a => a.name).join('、') || '无符合条件账号')}</div>
      ${ico('arrow-right')}<div>${desc('② 常规池 · ' + other.length, other.map(a => a.name).join('、') || '无常开兜底')}</div></div></div>`;
  }
  function routeDetails(g) {
    modal('订阅优先的实际范围', 'OpenAI · 实验调度已开启 · 选路示意',
      note('有席位才会承接', '新请求进入负载均衡时，先尝试符合条件的订阅账号。无可用席位才会尝试常规账号。', 'info') +
      section('已开调度的账号') + dataTable(['账号', '分类', '当前状态'], g.accounts.filter(a => a.on).map(a => ({ cells:
        [accountName(g, a), P.isSub(a) ? '订阅池' : '常规池', state(g,a)] })), 'candidates') +
      section('边界') + '<ul><li>订阅池要求 OpenAI OAuth，套餐非空且不是 free 或 abnormal。</li><li>会话、前序响应和任务归属可能先命中其他账号。两池都满时可能排队。</li><li>关调度、熔断冷却或不支持请求模型的 Key 不可兜底。上游报错不等于本次请求一定切换成功。</li></ul>',
      btn('close','关闭'));
  }
  function policyDraft(form) {
    const data = new FormData(form);
    const p = { ...gNow().p };
    for (const [key, value] of Object.entries(p)) {
      if (Array.isArray(value)) p[key] = selectedIds(data,key);
      else if (typeof value === 'boolean') p[key] = data.has(key);
      else p[key] = typeof value === 'number' ? Number(data.get(key)) : data.get(key);
    }
    return p;
  }
  function previewPolicy() {
    const form = $('#policy');
    if (!form || form.querySelector(':invalid')) return;
    const p = policyDraft(form), g = { ...gNow(), p };
    const d = P.decision(s,g), h = d.h, tune = P.tuning(s,g);
    const plan = d.targets.length ? (p.mode === 'review' ? '待审核启用' : '计划自动启用') + ' · ' + d.targets.map(x => x.a.name).join('、') :
      tune ? '建议调优 · ' + tune.a.name : d.stop;
    $('#preview').innerHTML = `<div class="decision ${h.level}"><div><div class="inline">${flag(h.label, h.level, true)}
      <b>${esc(plan)}</b></div><small>${esc(h.reason)} · 合规 ${d.eligible.length} 个 / 质量优先</small></div>
      ${!changed ? btn('detail','查看建议','chevron-right','link reverse',go(g)) : flag('未保存','warn')}</div>`;
    $('#allow-count').textContent = `可启用 ${p.cold.length} · 可调优 ${p.adjust.length}`;
    for (const a of g.accounts) {
      const r = P.check(s,g,a, a.on ? 'adjust' : 'cold');
      const label = a.managed ? '已托管' : r.reason || (a.on ? p.tune ? '允许调优' : '调优未开' : '合规冷备');
      $(`[data-gate="${a.id}"]`).innerHTML = colored(label, !r.reason && (!a.on || p.tune) ? 'good' : 'sub');
    }
    icons();
  }

  function trial(g,kind = 'empty') {
    const form = $('#policy');
    if (!form.reportValidity()) return;
    const p = policyDraft(form);
    if (p.recover >= p.error) return error(form,'恢复错误率必须低于触发错误率');
    if (p.batch > p.max) return error(form,'单次启用不能超过托管上限');
    const trace = P.record(s,g,'策略草稿');
    const before = P.project(trace,null,kind,'sim');
    const after = P.project(trace,p,kind,'sim');
    const summary = (name,plan,mode) => {
      const review = plan.points.find(x=>x.decision.startsWith('待审核'));
      const opened = plan.changes.find(x=>x.kind === 'open');
      const ids = opened ? opened.ids.map(id=>'#'+id).join('、') : review?.decision.replace('待审核：','');
      return { cells:[desc(name,P.modes[mode]),ids || '无',plan.max,plan.changes.length] };
    };
    const review = after.points.find(x=>x.decision.startsWith('待审核'));
    const incident = after.points.find(x=>x.label === '异常');
    const events = after.changes.map(e=>row(P.fmt(e.at),esc(e.title + ' · ' + e.ids.map(id=>'#'+id).join('、')))).join('');
    const reason = review ? review.decision + '。不模拟人工批准。' : incident?.decision || '没有触发变更。';
    modal('策略试算',g.name + ' · 10 分钟独立情景 · 未保存或执行',
      field('trial-case','故障场景',select('trial-case',scenarioOptions(g),kind,'故障场景')) +
      section('已保存策略与当前表单') +
      dataTable(['策略','首批建议 / 启用','峰值冷备','变更数'],[
        summary('已保存',before,g.p.mode),summary('当前表单',after,p.mode)
      ]) +
      section('当前表单 · 动作时间线') + (events || note('无执行动作',reason)) +
      row('冷备授权',p.cold.map(id=>'#'+id).join('、') || '无') +
      row('最低质量 / 在用上限',p.minScore + ' 分 / ' + p.max + ' 个') +
      note('演练假设','主力故障在第 3 分钟解除，已撤销的凭据除外。冷备启用 10 秒后承接流量。'),
      btn('close','返回编辑','arrow-left','primary'),true);
  }

  function quality() {
    const g = gNow(), q = g.q;
    const list = g.accounts.map(a => {
      const score = P.score(s,g,a), reason = P.probeBlock(g,a);
      const last = s.runs.find(x => x.aid === a.id && x.gid === g.id);
      const result = a.direct && a.pelican && score.pelican !== null ?
        `<div class="dots">${a.pelican.map(passed => `<span class="${passed ? 'good' : 'danger'}" title="${passed ? '正常' : '异常'}"></span>`).join('')}</div><small>${pct(score.pelican,0)} 通过</small>` :
        colored('未验证','sub');
      return { attrs: `data-qid="${a.id}"`, cells: [
        accountName(g,a), tickBox('scope',a,q.scope,reason,'质量轮询'),
        reason ? colored(reason, 'sub') : desc(a.type === 'key' ? '原 URL / Key' : '主站定向', a.type === 'key' ? new URL(a.url).host : '适配模拟'),
        result, flag(fpText[score.fp], score.fp === 'match' ? 'good' : score.fp === 'mismatch' ? 'danger' : 'muted'),
        scoreTag(score), btn('evidence', last ? '本次结果' : '证据', '', 'link', ref(g,a))
      ] };
    });
    const runs = s.runs.filter(r => r.gid === g.id).slice(0, 12);
    const options = { normal: '正常样本', weak: '鹈鹕异常', mismatch: '指纹候选不符', timeout: '检测超时' };
    const task = probing?.gid === gid ? probing : null;
    const queue = P.probeTargets(g);
    $('#workspace').innerHTML = `<form id="quality" class="edit-page">
      <div class="band bar"><div class="inline">${monitorLabel(g)}${flag('题目 v' + s.settings.promptVersion, 'info') + flag('指纹库 · ' + s.settings.ref, 'good')}</div>
      <div class="inline">${select('tester',options,tester,'模拟检测结果')}${task ? btn('stop-queue','停止本轮','square') :
        btn('next','检测下一个','skip-forward','', probing || !queue.length || s.frozen ? 'disabled' : '') + btn('queue','轮询一轮','play','primary', probing || !queue.length || s.frozen ? 'disabled' : '')}</div></div>
      <div class="editor-grid band"><section class="matrix">
          <div class="decision info"><div>${desc(!g.p.monitor || P.metrics(g).missing ? '监控暂停或数据不完整，巡检已阻断' : task ? `轮询中 · ${task.done} / ${task.total}` :
          queue.length ? '下一个 · ' + queue[g.cursor % queue.length].name : '暂无合规检测目标',
          `${q.enabled ? '下次轮询 ' + P.fmt(g.nextCheck) : '定时轮询未开启'} · 已预留 ${q.spent} / ${q.budget} 次目标请求`)}</div>
          ${flag('检测与启用分别授权','info')}</div>
        ${section('账号轮询范围', '<span id="q-count" class="sub"></span>')}
        ${dataTable(['账号','轮询','定向通道','鹈鹕 · 近 5 次','指纹候选','质量','操作'],list,'quality-table')}
        ${section('最近巡检', flag(runs.length + ' 条'))}
        ${runs.length ? dataTable(['时间','账号','鹈鹕','指纹','请求预算','证据'],runs.map(r => ({ cells: [P.fmt(r.at),'#'+r.aid,r.pelican || '未启用',r.fp || '未启用',r.requests + ' 次',btn('result','详情','','link',`data-result="${r.id}"`)] })), 'runs') : empty('本次演示尚无新巡检记录')}
      </section><aside class="settings-column">
        ${section('轮询计划')}${toggle('enabled','定时轮询',q.enabled,'每个间隔检查下一个授权账号')}
        <div class="grid2">
          ${number('every','间隔',q.every,1,1440,'分钟')}
          ${number('budget','每日请求预算',q.budget,1,10000,'次')}
          ${number('timeout','检测超时',q.timeout,1,1800,'秒')}
        </div>
        ${section('检测方法')}
        ${toggle('pelican','鹈鹕检测',q.pelican,'全局题目 v' + s.settings.promptVersion + ' · HTML 分类')}
        ${number('pelicanMin','鹈鹕最少有效样本',q.pelicanMin,1,5,'个')}
        ${toggle('fp','指纹检测',q.fp,'降智检测 · Fingerpoint 0.4.0')}
        <div class="grid2">
          ${number('rounds','指纹轮数',q.rounds,1,10,'轮')}
          ${number('samples','每轮样本',q.samples,1,3,'个')}
        </div>
        ${toggle('strict','严格模式',q.strict,'每轮需要 3 个样本')}
        <div id="probe-budget"></div>
        ${section('质量权重', '<span class="sub">按有效项归一化</span>')}
        <div class="grid2">
          ${number('successWeight','业务成功率',q.successWeight,1,100)}
          ${number('latencyWeight','首字时延',q.latencyWeight,0,100)}
          ${number('speedWeight','输出速度',q.speedWeight,0,100)}
          ${number('pelicanWeight','鹈鹕通过率',q.pelicanWeight,0,100)}
        </div>
        ${section('调度门槛',btn('policy-group','调度策略','arrow-up-right','link reverse',go(g)))}
        ${row('最低质量',g.p.minScore+' 分') + row('证据有效期',s.settings.qualityTTL+' 小时')}
      </aside></div>${formFooter('保存巡检方案')}</form>`;
    previewQuality();
  }
  function previewQuality() {
    if (!$('#quality')) return;
    const data = new FormData($('#quality'));
    const count = data.getAll('scope').length;
    const per = Number(data.has('pelican')) + (data.has('fp') ? Number(data.get('rounds')) * Number(data.get('samples')) : 0);
    $('#q-count').textContent = `已选 ${count} 个${changed ? ' · 未保存' : ''}`;
    const budget = Number(data.get('budget'));
    const remaining = Math.max(0,budget - gNow().q.spent);
    const maxJobs = per ? Math.floor(remaining / per) : 0;
    const daily = Math.ceil(1440 / Math.max(1,Number(data.get('every'))));
    const gap = count && per && data.has('enabled') && budget < daily * per;
    $('#probe-budget').innerHTML = row('单账号目标请求', per + ' 次') +
      row('完整一轮', count * per + ' 次') + row('剩余预算', remaining + ' 次 · 可检 ' + maxJobs + ' 个') +
      (gap ? note('全天轮询受预算限制',`按间隔每天最多 ${daily} 个任务，需 ${num(daily * per)} 次目标请求。达到上限后暂停。`,'warn') : '');
    for (const button of $$('[data-act="next"],[data-act="queue"]')) {
      button.disabled = changed || !count || !!probing || s.frozen || !gNow().p.monitor || !!P.metrics(gNow()).missing;
    }
  }

  function showEvidence(g,a,runId) {
    const q = P.score(s,g,a), r = s.runs.find(x => runId ? x.id === runId : x.gid === g.id && x.aid === a.id);
    const old = r && (r.promptVersion !== s.settings.promptVersion || r.ref !== s.settings.ref || r.version !== g.q.version);
    const before = r ? section('本轮快照',flag(P.fmt(r.at))) +
      row('鹈鹕检测',r.pelican ? r.pelican + ' · 题目 v' + r.promptVersion : '未启用') +
      row('指纹检测',r.fp ? r.fp + ' · ' + r.ref : '未启用') +
      (r.fp ? row('指纹样本',r.rounds + ' 轮 × ' + r.samples + ' 个') : '') +
      row('预留请求数',r.requests + ' 次') + row('当时质量分',val(r.score)) +
      (old || r.timeout ? note(old ? '配置版本已变' : '超时未判定',old ? '仅供历史核对。' : '保留有效样本，不计为零分。复核前禁止自动启用。','warn') : '') : '';
    modal('质量证据 · #' + a.id,a.name + ' · ' + g.model + ' · 模拟结果',
      before + section('当前证据',scoreTag(q)) + row('业务样本',num(a.samples)+' 次') +
      row('质量判断',q.reason || '达到门槛') +
      row('鹈鹕通过率',pct(q.pelican,0)) + row('指纹判定',fpText[q.fp]) +
      q.parts.map(([key,points,w]) => row(`${key} · 权重 ${w}`, points.toFixed(1))).join('') +
      row('指纹库版本',a.reference) + row('检测授权',P.probeBlock(g,a) || (a.type === 'key' ? '原账号 · ' + esc(a.url) : '主站定向通道 · 模拟')) +
      note('指纹仅作一致性筛查','候选不符或证据过期时不自动开启。不是模型身份的确定证明。'),
      btn('account','账号详情','arrow-right','',ref(g,a)) + btn('close','关闭'));
  }
  function showPrompt() {
    const k = s.settings;
    modal('全局题目与指纹库','所有启用鹈鹕检测的分组共用一份题目',
      `<form id="global-prompt">${section('鹈鹕检测',btn('default-prompt','恢复默认', 'rotate-ccw','link'),flag('v' + k.promptVersion,'info'))}
        <label class="field"><span>全局提示词</span><textarea name="prompt" maxlength="100000" rows="8" required>${esc(k.prompt)}</textarea></label>
        ${note('变更题目后重新取样','旧题结果保留在历史记录中，不参与新题的自动准入。','warn')}
        ${section('指纹检测')}${row('唯一数据源','降智检测服务') + row('引擎','Fingerpoint · SDK 0.4.0') + row('当前参考版本',k.ref)}
        ${row('账号路由','原 URL / Key · 服务端授权引用')}
        ${toggle('update','模拟指纹库版本切换',false,'旧版本结果保留，待重新验证')}
        ${formFooter('保存全局配置')}
      </form>`);
  }

  function lowSubscriptions() {
    return s.groups.flatMap(g=>{
      const coverage = A.summary(s,g);
      return coverage.items.filter(x=>x.stage).map(x=>({g,...x,urgent:x.stage>=2 || coverage.short}));
    });
  }
  function showLow() {
    const list = lowSubscriptions();
    const rows = list.map(({g,a,readings,urgent})=>{
      const route = A.route(s,g,'quota');
      const targets = route.reason || route.enabled.map(A.label).join('、');
      return {cells:[
        desc(g.name,'#' + g.id),
        desc(a.name,'#' + a.id + ' · ' + a.plan),
        flag(urgent?'P1':'P2',urgent?'danger':'warn'),
        ...readings.map(r=>r.stage===null ? '未知' : desc(pct(r.value),'重置 ' + A.stamp(s,r.reset))),
        `<span class="recipients">${esc(targets)}</span>`,
        btn('quota-group','本组提醒','arrow-up-right','link reverse',ref(g,a))
      ]};
    });
    modal('订阅低额清单',new Set(list.map(x=>x.g.id)).size + ' 个分组 · ' + list.length + ' 个低额订阅 · ' + P.fmt(s.time),
      rows.length ? dataTable(['分组','订阅账号','级别','5h 剩余','7d 剩余','当前提醒渠道','操作'],rows,'low-accounts') :
        empty('监控范围内暂无已确认的低额订阅'),btn('close','关闭'),true);
  }
  function globalRecipients() {
    return A.resolve(s,s.settings.channels).enabled.map(A.label).join('、') || '无可用渠道';
  }
  function channelLink() {
    return host.openChannels ? btn('manage-channels','系统设置 · 消息提醒渠道','arrow-up-right','link reverse') :
      flag('系统设置 · 示例目录','muted');
  }
  function channelChecks(name,ids) {
    const rows = s.catalog.map(c=>check(name,A.label(c) + (!c.enabled ? ' · 停用' : ''),
      ids.includes(c.id),`value="${esc(c.id)}" ${c.enabled ? '' : 'disabled'}`)).join('');
    return `<div class="checks channel-checks">${rows || '<span class="sub">暂无可选渠道</span>'}</div>`;
  }
  function warningFields(k) {
    return number('low5','5h 剩余不高于',k.low5,1,100,'%') +
      number('low7','7d 剩余不高于',k.low7,1,100,'%') +
      number('critical','紧急阈值 · P1',k.critical,0,99,'%');
  }
  function thresholdError(k) {
    return k.critical >= Math.min(k.low5,k.low7) ? '紧急阈值必须低于两个低额阈值' : '';
  }
  function quota() {
    const g = gNow(), q = g.quota, k = A.rules(s,g);
    const accounts = g.accounts.filter(A.isPlan);
    const events = s.events.filter(e=>e.gid===g.id && e.windowEvent).slice(0,3);
    const latest = events.map(e=>`<button type="button" class="feed-item" data-act="message" data-e="${e.id}">
      <span class="feed-icon ${e.level}">${ico('bell-ring')}</span>
      <span>${desc(e.title,e.deliveries.length ? e.deliveries.map(d=>d.name).join('、') : e.reason)}</span><time>${P.fmt(e.at)}</time></button>`).join('');
    const accountChoices = accounts.map(a=>{
      const status = A.status(s,g,a);
      const caption = status.readings ? status.readings.map(r=>(r.w===5?'5h ':'7d ') + (r.stage===null?'未知':pct(r.value,1))).join(' · ') : status.reason;
      return `<label class="quota-acct"><input name="watch" type="checkbox" value="${a.id}" ${A.selected(g,a)?'checked':''}>
        <span>${desc(a.name + ' #' + a.id, 'OAuth ' + a.plan + ' · ' + (a.on ? '常开' : '关调度'))}</span>
        <span class="quota-reading">${esc(caption)}</span></label>`;
    }).join('');
    $('#workspace').innerHTML = `<form id="quota" class="edit-page"><div class="band quota-layout">
      <section class="quota-form">
        ${section('订阅窗口',choices('limit-mode',{ all:'使用全站值',local:'本组自定义' },q.local?'local':'all'),flag('规则 v'+q.version))}
        <div class="limits">${warningFields(k)}${number('minSafe','充足常开保底',q.minSafe,0,1000,'个')}</div>
        <div class="quota-flags">
          ${toggle('enabled','订阅额度通知',q.enabled,'关闭后仅保留记录')}
          ${toggle('reset','重置通知',q.reset,'提前 ' + s.settings.resetSoon + ' 分钟及确认重置时')}
        </div>
        ${section('提醒渠道',channelLink())}
        <div class="inline">${choices('channel-mode',{ all:'继承全站',custom:'指定渠道' },q.channelIds===null?'all':'custom')}
          <span class="sub">运营中心已配置 · 可多选</span></div>
        <div id="quota-channels">${channelChecks('receivers',q.channelIds ?? s.settings.channels)}</div>
        <div id="channel-status" aria-live="polite"></div>
        ${section('监控范围',choices('watch-mode',{ all:'全部订阅',custom:'指定账号' },q.scope===null?'all':'custom'))}
        <div id="quota-accounts">${accountChoices || empty('本组没有 OAuth 订阅账号')}</div>
      </section>
      <aside class="quota-preview">
        ${section('提醒预览','',flag('离线模拟','info'))}
        <div id="quota-sample"></div>
        <div id="quota-text" aria-live="polite"></div>
        ${section('最近提醒',btn('quota-log','查看全部','arrow-up-right','link reverse'))}
        ${latest || '<small>本组暂无额度事件</small>'}
      </aside>
    </div>${formFooter('保存本组提醒')}</form>`;
    previewQuota();
  }
  function quotaDraft(form) {
    const q = { ...gNow().quota }, el = form.elements;
    q.enabled = el.enabled.checked;
    q.reset = el.reset.checked;
    q.local = el['limit-mode'].value === 'local';
    q.minSafe = el.minSafe.valueAsNumber;
    for (const key of ['low5','low7','critical']) {
      el[key].disabled = !q.local;
      if (!q.local) el[key].value = s.settings[key];
      q[key] = el[key].valueAsNumber;
    }
    const inherit = el['channel-mode'].value === 'all', all = el['watch-mode'].value === 'all';
    for (const input of $$('#quota-channels input')) {
      input.disabled = inherit || !s.catalog.some(c=>c.id===input.value && c.enabled);
      if (inherit) input.checked = s.settings.channels.includes(input.value);
    }
    for (const input of $$('#quota-accounts input')) {
      input.disabled = all;
      if (all) input.checked = true;
    }
    const data = new FormData(form);
    q.channelIds = inherit ? null : data.getAll('receivers');
    q.scope = all ? null : data.getAll('watch').map(Number);
    return q;
  }
  function quotaError(g) {
    const q = g.quota;
    if (q.scope?.length === 0) return '指定范围至少选一个订阅账号';
    if (q.enabled && q.channelIds?.length === 0) return '请选择至少一个启用中的渠道，或关闭本组通知';
    if (q.enabled && !A.resolve(s,q.channelIds ?? s.settings.channels).enabled.length) return '没有可用渠道，请调整渠道选择或关闭本组通知';
    return thresholdError(A.rules(s,g));
  }
  function previewQuota() {
    const g = { ...gNow(),quota:quotaDraft($('#quota')) }, q = g.quota;
    const summary = A.summary(s,g);
    const targets = summary.items.filter(x=>x.readings);
    if (!targets.some(x=>x.a.id===quotaTarget)) {
      quotaTarget = (targets.find(x=>x.stage) || targets[0])?.a.id || 0;
      if (quotaCase === 'current' && !targets.some(x=>x.stage)) quotaCase = 'hour';
    }
    const names = Object.fromEntries(targets.map(x=>[x.a.id,x.a.name + ' #' + x.a.id]));
    const samples = {current:'当前快照',hour:'5h 触线',week:'7d 触线',critical:'双窗口紧急',empty:'5h 耗尽',soon:'即将重置',reset:'窗口已重置'};
    $('#quota-sample').innerHTML = targets.length ? `<div class="grid2">
      ${field('quota-test','订阅账号',select('quota-test',names,quotaTarget,'订阅账号'))}
      ${field('quota-case','提醒情景',select('quota-case',samples,quotaCase,'提醒情景'))}</div>` : '';
    const route = A.route(s,g,'quota');
    const issue = quotaError(g);
    const skipped = A.resolve(s,q.channelIds===null ? s.settings.channels : gNow().quota.channelIds || []).skipped;
    const why = issue || route.reason || (['reset','soon'].includes(quotaCase) && !q.reset ? '重置通知已关闭' : '');
    $('#channel-status').innerHTML = (route.reason || issue ? note('仅记录，不投递',issue || route.reason,'warn') : '') +
      (skipped.length ? note('原选渠道不可用',skipped.join('、') + ' · 不转投其他渠道。','warn') : '');
    const item = !issue && A.preview(s,g,quotaTarget,quotaCase);
    const emptyText = !g.p.monitor ? '分组监控已暂停' : !summary.items.length ? '当前范围没有订阅账号' :
      !targets.length ? '暂无有效快照，未知余量不按零处理' : '当前快照未触发低额提醒';
    $('#quota-text').innerHTML = (item ? `<pre class="message">${esc(compose({...item,gid:g.id,quotaVersion:q.version+(changed?1:0),at:s.time}))}</pre>` :
      note('未生成预览',issue || emptyText,issue?'warn':'info')) +
      row('模拟投递',why ? esc(why) : esc(route.enabled.map(A.label).join('、'))) +
      `<div class="quota-test-end">${changed ? flag('保存后可演练','warn') : ''}
        ${btn('simulate-quota','模拟触发','send','tinted',!item || changed ? 'disabled' : '')}</div>`;
    icons();
  }
  function saveQuota(form) {
    const g = gNow(), q = quotaDraft(form);
    const message = quotaError({...g,quota:q});
    if (message) return error(form,message);
    q.version++;
    g.quota = q;
    const route = A.route(s,g,'quota');
    P.emit(s,g,'config','info','订阅额度提醒已保存',
      `规则 v${q.version} · 5h ≤ ${q.low5}% · 7d ≤ ${q.low7}% · 紧急 ≤ ${q.critical}% · 保底 ${q.minSafe} 个 · ${q.scope ? q.scope.map(id=>'#'+id).join('、') : '全部订阅'} · ${route.reason || route.enabled.map(A.label).join('、')}`,{silent:true});
    P.scanQuota(s,g);
    changed = false;
    render(); notice(g.name + ' · 提醒设置已保存，仅在本次演示生效');
  }
  function openSettings() {
    const k = s.settings;
    modal('监控与通知设置','全站默认值 · 动作与模型请求均为模拟',
      `<form id="settings">
        ${section('采集与保护')}
        <div class="grid2">
          ${field('tick','实时刷新',select('tick',{5:'5 秒',10:'10 秒',15:'15 秒',30:'30 秒'},k.tick,'实时刷新'))}
          ${number('fresh','额度快照有效期',k.fresh / 60,1,1440,'分钟')}
          ${number('qualityTTL','质量证据有效期',k.qualityTTL,1,168,'小时')}
          ${number('minSamples','最少业务样本',k.minSamples,1,5000,'次')}
          ${number('maxChanges','全站每分钟变更上限',k.maxChanges,1,50,'账号')}
        </div>
        ${section('账号认证异常')}
        ${number('authRepeat','401 撤销未确认复报 · 0 关闭',k.authRepeat,0,1440,'分钟')}
        ${toggle('warnTemp','普通 OAuth 401 也提醒',k.warnTemp,'仅认证冷却，不标记为撤销。用户端 401 不触发。')}
        ${section('额度与重置提醒')}
        <div class="grid2">
          ${warningFields(k)}
          ${number('lowCredit','Codex 积分不高于',k.lowCredit,0,100000,'积分',0.1)}
          ${number('lowKey','Key 余额不高于',k.lowKey,0,100000,'USD',0.1)}
          ${number('warnHours','卡与账号到期提前',k.warnHours,1,720,'小时')}
          ${number('resetSoon','窗口重置提前',k.resetSoon,1,1440,'分钟')}
        </div>
        ${section('全站提醒渠道',channelLink())}
        ${channelChecks('channels',k.channels)}
        ${A.resolve(s,k.channels).skipped.length ? note('部分已选渠道不可用','停用或已删除的渠道不会投递。','warn') : ''}
        ${section('消息类别')}
        <div class="checks">${Object.entries(P.topics).map(([code,title]) =>
          check('topics',title,k.topics.includes(code),`value="${code}"`)).join('')}</div>
        ${number('cooldown','相同告警静默期',k.cooldown,0,720,'分钟')}
        ${note('变更与回收单独送达','逐项记录触发原因、账号、动作前后值与复核时间。投递失败不重复执行调度。')}
        ${formFooter('保存全站设置')}
      </form>`);
  }

  function scenarioOptions(g) {
    const options = { ...P.conditions };
    if (!g.accounts.some(a => a.on && P.isSub(a))) delete options.exhausted;
    if (!P.authTargets(g).length) { delete options.revoked; delete options.temporary; }
    return options;
  }
  function showIncident(id = gid, kind = null) {
    const g = P.group(s,id);
    const options = scenarioOptions(g);
    const choice = kind || (options.revoked ? 'revoked' : g.condition === 'ok' ? 'burst' : g.condition === 'stale' ? 'ok' : 'empty');
    modal('故障演练','离线模拟 · 不发请求，不改变主站',
      `<form id="exercise">
      ${field('incident-group','目标分组',groupSelect('incident-group',id))}
      ${field('condition','模拟信号',select('condition',options,choice,'模拟信号'))}
      ${['revoked','temporary'].includes(choice) ? field('target','订阅账号',select('target',
        Object.fromEntries(P.authTargets(g).map(a => [a.id,accountLabel(g,a)])), P.authTargets(g)[0]?.id,'订阅账号')) : ''}
      ${choice === 'revoked' ? note('单账号 P1 · token_invalidated',
        (g.p.monitor && g.p.authNotify && s.settings.topics.includes('auth') ? '首条立即告警。' : '通知已关闭，仅留审计。') +
        '保底 ' + g.p.floor + ' 个，可用容量足够则不因撤销额外开冷备。','danger') : ''}
      ${row('生效策略',P.modes[g.p.mode] + ' · v' + g.policyVersion) + row('监控窗口',g.p.win + ' 秒')}
      ${row('授权冷备',g.p.cold.map(id => '#' + id).join('、') || '无')}
      ${note('会推进一整个观测窗口','自动模式会在演示中生成变更记录。单纯试算请使用模拟与回放。','warn')}
      ${formFooter('注入模拟信号','circle-play')}</form>`);
  }
  function compose(e) {
    const g = P.group(s, e.gid);
    const version = e.quotaVersion ? '额度规则 v' + e.quotaVersion : '策略 v' + e.version;
    return [`【号池保障${e.severity ? ' · ' + e.severity : ''}】${e.title}`,
      g ? `${g.name} #${g.id} / ${g.model} · ${version}` : '全站', e.detail,
      P.fmt(e.at) + (e.id ? ' · 事件 #' + e.id : ' · 提醒预览')].join('\n');
  }
  function dispatchState(e) {
    if (e.limited) return flag('静默合并');
    if (!e.deliveries.length) return flag('仅记录');
    return e.deliveries.every(d => d.ok) ? flag('模拟送达','good') : flag('待重试','warn');
  }
  function showMessage(e) {
    if (!e) return;
    const g = P.group(s,e.gid);
    const a = g && e.topic === 'auth' && P.account(g,e.ids[0]);
    modal('事件 #' + e.id, (g?.name || '全站') + ' · ' + P.fmt(e.at) + ' · 审计记录',
      `<div class="inline">${flag(P.topics[e.topic] || '演示配置',e.level)}${dispatchState(e)}</div>
      ${section('消息正文')}<pre class="message">${esc(compose(e))}</pre>
      ${a && a.credentialEpoch === e.epoch ? authPanel(g,a) : a ? flag('此凭据版本已更换','good') : ''}
      ${e.evidence ? section(e.kind === 'tune' ? '决策时的调优快照' : '决策时的冷备快照') + dataTable(['账号','质量','筛选结果'], e.evidence.map(x => ({ cells: ['#' + x.id, val(x.points), e.ids.includes(x.id) ? flag('已选中','good') : x.reason || '合规未选中'] })), 'candidates') : ''}
      ${section('模拟投递回执')}
      ${e.deliveries.map(d => row(d.name,`${d.attempts} 次 · ${d.ok ? colored('模拟送达','good') : colored('发送失败','danger')}`)).join('') ||
        '<p class="sub">未外发 · ' + esc(e.reason || '仅记录') + '</p>'}
      ${e.skipped?.length ? note('已跳过停用或移除的渠道',e.skipped.join('、'),'warn') : ''}
      ${g ? managedRows(g,g.leases.filter(l => l.event === e.id)) : ''}`,
      (g ? e.windowEvent ? btn('quota-group','本组提醒','bell-ring','',go(g)) : btn('detail','查看分组','layers','',go(g)) : '') +
      (e.deliveries.some(d => !d.ok) ? btn('retry','重试失败渠道','rotate-cw','primary',`data-e="${e.id}"`) : btn('close','关闭')));
  }
  function sendExample() {
    const labels = { none: '全部送达' };
    for (const c of A.resolve(s,s.settings.channels).enabled) labels[c.id] = A.label(c) + ' 发送失败';
    const plan = P.decision(s,gNow());
    modal('模拟通知','使用已保存的通知设置 · 不发送真实消息',
      `<form id="send-example">${section('消息预览')}<pre class="message">${esc(`【故障演练】${gNow().name}\n${plan.h.reason}\n合规冷备 ${plan.eligible.length} 个 · 当前不执行变更。`)}</pre>
        ${row('投递渠道',esc(globalRecipients()))}
        ${field('fail','投递结果',select('fail',labels,'none','投递结果'))}${formFooter('模拟投递','send')}</form>`);
  }
  function audit() {
    const filtered = s.events.filter(e => (topic === 'all' || topic === e.topic) &&
      (!logGroup || logGroup === e.gid) && (delivery === 'all' || (delivery === 'failed' ? e.deliveries.some(d => !d.ok) : e.write)));
    const events = filtered.slice(0,logMax);
    const changes = s.events.filter(e => e.write);
    const attempts = s.events.flatMap(e => e.deliveries);
    $('#workspace').innerHTML = stats([
      stat('调度变更',changes.length,`当前托管 ${s.groups.flatMap(g => g.leases).length} 个账号`,'git-branch'),
      stat('模拟送达',attempts.filter(d => d.ok).length,`全站默认 ${A.resolve(s,s.settings.channels).enabled.length} 个渠道`,'send'),
      stat('失败待重试',attempts.filter(d => !d.ok).length,'不会重复调度','rotate-cw','warn'),
      stat('同类合并',s.events.filter(e => e.limited).length,`静默期 ${s.settings.cooldown} 分钟`,'bell-off')
    ]) + `<section class="band results">
      <div class="bar"><div class="inline">${groupSelect('log-group',logGroup,true)}
      ${select('topic',{ all:'所有事件',...P.topics, config:'策略与配置',test:'演练记录' },topic,'事件类别')}</div>
      ${choices('delivery',{all:'全部',writes:'仅变更',failed:'待重试'},delivery)}</div>
      ${!events.length ? empty('暂无匹配的事件') : dataTable(['时间 / 编号','分组','事件','详情摘要','模拟渠道','投递','操作'],
        events.map(e => ({ cells: [
          desc(P.fmt(e.at),'#' + e.id),P.group(s,e.gid)?.name || '全站',desc(e.title, P.topics[e.topic] || (e.topic === 'config' ? '配置记录' : '演练记录')),
          `<span class="excerpt">${esc(e.detail)}</span>`,`<span class="recipients">${esc(e.deliveries.map(d => d.name).join('、') || '无')}</span>`,dispatchState(e),
          btn('message','详情','','link',`data-e="${e.id}"`)
        ] })), 'events')}
      ${filtered.length > events.length ? btn('more','加载更多','chevron-down') : ''}
      </section>`;
  }

  function replayPage() {
    const fixed = replay.mode === 'history';
    if (!fixed && (!replay.seed || replay.seed.g.id !== gid)) replay.seed = P.record(s,gNow(),'实时状态副本');
    const trace = fixed ? s.traces[replay.trace] : replay.seed;
    const last = fixed ? trace.frames.length : 120;
    timeMarker = Math.min(timeMarker,last);
    const p = replay.params || { ...trace.g.p, mode: 'auto' };
    const scenarios = scenarioOptions(trace.g);
    if (!scenarios[replay.case]) replay.case = 'empty';
    const traceSelect = select('trace', Object.fromEntries(s.traces.map((x,i) => [i,`${P.fmt(x.time)} · ${x.g.name} · ${x.name}`])),replay.trace,'回放快照');
    $('#workspace').innerHTML = `<section class="bar band">
        ${choices('replay-mode',{ sim:'模拟调度',history:'策略回放' },replay.mode)}
        <div class="inline">${fixed ? traceSelect : groupSelect() + select('case',scenarios,replay.case,'故障场景')}</div>
      </section>
      <div class="band compare">
        <section class="simulation">
          ${section(fixed ? '相同观测下的决策对比' : '服务错误率与备用容量', btn('play','播放','play', 'tinted compact'),flag(trace.g.name))}
          ${legend([['原策略 · 在用冷备',blue],['试算策略 · 在用冷备',green],['试算错误率',red]])}
          <div id="replay-plot" class="chart" role="img" aria-label="错误率与在用冷备的变化"></div>
          <div class="scrub">${iconBtn('prev-step','上一个采样点','skip-back')}
          <input name="time" type="range" min="0" max="${last}" value="${timeMarker}" aria-label="回放时间">
          ${iconBtn('next-step','下一个采样点','skip-forward')}<b id="scrub-value"></b></div>
          <div id="compare-point"></div>
          <div id="comparison"></div>
        </section>
        <aside class="settings-column">
          <form id="scenario">${section('试算策略', btn('base-policy','原策略','rotate-ccw','link'))}
            ${choices('mode',P.modes,p.mode)}
            <div class="grid2">
              ${number('error','错误率触发',p.error,0.1,100,'%',0.1)}
              ${number('n','最少有效请求',p.n,1,1000,'次')}
              ${number('streak','连续失败',p.streak,1,200,'次')}
              ${number('minScore','质量分下限',p.minScore,0,100,'分')}
              ${number('maxRate','倍率上限',p.maxRate,0,100,'倍',0.01)}
              ${number('max','冷备上限',p.max,1,30,'个')}
              ${number('cool','冷却',p.cool,5,1800,'秒',5)}
              ${number('stable','稳定回收',p.stable,10,3600,'秒',5)}
              ${number('floor','撤销后保底',p.floor,0,20,'个')}
            </div>
            ${section('快照内的冷备授权')}
            <div class="stack">${trace.g.p.cold.map(id => check('cold',accountLabel(trace.g,id),p.cold.includes(id),`value="${id}"`)).join('') || '无授权'}</div>
            ${formFooter('重新试算','play')}
          </form>
          ${note(fixed ? '固定演练记录 · ' + last * 5 + ' 秒' : '独立的 10 分钟情景',fixed ?
            '两种策略使用同一组逐桶记录，只比较决策，不推算挽回请求数。' :
            '假设冷备启用 10 秒后能承接流量，第 3 分钟主力恢复。结果不是线上预测。')}
        </aside>
      </div>`;
    compute(trace,p);
  }
  function compute(trace,p) {
    stopPlayback();
    const fixed = replay.mode === 'history';
    const a = P.project(trace,null,replay.case,replay.mode);
    const b = P.project(trace,p,replay.case,replay.mode);
    run = { a,b,trace,p };
    const labels = a.points.map(x => P.fmt(x.at));
    const mark = { symbol: 'none', silent: true, label: { show: false }, lineStyle: { type: 'dashed', color: '#87958f' }, data: [{ xAxis: labels[timeMarker] }] };
    plot($('#replay-plot'), {
      grid: { top: 16, bottom: 34, left: 30, right: 48 },
      xAxis: xAxis(labels, Math.ceil((labels.length - 1) / (innerWidth < 700 ? 3 : 5)) - 1),
      yAxis: [yAxis({ max: Math.max(2,a.max,b.max) }), yAxis({ position:'right', max: 100, axisLabel:{ formatter:'{value}%',fontSize:10 }, splitLine:{show:false} })],
      series: [
        line('原策略冷备',a.points.map(x=>x.count),blue,0,{smooth:false,step:'end',lineStyle:{ type:'dashed',width:3 },markLine:mark}),
        line('试算策略冷备',b.points.map(x=>x.count),green,0.12,{smooth:false,step:'end'}),
        line('试算错误率 (%)',b.points.map(x=>x.rate == null ? null : Number(x.rate.toFixed(1))),red,0,{yAxisIndex:1,smooth:false,lineStyle:{width:1.5}})
      ]
    });
    const eventList = b.changes.map(e => `<button type="button" class="event-step" data-act="seek" data-time="${Math.round((e.at-trace.time)/5)}">
      <time>${P.fmt(e.at)}</time><span>${desc(e.title, e.detail)}</span>${ico('chevron-right')}</button>`).join('');
    $('#comparison').innerHTML = section('试算动作时间线',flag(b.changes.length + ' 条','info')) + (eventList || empty('没有写入动作')) +
      `<div class="subline">${fixed ? '固定窗口' : '模拟起点'} · ${P.fmt(trace.time)} · ${trace.g.model} · 策略 v${trace.g.policyVersion} · ${trace.settings.ref}</div>`;
    scrub(timeMarker);
  }
  function scrub(index) {
    timeMarker = Math.max(0,Math.min(index,run.b.points.length - 1));
    const {a,b,trace,p} = run;
    const point = b.points[timeMarker];
    const compare = (title,source,policy) => {
      const v = source.points[timeMarker];
      const scheduled = v.active.map(id => '#' + id).join('、');
      return { cells: [desc(title,P.modes[policy.mode]),v.label,pct(v.rate),
        scheduled || '无', source.changes.filter(e => e.at <= v.at).length, source.max] };
    };
    $('[name=time]').value = timeMarker;
    $('#scrub-value').textContent = P.fmt(point.at);
    $('#compare-point').innerHTML = dataTable(['策略','窗口状态','错误率','在用冷备','累计动作','峰值冷备'],[
      compare('原策略',a,trace.g.p), compare('试算',b,p)
    ],'comparison') + note('试算判断 · ' + point.label, point.decision + ' · 当前可选 ' + (point.eligible.map(id => '#' + id).join('、') || '无'));
    chart?.setOption({series:[{markLine:{data:[{xAxis:P.fmt(point.at)}]}}]});
  }
  function stopPlayback() {
    clearInterval(playTimer);
    playTimer = null;
    const button = $('[data-act="play"]');
    if (button) { button.innerHTML = ico('play') + '播放'; icons(); }
  }

  function render() {
    dispose();
    renderMast();
    top();
    ({ home, pool, quota, policy, quality, replay: replayPage, log: audit })[page]();
    icons();
  }
  function refresh() {
    const anchor = root.activeElement;
    if (anchor?.matches('input,select,textarea') && anchor.closest('#workspace')) return;
    if (changed || drawer.open || page === 'replay') return;
    const button = anchor?.closest('button');
    const focus = button && $('#workspace').contains(button) ? button.outerHTML : '';
    const scroll = $$('.table-wrap').map(el => el.scrollLeft);
    dispose();
    ({ home, pool, quota, policy, quality, log: audit })[page]();
    icons();
    $$('.table-wrap').forEach((el,i) => { el.scrollLeft = scroll[i] || 0; });
    if (focus) $$('#workspace button').find(b => b.outerHTML === focus)?.focus({preventScroll:true});
  }
  function tick(n) {
    const first = s.events[0]?.id || 0;
    P.step(s,n);
    if ($('#ts')) $('#ts').textContent = P.fmt(s.time);
    const important = s.events.filter(e => e.id > first && (e.write || e.topic === 'auth' || e.level === 'danger' || e.windowEvent));
    if (important.length) notice((P.group(s,important[0].gid)?.name || '全站') + ' · ' + important[0].title);
    refresh();
  }
  function clock() {
    clearInterval(timer);
    if (running) timer = setInterval(() => {
      if (!drawer.open && !changed && page !== 'replay' && !document.hidden && !probing) tick(s.settings.tick);
    },s.settings.tick * 1000);
  }
  function goTo(next, id = gid, force = false, selectedAccount = 0) {
    if (changed && !force) {
      confirmBox('放弃未保存的修改？','切换视图后，本页草稿将被丢弃。','discard','放弃并继续',`data-to="${next}" data-g="${id}" data-a="${selectedAccount}"`);
      return;
    }
    close(); stopPlayback();
    $('#toast').hidden = true;
    cancelProbes();
    changed = false;
    page = next;
    if (gid !== id || selectedAccount) { quotaTarget = selectedAccount; quotaCase = 'current'; }
    gid = id;
    if (page === 'replay') { replay.params = replay.seed = null; timeMarker = 0; }
    if (page === 'log') logMax = 25;
    render();
    window.scrollTo(0,0);
    $('#nav [aria-current]')?.scrollIntoView({ block:'nearest',inline:'nearest' });
  }
  function markChange() {
    changed = true;
    const footer = $('.edit-page .form-feedback');
    if (footer) { footer.textContent = '未保存的修改'; footer.classList.remove('bad'); }
    if (page === 'policy') previewPolicy();
    if (page === 'quality') previewQuality();
    if (page === 'quota') previewQuota();
  }
  function error(form, text) {
    const el = form.querySelector('.form-feedback');
    el.classList.add('bad');
    el.textContent = text;
    el.scrollIntoView({ block:'nearest' });
  }
  function mutate(g, title, detail) {
    P.emit(s,g,'config','info',title,detail,{ silent:true });
    P.evaluate(s,g);
    changed = false;
    render();
    notice(title + ' · 仅演示');
  }
  function savePolicy(form) {
    const g = gNow(), p = policyDraft(form);
    if (p.recover >= p.error) return error(form,'恢复错误率必须低于触发错误率');
    if (p.batch > p.max) return error(form,'单次启用不能超过托管上限');
    if (p.max < g.leases.filter(x=>x.opened).length) return error(form,'上限不能低于当前托管冷备数');
    if (p.mode === 'auto' && p.monitor && !p.cold.length && !(p.tune && p.adjust.length))
      return error(form,'自动执行需要明确的启用或调优授权');
    if (g.leases.some(l => l.opened && !p.cold.includes(l.id) || l.old !== l.priority && !p.adjust.includes(l.id)))
      return error(form,'请先撤回托管变更，再移除相应授权');
    if (p.mode !== 'watch' && p.monitor && (!s.settings.topics.includes('change') || !s.settings.topics.includes('recovery')))
      return error(form,'审核与自动模式必须开启变更和恢复通知');
    if (p.mode === 'auto' && p.monitor && form.dataset.confirmed !== 'yes') {
      confirmBox('确认启用自动演练？', `${g.name} · 授权冷备 ${p.cold.map(id => '#' + id).join('、') || '无'}，单次最多 ${p.batch} 个。当前异常可能立即触发模拟变更。`,'confirm-auto','确认保存');
      return;
    }
    delete form.dataset.confirmed;
    cancelProbes();
    g.p = p;
    g.policyVersion++;
    g.stable = null;
    mutate(g,'分组策略已保存',`${P.modes[p.mode]} · 冷备 ${p.cold.map(id=>'#'+id).join('、') || '无'} · 质量 ≥ ${p.minScore}。`);
  }
  function saveQuality(form, data) {
    const g = gNow();
    const q = { ...g.q, enabled: data.has('enabled'), pelican: data.has('pelican'), fp: data.has('fp'), strict: data.has('strict'),
      scope: selectedIds(data,'scope'), version: g.q.version + 1 };
    for (const key of ['every','rounds','samples','timeout','budget','pelicanMin','successWeight','latencyWeight','speedWeight','pelicanWeight']) q[key] = Number(data.get(key));
    if (!q.fp && !q.pelican) return error(form,'至少选择一种检测方法');
    if (q.fp && q.strict && q.samples !== 3) return error(form,'严格模式每轮需 3 个样本');
    if (q.enabled && !q.scope.length) return error(form,'定时巡检需要至少一个授权账号');
    if (q.enabled && !g.p.monitor) return error(form,'请先开启分组监控');
    if (q.spent > q.budget) return error(form,'预算不能低于今日已预留请求数');
    if (q.enabled && q.budget < P.cost({ q })) return error(form,'预算不足一次检测');
    if (probing?.gid === g.id) cancelProbes();
    g.q = q;
    g.nextCheck = s.time + q.every * 60;
    g.cursor = 0;
    mutate(g,'巡检方案已保存',`轮询 ${q.scope.length} 个账号，${q.enabled ? q.every+' 分钟一次' : '定时关闭'}，每日上限 ${q.budget} 次。`);
  }
  function saveSettings(form, data) {
    const channels = data.getAll('channels'), topics = data.getAll('topics');
    if (!channels.length) return error(form,'至少选一个变更通知渠道');
    if (s.groups.some(g => g.p.monitor && g.p.mode !== 'watch') && (!topics.includes('change') || !topics.includes('recovery')))
      return error(form,'审核与自动模式必须保留变更和恢复通知');
    const k = { ...s.settings, channels, topics, warnTemp:data.has('warnTemp') };
    for (const [key,value] of data) if (typeof k[key] === 'number') k[key] = Number(value);
    if (thresholdError(k)) return error(form,thresholdError(k));
    k.fresh *= 60;
    s.settings = k;
    P.emit(s,null,'config','info','全站监控设置已保存',`刷新 ${k.tick} 秒 · 提醒渠道 ${globalRecipients()}`,{ silent:true });
    for (const g of s.groups) P.scanQuota(s,g);
    close(); clock(); render();
    notice('全站监控与通知设置已保存');
  }
  function savePrompt(form,data) {
    const k = s.settings, prompt = String(data.get('prompt'));
    if (!prompt.trim()) return error(form,'题目不能为空');
    if (prompt !== k.prompt) { k.promptVersion++; k.prompt = prompt; }
    if (data.has('update')) k.ref = 'fp-2026.12-' + s.seq;
    cancelProbes();
    P.emit(s,null,'config','info','全局检测配置已保存',`题目 v${k.promptVersion} · 指纹库 ${k.ref}。历史结果不改写。`,{ silent:true });
    close(); render(); notice('全局检测配置已保存');
  }
  function recalc(form, data) {
    const p = { ...run.trace.g.p, mode:data.get('mode'), cold:selectedIds(data,'cold') };
    for (const [key,value] of data) if (typeof p[key] === 'number') p[key] = Number(value);
    if (p.recover >= p.error) return error(form,'触发错误率须高于恢复线 ' + p.recover + '%');
    if (p.max < p.batch) return error(form,'托管上限低于当前单批数量');
    replay.params = p;
    dispose();
    compute(run.trace,p);
    form.querySelector('.form-feedback').textContent = '已重新计算';
    icons();
    if (innerWidth < 850) $('.simulation').scrollIntoView({block:'start'});
  }
  function cancelProbes() {
    if (!probing) return;
    clearTimeout(probing.timer);
    probing = null;
  }
  function startProbes(round) {
    if (changed || probing || s.frozen) return;
    const g = gNow();
    const task = { gid:g.id, done:0, version:g.q.version, total:round ? P.probeTargets(g).length : 1, outcome:tester };
    if (!task.total) return;
    probing = task;
    const next = () => {
      if (probing !== task) return;
      const result = P.probe(s,g,task.outcome,'手动轮询',task.version);
      if (result.error || ++task.done === task.total) {
        probing = null;
        notice(result.error || `完成 ${task.done} 个账号的模拟检测`);
      } else task.timer = setTimeout(next,850);
      if (page === 'quality' && gid === g.id && !changed && !drawer.open) render();
    };
    next();
  }

  root.addEventListener('submit', ev => {
    ev.preventDefault();
    const form = ev.target, data = new FormData(form);
    switch (form.id) {
      case 'policy': return savePolicy(form);
      case 'quota': return saveQuota(form);
      case 'quality': return saveQuality(form,data);
      case 'settings': return saveSettings(form,data);
      case 'global-prompt': return savePrompt(form,data);
      case 'scenario': return recalc(form,data);
      case 'exercise': {
        const g = P.group(s, data.get('incident-group'));
        const kind = data.get('condition');
        if (!P.inject(s,g,kind,Number(data.get('target')))) return error(form,'未找到合规的订阅账号');
        gid = g.id;
        close(); render();
        if (kind === 'revoked') showMessage(s.events.find(e => e.topic === 'auth' && e.gid === g.id));
        else showGroup(g);
        return;
      }
      case 'send-example': {
        const plan = P.decision(s,gNow());
        s.failedChannel = data.get('fail');
        const e = P.emit(s,gNow(),'test','info','故障演练',plan.h.reason + '。合规冷备 ' + plan.eligible.length + ' 个 · 当前不执行变更。');
        s.failedChannel = '';
        close(); render(); showMessage(e);
      }
    }
  });
  root.addEventListener('input', ev => {
    const el = ev.target;
    if (el.closest('#policy,#quality,#quota') && !['tester','quota-test','quota-case'].includes(el.name)) markChange();
    if (el.type === 'search') { searchTerm = el.value; renderAccounts(); icons(); }
    if (el.name === 'time') { stopPlayback(); scrub(Number(el.value)); }
  });
  root.addEventListener('change', ev => {
    const el = ev.target;
    switch (el.name) {
      case 'range': chartRange = Number(el.value); break;
      case 'group': {
        const next = Number(el.value);
        if (changed) el.value = gid;
        return goTo(page,next);
      }
      case 'tester': tester = el.value; return;
      case 'quota-test': quotaTarget = Number(el.value); return previewQuota();
      case 'quota-case': quotaCase = el.value; return previewQuota();
      case 'type': accountType = el.value; break;
      case 'alert': alertOnly = el.checked; break;
      case 'pool-group': poolScope = Number(el.value); break;
      case 'log-group': logGroup = Number(el.value); break;
      case 'topic': topic = el.value; break;
      case 'delivery': delivery = el.value; break;
      case 'incident-group': return showIncident(Number(el.value));
      case 'trial-case': return trial(gNow(),el.value);
      case 'condition': return showIncident(Number($('[name=incident-group]').value),el.value);
      case 'replay-mode': replay.mode = el.value; replay.params = null; timeMarker = 0; break;
      case 'trace': replay.trace = Number(el.value); replay.params = null; timeMarker = 0; break;
      case 'case': replay.case = el.value; timeMarker = 0; break;
      default: return;
    }
    render();
  });
  root.addEventListener('click', ev => {
    const el = ev.target.closest('button[data-act]');
    if (!el || el.disabled) return;
    const { act, to, sign, kind } = el.dataset;
    const g = P.group(s,el.dataset.g) || gNow();
    const a = P.account(g, el.dataset.a);
    const event = s.events.find(e => e.id === Number(el.dataset.e));
    if (changed && ['settings','incident','prompt','tick','account','undo','evidence','result','route','simulate-quota','manage-channels'].includes(act)) return notice('请先保存当前修改');
    if (probing && ['tick','incident','settings','prompt'].includes(act)) return notice('请先停止本轮巡检');
    switch (act) {
      case 'nav': return goTo(to);
      case 'discard': return goTo(to,g.id,true,a?.id);
      case 'close': return close();
      case 'pause': running = !running; clock(); top(); icons(); return;
      case 'tick': return tick(60);
      case 'freeze':
        s.frozen = !s.frozen;
        cancelProbes();
        P.emit(s,null,'change','warn',s.frozen ? '全站执行冻结' : '全站执行解冻','仅模拟控制，不会对真实账号发起操作。');
        top(); icons();
        if (changed) { previewPolicy(); previewQuality(); }
        else render();
        return;
      case 'settings': return openSettings();
      case 'manage-channels': close(); return host.openChannels?.();
      case 'quota-list': return showLow();
      case 'quota-group': return goTo('quota',g.id,false,a?.id);
      case 'quota-log': topic = 'quota'; delivery = 'all'; logGroup = g.id; return goTo('log',g.id);
      case 'simulate-quota': {
        const e = P.simulateQuota(s,g,quotaTarget,quotaCase);
        if (!e) return notice('没有符合条件的订阅窗口');
        render(); return showMessage(e);
      }
      case 'reset': return confirmBox('重置演示？','清除本次演练记录、配置、告警与调度动作，恢复示例数据。','reset-all','重置演示');
      case 'reset-all':
        cancelProbes(); s = { ...P.initial(s.catalog),catalogError:s.catalogError }; running = true;
        quotaTarget = 0; quotaCase = 'current';
        accountType = topic = delivery = 'all'; searchTerm = ''; poolScope = logGroup = 0; alertOnly = false;
        tester = 'normal'; replay.mode = 'sim'; replay.trace = 0; replay.case = 'empty'; chartRange = 30;
        clock(); return goTo('home',11,true);
      case 'to-log': topic = delivery = 'all'; logGroup = 0; return goTo('log');
      case 'auth-list': return authList();
      case 'gaps': return showGaps();
      case 'incident': return showIncident();
      case 'detail': return showGroup(g);
      case 'message': return showMessage(event);
      case 'route': return routeDetails(g);
      case 'account': return showAccount(g,a);
      case 'evidence': return showEvidence(g,a);
      case 'result': {
        const r = s.runs.find(x=>x.id === Number(el.dataset.result));
        return showEvidence(g,P.account(g,r.aid),r.id);
      }
      case 'open-policy': case 'policy-group': return goTo('policy',g.id);
      case 'quality-group': return goTo('quality',g.id);
      case 'trial': return trial(g);
      case 'to-sim': replay.mode = 'sim'; return goTo('replay',g.id);
      case 'confirm-auto': close(); $('#policy').dataset.confirmed = 'yes'; return $('#policy').requestSubmit();
      case 'clear-cold':
        for (const box of $$('#policy input[name=cold]:not(:disabled)')) box.checked = false;
        return markChange();
      case 'approve': case 'approve-tune': return approval(g, act === 'approve' ? 'open' : 'tune');
      case 'commit':
        if (!P.execute(s,g,kind,sign,'审核')) { close(); return notice('条件已变化，未执行'); }
        close(); render(); return showMessage(s.events[0]);
      case 'undo': return confirmBox('撤回托管变更？',`${a.name} 将恢复到动作前的状态，仅限本系统执行的变更。`,'rollback','确认撤回',ref(g,a));
      case 'rollback': {
        const l = g.leases.find(l=>l.id===a.id);
        if (!P.release(s,g,l,'人工撤回')) return notice('撤回受阻：' + P.releaseBlock(s,g,l));
        close(); render(); return showMessage(s.events[0]);
      }
      case 'ack': {
        const ok = P.acknowledge(s,g,a,Number(el.dataset.epoch));
        close(); render(); notice(ok ? '告警已确认，账号仍禁止调度' : '状态已变化'); return;
      }
      case 'reauth': return confirmBox('模拟人工重新授权已完成？','仅模拟已收到主站的新凭据验证成功事件。不会提交、刷新任何 Token，账号仍保持关闭调度。','confirm-reauth','模拟复核',`${ref(g,a)} data-epoch="${el.dataset.epoch}"`);
      case 'confirm-reauth': {
        const ok = P.reverify(s,g,a,Number(el.dataset.epoch));
        close(); render(); return notice(ok ? '模拟复核成功 · 继续保持关调度' : '状态变化，未执行');
      }
      case 'prompt': return showPrompt();
      case 'default-prompt': $('[name=prompt]').value = P.PROMPT; return;
      case 'next': case 'queue': return startProbes(act === 'queue');
      case 'stop-queue': cancelProbes(); render(); return notice('已停止本轮巡检');
      case 'send': return sendExample();
      case 'retry': {
        const eligible = A.route(s,event.windowEvent ? g : null,event.topic);
        const failed = event.deliveries.filter(x=>!x.ok && eligible.enabled.some(c=>c.id===x.id));
        if (eligible.reason || !failed.length) {
          drawer.querySelector('.dialog-body').insertAdjacentHTML('beforeend',note('无法重试','原投递渠道已停用、移除或不在当前通知范围。','warn'));
          el.disabled = true;
          icons(); return;
        }
        for (const d of failed) { d.ok = true; d.attempts++; }
        close(); render(); return showMessage(event);
      }
      case 'more': logMax += 25; render(); return;
      case 'base-policy': replay.params = P.copy(run.trace.g.p); return render();
      case 'prev-step': case 'next-step': stopPlayback(); return scrub(timeMarker + (act === 'prev-step' ? -1 : 1));
      case 'seek': stopPlayback(); scrub(Number(el.dataset.time)); return $('.simulation').scrollIntoView({block:'start'});
      case 'play':
        if (playTimer) return stopPlayback();
        if (timeMarker === run.b.points.length - 1) scrub(0);
        el.innerHTML = ico('pause') + '暂停'; icons();
        playTimer = setInterval(() => {
          scrub(timeMarker + 1);
          if (timeMarker === run.b.points.length - 1) stopPlayback();
        },220);
    }
  });
  drawer.addEventListener('click', ev => {
    if (ev.target !== drawer) return;
    const r = drawer.getBoundingClientRect();
    if (ev.clientX < r.left || ev.clientY < r.top || ev.clientX > r.right || ev.clientY > r.bottom) close();
  });
  drawer.addEventListener('cancel', ev => { ev.preventDefault(); close(); });
  async function enter(view) {
    const current = ++sequence;
    let items, failed = false;
    try { items = host.api ? await A.readCatalog(host.api) : A.catalog(A.fixtures); }
    catch { items = []; failed = true; }
    if (sequence !== current) return;
    if (!s) s = P.initial(items);
    s.catalog = items;
    s.catalogError = failed;
    if (view && Object.hasOwn(nav,view)) page = view;
    render(); clock();
    $('#nav [aria-current]')?.scrollIntoView({block:'nearest',inline:'nearest'});
    if (failed) notice('渠道目录读取失败，暂停模拟投递与自动变更');
  }
  function leave() {
    if (changed && !window.confirm('放弃号池保障中未保存的修改？')) return false;
    sequence++; changed = false;
    clearInterval(timer); cancelProbes(); stopPlayback(); dispose(); close();
    $('#toast').hidden = true;
    return true;
  }
  return { enter, leave, groups:()=>s?.groups || [] };
}

if (document.querySelector('nav#nav')) createPoolGuard(document).enter();
