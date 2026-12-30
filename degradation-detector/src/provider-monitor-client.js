'use strict';

const { AppError } = require('./errors');

// This client deliberately exposes only the integration API. Channel credentials
// remain owned and encrypted by Provider Monitor; this service stores channel IDs.
class ProviderMonitorClient {
  constructor(config = {}, fetchImpl = globalThis.fetch) {
    this.baseUrl = String(config.providerMonitorBaseUrl || '').replace(/\/$/, '');
    this.integrationToken = String(config.providerMonitorIntegrationToken || '').trim();
    this.timeoutMs = Number(config.providerMonitorRequestTimeoutMs) || 8000;
    this.fetch = fetchImpl;
  }

  configured() { return Boolean(this.baseUrl && this.integrationToken); }

  async listNotificationChannels() {
    if (!this.configured()) return { available: false, items: [], reason: 'not_configured' };
    return { available: true, ...(await this.#request('/api/integrations/notification-channels')) };
  }

  async dispatchNotification(event, channelIds = []) {
    if (!this.configured()) return { available: false, items: [], reason: 'not_configured' };
    return { available: true, ...(await this.#request('/api/integrations/notifications/dispatch', {
      method: 'POST', body: JSON.stringify({ event, channelIds })
    })) };
  }

  async #request(endpoint, options = {}) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await this.fetch(`${this.baseUrl}${endpoint}`, {
        ...options,
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          authorization: `Bearer ${this.integrationToken}`,
          ...(options.headers || {})
        },
        signal: controller.signal
      });
      const text = await response.text();
      let payload = {};
      try { payload = text ? JSON.parse(text) : {}; } catch { payload = {}; }
      if (!response.ok) {
        const error = new AppError('PROVIDER_MONITOR_REQUEST_FAILED', '供应商监控通知接口请求失败', { status: response.status >= 500 ? 503 : 502 });
        error.details = { upstreamStatus: response.status };
        throw error;
      }
      return payload;
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError(error?.name === 'AbortError' ? 'PROVIDER_MONITOR_TIMEOUT' : 'PROVIDER_MONITOR_UNAVAILABLE',
        error?.name === 'AbortError' ? '供应商监控通知接口超时' : '无法连接供应商监控通知接口', { status: 503 });
    } finally {
      clearTimeout(timeout);
    }
  }
}

module.exports = { ProviderMonitorClient };
