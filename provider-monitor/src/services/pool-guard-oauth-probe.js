'use strict';

const crypto = require('node:crypto');
const { z } = require('zod');
const { AppError } = require('../errors');
const { parseJson } = require('../db');
const { redactText } = require('../security/redaction');

const accountId = z.string().regex(/^[1-9]\d{0,18}$/);
const model = z.string().trim().min(1).max(200).regex(/^[\w./:-]+$/);
const platform = z.string().trim().min(1).max(40).regex(/^[a-zA-Z0-9_.:-]+$/);
const requestSchema = z.object({
  requestId: z.string().uuid(),
  sessionId: z.string().uuid().optional(),
  accountId,
  groupId: accountId,
  platform,
  model,
  version: z.string().trim().min(1).max(100),
  prompt: z.string().trim().min(5).max(12000),
  purpose: z.enum(['pelican', 'fingerprint']),
  timeoutSeconds: z.number().int().min(15).max(3600).optional()
}).strict().superRefine((value, context) => {
  if (!Number.isFinite(Date.parse(value.version))) {
    context.addIssue({ code: 'custom', path: ['version'], message: '账号版本无效' });
  }
});

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function bodyHash(body) {
  return crypto.createHash('sha256').update(canonicalJson(body || {})).digest('hex');
}

function signature(secret, { timestamp, nonce, method = 'POST', path = '/api/internal/pool-guard/oauth-probe', body }) {
  return crypto.createHmac('sha256', String(secret || ''))
    .update([String(timestamp), String(nonce), String(method).toUpperCase(), String(path), bodyHash(body)].join('\n'))
    .digest('hex');
}

function normalizePlatform(value) {
  const normalized = String(value || '').trim().toLowerCase();
  return ({ claude: 'anthropic', 'open-ai': 'openai', chatgpt: 'openai', google: 'gemini' })[normalized] || normalized;
}

function groupIds(metadata) {
  const values = Array.isArray(metadata?.groupIds)
    ? metadata.groupIds
    : Array.isArray(metadata?.groups)
      ? metadata.groups.map(group => group?.id ?? group?.group_id)
      : [];
  return new Set(values.map(value => String(value || '').trim()).filter(Boolean));
}

function safeErrorMessage(error) {
  return redactText(error?.message || String(error || '探测失败')).replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 500);
}

function isRevoked401(status, code, message) {
  return Number(status) === 401 || /token\s+revoked|invalidated\s+oauth\s+token|oauth token/i.test(`${code || ''} ${message || ''}`);
}

class PoolGuardOAuthProbeService {
  constructor({ db, sub2api, config, now = Date.now, performanceNow = () => performance.now() } = {}) {
    this.db = db;
    this.sub2api = sub2api;
    this.config = config;
    this.now = now;
    this.performanceNow = performanceNow;
    this.secret = String(config.poolGuardProbeToken || '').trim();
    this.enabled = this.secret.length >= 32;
    this.maxConcurrency = Math.max(1, Math.min(20, Number(config.poolGuardProbeMaxConcurrency || 2)));
    this.cooldownMs = Math.max(0, Math.min(3600000, Number(config.poolGuardProbeCooldownMs || 15000)));
    this.timeoutMs = Math.max(5000, Math.min(3600000, Number(config.poolGuardProbeTimeoutMs || 120000)));
    this.maxResponseChars = Math.max(1024, Math.min(524288, Number(config.poolGuardProbeMaxResponseChars || 262144)));
    this.clockSkewMs = Math.max(5000, Math.min(300000, Number(config.poolGuardProbeClockSkewMs || 30000)));
    this.active = 0;
    this.busyAccounts = new Set();
    this.lastProbeAt = new Map();
    this.nonces = new Map();
    // Keep replay protection across a Provider Monitor restart.  The table is
    // local-only metadata and never stores request bodies or account secrets.
    this.db.exec(`CREATE TABLE IF NOT EXISTS pool_guard_probe_nonces(
      nonce TEXT PRIMARY KEY, expires_at INTEGER NOT NULL
    ); CREATE INDEX IF NOT EXISTS pool_guard_probe_nonce_expiry
      ON pool_guard_probe_nonces(expires_at);`);
  }

