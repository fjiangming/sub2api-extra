'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { Store } = require('../src/store');
const { ProviderStore } = require('../src/provider-store');
const { ProviderDetection } = require('../src/provider-detection');
const { CredentialVault } = require('../src/credential-vault');
const { channels, defaultConfiguration, keyContext } = require('../src/provider-config');
const { testConfig } = require('./helpers');

const discovered = [{ id: '1', platform: 'openai', name: 'One' }, { id: '2', platform: 'anthropic', name: 'Two' }];
const key = id => `sk-shared-group-${id}-1234567890`;
const choice = (id, channel, extra = {}) => ({ id, channel, enabled: true, override: null, ...extra });
function setup(t, initialize = true) {
  const config = testConfig(t), store = new Store(config), providers = new ProviderStore(store), vault = new CredentialVault(config);
  const posts = [], generated = [];
  const service = new ProviderDetection({ config, providerStore: providers, vault, pollMs: 1, resolve: async () => ({}),
    generate: async options => { generated.push(options); return { html: '<html><body>shared-key artwork</body></html>' }; },
    request: async (url, options) => {
      if (options.method === 'GET') return { job_id: url.split('/').at(-1), mode: 'iq', engines: { iq: { level: 'high' } } };
      posts.push(options.body);
      return options.body.mode ? { job_id: 'known-iq' } : { id: 'known-artwork', benchmark: options.body.benchmark,
        status: 'succeeded', candy: { status: 'passed' }, assessment: { quality: 'normal' }, result: { html: '<html>creative</html>' } };
    } });
  const input = { revision: 0, ...defaultConfiguration(), groups: [] };
  Object.values(input.providers).forEach(provider => { provider.enabled = true; });
  for (const channel of channels) {
    input.channels[channel].enabled = true;
    Object.assign(input.channels[channel].defaults, { target_url: 'https://relay.example.com/v1', cache_test: false, thinking_test: false });
  }
  const save = (body, available = discovered) => {
    const prepared = service.prepareConfiguration(body, available);
    assert(providers.save(prepared.input, prepared.groups));
  };
  if (initialize) {
    for (const group of discovered) for (const channel of channels) input.groups.push(choice(group.id, channel,
      channel === 'candy' ? { key: key(group.id) } : {}));
    save(input);
  } else save(input);
  t.after(async () => { await service.close(); await providers.close(); store.close(); });
  return { config, store, providers, service, vault, posts, generated, save };
}

test('every mode submits the same group key and newly enabled modes inherit it without extra credentials', async t => {
  const { providers, service, vault, posts, generated, save, store } = setup(t);
  for (const group of discovered) {
    const ciphertext = providers.group(group.id, 'candy').key_cipher;
    for (const channel of channels) {
      const saved = providers.group(group.id, channel);
      assert.equal(saved.key_cipher, ciphertext);
      assert.equal(vault.decrypt(saved.key_context, saved.key_cipher), key(group.id));
      const run = service.enqueue(group.id, channel);
      await service.execute(providers.run(run.id));
      assert.equal(providers.run(run.id).status, 'completed');
      if (channel === 'pelican') assert.equal(generated.at(-1).key, key(group.id));
      else assert.equal(posts.at(-1).api_key, key(group.id));
    }
  }
  providers.db.prepare("DELETE FROM degradation_provider_groups WHERE group_id='1' AND channel='creative'").run();
  save({ ...providers.configuration(), groups: [choice('1', 'creative')] });
  assert.equal(vault.decrypt(providers.group('1', 'creative').key_context, providers.group('1', 'creative').key_cipher), key('1'));
  assert.equal(store.db.serialize().includes(Buffer.from(key('1'))), false);
});

test('rotation updates omitted modes, preserves other groups and history, and blank saves keep the shared key', async t => {
  const { store, providers, service, vault, save } = setup(t);
  const otherKey = providers.group('2', 'candy').key_cipher;
  const pending = channels.map(channel => service.enqueue('1', channel));
  const snapshots = pending.map(run => providers.run(run.id).snapshot_json);
  const originalPlans = providers.groups().map(group => [group.schedule_json, group.next_run_at]);
  const rotated = 'sk-shared-rotated-1234567890';
  save({ ...providers.configuration(), groups: [choice('1', 'testllm', { key: rotated })] }, [discovered[0]]);
  for (const channel of channels) {
    const group = providers.group('1', channel);
    assert.equal(vault.decrypt(group.key_context, group.key_cipher), rotated);
    assert.equal(providers.current(providers.run(pending.find(run => run.channel === channel).id)), false);
    assert.equal(providers.group('2', channel).key_cipher, otherKey);
  }
  assert.deepEqual(pending.map(run => providers.run(run.id).snapshot_json), snapshots);
  assert.deepEqual(providers.groups().map(group => [group.schedule_json, group.next_run_at]), originalPlans);
  const ciphertext = providers.group('1', 'candy').key_cipher;
  save({ ...providers.configuration(), groups: [choice('1', 'candy', { key: '' })] });
  new ProviderStore(store);
  assert.equal(providers.group('1', 'testllm').key_cipher, ciphertext);
  assert.throws(() => vault.decrypt(providers.group('2', 'candy').key_context, ciphertext), { code: 'DETECTION_KEY_UNREADABLE' });
  const changedPlatform = [{ ...discovered[0], platform: 'anthropic' }];
  assert.throws(() => service.prepareConfiguration({ ...providers.configuration(), groups: [choice('1', 'candy')] }, changedPlatform), { code: 'PROVIDER_KEY_REQUIRED' });
});

