'use strict';

const { resolveLevel } = require('./alert-store');

const severityFor = level => level === 'critical' ? 'critical' : level === 'timeSensitive' ? 'error' : level === 'passive' ? 'info' : 'warning';

class AlertService {
  constructor({ config, store, alertStore, providerMonitor }) {
    Object.assign(this, { config, store, alertStore, providerMonitor });
  }

  isFailure(detector, result = {}) {
    if (detector === 'iq') return result.quality === 'degraded' || result.manual_status === 'degraded';
    if (detector === 'fingerprint') return result.conclusion === 'candidate_differs';
    return false;
  }

  async notifyFailure({ detector, run, platformId = '', groupId, groupName, conclusion, reason = '', now = Date.now() }) {
    try {
      if (!this.isFailure(detector, { quality: run?.quality, manual_status: run?.manual_status, conclusion })) return { triggered: false, reason: 'not_failed' };
      const settings = this.alertStore.settings();
      const rule = this.alertStore.rule(groupId, platformId);
      if (!settings.enabled || !rule?.enabled || !rule.detectors.includes(detector)) return { triggered: false, reason: 'not_subscribed' };
      const level = resolveLevel(settings.levelSchedule, new Date(now), settings.defaultLevel);
      const cooldown = rule.cooldownMinutes == null ? settings.cooldownMinutes : rule.cooldownMinutes;
      const dedupeKey = `${String(platformId || '')}:${String(groupId)}:${detector}:${String(run?.id ?? '')}`;
      if (this.alertStore.findEvent(dedupeKey)) return { triggered: false, reason: 'duplicate' };
      if (cooldown > 0 && this.alertStore.recent(groupId, detector, now - cooldown * 60000, platformId)) {
        const suppressed = this.alertStore.insertEvent({ dedupeKey, detector, platformId, groupId, groupName, runId: run?.id, outcome: 'failed', level, status: 'suppressed', suppressedReason: 'cooldown', payload: { platformId, conclusion, reason }, createdAt: now });
        return { triggered: false, reason: 'cooldown', eventId: suppressed.id };
      }
      const channelIds = rule.channelIds.length ? rule.channelIds : settings.channelIds;
      const event = this.alertStore.insertEvent({ dedupeKey, detector, platformId, groupId, groupName, runId: run?.id, outcome: 'failed', level, status: 'pending', payload: { detector, platformId, groupId, groupName, conclusion, reason }, createdAt: now });
      if (!channelIds.length) {
        this.alertStore.db.prepare('UPDATE alert_events SET status=?, suppressed_reason=? WHERE id=?').run('suppressed', 'no_channel', event.id);
        return { triggered: false, reason: 'no_channel', eventId: event.id };
      }
      const payload = {
        title: `${detector === 'fingerprint' ? '指纹检测' : '智商检测'}未通过 · ${groupName}`,
        severity: severityFor(level),
        message: `${groupName} 的${detector === 'fingerprint' ? '指纹检测' : '智商检测'}未通过${reason ? `：${reason}` : ''}`,
        details: { source: 'degradation-detector', detector, platformId: String(platformId || ''), groupId: String(groupId), runId: String(run?.id ?? ''), conclusion, reminderLevel: level }
      };
      let response;
      try { response = await this.providerMonitor.dispatchNotification(payload, channelIds); }
      catch (error) {
        this.alertStore.db.prepare('UPDATE alert_events SET status=?, suppressed_reason=? WHERE id=?').run('failed', 'provider_monitor_unavailable', event.id);
        for (const channelId of channelIds) this.alertStore.addDelivery(event.id, channelId, { status: 'failed', error: error.code || 'PROVIDER_MONITOR_UNAVAILABLE' });
        return { triggered: false, reason: 'provider_monitor_unavailable', eventId: event.id };
      }
      if (response?.available === false) {
        this.alertStore.db.prepare('UPDATE alert_events SET status=?, suppressed_reason=? WHERE id=?').run('failed', 'provider_monitor_unavailable', event.id);
        for (const channelId of channelIds) this.alertStore.addDelivery(event.id, channelId, { status: 'failed', error: response.reason || 'not_configured' });
        return { triggered: false, reason: 'provider_monitor_unavailable', eventId: event.id };
      }
      const items = Array.isArray(response?.items) ? response.items : [];
      const deliveries = items.map(item => item?.status === 'fulfilled'
        ? (item.value || { status: 'failed' })
        : ['delivered', 'failed'].includes(item?.status)
          ? item
          : { status: 'failed', error: item?.reason?.code || item?.reason?.message || 'DELIVERY_FAILED' });
      for (const item of deliveries) this.alertStore.addDelivery(event.id, item.channelId || item.channel_id || 'unknown', item);
      const delivered = deliveries.some(item => item.status === 'delivered');
      this.alertStore.db.prepare('UPDATE alert_events SET status=? WHERE id=?').run(delivered ? 'delivered' : 'failed', event.id);
      return { triggered: delivered, eventId: event.id, deliveries };
    } catch (error) {
      console.error(JSON.stringify({ event: 'degradation_alert_failed', code: error.code || 'UNKNOWN' }));
      return { triggered: false, reason: 'internal_error' };
    }
  }
}

module.exports = { AlertService, severityFor };
