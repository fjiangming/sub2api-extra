'use strict';

const PoolAlerts = (() => {
  const types = { bark:'Bark', telegram:'Telegram', wecom:'企业微信', feishu:'飞书', email:'邮件',
    webhook:'Webhook', dingtalk:'钉钉', gotify:'Gotify', serverchan:'Server酱' };
  // The offline settings screen and the standalone module share the same channel records.
  const fixtures = [
    { id:'demo-bark', type:'bark', name:'站长手机', enabled:true },
    { id:'demo-telegram', type:'telegram', name:'运维值班群', enabled:true },
    { id:'demo-wecom', type:'wecom', name:'运营一组', enabled:true },
    { id:'demo-bark-night', type:'bark', name:'夜班手机', enabled:true },
    { id:'demo-email', type:'email', name:'运营日报', enabled:false }
  ];
  function catalog(items) {
    if (!Array.isArray(items)) throw new Error('渠道目录不可用');
    const seen = new Set();
    return items.map(item => {
      const id = String(item?.id ?? '').trim();
      if (!id || id.length > 100 || seen.has(id) || !item?.name?.trim()) throw new Error('渠道目录格式异常');
      seen.add(id);
      return { id, name:item.name.trim(), type:String(item.type || ''), enabled:item.enabled === true };
    });
  }
  async function readCatalog(api) {
    const response = await api('/api/settings/notification-channels');
    return catalog(response?.items);
  }
  const label = c => c.name + ' · ' + (types[c.type] || c.type);
  function resolve(s, ids) {
    const selected = new Set(ids);
    const enabled = s.catalog.filter(c => c.enabled && selected.has(c.id));
    const skipped = [...selected].filter(id => !enabled.some(c => c.id === id))
      .map(id => s.catalog.find(c => c.id === id)?.name || '已移除的渠道');
    return { enabled, skipped };
  }
  function route(s,g,topic) {
    const quota = topic === 'quota' && g?.quota;
    const ids = quota?.channelIds ?? s.settings.channels;
    const { enabled,skipped } = resolve(s,ids);
    const reason = topic !== 'test' && !s.settings.topics.includes(topic) ? '全站未启用该类通知' :
      quota && !g.p.monitor ? '本组监控已暂停' : quota && !quota.enabled ? '本组仅记录' :
      s.catalogError ? '渠道目录读取失败' : !enabled.length ? '无可用的已选渠道' : '';
    return { enabled, skipped, reason };
  }
  const defaults = () => ({ enabled:true, local:false, channelIds:null, scope:null, reset:true, minSafe:1, version:1 });
  const isPlan = a => a.type === 'oauth' && !['','free','abnormal'].includes(String(a.plan || '').trim().toLowerCase());
  const selected = (g,a) => isPlan(a) && (g.quota.scope === null || g.quota.scope.includes(a.id));
  const rules = (s,g) => g.quota.local ? g.quota : s.settings;
  const names = { 5:'5h',7:'7d' };
  const windows = [5,7];
  const pct = value => Number.isFinite(value) ? Number(value.toFixed(1)) + '%' : '未知';
  const stamp = (s,seconds) => Number.isFinite(seconds) ?
    new Date(s.base + (seconds + 28800) * 1000).toISOString().slice(5,16).replace('T',' ') : '待核实';
  function level(value,low,critical) {
    if (!Number.isFinite(value) || value < 0 || value > 100) return null;
    return value === 0 ? 3 : value <= critical ? 2 : value <= low ? 1 : 0;
  }
  function status(s,g,a) {
    if (!a.active || a.auth !== 'ok' || a.expired || Number.isFinite(a.expiry) && a.expiry <= s.time)
      return { excluded:true,reason:'账号不可用' };
    if (!g.p.monitor || g.condition === 'stale' || !Number.isFinite(a.sampled) ||
        s.time < a.sampled || s.time - a.sampled > s.settings.fresh) return { unknown:true,reason:'快照过期' };
    const k = rules(s,g);
    const readings = windows.map(w => ({ w, value:a['left'+w], reset:a['reset'+w],
      low:k['low'+w], stage:level(a['left'+w],k['low'+w],k.critical) }));
    const stage = Math.max(...readings.map(r => r.stage || 0));
    return { readings, stage, unknown:!stage && readings.some(r=>r.stage === null),
      reason:['充足','低额','紧急','耗尽'][stage] };
  }
  function summary(s,g) {
    const items = g.accounts.filter(a=>selected(g,a)).map(a=>({ a,...status(s,g,a) }));
    const active = items.filter(x=>!x.excluded && x.a.on && !x.a.managed);
    const safe = active.filter(x=>!x.unknown && !x.stage).length;
    const unknown = active.filter(x=>x.unknown).length;
    // Unknown accounts are not zero-balance accounts. Only alert if even their best case is below the floor.
    const short = active.length > 0 && active.length > unknown && safe + unknown < g.quota.minSafe;
    return {items, safe,unknown, total:active.length,short};
  }
  function message(s,g,entry,changed,coverage,phase = 'low') {
    const { a,readings } = entry;
    const reset = phase==='reset', soon = phase==='soon';
    const stage = reset || soon ? 0 : Math.max(...changed.map(r=>r.stage));
    const severity = reset ? '恢复' : soon ? '提示' : stage > 1 || coverage.short ? 'P1' : 'P2';
    const title = reset ? '订阅窗口重置' : soon ? '订阅窗口即将重置' : changed.map(r=>names[r.w] + ' 剩余 ' + pct(r.value)).join(' · ') +
      (stage === 3 ? ' · 已耗尽' : stage === 2 ? ' · 紧急' : ' · 低额');
    const trigger = changed.map(r => reset ? names[r.w] + ' 已确认重置' :
      soon ? names[r.w] + ' 距重置 ≤ ' + s.settings.resetSoon + ' 分钟' :
      names[r.w] + ' ≤ ' + (r.stage === 3 ? 0 : r.stage === 2 ? rules(s,g).critical : r.low) + '%').join('、');
    const details = [
      a.name + ' #' + a.id + ' · OAuth ' + a.plan + ' · ' + trigger,
      ...readings.map(r=>names[r.w] + ' 剩余 ' + (r.stage===null ? '未知' : pct(r.value)) + ' · ' +
        (reset && changed.includes(r) ? '下次重置 ' : '重置 ') + stamp(s,r.reset)),
      '常开订阅余量充足 ' + coverage.safe + '/' + coverage.total +
        (coverage.unknown ? ' · 未知 ' + coverage.unknown : '') + (coverage.short ? ' · 低于保底 ' + g.quota.minSafe : ''),
      '采样 ' + stamp(s,a.sampled) + ' UTC+8 · ' + (coverage.short ? '请复核常开 Key 与备用容量。' : '额度提醒不直接启用冷备。')
    ];
    return { title, detail:details.join('\n'), level:reset ? 'good' : soon ? 'info' : severity === 'P1' ? 'danger' : 'warn',
      ids:[a.id], severity, stage, phase, period:changed.map(r=>r.w + ':' + r.reset).join(',') };
  }
  // An incident remains latched through small rebounds. Only a new window or a 5-point recovery rearms it.
  function scan(s,g) {
    if (!g.p.monitor || g.condition === 'stale') return [];
    const coverage = summary(s,g);
    const state = g.quotaState;
    const events = [];
    for (const entry of coverage.items) {
      if (!entry.readings) continue;
      const raised = [], resets = [], upcoming = [];
      for (const r of entry.readings) {
        if (r.stage === null) continue;
        const key = [entry.a.id,entry.a.credentialEpoch,r.w].join(':');
        const prev = state.windows[key];
        const newPeriod = prev && Number.isFinite(prev.reset) && Number.isFinite(r.reset) &&
          r.reset > prev.reset && (prev.reset <= s.time || entry.a['confirmed'+r.w] === s.time);
        let peak = newPeriod || !prev ? 0 : prev.peak;
        if (newPeriod && r.value > r.low && g.quota.reset) resets.push(r);
        const due = Number.isFinite(r.reset) && r.reset > s.time && r.reset - s.time <= s.settings.resetSoon*60;
        const notified = !newPeriod && prev?.notified;
        if (r.stage > peak) raised.push(r);
        else if (due && !notified && g.quota.reset) upcoming.push(r);
        if (r.value >= Math.min(100,r.low + 5)) peak = 0;
        state.windows[key] = { peak:Math.max(peak,r.stage),reset:r.reset,notified:Boolean(notified || due && g.quota.reset) };
      }
      if (resets.length) events.push(message(s,g,entry,resets,coverage,'reset'));
      if (upcoming.length) events.push(message(s,g,entry,upcoming,coverage,'soon'));
      if (raised.length) events.push(message(s,g,entry,raised,coverage));
    }
    if (coverage.short && !state.short && !events.some(x=>x.stage > 0)) {
      events.push({title:'分组订阅余量不足', level:'danger', severity:'P1',ids:[],
        detail:`常开订阅余量充足 ${coverage.safe}/${coverage.total}，低于保底 ${g.quota.minSafe}。请复核常开 Key 与备用容量。`});
    }
    if (coverage.short || coverage.safe >= g.quota.minSafe || !g.quota.minSafe) state.short = coverage.short;
    return events;
  }
  // Counterfactual readings only. The preview must not change balances, reset periods or live incident latches.
  function preview(s,g,id,scenario) {
    const source = g.accounts.find(a=>a.id===id && selected(g,a));
    if (!source || !status(s,g,source).readings) return null;
    const k = rules(s,g), a = { ...source, sampled:s.time, left5:100, left7:100 };
    const reset = scenario === 'reset', soon = scenario === 'soon';
    if (scenario === 'current') Object.assign(a,source);
    else if (scenario === 'week') a.left7 = k.low7;
    else if (scenario === 'critical') a.left5 = a.left7 = k.critical;
    else if (scenario === 'empty') a.left5 = 0;
    else if (reset) a.reset5 = s.time + 18000;
    else if (soon) a.reset5 = s.time + s.settings.resetSoon*60;
    else a.left5 = k.low5;
    const draft = { ...g,accounts:g.accounts.map(x=>x.id===id?a:x) };
    const coverage = summary(s,draft);
    const entry = coverage.items.find(x=>x.a.id===id);
    if (!entry?.readings) return null;
    const changed = entry.readings.filter(r=>reset || soon ? r.w===5 : r.stage>0);
    if (!changed.length) return null;
    return message(s,draft,entry,changed,coverage,reset ? 'reset' : soon ? 'soon' : 'low');
  }

  return { fixtures,types,catalog,readCatalog,label,resolve,route,defaults,isPlan,selected,rules,status,summary,scan,preview,stamp };
})();

if (typeof module !== 'undefined') module.exports = PoolAlerts;