test('clearing is atomic across enabled modes and cannot resurrect a legacy key after restart', t => {
  const { store, providers, service, save } = setup(t);
  const before = providers.groups(), revision = providers.configuration().revision;
  assert.throws(() => service.prepareConfiguration({ ...providers.configuration(), groups: [choice('1', 'candy', { clear_key: true })] }, discovered), { code: 'PROVIDER_KEY_REQUIRED' });
  assert.deepEqual(providers.groups(), before); assert.equal(providers.configuration().revision, revision);
  save({ ...providers.configuration(), groups: channels.map(channel => choice('1', channel, { enabled: false, ...(channel === 'candy' ? { clear_key: true } : {}) })) });
  new ProviderStore(store);
  for (const channel of channels) {
    assert.equal(providers.group('1', channel).key_cipher, null);
    assert.equal(providers.group('2', channel).key_cipher, before.find(group => group.group_id === '2').key_cipher);
  }
});

test('legacy per-mode writes cannot create divergent keys or reuse another group key across modes', t => {
  const { providers, service } = setup(t);
  const before = providers.groups();
  for (const groups of [
    [choice('1', 'candy', { key: key('1') }), choice('1', 'pelican', { key: 'sk-different-pelican-123456' })],
    [choice('1', 'candy', { key: key('1') }), choice('1', 'testllm', { clear_key: true })]
  ]) assert.throws(() => service.prepareConfiguration({ ...providers.configuration(), groups }, discovered), /共用一个 Key/);
  assert.throws(() => service.prepareConfiguration({ ...providers.configuration(), groups: [choice('1', 'creative', { key: key('2') })] }, [discovered[0]]), { code: 'PROVIDER_KEY_DUPLICATED' });
  assert.throws(() => service.prepareConfiguration({ ...providers.configuration(), groups: [choice('9', 'candy', { key: key('1') })] }, discovered), { code: 'GROUP_NOT_AVAILABLE' });
  assert.deepEqual(providers.groups(), before);
});

test('legacy distinct keys migrate deterministically while saved remote tasks keep their encrypted snapshots', async t => {
  const { store, providers, service, vault } = setup(t, false);
  const insert = store.db.prepare(`INSERT INTO degradation_provider_groups
    (group_id,channel,platform,group_name,enabled,override_json,key_cipher,key_fingerprint,next_run_at)
    VALUES (?,?,?,?,?,NULL,?,?,?)`);
  const extra = { id: '3', platform: 'openai', name: 'Three' };
  const nextAt = Date.now() - 1000;
  for (const group of [...discovered, extra]) for (const channel of channels) {
    const hasKey = group.id !== '2' || channel === 'pelican';
    const value = `sk-old-${group.id}-${channel}-1234567890`;
    insert.run(group.id, channel, group.platform, group.name, group.id === '3' && channel === 'candy' ? 0 : 1,
      hasKey ? vault.encrypt(keyContext(channel, group.id), value) : null, hasKey ? vault.fingerprint(value) : null, nextAt);
  }
  const oldGroup = store.db.prepare("SELECT * FROM degradation_provider_groups WHERE group_id='1' AND channel='testllm'").get();
  const run = providers.create({ ...oldGroup, key_context: keyContext('testllm', '1') });
  providers.markRunning(run.id); providers.part(run.id, 'iq', { state: 'submitted', remote_id: 'legacy-iq' });
  const original = providers.run(run.id).snapshot_json;
  const migrated = new ProviderStore(store);
  service.providerStore = migrated;
  for (const [id, source] of [['1', 'candy'], ['2', 'pelican'], ['3', 'pelican']]) for (const channel of channels) {
    const saved = migrated.group(id, channel);
    assert.equal(vault.decrypt(saved.key_context, saved.key_cipher), `sk-old-${id}-${source}-1234567890`);
    assert.equal(saved.next_run_at, nextAt);
  }
  assert(migrated.due().every(group => group.key_cipher === migrated.groupKey(group.group_id, group.platform).key_cipher));
  assert.equal(migrated.current(migrated.run(run.id)), true);
  assert.equal(migrated.run(run.id).snapshot_json, original);
  const snapshot = JSON.parse(original);
  assert.equal(vault.decrypt(snapshot.key_context, snapshot.key_cipher), 'sk-old-1-testllm-1234567890');
  let requests = 0;
  service.request = async (url, options) => {
    requests++; assert.equal(options.method, 'GET'); assert.match(url, /legacy-iq$/);
    assert.deepEqual(options.secrets, ['sk-old-1-testllm-1234567890']);
    return { job_id: 'legacy-iq', mode: 'iq', engines: { iq: { level: 'high' } } };
  };
  await service.execute(migrated.run(run.id));
  assert.equal(requests, 1); assert.equal(migrated.run(run.id).status, 'completed');
  assert.equal(migrated.run(run.id).snapshot_json, original);
  assert(store.db.prepare('SELECT key_cipher FROM degradation_provider_groups').all().every(group => group.key_cipher === null));
  const ciphertext = migrated.groupKey('1', 'openai').key_cipher;
  new ProviderStore(store);
  assert.equal(migrated.groupKey('1', 'openai').key_cipher, ciphertext);
});
