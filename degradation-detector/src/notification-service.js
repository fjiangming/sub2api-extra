'use strict';

const crypto = require('node:crypto');
const nodemailer = require('nodemailer');
const { AppError } = require('./errors');
const { safeNotificationFetch } = require('./notification-http');
const { BARK_LEVELS, resolveBarkLevel, validateBarkLevelSchedule } = require('./notification-level-schedule');

const CHANNEL_TYPES = ['webhook', 'telegram', 'gotify', 'bark', 'email', 'wecom', 'serverchan', 'dingtalk', 'feishu'];
const BARK_CALL_VALUES = new Set([true, false, 1, 0, '1', '0']);

function parseJson(value, fallback = {}) {
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : fallback;
  } catch { return fallback; }
}

function stringifyJson(value) { return JSON.stringify(value ?? {}); }

function maskValue(value) {
  const text = String(value ?? '');
  if (!text) return '';
  if (text.length <= 8) return `${text.slice(0, 2)}***`;
  return `${text.slice(0, 4)}***${text.slice(-4)}`;
}

function redact(value) {
  return String(value || '').replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 500);
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
}

function formatNotificationTime(value, configuredTimezone) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return String(value || '');
  let timezone = configuredTimezone || 'Asia/Shanghai';
  const options = {
    timeZone: timezone,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
  };
  let parts;
  try { parts = new Intl.DateTimeFormat('en-CA', options).formatToParts(date); }
  catch {
    timezone = 'Asia/Shanghai';
    parts = new Intl.DateTimeFormat('en-CA', { ...options, timeZone: timezone }).formatToParts(date);
  }
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  const timestamp = `${values.year}-${values.month}-${values.day} ${values.hour}:${values.minute}:${values.second}`;
  return `${timestamp}（${timezone === 'Asia/Shanghai' ? '北京时间' : timezone}）`;
}

function validUrl(value, field) {
  let url;
  try { url = new URL(String(value || '').trim()); }
  catch { throw new AppError('NOTIFICATION_CONFIG_INVALID', `${field} 必须是有效的 URL`, { status: 400 }); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new AppError('NOTIFICATION_CONFIG_INVALID', `${field} 必须是不带凭据的 HTTP(S) URL`, { status: 400 });
  }
  return url.toString();
}

function validateBarkChannel(config = {}, credentials = {}) {
  const deviceKey = typeof credentials.deviceKey === 'string' ? credentials.deviceKey.trim() : '';
  if (!deviceKey) throw new AppError('NOTIFICATION_CREDENTIAL_INVALID', 'Bark 需要 Device Key', { status: 400 });
  const level = config.level == null || config.level === '' ? 'active' : config.level;
  if (!BARK_LEVELS.has(level)) throw new AppError('NOTIFICATION_CONFIG_INVALID', 'Bark 提醒级别无效', { status: 400 });
  validateBarkLevelSchedule(config.levelSchedule);
  if (config.call != null && !BARK_CALL_VALUES.has(config.call)) {
    throw new AppError('NOTIFICATION_CONFIG_INVALID', 'Bark 持续响铃配置无效', { status: 400 });
  }
  for (const [field, limit] of [['group', 120], ['sound', 80], ['titlePrefix', 80]]) {
    if (config[field] != null && typeof config[field] !== 'string') {
      throw new AppError('NOTIFICATION_CONFIG_INVALID', `Bark ${field} 必须是文本`, { status: 400 });
    }
    if (String(config[field] || '').length > limit) {
      throw new AppError('NOTIFICATION_CONFIG_INVALID', `Bark ${field} 不能超过 ${limit} 个字符`, { status: 400 });
    }
  }
  validUrl(config.endpoint || 'https://api.day.app/push', 'Bark 服务地址');
}

class NotificationService {
  constructor({ db, config, vault, fetchImpl = globalThis.fetch, mailer = nodemailer, now = () => new Date() }) {
    this.db = db;
    this.config = config;
    this.vault = vault;
    this.fetch = fetchImpl;
    this.mailer = mailer;
    this.now = now;
    this.#ensureSchema();
    this.#syncEnabledChannelsToDefaultRoute();
  }

