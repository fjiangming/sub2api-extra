'use strict';

const { routes } = require('./alerts');
const { groupSchema } = require('./settings');
const { label } = require('./source');

function publicChannels(response) {
  if (!Array.isArray(response?.items)) throw new Error('invalid channel directory');
  return response.items.filter(item => /^[a-zA-Z0-9_.:-]{1,100}$/.test(item?.id) && typeof item.id === 'string')
    .map(item => ({ id: item.id, name: label(item.name), type: label(item.type), enabled: item.enabled === true }));
}

function envelope(row) {
  const e = row.data;
  return {
    title: `【号池保障 · ${e.level}】${e.title}`.slice(0, 200),
    severity: e.level === 'P1' ? 'critical' : e.level === 'P2' ? 'warning' : 'info',
    message: e.message.slice(0, 9800) + '\n运营中心 · 事件 #' + row.event_id,
    triggered_at: new Date(row.at).toISOString(),
    details: { category: e.category, eventId: String(row.event_id), groupId: e.groupId || null, accountId: e.accountId || null }
  };
}

class GuardNotifications {
  constructor({ store, provider, isCurrent }) {
    Object.assign(this, { store, provider, isCurrent });
  }

  async channels(token = null) {
    if (!this.provider?.integrationToken && !token) return { items: [], available: false };
    try {
      return { items: publicChannels(await this.provider.listNotificationChannels(token)), available: true };
    } catch { return { items: [], available: false }; }
  }

  async checked(site, cfg) {
    const ids = routes(cfg.global, null, 'action');
    if (!ids.length || !this.provider?.integrationToken) return false;
    const directory = await this.channels();
    return directory.available && this.isCurrent(site) && ids.every(id =>
      directory.items.some(c => c.id === id && c.enabled) && this.store.channelConfirmed(site, id));
  }

  async drain(site, max = 25) {
    if (this.pending) return this.pending;
    this.pending = this.deliver(site, max).finally(() => { this.pending = null; });
    return this.pending;
  }

  async deliver(site, max) {
    let directory;
    for (let index = 0; index < max && this.isCurrent(site); index++) {
      const row = this.store.claim(site);
      if (!row) return;
      if (!this.provider?.integrationToken) {
        this.store.receipt(row, 'skipped', '后台集成未授权');
        continue;
      }
      directory ??= await this.channels();
      if (!this.isCurrent(site)) {
        this.store.receipt(row, 'skipped', '数据源已切换或服务停止');
        return;
      }
      const { global, groups } = this.store.config(site);
      const e = row.data;
      const policy = e.groupId && (groups[e.groupId] || groupSchema.parse({}));
      const allowed = routes(global, policy, e.category);
      if (!allowed.includes(row.channel) || e.category === 'quota' && (!policy?.enabled ||
        e.accountId && policy.quotaIds !== null && !policy.quotaIds.includes(e.accountId))) {
        this.store.receipt(row, 'skipped', '当前规则不允许投递');
        continue;
      }
      if (!directory.available) {
        this.store.receipt(row, 'failed', '无法读取渠道目录');
        continue;
      }
      const channel = directory.items.find(c => c.id === row.channel);
      if (!channel?.enabled) {
        this.store.receipt(row, 'skipped', '渠道停用或不存在', channel?.name);
        continue;
      }
      try {
        const response = await this.provider.dispatchNotification(envelope(row), [row.channel]);
        const item = response?.items?.length === 1 && response.items[0];
        const ok = item?.status === 'fulfilled' && item.value?.status === 'delivered' && item.value.channelId === row.channel;
        this.store.receipt(row, ok ? 'sent' : 'failed', ok ? null : '未取得目标渠道送达回执', channel.name);
      } catch {
        // A timeout may be a lost ACK. Blind retries can cause duplicate calls or pages.
        this.store.receipt(row, 'uncertain', '请求中断，送达未知，请核实后再重试', channel.name);
      }
    }
  }
}

module.exports = { GuardNotifications, publicChannels, envelope };