  authenticate(request, body, path = '/api/internal/pool-guard/oauth-probe') {
    if (!this.enabled) return false;
    const timestamp = String(request?.get?.('x-pool-guard-timestamp') || '').trim();
    const nonce = String(request?.get?.('x-pool-guard-nonce') || '').trim();
    const supplied = String(request?.get?.('x-pool-guard-signature') || '').trim().toLowerCase();
    const at = Number(timestamp);
    if (!/^\d{10,17}$/.test(timestamp) || !Number.isFinite(at) || Math.abs(this.now() - at) > this.clockSkewMs ||
      !/^[a-zA-Z0-9_-]{16,128}$/.test(nonce) || !/^[0-9a-f]{64}$/.test(supplied)) return false;
    const expected = signature(this.secret, { timestamp, nonce, method: request.method || 'POST', path, body });
    const matches = crypto.timingSafeEqual(Buffer.from(supplied, 'hex'), Buffer.from(expected, 'hex'));
    if (!matches) return false;
    this.#pruneNonces();
    if (this.nonces.has(nonce)) return false;
    const inserted = this.db.prepare(
      'INSERT OR IGNORE INTO pool_guard_probe_nonces(nonce,expires_at) VALUES(?,?)'
    ).run(nonce, at + this.clockSkewMs);
    if (inserted.changes !== 1) return false;
    this.nonces.set(nonce, at + this.clockSkewMs);
    return true;
  }

  async probe(input) {
    if (!this.enabled) throw new AppError('POOL_GUARD_PROBE_DISABLED', 'OAuth 定向检测代理未配置', { status: 503 });
    const parsed = requestSchema.safeParse(input || {});
    if (!parsed.success) throw new AppError('POOL_GUARD_PROBE_INVALID', 'OAuth 定向检测参数无效', { status: 400 });
    const request = parsed.data;
    const account = this.#account(request.accountId, request.groupId, request.platform, request.version);
    const now = this.now();
    if (this.active >= this.maxConcurrency) {
      throw new AppError('POOL_GUARD_PROBE_BUSY', 'OAuth 定向检测并发已满，请稍后重试', { status: 429, retryable: true });
    }
    if (this.busyAccounts.has(request.accountId)) {
      throw new AppError('POOL_GUARD_ACCOUNT_BUSY', '该 OAuth 账号正在检测', { status: 409 });
    }
    const last = this.lastProbeAt.get(request.accountId) || null;
    const sessionId = request.sessionId || request.requestId;
    if (this.cooldownMs && last && last.sessionId !== sessionId && now - last.at < this.cooldownMs) {
      throw new AppError('POOL_GUARD_PROBE_COOLDOWN', '该 OAuth 账号仍在检测冷却期', { status: 429, retryable: true });
    }
    this.active += 1;
    this.busyAccounts.add(request.accountId);
    this.lastProbeAt.set(request.accountId, { at: now, sessionId });
    try {
      return await this.#run(request, account);
    } finally {
      this.active -= 1;
      this.busyAccounts.delete(request.accountId);
    }
  }

