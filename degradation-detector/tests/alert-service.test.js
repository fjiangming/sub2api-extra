'use strict';

const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const test = require('node:test');
const { AlertStore, resolveLevel, validateSchedule } = require('../src/alert-store');
const { AlertService } = require('../src/alert-service');

function setup() {
  const db = new Database(':memory:');
  const store = new AlertStore({ db });
  const notifications = { dispatch: async () => ({ available: true, items: [{ channelId: 'c1', status: 'delivered' }] }) };
  const service = new AlertService({ config: {}, store: { db }, alertStore: store, notifications });
  return { db, store, service };
}

test('alert schedules reject overlaps and resolve cross-midnight periods', () => {
  assert.throws(() => validateSchedule({ enabled: true, timezone: 'Asia/Shanghai', periods: [
    { start: '09:00', end: '12:00', level: 'active' }, { start: '11:00', end: '13:00', level: 'critical' }
  ] }), /不能重叠/);
  const schedule = validateSchedule({ enabled: true, timezone: 'Asia/Shanghai', periods: [{ start: '22:00', end: '02:00', level: 'critical' }] });
  assert.equal(resolveLevel(schedule, new Date('2026-12-30T15:00:00Z'), 'passive'), 'critical');
  assert.equal(resolveLevel(schedule, new Date('2026-12-30T04:00:00Z'), 'passive'), 'passive');
});

test('failed IQ and Fingerpoint results notify selected groups and deduplicate during cooldown', async () => {
  const { db, store, service } = setup();
  store.saveSettings({ enabled: true, defaultLevel: 'timeSensitive', channelIds: ['c1'], cooldownMinutes: 60 }, 'admin');
  store.replaceRules([{ groupId: 'g1', groupName: '一组', enabled: true, detectors: ['iq', 'fingerprint'], channelIds: [] }]);
  const first = await service.notifyFailure({ detector: 'iq', run: { id: 1, quality: 'degraded' }, groupId: 'g1', groupName: '一组', conclusion: 'degraded' });
  assert.equal(first.triggered, true);
  const duplicate = await service.notifyFailure({ detector: 'iq', run: { id: 1, quality: 'degraded' }, groupId: 'g1', groupName: '一组', conclusion: 'degraded' });
  assert.equal(duplicate.reason, 'duplicate');
  const cooldown = await service.notifyFailure({ detector: 'iq', run: { id: 2, quality: 'degraded' }, groupId: 'g1', groupName: '一组', conclusion: 'degraded' });
  assert.equal(cooldown.reason, 'cooldown');
  const unknown = await service.notifyFailure({ detector: 'fingerprint', run: { id: 3 }, groupId: 'g1', groupName: '一组', conclusion: 'unscorable' });
  assert.equal(unknown.reason, 'not_failed');
  const different = await service.notifyFailure({ detector: 'fingerprint', run: { id: 4 }, groupId: 'g1', groupName: '一组', conclusion: 'candidate_differs' });
  assert.equal(different.triggered, true);
  db.close();
});

test('degraded Pelican results use the dedicated Pelican reminder subscription', async () => {
  const { db, store, service } = setup();
  store.saveSettings({ enabled: true, channelIds: ['c1'], cooldownMinutes: 0 });
  store.saveRule({ groupId: 'pelican-group', groupName: '鹈鹕组', enabled: true, detectors: ['pelican'] });
  const result = await service.notifyFailure({ detector: 'pelican', run: { id: 12, quality: 'degraded' }, groupId: 'pelican-group', groupName: '鹈鹕组', conclusion: 'failed', reason: '分类结果为降智特征' });
  assert.equal(result.triggered, true);
  assert.match(store.deliveries(result.eventId)[0].response_json, /delivered/);
  const event = store.events()[0];
  assert.equal(event.detector, 'pelican');
  assert.equal(event.payload.reason, '分类结果为降智特征');
  const notFailed = await service.notifyFailure({ detector: 'pelican', run: { id: 13, quality: 'normal' }, groupId: 'pelican-group', groupName: '鹈鹕组', conclusion: 'passed' });
  assert.equal(notFailed.reason, 'not_failed');
  db.close();
});

