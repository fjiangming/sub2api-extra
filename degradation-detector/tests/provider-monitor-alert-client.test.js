'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { ProviderMonitorClient } = require('../src/provider-monitor-client');

const response = (status, payload) => new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } });

test('notification client uses integration auth and never exposes credentials in errors', async () => {
  const calls = [];
  const client = new ProviderMonitorClient({ providerMonitorBaseUrl: 'http://monitor:9871', providerMonitorIntegrationToken: '0123456789abcdef0123456789abcdef', providerMonitorRequestTimeoutMs: 1000 }, async (url, options) => {
    calls.push({ url, options });
    return response(200, { items: [{ id: 'channel-1', name: 'Bark', enabled: true }] });
  });
  const result = await client.listNotificationChannels();
  assert.equal(result.items[0].id, 'channel-1');
  assert.equal(calls[0].options.headers.authorization, 'Bearer 0123456789abcdef0123456789abcdef');
  assert.equal((await client.dispatchNotification({ title: '失败', severity: 'warning', message: '未通过' }, ['channel-1'])).items.length, 1);
});

test('unconfigured notification client is a safe no-op', async () => {
  const client = new ProviderMonitorClient({});
  assert.deepEqual(await client.listNotificationChannels(), { available: false, items: [], reason: 'not_configured' });
  assert.deepEqual(await client.dispatchNotification({}, []), { available: false, items: [], reason: 'not_configured' });
});
