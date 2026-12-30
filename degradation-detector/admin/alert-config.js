'use strict';

(() => {
  const $ = id => document.getElementById(id);
  const levels = ['passive', 'active', 'timeSensitive', 'critical'];
  const labels = { passive: '被动', active: '主动', timeSensitive: '时效', critical: '严重' };
  let csrf = '', data = { settings: {}, rules: [], groups: [] }, channels = [];
  const esc = value => String(value ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const api = async (url, options = {}) => {
    const headers = { accept: 'application/json', ...(options.body ? { 'content-type': 'application/json' } : {}), ...(options.headers || {}) };
    if (options.method && options.method !== 'GET') headers['x-csrf-token'] = csrf;
    const response = await fetch(url, { ...options, headers });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload?.error?.message || payload?.message || `请求失败 ${response.status}`);
    return payload;
  };
  const levelOptions = value => levels.map(level => `<option value="${level}"${level === value ? ' selected' : ''}>${labels[level]}</option>`).join('');
  function renderPeriods() {
    const periods = data.settings.levelSchedule?.periods || [];
    $('alert-periods').innerHTML = periods.map((period, index) => `<div class="alert-period" data-index="${index}"><input class="period-start" type="time" value="${esc(period.start)}"><span>至</span><input class="period-end" type="time" value="${esc(period.end)}"><select class="period-level">${levelOptions(period.level)}</select><button class="icon-button period-delete" type="button" title="删除时段" aria-label="删除时段"><i data-lucide="trash-2"></i></button></div>`).join('');
    document.querySelectorAll('.period-delete').forEach(button => button.addEventListener('click', event => { event.currentTarget.closest('.alert-period').remove(); }));
    window.lucide?.createIcons();
  }
  function render() {
    const settings = data.settings || {};
    $('alert-enabled').checked = settings.enabled === true;
    $('alert-default-level').value = settings.defaultLevel || 'active'; $('alert-timezone').value = settings.timezone || 'Asia/Shanghai'; $('alert-cooldown').value = settings.cooldownMinutes ?? 60;
    renderPeriods();
    const selectedChannels = new Set(settings.channelIds || []);
    $('alert-channels').innerHTML = channels.length ? channels.map(channel => `<label class="alert-choice"><input type="checkbox" class="alert-channel" value="${esc(channel.id)}"${selectedChannels.has(String(channel.id)) ? ' checked' : ''}${channel.enabled ? '' : ' disabled'}><span>${esc(channel.name || channel.id)}</span><small>${esc(channel.type || '')}${channel.enabled ? '' : ' · 已停用'}</small></label>`).join('') : '<p>未读取到可用通道。请先在供应商监控中配置并启用通道。</p>';
    $('alert-channel-status').textContent = channels.length ? `已加载 ${channels.length} 个通道` : '未配置供应商监控集成';
    const rules = new Map((data.rules || []).map(rule => [String(rule.groupId), rule]));
    $('alert-groups').innerHTML = (data.groups || []).map(group => { const rule = rules.get(String(group.id)) || {}; const detectors = new Set(rule.detectors || []); return `<div class="alert-group-row" data-group-id="${esc(group.id)}"><span class="group-name">${esc(group.name)} <small>#${esc(group.id)}</small></span><label><input class="group-enabled" type="checkbox"${rule.enabled ? ' checked' : ''}>提醒</label><label><input class="group-detector" data-detector="iq" type="checkbox"${detectors.has('iq') ? ' checked' : ''}>智商</label><label><input class="group-detector" data-detector="fingerprint" type="checkbox"${detectors.has('fingerprint') ? ' checked' : ''}>指纹</label></div>`; }).join('') || '<p>尚未发现已配置分组。</p>';
    window.lucide?.createIcons();
  }
  function readPeriods() { return [...document.querySelectorAll('.alert-period')].map(row => ({ start: row.querySelector('.period-start').value, end: row.querySelector('.period-end').value, level: row.querySelector('.period-level').value })); }
  async function load() {
    try {
      const session = await api('/api/auth/me'); csrf = session.csrfToken || '';
      data = await api('/api/admin/alerts');
      const channelPayload = await api('/api/admin/alerts/channels').catch(() => ({ items: [] })); channels = (channelPayload.items || []).map(item => ({ id: String(item.id), name: item.name, type: item.type, enabled: item.enabled }));
      render();
      const events = await api('/api/admin/alerts/events?limit=20').catch(() => ({ items: [] }));
      $('alert-events').innerHTML = (events.items || []).map(item => `<div class="alert-event"><span>${new Date(item.created_at).toLocaleString()}</span><span>${esc(item.group_name)} · ${esc(item.detector)} · ${esc(item.status)}</span><span>${esc(item.suppressed_reason || '')}</span></div>`).join('');
    } catch (error) { $('alert-channel-status').textContent = error.message; }
  }
  async function save() {
    const rules = [...document.querySelectorAll('.alert-group-row')].map(row => ({ groupId: row.dataset.groupId, groupName: row.querySelector('.group-name').textContent.replace(/\s+#.*$/, ''), enabled: row.querySelector('.group-enabled').checked, detectors: [...row.querySelectorAll('.group-detector:checked')].map(input => input.dataset.detector) }));
    const channelIds = [...document.querySelectorAll('.alert-channel:checked')].map(input => input.value);
    const payload = { settings: { enabled: $('alert-enabled').checked, defaultLevel: $('alert-default-level').value, timezone: $('alert-timezone').value.trim(), cooldownMinutes: Number($('alert-cooldown').value), channelIds, levelSchedule: { enabled: document.querySelectorAll('.alert-period').length > 0, timezone: $('alert-timezone').value.trim(), periods: readPeriods() } }, rules };
    try { data = await api('/api/admin/alerts', { method: 'PUT', body: JSON.stringify(payload) }); render(); $('alert-channel-status').textContent = '已保存'; } catch (error) { $('alert-channel-status').textContent = error.message; }
  }
  document.addEventListener('DOMContentLoaded', () => { $('alert-period-add')?.addEventListener('click', () => { const periods = data.settings.levelSchedule?.periods || []; periods.push({ start: '09:00', end: '18:00', level: data.settings.defaultLevel || 'active' }); data.settings.levelSchedule = { ...(data.settings.levelSchedule || {}), periods }; renderPeriods(); }); $('alert-save')?.addEventListener('click', save); $('alert-refresh')?.addEventListener('click', load); load(); });
})();
