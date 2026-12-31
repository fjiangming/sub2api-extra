'use strict';

(() => {
  const $ = id => document.getElementById(id);
  const levels = ['passive', 'active', 'timeSensitive', 'critical'];
  const labels = { passive: '被动', active: '主动', timeSensitive: '时效', critical: '严重' };
  const detectorLabels = { iq: '智商检测', fingerprint: 'Fingerpoint' };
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
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload?.error?.message || payload?.message || `请求失败 ${response.status}`);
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
    const selectedChannels = new Set(settings.channelIds || []);
    $('alert-channels').innerHTML = channels.length
      ? channels.map(channel => `<div class="alert-choice${channel.enabled ? '' : ' is-disabled'}">
          ${switchMarkup({ className: 'compact', checked: selectedChannels.has(String(channel.id)) && channel.enabled, label: channel.name || channel.id, dataAttrs: ` data-channel-id="${esc(channel.id)}"${channel.enabled ? '' : ' disabled'}` })}
          <small>${esc(channel.type || '')}${channel.enabled ? '' : ' · 已停用'}</small>
        </div>`).join('')
      : '<p class="alert-empty">未读取到可用通道。请先在供应商监控中配置并启用通道。</p>';
    $('alert-channel-status').textContent = channels.length ? `已加载 ${channels.length} 个通道` : '未配置供应商监控集成';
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

  async function load() {
    try {
      const session = await api('/api/auth/me');
      csrf = session.csrfToken || '';
      data = await api('/api/admin/alerts');
      const channelPayload = await api('/api/admin/alerts/channels').catch(() => ({ items: [] }));
      channels = (channelPayload.items || []).map(item => ({ id: String(item.id), name: item.name, type: item.type, enabled: item.enabled }));
      render();
      const events = await api('/api/admin/alerts/events?limit=20').catch(() => ({ items: [] }));
      $('alert-events').innerHTML = (events.items || []).map(item => `<div class="alert-event"><span>${new Date(item.created_at).toLocaleString()}</span><span>${esc(item.platform_id || '')} · ${esc(item.group_name)} · ${esc(item.detector)} · ${esc(item.status)}</span><span>${esc(item.suppressed_reason || '')}</span></div>`).join('');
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
        channelIds: [...document.querySelectorAll('[data-channel-id]:checked')].map(input => input.dataset.channelId),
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
