'use strict';

const crypto = require('node:crypto');
const { AppError } = require('./errors');

const endpointPath = '/api/internal/pool-guard/oauth-probe';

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

function signature(secret, { timestamp, nonce, method = 'POST', path = endpointPath, body }) {
  return crypto.createHmac('sha256', String(secret || ''))
    .update([String(timestamp), String(nonce), String(method).toUpperCase(), String(path), bodyHash(body)].join('\n'))
    .digest('hex');
}

function safeText(value) {
  return String(value || '').replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 500);
}

class PoolGuardOAuthProbeClient {
  constructor(options = {}, { fetchImpl = globalThis.fetch, now = Date.now, nonce = () => crypto.randomUUID() } = {}) {
    this.url = String(options.url || '').replace(/\/+$/, '');
    this.token = String(options.token || '').trim();
    this.timeoutMs = Math.max(5000, Math.min(3600000, Number(options.timeoutMs || 120000)));
    this.fetch = fetchImpl;
    this.now = now;
    this.nonce = nonce;
  }

  configured() { return Boolean(this.url && this.token.length >= 32); }

  async probe(input, signal, options = {}) {
    if (!this.configured()) throw new AppError('POOL_GUARD_PROVIDER_NOT_CONFIGURED', 'OAuth 检测代理未配置', { status: 503 });
    const body = { ...input };
    const timestamp = this.now();
    const nonce = String(this.nonce()).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
    if (nonce.length < 16) throw new AppError('POOL_GUARD_PROVIDER_NONCE', 'OAuth 检测请求随机数无效', { status: 503 });
    const timeoutMs = Math.max(5000, Math.min(3600000, Number(options.timeoutMs || this.timeoutMs)));
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    try {
      const response = await this.fetch(this.url + endpointPath, {
        method: 'POST',
        redirect: 'error',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          'x-pool-guard-timestamp': String(timestamp),
          'x-pool-guard-nonce': nonce,
          'x-pool-guard-signature': signature(this.token, { timestamp, nonce, body })
        },
        body: JSON.stringify(body),
        signal: controller.signal
      });
      const text = await response.text();
      let payload = {};
      try { payload = text ? JSON.parse(text) : {}; } catch { payload = {}; }
      if (!response.ok) {
        throw new AppError(
          payload?.error?.code || payload?.error || 'POOL_GUARD_PROVIDER_FAILED',
          safeText(payload?.error?.message || payload?.message || `OAuth 检测代理返回 ${response.status}`),
          { status: response.status === 401 ? 503 : response.status, details: { upstreamStatus: response.status } }
        );
      }
      if (!payload || payload.requestId !== body.requestId || payload.accountId !== body.accountId ||
        payload.groupId !== body.groupId || payload.purpose !== body.purpose) {
        throw new AppError('POOL_GUARD_PROVIDER_SCHEMA', 'OAuth 检测代理返回的数据不匹配', { status: 502 });
      }
      if (payload.status !== 'succeeded') {
        const code = String(payload.errorCode || 'POOL_GUARD_PROBE_FAILED');
        throw new AppError(code, safeText(payload.errorMessage || 'OAuth 账号检测失败'), {
          status: 409,
          details: {
            upstreamStatus: payload.upstreamStatus || null,
            accountId: body.accountId,
            requestId: body.requestId
          }
        });
      }
      if (typeof payload.responseText !== 'string' || payload.responseText.length > 524288) {
        throw new AppError('POOL_GUARD_PROVIDER_SCHEMA', 'OAuth 检测代理返回内容超出限制', { status: 502 });
      }
      return payload;
    } catch (error) {
      if (error instanceof AppError) throw error;
      if (error?.name === 'AbortError') throw new AppError('POOL_GUARD_PROVIDER_TIMEOUT', 'OAuth 检测代理超时', { status: 504 });
      throw new AppError('POOL_GUARD_PROVIDER_UNAVAILABLE', '无法连接 OAuth 检测代理', { status: 503 });
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    }
  }
}

module.exports = { PoolGuardOAuthProbeClient, canonicalJson, bodyHash, signature, endpointPath };
