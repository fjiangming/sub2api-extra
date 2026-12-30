'use strict';

// Provider Monitor owns delivery and authoritative validation. This editor writes its native config.
const NotificationChannelUi = (() => {
  const labels = { active:'普通', timeSensitive:'时效性', critical:'重要警告', passive:'静默收件' };
  const endpoint = 'https://api.day.app/push';
  const limit = 24;
  const clock = /^([01]\d|2[0-3]):[0-5]\d$/;
  const minute = t => Number(t.slice(0,2))*60 + Number(t.slice(3));
  function describe(config, now = new Date()) {
    const schedule = config.levelSchedule;
    const fallback = labels[config.level] || labels.active;
    if (!schedule?.enabled) return '默认 ' + fallback;
    const periods = schedule.periods;
    if (!Array.isArray(periods) || !periods.length || periods.length > limit) throw new Error('分时段提醒需要 1 至 24 个时段');
    let parts;
    try {
      if (!schedule.timezone) throw new Error();
      parts = new Intl.DateTimeFormat('en-GB',{timeZone:schedule.timezone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(now);
    } catch { throw new Error('请填写有效的时区，如 Asia/Shanghai'); }
    const time = Object.fromEntries(parts.map(p=>[p.type,p.value]));
    const current = Number(time.hour)*60 + Number(time.minute);
    const used = new Set();
    let active = fallback;
    for (const [index,p] of periods.entries()) {
      if (!clock.test(p?.start) || !clock.test(p.end) || !Object.hasOwn(labels,p.level)) throw new Error('请补全第 ' + (index+1) + ' 个时段');
      const start = minute(p.start), end = minute(p.end);
      if (start===end) throw new Error('开始时间与结束时间不能相同');
      for (let t=start;t!==end;t=(t+1)%1440) {
        if (used.has(t)) throw new Error('提醒时段不能重叠');
        used.add(t);
        if (t===current) active=labels[p.level];
      }
    }
    return `默认 ${fallback} · ${periods.length} 个时段 · ${schedule.timezone} ${time.hour}:${time.minute} 当前${active}`;
  }
  function summary(channel) {
    if (channel.type!=='bark') return '';
    try { return describe(channel.config || {}); } catch { return '请检查分时段提醒设置'; }
  }
  function create(form, refreshIcons) {
    const el = form.elements;
    const fields = form.querySelector('[data-channel-fields=bark]');
    const schedule = form.querySelector('[data-bark-schedule]');
    const rows = form.querySelector('[data-bark-periods]');
    const current = fields.querySelector('output');
    let original = {};
    function addRow(period = {}) {
      const row = document.createElement('div');
      row.dataset.barkPeriod='';
      row.innerHTML = `<label>开始<input type="time" data-bark-period-start required step="60"></label>
        <label>结束<input type="time" data-bark-period-end required step="60"></label>
        <label>提醒级别<select data-bark-period-level>${el.barkLevel.innerHTML}</select></label>
        <button type="button" data-bark-remove-period class="icon-button" title="删除时段" aria-label="删除时段"><i data-lucide="trash-2"></i></button>`;
      row.querySelector('[data-bark-period-start]').value=period?.start || '';
      row.querySelector('[data-bark-period-end]').value=period?.end || '';
      row.querySelector('select').value=period?.level || 'critical';
      rows.append(row);
    }
    function readConfig() {
      const config = { ...original,endpoint:el.barkEndpoint.value.trim() || endpoint,level:el.barkLevel.value,call:el.barkCall.checked };
      for (const [key,field] of [['sound','barkSound'],['group','barkGroup'],['titlePrefix','barkTitlePrefix']]) {
        const value = el[field].value.trim();
        if (value) config[key] = value;
        else delete config[key];
      }
      if (el.barkScheduleEnabled.checked || original.levelSchedule) {
        config.levelSchedule = {
          enabled:el.barkScheduleEnabled.checked, timezone:el.barkScheduleTimezone.value.trim(),
          periods:[...rows.children].map(row=>({
            start:row.querySelector('[data-bark-period-start]').value,
            end:row.querySelector('[data-bark-period-end]').value,
            level:row.querySelector('select').value
          }))
        };
      }
      return config;
    }
    function sync() {
      const bark = el.type.value==='bark';
      fields.disabled=fields.hidden=!bark;
      for (const label of form.querySelectorAll('[data-channel-json-field]')) {
        label.hidden=bark;
        label.querySelector('textarea').disabled=bark;
      }
      schedule.disabled=schedule.hidden=!bark || !el.barkScheduleEnabled.checked;
      schedule.querySelector('[data-bark-add-period]').disabled=rows.childElementCount>=limit;
      for (const btn of rows.querySelectorAll('[data-bark-remove-period]')) btn.disabled=rows.childElementCount<=1;
      if (!bark) return;
      try { current.textContent=describe(readConfig()); current.classList.remove('invalid'); }
      catch (error) { current.textContent=error.message; current.classList.add('invalid'); }
    }
    function open(channel) {
      original = channel?.type==='bark' ? channel.config || {} : {};
      const existing = channel?.credentialFields?.some(f=>f.name==='deviceKey');
      el.type.disabled=Boolean(channel);
      el.barkDeviceKey.required=!existing;
      el.barkDeviceKey.placeholder=existing?'留空保留原值':'从 Bark App 获取';
      el.barkDeviceKey.value='';
      el.barkEndpoint.value=original.endpoint || endpoint;
      el.barkLevel.value=original.level || (channel?'active':'timeSensitive');
      el.barkSound.value=original.sound ?? (channel?'':'alarm');
      el.barkGroup.value=original.group ?? (channel?'':'Provider Monitor');
      el.barkTitlePrefix.value=original.titlePrefix || '';
      el.barkCall.checked=[1,true,'1'].includes(original.call);
      const prev = original.levelSchedule;
      el.barkScheduleEnabled.checked=prev?.enabled===true;
      el.barkScheduleTimezone.value=prev?.timezone || 'Asia/Shanghai';
      rows.replaceChildren();
      const periods=Array.isArray(prev?.periods) && prev.periods.length ? prev.periods : [{start:'22:00',end:'08:00',level:'critical'}];
      for (const period of periods.slice(0,limit)) addRow(period);
      sync();
    }
    function payload() {
      const name=el.name.value.trim(), type=el.type.value, enabled=el.enabled.checked;
      if (!name) throw new Error('请输入渠道名称');
      if (type==='bark') {
        const config=readConfig(), deviceKey=el.barkDeviceKey.value.trim();
        if (el.barkDeviceKey.required && !deviceKey) throw new Error('请填写 Device Key');
        describe(config);
        return { name,type,enabled,config,...(deviceKey ? {credentials:{deviceKey}} : {}) };
      }
      try {
        const config=JSON.parse(el.config.value.trim() || '{}');
        const credentials=el.credentials.value.trim() ? JSON.parse(el.credentials.value) : undefined;
        if (!config || typeof config!=='object' || Array.isArray(config) ||
            credentials!==undefined && (!credentials || typeof credentials!=='object' || Array.isArray(credentials))) throw new Error();
        return { name,type,enabled,config,...(credentials ? {credentials} : {}) };
      } catch { throw new Error('配置和凭据必须是有效的 JSON 对象'); }
    }
    form.addEventListener('input',sync);
    form.addEventListener('change',sync);
    schedule.addEventListener('click',event=>{
      const button=event.target.closest('button');
      if (!button || button.disabled) return;
      if (button.hasAttribute('data-bark-add-period') && rows.childElementCount<limit) addRow();
      if (button.hasAttribute('data-bark-remove-period') && rows.childElementCount>1) button.closest('[data-bark-period]').remove();
      sync(); refreshIcons();
    });
    form.closest('dialog').addEventListener('close',()=>{ el.barkDeviceKey.value=''; el.credentials.value=''; el.config.value=''; original={}; });
    return { open,payload };
  }
  return { create,describe,summary };
})();
if (typeof module !== 'undefined') module.exports = NotificationChannelUi;
