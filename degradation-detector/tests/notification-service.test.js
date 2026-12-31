'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Database = require('better-sqlite3');
const test = require('node:test');
const { CredentialVault } = require('../src/credential-vault');
const { AlertStore } = require('../src/alert-store');
const { NotificationService } = require('../src/notification-service');

function setup(fetchImpl = async () => new Response('{}', { status: 200 })) {
  const db = new Database(':memory:');
  new AlertStore({ db });
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'degradation-notification-'));
  const vault = new CredentialVault({ credentialKeyPath: path.join(directory, '.credential-key') });
  const service = new NotificationService({
    db,
    vault,
    config: { notificationAllowPrivateNetworks: true, notificationTimeoutMs: 1000, notificationSmtp: {} },
    fetchImpl
  });
  return { db, directory, service };
}

test('internal notification channels save encrypted credentials and dispatch locally', async (t) => {
  const calls = [];
  const { db, directory, service } = setup(async (url, options) => {
    calls.push({ url: String(url), options });
    return new Response('{}', { status: 200 });
  });
  t.after(() => { db.close(); fs.rmSync(directory, { recursive: true, force: true }); });

  const channel = service.save({ name: '内部 Webhook', type: 'webhook', config: { url: 'http://127.0.0.1/notify' }, credentials: { headers: { 'x-test': 'yes' } } });
  assert.equal(channel.type, 'webhook');
  assert.equal(channel.credentialFields[0].name, 'headers');
  assert.equal(db.prepare('SELECT credential_payload FROM notification_channels WHERE id=?').get(channel.id).credential_payload.includes('yes'), false);
  const result = await service.dispatch({ title: '未通过', severity: 'warning', message: '测试' }, { channelIds: [channel.id] });
  assert.equal(result.items[0].status, 'fulfilled');
  assert.equal(result.items[0].value.status, 'delivered');
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /127\.0\.0\.1\/notify$/);
  assert.equal(calls[0].options.headers['Content-Type'], 'application/json');
  const testResult = await service.test(channel.id);
  assert.equal(testResult.status, 'delivered');
  assert.equal(calls.length, 2);
});

test('channel edits preserve credentials, Bark validates its Device Key, and deletion clears routes', (t) => {
  const { db, directory, service } = setup();
  t.after(() => { db.close(); fs.rmSync(directory, { recursive: true, force: true }); });
  const channel = service.save({ name: 'Webhook', type: 'webhook', config: { url: 'http://127.0.0.1/a' }, credentials: { token: 'secret-token' }, enabled: false });
  const edited = service.save({ name: 'Webhook 2', config: { url: 'http://127.0.0.1/b' } }, channel.id);
  assert.equal(edited.enabled, false);
  assert.equal(edited.name, 'Webhook 2');
  assert.equal(edited.credentialFields.length, 1);
  assert.throws(() => service.save({ name: 'Bark', type: 'bark', config: { endpoint: 'http://127.0.0.1/push' }, credentials: {} }), /Device Key/);
  const alertStore = new AlertStore({ db });
  alertStore.saveSettings({ enabled: true, channelIds: [channel.id] });
  alertStore.saveRule({ platformId: 'openai', groupId: 'g1', groupName: '一组', channelIds: [channel.id] });
  service.delete(channel.id);
  assert.deepEqual(alertStore.settings().channelIds, []);
  assert.deepEqual(alertStore.rule('g1', 'openai').channelIds, []);
});

test('enabling a built-in channel automatically controls the default alert route', (t) => {
  const { db, directory, service } = setup();
  const alertStore = new AlertStore({ db });
  t.after(() => { db.close(); fs.rmSync(directory, { recursive: true, force: true }); });

  const first = service.save({ name: '首个 Webhook', type: 'webhook', config: { url: 'http://127.0.0.1/first' } });
  assert.deepEqual(alertStore.settings().channelIds, [first.id]);

  const second = service.save({ name: '停用 Webhook', type: 'webhook', config: { url: 'http://127.0.0.1/second' }, enabled: false });
  assert.deepEqual(alertStore.settings().channelIds, [first.id]);

  service.save({ enabled: true }, second.id);
  assert.deepEqual(alertStore.settings().channelIds, [first.id, second.id]);
  service.save({ enabled: false }, first.id);
  assert.deepEqual(alertStore.settings().channelIds, [second.id]);
});

test('Bark test failures expose a safe upstream reason and status', async (t) => {
  const { db, directory, service } = setup(async () => new Response(JSON.stringify({
    code: 400,
    message: 'failed to get device token: secret-device-key'
  }), { status: 400, headers: { 'content-type': 'application/json' } }));
  t.after(() => { db.close(); fs.rmSync(directory, { recursive: true, force: true }); });

  const channel = service.save({
    name: 'Bark', type: 'bark', config: { endpoint: 'https://api.day.app/push' },
    credentials: { deviceKey: 'secret-device-key' }
  });
  await assert.rejects(service.test(channel.id), (error) => {
    assert.equal(error.code, 'NOTIFICATION_FAILED');
    assert.equal(error.status, 400);
    assert.match(error.message, /Bark 推送失败/);
    assert.doesNotMatch(error.message, /secret-device-key/);
    assert.equal(error.details.upstreamStatus, 400);
    return true;
  });
});

test('notification URLs reject cloud metadata targets before sending', async (t) => {
  const { db, directory, service } = setup();
  t.after(() => { db.close(); fs.rmSync(directory, { recursive: true, force: true }); });
  const channel = service.save({ name: 'Metadata', type: 'webhook', config: { url: 'http://169.254.169.254/latest' } });
  const result = await service.dispatch({ title: 'x', severity: 'warning', message: 'x' }, { channelIds: [channel.id] });
  assert.equal(result.items[0].status, 'rejected');
  assert.equal(result.items[0].reason.code, 'NOTIFICATION_SSRF_BLOCKED');
});