  #account(id, groupId, expectedPlatform, expectedVersion) {
    const row = this.db.prepare(`
      SELECT account_id, name, platform, account_type, status, metadata_json, last_seen_at, missing_since
      FROM sub2api_monitored_accounts WHERE account_id = ?
    `).get(String(id));
    if (!row || row.missing_since) throw new AppError('POOL_GUARD_ACCOUNT_NOT_FOUND', 'OAuth 账号不在最新账号目录中', { status: 404 });
    if (String(row.account_type || '').toLowerCase() !== 'oauth') {
      throw new AppError('POOL_GUARD_OAUTH_ONLY', '定向检测只允许 OAuth 账号', { status: 403 });
    }
    if (['disabled', 'inactive', 'deleted'].includes(String(row.status || '').toLowerCase())) {
      throw new AppError('POOL_GUARD_ACCOUNT_UNAVAILABLE', 'OAuth 账号当前不可用', { status: 409 });
    }
    const actualPlatform = normalizePlatform(row.platform);
    if (actualPlatform !== normalizePlatform(expectedPlatform)) {
      throw new AppError('POOL_GUARD_PLATFORM_MISMATCH', '账号平台与授权范围不一致', { status: 403 });
    }
    const metadata = parseJson(row.metadata_json, {});
    if (!groupIds(metadata).has(String(groupId))) {
      throw new AppError('POOL_GUARD_GROUP_MISMATCH', '账号不属于目标分组', { status: 403 });
    }
    const actualVersion = metadata.updatedAt || row.last_seen_at;
    const actualTs = Date.parse(actualVersion);
    const expectedTs = Date.parse(expectedVersion);
    // Reject stale caller snapshots (expected < cached catalog version), while
    // allowing fresher real-time database snapshots when Provider Monitor's
    // periodic catalog sync lags behind recent account traffic.
    if (!actualVersion || !Number.isFinite(actualTs) || !Number.isFinite(expectedTs) || expectedTs < actualTs) {
      throw new AppError('POOL_GUARD_ACCOUNT_CHANGED', '账号目录已变化，请重新读取后再检测', { status: 409 });
    }
    return {
      id: String(row.account_id),
      name: String(row.name || row.account_id).slice(0, 240),
      platform: actualPlatform,
      version: actualVersion
    };
  }

  async #run(request, account) {
    const startedAt = new Date(this.now()).toISOString();
    const started = this.performanceNow();
    let firstTokenMs = null;
    let responseText = '';
    let remoteModel = request.model;
    let completed = false;
    let errorCode = null;
    let errorMessage = null;
    let upstreamStatus = null;
    const timeoutMs = request.timeoutSeconds
      ? Math.max(5000, Math.min(3600000, request.timeoutSeconds * 1000))
      : this.timeoutMs;
    try {
      await this.sub2api.sse(`/api/v1/admin/accounts/${encodeURIComponent(request.accountId)}/test`, {
        method: 'POST',
        timeoutMs,
        body: { model_id: request.model, prompt: request.prompt, mode: '' },
        onEvent: event => {
          if (event?.type === 'test_start' && event.model) remoteModel = String(event.model).slice(0, 200);
          if (event?.type === 'content' && event.text) {
            if (firstTokenMs == null) firstTokenMs = Math.round(this.performanceNow() - started);
            responseText += String(event.text);
            if (responseText.length > this.maxResponseChars) responseText = responseText.slice(0, this.maxResponseChars);
          }
          if (event?.type === 'error') {
            errorCode = String(event.code || 'UPSTREAM_TEST_FAILED').slice(0, 80);
            errorMessage = String(event.error || event.text || '主站账号测试失败').slice(0, 1000);
            upstreamStatus = Number(event.status || event.status_code || event.http_status) || null;
          }
          if (event?.type === 'test_complete' && event.success !== false) completed = true;
        }
      });
    } catch (error) {
      const remoteStatus = Number(error?.details?.remoteStatus || error?.details?.upstreamStatus) || null;
      if (remoteStatus === 401 && !errorCode) {
        throw new AppError('POOL_GUARD_SUB2API_AUTH_FAILED', 'Provider Monitor 无法访问主站管理员测试接口', { status: 503 });
      }
      errorCode = String(error?.details?.remoteCode || error?.code || 'POOL_GUARD_PROBE_FAILED').slice(0, 80);
      errorMessage = safeErrorMessage(error);
      upstreamStatus = remoteStatus;
    }
    if (errorMessage || !completed) {
      const revoked = isRevoked401(upstreamStatus, errorCode, errorMessage);
      const code = revoked ? 'OAUTH_TOKEN_REVOKED' : errorCode || 'INCOMPLETE_PROBE';
      return this.#result(request, account, startedAt, started, {
        status: 'failed', responseText, remoteModel, firstTokenMs, upstreamStatus: revoked ? 401 : upstreamStatus,
        errorCode: code,
        errorMessage: revoked ? '主站返回 OAuth 401，账号凭据可能已撤销' : (errorMessage || '主站账号测试未正常完成')
      });
    }
    return this.#result(request, account, startedAt, started, {
      status: 'succeeded', responseText, remoteModel, firstTokenMs, upstreamStatus: null,
      errorCode: null, errorMessage: null
    });
  }

  #result(request, account, startedAt, started, fields) {
    return {
      requestId: request.requestId,
      accountId: account.id,
      accountName: account.name,
      groupId: request.groupId,
      platform: account.platform,
      accountVersion: account.version,
      purpose: request.purpose,
      model: fields.remoteModel || request.model,
      status: fields.status,
      responseText: redactText(fields.responseText || '').slice(0, this.maxResponseChars),
      firstTokenMs: fields.firstTokenMs == null ? null : Math.max(0, fields.firstTokenMs),
      durationMs: Math.max(0, Math.round(this.performanceNow() - started)),
      upstreamStatus: fields.upstreamStatus == null ? null : fields.upstreamStatus,
      errorCode: fields.errorCode || null,
      errorMessage: fields.errorMessage ? redactText(fields.errorMessage).slice(0, 500) : null,
      startedAt,
      completedAt: new Date(this.now()).toISOString()
    };
  }

  #pruneNonces() {
    const now = this.now();
    for (const [nonce, expiresAt] of this.nonces) if (expiresAt < now) this.nonces.delete(nonce);
    this.db.prepare('DELETE FROM pool_guard_probe_nonces WHERE expires_at < ?').run(now);
  }
}

module.exports = {
  PoolGuardOAuthProbeService,
  requestSchema,
  canonicalJson,
  bodyHash,
  signature,
  normalizePlatform
};