test('disabled groups, unsubscribed detectors and unavailable notifications remain auditable without throwing', async () => {
  const { db, store, service } = setup();
  store.saveSettings({ enabled: true, channelIds: ['c1'] });
  store.replaceRules([{ groupId: 'g1', groupName: '一组', enabled: false, detectors: ['iq'] }]);
  assert.equal((await service.notifyFailure({ detector: 'iq', run: { id: 1, quality: 'degraded' }, groupId: 'g1', groupName: '一组' })).reason, 'not_subscribed');
  store.saveRule({ groupId: 'g1', groupName: '一组', enabled: true, detectors: ['fingerprint'] });
  assert.equal((await service.notifyFailure({ detector: 'iq', run: { id: 2, quality: 'degraded' }, groupId: 'g1', groupName: '一组' })).reason, 'not_subscribed');
  service.notifications = { dispatch: async () => { throw Object.assign(new Error('disabled'), { code: 'NOTIFICATION_UNAVAILABLE' }); } };
  const result = await service.notifyFailure({ detector: 'fingerprint', run: { id: 3 }, groupId: 'g1', groupName: '一组', conclusion: 'candidate_differs' });
  assert.equal(result.reason, 'notification_unavailable');
  assert.equal(store.events()[0].status, 'failed');
  db.close();
});

test('internal notification all-settled delivery responses are normalized to delivered audit rows', async () => {
  const { db, store, service } = setup();
  service.notifications = { dispatch: async () => ({ available: true, items: [{ status: 'fulfilled', value: { channelId: 'c2', status: 'delivered' } }] }) };
  store.saveSettings({ enabled: true, channelIds: ['c2'] });
  store.saveRule({ groupId: 'g2', groupName: '二组', enabled: true, detectors: ['iq'] });
  const result = await service.notifyFailure({ detector: 'iq', run: { id: 8, quality: 'degraded' }, groupId: 'g2', groupName: '二组' });
  assert.equal(result.triggered, true);
  assert.equal(store.deliveries(result.eventId)[0].status, 'delivered');
  db.close();
});

test('platform-scoped group rules do not leak between model platforms', async () => {
  const { db, store, service } = setup();
  store.saveSettings({ enabled: true, channelIds: ['c1'] });
  store.replaceRules([
    { platformId: 'openai', groupId: 'shared', groupName: 'OpenAI 分组', enabled: true, detectors: ['iq'] },
    { platformId: 'anthropic', groupId: 'shared', groupName: 'Claude 分组', enabled: false, detectors: ['iq'] }
  ]);
  const openai = await service.notifyFailure({ detector: 'iq', platformId: 'openai', run: { id: 11, quality: 'degraded' }, groupId: 'shared', groupName: 'OpenAI 分组' });
  const anthropic = await service.notifyFailure({ detector: 'iq', platformId: 'anthropic', run: { id: 11, quality: 'degraded' }, groupId: 'shared', groupName: 'Claude 分组' });
  assert.equal(openai.triggered, true);
  assert.equal(anthropic.reason, 'not_subscribed');
  assert.equal(store.rules().find(rule => rule.platformId === 'openai').groupName, 'OpenAI 分组');
  db.close();
});

test('legacy group rule tables migrate without losing the existing subscription', () => {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE alert_group_rules (
    group_id TEXT PRIMARY KEY, group_name TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 0,
    detectors_json TEXT NOT NULL DEFAULT '["iq"]', cooldown_minutes INTEGER,
    channel_ids_json TEXT NOT NULL DEFAULT '[]', updated_at INTEGER NOT NULL
  ); INSERT INTO alert_group_rules VALUES ('legacy', '旧分组', 1, '["iq"]', 30, '[]', 1);`);
  const store = new AlertStore({ db });
  assert.equal(store.rule('legacy').groupName, '旧分组');
  store.saveRule({ platformId: 'openai', groupId: 'legacy', groupName: 'OpenAI 旧分组', enabled: true, detectors: ['iq'] });
  assert.equal(store.rules().length, 2);
  db.close();
});
