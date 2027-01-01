'use strict';

(() => {
  const $ = id => document.getElementById(id);
  const levels = ['passive', 'active', 'timeSensitive', 'critical'];
  const labels = { passive: '被动', active: '主动', timeSensitive: '时效', critical: '严重' };
  const detectorLabels = { iq: '智商检测', pelican: '鹈鹕检测', fingerprint: 'Fingerpoint' };
  const channelLabels = { webhook: 'Webhook', telegram: 'Telegram', gotify: 'Gotify', bark: 'Bark', email: 'Email', wecom: '企业微信', serverchan: 'Server酱', dingtalk: '钉钉', feishu: '飞书' };
  let csrf = '';
  let data = { settings: {}, rules: [], platforms: [] };
  let channels = [];
  let activePlatform = '';

  const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[char]));
  const keyOf = (platformId, groupId) => `${platformId}:${groupId}`;
  const icon = name => `<i data-lucide="${name}" aria-hidden="true"></i>`;
  const refreshIcons = () => window.lucide?.createIcons({ attrs: { 'stroke-width': 1.8 } });

  async function api(url, options = {}) {
    const headers = {
      accept: 'application/json',
      ...(options.body ? { 'content-type': 'application/json' } : {}),
      ...(options.headers || {})
    };
    if (options.method && options.method !== 'GET') headers['x-csrf-token'] = csrf;
    const response = await fetch(url, { ...options, headers });
    const raw = await response.text();
    let payload = {};
    try { payload = raw ? JSON.parse(raw) : {}; } catch { /* gateways may return an HTML error page */ }
    if (!response.ok) {
      const error = new Error(payload?.error?.message || payload?.message || `请求失败 ${response.status}`);
      error.status = response.status;
      error.code = payload?.error?.code || payload?.code || '';
      throw error;
    }
    return payload;
  }

  function levelOptions(value) {
    return levels.map(level => `<option value="${level}"${level === value ? ' selected' : ''}>${labels[level]}</option>`).join('');
  }

  function switchMarkup({ id = '', className = '', checked = false, label, value = '', dataAttrs = '' }) {
    return `<label class="alert-switch ${className}"${id ? ` for="${esc(id)}"` : ''}><input${id ? ` id="${esc(id)}"` : ''} type="checkbox"${value ? ` value="${esc(value)}"` : ''}${checked ? ' checked' : ''}${dataAttrs}><span class="alert-switch-track" aria-hidden="true"></span>${label ? `<span>${esc(label)}</span>` : ''}</label>`;
  }

  function renderPeriods() {
    const schedule = data.settings.levelSchedule || {};
    $('alert-schedule-enabled').checked = schedule.enabled === true;
    const periods = Array.isArray(schedule.periods) ? schedule.periods : [];
    $('alert-periods').innerHTML = periods.map((period, index) => `<div class="alert-period" data-index="${index}">
      <input class="period-start" type="time" value="${esc(period.start)}" aria-label="开始时间">
      <span>至</span>
      <input class="period-end" type="time" value="${esc(period.end)}" aria-label="结束时间">
      <select class="period-level" aria-label="提醒级别">${levelOptions(period.level)}</select>
      <button class="icon-button period-delete" type="button" title="删除时段" aria-label="删除时段">${icon('trash-2')}</button>
    </div>`).join('');
    document.querySelectorAll('.period-delete').forEach(button => button.addEventListener('click', event => {
      event.currentTarget.closest('.alert-period')?.remove();
    }));
    refreshIcons();
  }

  function barkPeriodMarkup(period = {}) {
    return `<div class="alert-bark-period" data-alert-bark-period>
      <label><span>开始</span><input type="time" data-alert-bark-start value="${esc(period.start || '')}" required></label>
      <label><span>结束</span><input type="time" data-alert-bark-end value="${esc(period.end || '')}" required></label>
      <label><span>提醒级别</span><select data-alert-bark-level>${levelOptions(period.level || 'critical')}</select></label>
      <button class="icon-button" type="button" data-alert-bark-remove title="删除时段" aria-label="删除时段">${icon('trash-2')}</button>
    </div>`;
  }

  function syncChannelFields(form) {
    const bark = form.elements.type.value === 'bark';
    const barkFields = form.querySelector('[data-alert-channel-fields="bark"]');
    if (barkFields) barkFields.hidden = !bark;
    form.querySelectorAll('[data-alert-channel-json-field]').forEach((field) => { field.hidden = bark; });
    if (!bark) return;
    const schedule = form.elements.barkScheduleEnabled.checked;
    const fieldset = form.querySelector('[data-alert-bark-schedule]');
    fieldset.hidden = !schedule;
    fieldset.disabled = !schedule;
    const rows = form.querySelectorAll('[data-alert-bark-period]');
    form.querySelector('[data-alert-bark-add-period]').disabled = rows.length >= 24;
    rows.forEach((row) => { row.querySelector('[data-alert-bark-remove]').disabled = rows.length <= 1; });
  }

  function channelPayload(form) {
    const type = form.elements.type.value;
    let config = {};
    let credentials = {};
    if (type !== 'bark') {
      config = JSON.parse(form.elements.config.value || '{}');
      credentials = JSON.parse(form.elements.credentials.value || '{}');
    } else {
      const optional = (key, value) => { const trimmed = value.trim(); if (trimmed) config[key] = trimmed; };
      config.endpoint = form.elements.barkEndpoint.value.trim() || 'https://api.day.app/push';
      config.level = form.elements.barkLevel.value;
      config.call = form.elements.barkCall.checked;
      optional('sound', form.elements.barkSound.value);
      optional('group', form.elements.barkGroup.value);
      optional('titlePrefix', form.elements.barkTitlePrefix.value);
      if (form.elements.barkScheduleEnabled.checked || form.dataset.barkScheduleConfigured === 'true') {
        config.levelSchedule = {
          enabled: form.elements.barkScheduleEnabled.checked,
          timezone: form.elements.barkScheduleTimezone.value.trim(),
          periods: [...form.querySelectorAll('[data-alert-bark-period]')].map((row) => ({
            start: row.querySelector('[data-alert-bark-start]').value,
            end: row.querySelector('[data-alert-bark-end]').value,
            level: row.querySelector('[data-alert-bark-level]').value
          }))
        };
      }
      const deviceKey = form.elements.barkDeviceKey.value.trim();
      if (deviceKey) credentials.deviceKey = deviceKey;
    }
    return { name: form.elements.name.value.trim(), type, enabled: form.elements.enabled.checked, config, credentials };
  }

  function openChannel(channel = null) {
    const form = $('alert-channel-form');
    form.reset();
    form.elements.id.value = channel?.id || '';
    form.elements.name.value = channel?.name || '';
    form.elements.type.value = channel?.type || 'webhook';
    form.elements.config.value = JSON.stringify(channel?.config || {}, null, 2);
    form.elements.credentials.value = '{}';
    form.elements.enabled.checked = channel?.enabled ?? true;
    const schedule = channel?.config?.levelSchedule;
    form.dataset.barkScheduleConfigured = String(Boolean(schedule));
    form.elements.barkDeviceKey.value = '';
    form.elements.barkEndpoint.value = channel?.config?.endpoint || 'https://api.day.app/push';
    form.elements.barkLevel.value = channel?.config?.level || 'timeSensitive';
    form.elements.barkSound.value = channel?.config?.sound ?? 'alarm';
    form.elements.barkGroup.value = channel?.config?.group || '降智检测';
    form.elements.barkTitlePrefix.value = channel?.config?.titlePrefix || '';
    form.elements.barkCall.checked = Boolean(channel?.config?.call);
    form.elements.barkScheduleEnabled.checked = schedule?.enabled === true;
    form.elements.barkScheduleTimezone.value = schedule?.timezone || 'Asia/Shanghai';
    const periods = Array.isArray(schedule?.periods) && schedule.periods.length ? schedule.periods : [{ start: '22:00', end: '08:00', level: 'critical' }];
    form.querySelector('[data-alert-bark-periods]').innerHTML = periods.map(barkPeriodMarkup).join('');
    $('alert-channel-error').textContent = '';
    syncChannelFields(form);
    $('alert-channel-dialog').showModal();
    refreshIcons();
  }

  function renderChannelManager() {
    $('alert-channel-manager').innerHTML = channels.length
      ? channels.map(channel => `<div class="alert-channel-row" data-channel-row="${esc(channel.id)}">
          ${switchMarkup({ className: 'compact', checked: channel.enabled, label: channel.name || channel.id, dataAttrs: ` data-channel-toggle="${esc(channel.id)}"` })}
          <small>${esc(channelLabels[channel.type] || channel.type)}${channel.credentialFields?.length ? ` · ${channel.credentialFields.length} 项凭据` : ''}</small>
          <small>${channel.enabled ? '已启用' : '已停用'}</small>
          <div class="alert-channel-actions"><button class="icon-button" type="button" data-channel-edit="${esc(channel.id)}" title="编辑" aria-label="编辑">${icon('pencil')}</button><button class="icon-button" type="button" data-channel-test="${esc(channel.id)}" title="测试" aria-label="测试">${icon('send')}</button><button class="icon-button" type="button" data-channel-delete="${esc(channel.id)}" title="删除" aria-label="删除">${icon('trash-2')}</button></div>
        </div>`).join('')
      : '<p class="alert-empty">尚未配置通知通道，请添加一个通道后再启用提醒。</p>';
    refreshIcons();
  }

  function normalizedPlatforms() {
    if (Array.isArray(data.platforms) && data.platforms.length) return data.platforms;
    const grouped = new Map();
    for (const group of data.groups || []) {
      const id = String(group.platformId || group.platform || 'other');
      if (!grouped.has(id)) grouped.set(id, { id, label: id, groups: [] });
      grouped.get(id).groups.push({ ...group, platformId: id });
    }
    return [...grouped.values()];
  }

  function rulesByKey() {
    return new Map((data.rules || []).map(rule => [keyOf(String(rule.platformId || ''), String(rule.groupId)), rule]));
  }

  function renderPlatformPanels() {
    const platforms = normalizedPlatforms();
    if (!platforms.some(platform => platform.id === activePlatform)) activePlatform = platforms[0]?.id || '';
    const rules = rulesByKey();
    $('alert-platform-tabs').innerHTML = platforms.map(platform => `<button type="button" class="alert-platform-tab${platform.id === activePlatform ? ' is-active' : ''}" role="tab" aria-selected="${platform.id === activePlatform}" data-platform-id="${esc(platform.id)}">${icon('layers-3')}<span>${esc(platform.label || platform.id)}</span><small>${platform.groups.length} 个分组</small></button>`).join('') || '<p>尚未发现主站模型平台。</p>';
    $('alert-platform-panels').innerHTML = platforms.map(platform => {
      const groupRows = platform.groups.map(group => {
        const platformId = String(platform.id), groupId = String(group.id);
        const rule = rules.get(keyOf(platformId, groupId)) || rules.get(keyOf('', groupId)) || {};
        const detectors = new Set(rule.detectors || []);
        return `<div class="alert-group-row" data-platform-id="${esc(platformId)}" data-group-id="${esc(groupId)}" data-group-name="${esc(group.name)}">
          <div class="alert-group-identity"><strong>${esc(group.name)}</strong><small>#${esc(groupId)}</small></div>
          ${switchMarkup({ className: 'compact', checked: rule.enabled === true, label: '启用提醒', dataAttrs: ' data-role="group-enabled"' })}
          ${switchMarkup({ className: 'compact', checked: detectors.has('iq'), label: detectorLabels.iq, dataAttrs: ' data-role="detector" data-detector="iq"' })}
           ${switchMarkup({ className: 'compact', checked: detectors.has('pelican'), label: detectorLabels.pelican, dataAttrs: ' data-role="detector" data-detector="pelican"' })}
          ${switchMarkup({ className: 'compact', checked: detectors.has('fingerprint'), label: detectorLabels.fingerprint, dataAttrs: ' data-role="detector" data-detector="fingerprint"' })}
        </div>`;
      }).join('');
      return `<section class="alert-platform-panel${platform.id === activePlatform ? ' is-active' : ''}" data-platform-panel="${esc(platform.id)}" role="tabpanel" aria-label="${esc(platform.label || platform.id)}">
        <header><div><h3>${esc(platform.label || platform.id)}</h3><p>仅影响该主站模型平台下的分组检测结果</p></div><span class="alert-platform-count">${platform.groups.length} 个分组</span></header>
        <div class="alert-group-list">${groupRows || '<p class="alert-empty">该平台暂无可配置分组。</p>'}</div>
      </section>`;
    }).join('');
    document.querySelectorAll('.alert-platform-tab').forEach(button => button.addEventListener('click', () => {
      activePlatform = button.dataset.platformId || '';
      renderPlatformPanels();
    }));
    refreshIcons();
  }

  function render() {
    const settings = data.settings || {};
    $('alert-enabled').checked = settings.enabled === true;
    $('alert-default-level').value = settings.defaultLevel || 'active';
    $('alert-timezone').value = settings.timezone || 'Asia/Shanghai';
    $('alert-cooldown').value = settings.cooldownMinutes ?? 60;
    renderPeriods();
    $('alert-channel-status').textContent = channels.length ? `已加载 ${channels.length} 个通道` : '尚未配置通知通道';
    const routingNote = $('alert-channel-routing-note');
    if (routingNote) {
      const enabledCount = channels.filter(channel => channel.enabled).length;
      routingNote.textContent = enabledCount
        ? `${enabledCount} 个已启用通道会自动用于失败提醒；停用通道后立即停止发送。还需打开失败提醒总开关，并在下方的平台分组中启用提醒。`
        : '启用一个通知通道后会自动用于失败提醒；还需打开失败提醒总开关，并在下方的平台分组中启用提醒。';
    }
    renderChannelManager();
    renderPlatformPanels();
    refreshIcons();
  }

  function readPeriods() {
    return [...document.querySelectorAll('.alert-period')].map(row => ({
      start: row.querySelector('.period-start').value,
      end: row.querySelector('.period-end').value,
      level: row.querySelector('.period-level').value
    }));
  }

  function collectRules() {
    return [...document.querySelectorAll('.alert-group-row')].map(row => ({
      platformId: row.dataset.platformId,
      groupId: row.dataset.groupId,
      groupName: row.dataset.groupName,
      enabled: row.querySelector('[data-role="group-enabled"]')?.checked === true,
      detectors: [...row.querySelectorAll('[data-role="detector"]:checked')].map(input => input.dataset.detector)
    }));
  }

  async function saveChannelForm(event) {
    event.preventDefault();
    const form = $('alert-channel-form');
    try {
      const payload = channelPayload(form);
      const id = form.elements.id.value;
      await api(id ? `/api/admin/alerts/channels/${encodeURIComponent(id)}` : '/api/admin/alerts/channels', {
        method: id ? 'PUT' : 'POST', body: JSON.stringify(payload)
      });
      form.closest('dialog').close();
      await load();
      $('alert-channel-status').textContent = '通知通道已保存';
    } catch (error) {
      $('alert-channel-error').textContent = error.message;
    }
  }

  async function toggleChannel(id, enabled) {
    const channel = channels.find((item) => item.id === id);
    if (!channel) return;
    try {
      await api(`/api/admin/alerts/channels/${encodeURIComponent(id)}`, {
        method: 'PUT', body: JSON.stringify({ name: channel.name, type: channel.type, enabled, config: channel.config, credentials: {} })
      });
      await load();
    } catch (error) {
      $('alert-channel-status').textContent = error.message;
      render();
    }
  }

  async function load() {
    try {
      const session = await api('/api/auth/me');
      csrf = session.csrfToken || '';
      data = await api('/api/admin/alerts');
      const channelPayload = await api('/api/admin/alerts/channels').catch(() => ({ items: [] }));
      channels = (channelPayload.items || []).map(item => ({
        id: String(item.id), name: item.name, type: item.type, enabled: item.enabled,
        config: item.config || {}, credentialFields: item.credentialFields || []
      }));
      render();
      const events = await api('/api/admin/alerts/events?limit=20').catch(() => ({ items: [] }));
      $('alert-events').innerHTML = (events.items || []).map(item => `<div class="alert-event"><span>${new Date(item.created_at).toLocaleString()}</span><span>${esc(item.platform_id || '')} · ${esc(item.group_name)} · ${esc(detectorLabels[item.detector] || item.detector)} · ${esc(item.status)}</span><span>${esc(item.suppressed_reason || '')}</span></div>`).join('');
    } catch (error) {
      $('alert-channel-status').textContent = error.message;
    }
  }

  async function save() {
    const timezone = $('alert-timezone').value.trim();
    const payload = {
      settings: {
        enabled: $('alert-enabled').checked,
        defaultLevel: $('alert-default-level').value,
        timezone,
        cooldownMinutes: Number($('alert-cooldown').value),
        levelSchedule: { enabled: $('alert-schedule-enabled').checked, timezone, periods: readPeriods() }
      },
      rules: collectRules()
    };
    try {
      data = await api('/api/admin/alerts', { method: 'PUT', body: JSON.stringify(payload) });
      render();
      $('alert-channel-status').textContent = '已保存提醒设置';
    } catch (error) {
      $('alert-channel-status').textContent = error.message;
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    $('alert-period-add')?.addEventListener('click', () => {
      const periods = data.settings.levelSchedule?.periods || [];
      periods.push({ start: '09:00', end: '18:00', level: data.settings.defaultLevel || 'active' });
      data.settings.levelSchedule = { ...(data.settings.levelSchedule || {}), periods };
      renderPeriods();
    });
    $('alert-save')?.addEventListener('click', save);
    $('alert-refresh')?.addEventListener('click', load);
    $('alert-channel-add')?.addEventListener('click', () => openChannel());
    $('alert-channel-form')?.addEventListener('submit', saveChannelForm);
    $('alert-channel-form')?.addEventListener('change', (event) => {
      if (event.target.closest('[data-alert-channel-fields], [data-alert-bark-schedule], [name="type"], [name="barkScheduleEnabled"]')) syncChannelFields($('alert-channel-form'));
    });
    document.querySelectorAll('[data-alert-channel-close]').forEach((button) => button.addEventListener('click', () => button.closest('dialog').close()));
    $('alert-channel-form')?.querySelector('[data-alert-bark-add-period]')?.addEventListener('click', () => {
      const form = $('alert-channel-form');
      const periods = form.querySelectorAll('[data-alert-bark-period]');
      if (periods.length >= 24) return;
      form.querySelector('[data-alert-bark-periods]').insertAdjacentHTML('beforeend', barkPeriodMarkup({ start: '09:00', end: '18:00', level: 'active' }));
      syncChannelFields(form);
      refreshIcons();
    });
    $('alert-channel-form')?.addEventListener('click', (event) => {
      const remove = event.target.closest('[data-alert-bark-remove]');
      if (remove) {
        remove.closest('[data-alert-bark-period]')?.remove();
        syncChannelFields($('alert-channel-form'));
      }
    });
    $('alert-channel-manager')?.addEventListener('change', (event) => {
      const toggle = event.target.closest('[data-channel-toggle]');
      if (toggle) toggleChannel(toggle.dataset.channelToggle, toggle.checked);
    });
    $('alert-channel-manager')?.addEventListener('click', async (event) => {
      const edit = event.target.closest('[data-channel-edit]');
      const test = event.target.closest('[data-channel-test]');
      const remove = event.target.closest('[data-channel-delete]');
      if (edit) openChannel(channels.find((channel) => channel.id === edit.dataset.channelEdit));
      if (test) {
        test.disabled = true;
        test.setAttribute('aria-busy', 'true');
        $('alert-channel-status').textContent = '正在发送测试通知…';
        try {
          const result = await api(`/api/admin/alerts/channels/${encodeURIComponent(test.dataset.channelTest)}/test`, { method: 'POST', body: '{}' });
          $('alert-channel-status').textContent = result?.status === 'delivered' ? '测试通知已发送' : '测试通知已返回';
        } catch (error) {
          const hint = error.status === 502 ? '；请检查 Bark 服务地址、Device Key 和通知服务网络' : '';
          $('alert-channel-status').textContent = `测试失败：${error.message}${hint}`;
        } finally {
          test.disabled = false;
          test.removeAttribute('aria-busy');
        }
      }
      if (remove && confirm('删除该通知通道？已选择它的提醒设置会自动移除。')) {
        try { await api(`/api/admin/alerts/channels/${encodeURIComponent(remove.dataset.channelDelete)}`, { method: 'DELETE' }); await load(); $('alert-channel-status').textContent = '通知通道已删除'; }
        catch (error) { $('alert-channel-status').textContent = error.message; }
      }
    });
    document.addEventListener('click', event => {
      const platformTab = event.target.closest('#provider-config [data-pc-platform]');
      if (!platformTab) return;
      activePlatform = platformTab.dataset.pcPlatform || activePlatform;
      renderPlatformPanels();
    });
    const providerRoot = $('provider-config');
    if (providerRoot) new MutationObserver(() => {
      const selected = providerRoot.querySelector('[data-pc-platform][aria-selected="true"]');
      if (selected && selected.dataset.pcPlatform !== activePlatform) {
        activePlatform = selected.dataset.pcPlatform;
        renderPlatformPanels();
      }
    }).observe(providerRoot, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-selected'] });
    load();
  });
})();