  #ensureSchema() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS notification_channels (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1, credential_payload TEXT,
        config_json TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS notification_channels_enabled_idx ON notification_channels(enabled, name COLLATE NOCASE);
    `);
  }

  listChannels() {
    return this.db.prepare('SELECT * FROM notification_channels ORDER BY name COLLATE NOCASE, id').all().map((row) => {
      let credentials = {};
      if (row.credential_payload) credentials = this.vault.decryptJson(row.credential_payload);
      return {
        id: row.id,
        name: row.name,
        type: row.type,
        enabled: Boolean(row.enabled),
        config: parseJson(row.config_json),
        credentialFields: Object.entries(credentials)
          .filter(([, value]) => value != null && value !== '')
          .map(([name, value]) => ({ name, masked: maskValue(value) })),
        createdAt: row.created_at,
        updatedAt: row.updated_at
      };
    });
  }

  validateIds(values) {
    const ids = [...new Set((Array.isArray(values) ? values : []).map((value) => String(value || '').trim()).filter(Boolean))];
    if (!ids.length) return ids;
    const found = new Set(this.db.prepare(`SELECT id FROM notification_channels WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids).map((row) => row.id));
    const missing = ids.find((id) => !found.has(id));
    if (missing) throw new AppError('NOTIFICATION_CHANNEL_NOT_FOUND', '提醒通道不存在或已删除', { status: 400 });
    return ids;
  }

  save(input = {}, id = null) {
    const channelId = id || crypto.randomUUID();
    const existing = id ? this.db.prepare('SELECT * FROM notification_channels WHERE id = ?').get(id) : null;
    if (id && !existing) throw new AppError('NOTIFICATION_CHANNEL_NOT_FOUND', '提醒通道不存在', { status: 404 });
    const name = String(input.name ?? existing?.name ?? '').trim();
    if (!name || name.length > 120) throw new AppError('NOTIFICATION_CONFIG_INVALID', '通道名称不能为空且不能超过 120 个字符', { status: 400 });
    const type = String(input.type ?? existing?.type ?? '');
    if (!CHANNEL_TYPES.includes(type)) throw new AppError('NOTIFICATION_CONFIG_INVALID', '不支持的通知通道类型', { status: 400 });
    const config = input.config ?? parseJson(existing?.config_json, {});
    if (!config || typeof config !== 'object' || Array.isArray(config)) throw new AppError('NOTIFICATION_CONFIG_INVALID', '通道配置必须是 JSON 对象', { status: 400 });
    const supplied = input.credentials && typeof input.credentials === 'object' && !Array.isArray(input.credentials) && Object.keys(input.credentials).length > 0;
    const oldCredentials = existing?.credential_payload ? this.vault.decryptJson(existing.credential_payload) : {};
    const credentials = supplied ? input.credentials : oldCredentials;
    if (type === 'bark') validateBarkChannel(config, credentials);
    const credentialPayload = supplied ? this.vault.encryptJson(input.credentials) : (existing?.credential_payload || null);
    const now = Date.now();
    this.db.prepare(`INSERT INTO notification_channels(id,name,type,enabled,credential_payload,config_json,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,type=excluded.type,enabled=excluded.enabled,
      credential_payload=excluded.credential_payload,config_json=excluded.config_json,updated_at=excluded.updated_at`)
      .run(channelId, name, type, input.enabled == null ? (existing?.enabled ?? 1) : (input.enabled ? 1 : 0), credentialPayload, stringifyJson(config), existing?.created_at || now, now);
    this.#syncEnabledChannelsToDefaultRoute();
    return this.listChannels().find((channel) => channel.id === channelId);
  }

  delete(id) {
    const channel = this.db.prepare('SELECT id FROM notification_channels WHERE id = ?').get(String(id));
    if (!channel) throw new AppError('NOTIFICATION_CHANNEL_NOT_FOUND', '提醒通道不存在', { status: 404 });
    this.db.transaction(() => {
      const settings = this.db.prepare('SELECT channel_ids_json FROM alert_settings WHERE id = 1').get();
      if (settings) {
        const ids = parseJsonArray(settings.channel_ids_json).filter((value) => String(value) !== String(id));
        this.db.prepare('UPDATE alert_settings SET channel_ids_json = ?, updated_at = ? WHERE id = 1').run(JSON.stringify(ids), Date.now());
      }
      for (const row of this.db.prepare('SELECT platform_id, group_id, channel_ids_json FROM alert_group_rules').all()) {
        const ids = parseJsonArray(row.channel_ids_json).filter((value) => String(value) !== String(id));
        this.db.prepare('UPDATE alert_group_rules SET channel_ids_json = ?, updated_at = ? WHERE platform_id = ? AND group_id = ?')
          .run(JSON.stringify(ids), Date.now(), row.platform_id, row.group_id);
      }
      this.db.prepare('DELETE FROM notification_channels WHERE id = ?').run(String(id));
    })();
    this.#syncEnabledChannelsToDefaultRoute();
  }

  #syncEnabledChannelsToDefaultRoute() {
    // Channel enablement is the single routing switch. Keep the legacy global
    // route column synchronized so existing alert records continue to dispatch
    // through every enabled built-in channel without a second UI toggle.
    let settings;
    try {
      settings = this.db.prepare('SELECT channel_ids_json FROM alert_settings WHERE id = 1').get();
    } catch (error) {
      if (/no such table/i.test(String(error?.message || ''))) return;
      throw error;
    }
    if (!settings) return;
    const channelIds = this.db.prepare('SELECT id FROM notification_channels WHERE enabled = 1 ORDER BY created_at, rowid')
      .all().map((row) => String(row.id));
    const current = parseJsonArray(settings.channel_ids_json).map(String);
    if (JSON.stringify(current) === JSON.stringify(channelIds)) return;
    this.db.prepare('UPDATE alert_settings SET channel_ids_json = ?, updated_at = ? WHERE id = 1')
      .run(JSON.stringify(channelIds), Date.now());
  }

  async test(id) {
    const channel = this.#getChannel(id);
    const event = {
      id: crypto.randomUUID(), severity: 'info', title: '降智检测通知测试',
      message: '降智检测服务通知通道测试成功。', triggered_at: this.now().toISOString(), details: { test: true }
    };
    return this.#deliverToChannel(channel, event);
  }

  async dispatch(event, options = {}) {
    const selectedIds = options.channelIds == null ? null : this.validateIds(options.channelIds);
    if (selectedIds && selectedIds.length === 0) return { available: true, items: [] };
    const clause = selectedIds ? `AND id IN (${selectedIds.map(() => '?').join(',')})` : '';
    const channels = this.db.prepare(`SELECT * FROM notification_channels WHERE enabled = 1 ${clause}`).all(...(selectedIds || []));
    if (!channels.length) return { available: true, items: [] };
    const deliveryEvent = {
      ...event,
      id: event.id || crypto.randomUUID(),
      triggered_at: event.triggered_at || this.now().toISOString()
    };
    return { available: true, items: await Promise.allSettled(channels.map((channel) => this.#deliverWithRetry(channel, deliveryEvent))) };
  }

  #getChannel(id) {
    const row = this.db.prepare('SELECT * FROM notification_channels WHERE id = ?').get(String(id));
    if (!row) throw new AppError('NOTIFICATION_CHANNEL_NOT_FOUND', '提醒通道不存在', { status: 404 });
    return row;
  }

  async #deliverWithRetry(channel, event) {
    let lastError;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try { return await this.#deliverToChannel(channel, event, attempt); }
      catch (error) {
        lastError = error;
        if (!error?.retryable || attempt === 3) throw error;
        await new Promise((resolve) => setTimeout(resolve, 250 * 2 ** (attempt - 1)));
      }
    }
    throw lastError;
  }

  async #deliverToChannel(channel, event) {
    const config = parseJson(channel.config_json);
    const credentials = channel.credential_payload ? this.vault.decryptJson(channel.credential_payload) : {};
    await this.#send(channel.type, config, credentials, event);
    return { channelId: channel.id, status: 'delivered' };
  }

  async #send(type, config, credentials, event) {
    const title = config.titlePrefix ? `${config.titlePrefix} ${event.title || '降智检测提醒'}` : (event.title || '降智检测提醒');
    const message = String(event.message || '');
    if (type === 'webhook') {
      const url = validUrl(config.url, 'Webhook 地址');
      return this.#postJson(url, { event: 'degradation_detector.alert', title, message, severity: event.severity, triggeredAt: event.triggered_at, details: event.details || {} }, credentials.headers || {});
    }
    if (type === 'telegram') {
      if (!credentials.botToken || !config.chatId) throw new AppError('NOTIFICATION_CONFIG_INVALID', 'Telegram 需要 botToken 和 chatId', { status: 400 });
      return this.#postJson(`https://api.telegram.org/bot${credentials.botToken}/sendMessage`, { chat_id: config.chatId, text: `${title}\n${message}`, disable_web_page_preview: true });
    }
    if (type === 'gotify') {
      if (!credentials.token || !config.baseUrl) throw new AppError('NOTIFICATION_CONFIG_INVALID', 'Gotify 需要 baseUrl 和 token', { status: 400 });
      const url = new URL('/message', validUrl(config.baseUrl, 'Gotify 地址')); url.searchParams.set('token', credentials.token);
      return this.#postJson(url.toString(), { title, message, priority: Number(config.priority ?? 5) });
    }
    if (type === 'bark') {
      validateBarkChannel(config, credentials);
      const payload = { device_key: credentials.deviceKey.trim(), title, body: message, group: config.group || '降智检测', level: resolveBarkLevel(config, this.now()) };
      if (config.sound) payload.sound = config.sound;
      if (config.call === true || config.call === 1 || config.call === '1') payload.call = 1;
      return this.#postBark(validUrl(config.endpoint || 'https://api.day.app/push', 'Bark 服务地址'), payload);
    }
    if (type === 'wecom') {
      const url = validUrl(config.url || credentials.webhookUrl, '企业微信 Webhook 地址');
      const markdownMessage = message.replace(/\n/g, '\n>');
      return this.#postJson(url, { msgtype: 'markdown', markdown: { content: `**${title}**\n>${markdownMessage}\n>${event.triggered_at}` } });
    }
    if (type === 'serverchan') {
      const sendKey = String(credentials.sendKey || '').trim();
      if (!sendKey.startsWith('SCT')) throw new AppError('NOTIFICATION_CREDENTIAL_INVALID', 'Server酱需要 SCT 开头的 SendKey', { status: 400 });
      const base = validUrl(config.baseUrl || 'https://sctapi.ftqq.com/', 'Server酱地址');
      return this.#postForm(new URL(`${encodeURIComponent(sendKey)}.send`, base).toString(), { title, desp: `${message}\n\n触发时间：${event.triggered_at}` }, 'Server酱');
    }
    if (type === 'dingtalk') {
      const target = new URL(validUrl(config.url || credentials.webhookUrl, '钉钉 Webhook 地址'));
      if (credentials.secret) {
        const timestamp = Date.now();
        target.searchParams.set('timestamp', String(timestamp));
        target.searchParams.set('sign', crypto.createHmac('sha256', credentials.secret).update(`${timestamp}\n${credentials.secret}`).digest('base64'));
      }
      return this.#postJson(target.toString(), { msgtype: 'markdown', markdown: { title, text: `### ${title}\n${message}\n\n${event.triggered_at}` } });
    }
    if (type === 'feishu') {
      const url = validUrl(config.url || credentials.webhookUrl, '飞书 Webhook 地址');
      const payload = { msg_type: 'interactive', card: { header: { title: { tag: 'plain_text', content: title } }, elements: [{ tag: 'div', text: { tag: 'lark_md', content: `${message}\n${event.triggered_at}` } }] } };
      if (credentials.secret) {
        const timestamp = Math.floor(Date.now() / 1000);
        payload.timestamp = String(timestamp);
        payload.sign = crypto.createHmac('sha256', `${timestamp}\n${credentials.secret}`).update('').digest('base64');
      }
      return this.#postJson(url, payload);
    }
    if (type === 'email') return this.#sendEmail(config, credentials, title, message, event);
    throw new AppError('NOTIFICATION_CHANNEL_UNSUPPORTED', '不支持的通知通道类型', { status: 400 });
  }

  async #sendEmail(config, credentials, title, message, event) {
    const defaults = this.config.notificationSmtp || {};
    const host = config.host || config.smtpHost || defaults.host;
    const port = Number(config.port || config.smtpPort || defaults.port || 587);
    const useTLS = config.useTLS ?? config.smtpUseTLS;
    const configuredSecure = config.secure ?? config.smtpSecure;
    const secure = configuredSecure ?? (useTLS == null ? Boolean(defaults.secure) : Boolean(useTLS) && port === 465);
    const user = config.user || config.smtpUser || credentials.username || defaults.user;
    const password = credentials.password || config.password || defaults.password;
    const from = config.from || config.smtpFrom || defaults.from || user;
    const fromName = config.fromName || config.smtpFromName || '';
    if (!host || !config.to || !from) throw new AppError('NOTIFICATION_CONFIG_INVALID', 'Email 需要 SMTP 主机、收件人和发件人', { status: 400 });
    const transporter = this.mailer.createTransport({
      host, port, secure: Boolean(secure),
      requireTLS: config.requireTLS ?? (useTLS === true && !secure),
      auth: user ? { user, pass: password } : undefined,
      connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 20000,
      tls: { minVersion: 'TLSv1.2', servername: host }
    });
    const triggeredAt = formatNotificationTime(event.triggered_at || this.now().toISOString(), this.config.scheduleTimezone);
    const text = `${message}\n\n触发时间：${triggeredAt}`;
    await transporter.sendMail({
      from: fromName ? { name: fromName, address: from || user } : from || user,
      to: config.to, subject: title, text,
      html: `<p>${escapeHtml(message).replace(/\n/g, '<br>')}</p><p><strong>触发时间：</strong>${escapeHtml(triggeredAt)}</p>`
    });
  }

  async #postJson(url, body, headers = {}) {
    const response = await safeNotificationFetch(url, this.config, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) }, this.fetch);
    if (!response.ok) throw new AppError('NOTIFICATION_FAILED', `通知接口返回 HTTP ${response.status}`, { status: 502, retryable: response.status === 429 || response.status >= 500 });
  }

  async #postBark(url, body) {
    const response = await safeNotificationFetch(url, this.config, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), readBody: true }, this.fetch);
    const result = parseJson(response.body, null);
    let reason = typeof result?.message === 'string' ? result.message : '';
    if (body.device_key) for (const key of [body.device_key, encodeURIComponent(body.device_key)]) reason = reason.replaceAll(key, '[REDACTED]');
    reason = redact(reason);
    if (!response.ok || (result?.code != null && Number(result.code) !== 200)) {
      const businessCode = result?.code == null ? null : Number(result.code);
      const retryable = response.status === 429 || response.status >= 500 ||
        (response.ok && Number.isFinite(businessCode) && businessCode >= 500);
      const status = retryable ? 502 : 400;
      throw new AppError('NOTIFICATION_FAILED', `Bark 推送失败${reason ? `：${reason}` : ''}`, {
        status,
        retryable,
        details: { upstreamStatus: response.status, ...(businessCode == null ? {} : { upstreamCode: businessCode }) }
      });
    }
  }

  async #postForm(url, body, serviceName) {
    const response = await safeNotificationFetch(url, this.config, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' }, body: new URLSearchParams(body).toString(), readBody: true }, this.fetch);
    const result = parseJson(response.body, null);
    if (!response.ok || !result || Number(result.code) !== 0) {
      throw new AppError('NOTIFICATION_FAILED', `${serviceName} 推送失败`, { status: 502, retryable: response.status === 429 || response.status >= 500 });
    }
  }
}

function parseJsonArray(value) {
  try {
    const parsed = JSON.parse(value || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch { return []; }
}

module.exports = { CHANNEL_TYPES, NotificationService, validateBarkChannel };
