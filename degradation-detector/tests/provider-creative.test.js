'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const test = require('node:test');
const { Store } = require('../src/store');
const { ProviderStore } = require('../src/provider-store');
const { ProviderDetection } = require('../src/provider-detection');
const { CredentialVault } = require('../src/credential-vault');
const { defaultConfiguration, configurationSchema, normalizeConfiguration } = require('../src/provider-config');
const { testConfig } = require('./helpers');

const group = { id: '1', name: 'GPT artwork group', platform: 'openai' };
const html = '<!doctype html><html><body><svg><text>isolated artwork</text></svg></body></html>';

function setup(t, request) {
  const config = testConfig(t), store = new Store(config), providers = new ProviderStore(store), vault = new CredentialVault(config);
  const service = new ProviderDetection({ config, providerStore: providers, vault, resolve: async () => ({}), pollMs: 1,
    generate: async () => ({ html, input_tokens: 100, output_tokens: 120 }), request });
  const input = { revision: 0, ...defaultConfiguration(), groups: [] };
  input.providers.manxue.enabled = true;
  for (const channel of ['creative', 'pelican']) {
    input.channels[channel].enabled = true;
    input.channels[channel].defaults.target_url = 'https://relay.example.com/v1';
    input.groups.push({ id: group.id, channel, enabled: true, override: null, key: `sk-artwork-${channel}-dedicated-123456` });
  }
  const prepared = service.prepareConfiguration(input, [group]);
  providers.save(prepared.input, prepared.groups);
  t.after(async () => { await service.close(); await providers.close(); store.close(); });
  return { config, store, providers, service };
}

test('legacy provider configuration reads with defaults and keeps old per-platform question parameters', () => {
  const legacy = { revision: 7, ...defaultConfiguration(), groups: [] };
  delete legacy.providers.manxue.artwork_retention;
  delete legacy.channels.creative;
  legacy.provider_platforms = [{ provider: 'manxue', id: 'openai', enabled: true,
    params: { target_url: 'https://relay.example.com/v1', model: 'legacy-shared', timeout_seconds: 900, reasoning_effort: 'high', service_tier: '' },
    tests: { candy: true, pelican: true },
    test_params: { candy: { model: 'old-candy', reasoning_effort: 'low' }, pelican: { model: 'old-pelican', reasoning_effort: 'high' } },
    concurrency: 1, schedule: defaultConfiguration().channels.candy.schedule }];
  const parsed = configurationSchema.safeParse(legacy);
  assert.equal(parsed.success, true, parsed.error?.message);
  const normalized = normalizeConfiguration(parsed.data);
  assert.equal(normalized.providers.manxue.artwork_retention, 20);
  assert.equal(normalized.channels.creative.enabled, false);
  assert.deepEqual(normalized.provider_platforms[0].test_params, legacy.provider_platforms[0].test_params);
  assert.deepEqual(normalized.provider_platforms[0].tests, { creative: false, candy: true, pelican: true });
});

test('creative work uses the Manxue creative benchmark, keeps HTML outside SQLite and publishes retained metadata', async t => {
  const posts = [];
  const { providers, service } = setup(t, async (url, options) => {
    posts.push({ url, ...options });
    return { id: 'creative-task', benchmark: 'creative', status: 'succeeded',
      assessment: { quality: 'normal', label: '正常', reason: '完整作品' }, result: { html } };
  });
  const queued = service.enqueue(group.id, 'creative');
  await service.execute(providers.run(queued.id));
  const saved = providers.run(queued.id), response = JSON.parse(saved.response_json);
  assert.equal(saved.status, 'completed');
  assert.equal(saved.conclusion, 'passed');
  assert.equal(posts.length, 1);
  assert.equal(posts[0].body.benchmark, 'creative');
  assert.equal(posts[0].body.model, 'gpt-6-astra');
  assert.equal(posts[0].body.reasoning_effort, 'low');
  assert.equal(response.result.html, null);
  assert.equal(await fs.readFile(saved.artifact_path, 'utf8'), html);
  assert.equal(providers.history(group.id, 'creative')[0].artwork_available, true);
  assert.equal(providers.history(group.id, 'creative')[0].reasoning_effort, 'low');
  assert.equal(providers.db.serialize().includes(Buffer.from(html)), false);
  assert.equal(providers.db.serialize().includes(Buffer.from('sk-artwork-creative-dedicated-123456')), false);
  const retention = providers.configuration(); retention.providers.manxue.artwork_retention = 1;
  delete retention.revision;
  providers.db.prepare('UPDATE degradation_provider_settings SET config_json=? WHERE id=1').run(JSON.stringify(retention));
  const next = service.enqueue(group.id, 'creative');
  await service.execute(providers.run(next.id));
  await assert.rejects(fs.access(saved.artifact_path), 'the oldest artwork is removed as soon as a new result exceeds the configured limit');
  assert.equal(providers.history(group.id, 'creative', Number.MAX_SAFE_INTEGER, 20).filter(run => run.artwork_available).length, 1);
});

test('artwork history selects the newest retained works rather than recent failed runs', async t => {
  const { providers } = setup(t, async () => { throw new Error('No upstream requests expected'); });
  const artifacts = [];
  for (let index = 0; index < 3; index++) {
    const run = providers.create(providers.group(group.id, 'creative'));
    await providers.saveArtwork(run.id, `<html><body>work ${index}</body></html>`);
    providers.response(run.id, { assessment: { quality: 'normal', label: '正常' }, result: { html: null } });
    providers.finish(run.id, 'completed');
    artifacts.push(run.id);
  }
  for (let index = 0; index < 3; index++) {
    const run = providers.create(providers.group(group.id, 'creative'));
    providers.finish(run.id, 'error', 'failed before a work was produced');
  }
  assert.deepEqual(providers.artworkHistory(group.id, 'creative', 2).map(run => run.id), artifacts.slice(-2).reverse());
});

test('creative results preserve generated artwork when the classification is missing', async t => {
  const { providers, service } = setup(t, async () => ({ id: 'creative-no-verdict', benchmark: 'creative', status: 'succeeded', result: { html } }));
  const queued = service.enqueue(group.id, 'creative');
  await service.execute(providers.run(queued.id));
  const saved = providers.run(queued.id);
  assert.equal(saved.status, 'error');
  assert.equal(saved.error_code, 'PROVIDER_NO_VERDICT');
  assert.equal(await providers.readArtwork(saved), html);
  assert.equal(JSON.parse(saved.response_json).result.html, null);
  assert.equal(providers.artworkHistory(group.id, 'creative')[0].artwork_available, true);
});

test('official creative preserves reference artwork and rejects unsupported effort before POST', async t => {
  let requests = 0;
  const { providers, service } = setup(t, async () => {
    requests++;
    return { id: 'reference-test', benchmark: 'creative', status: 'succeeded',
      assessment: { quality: 'degraded', label: '参考' }, result: { html }, prompt: 'original prompt' };
  });
  const input = providers.configuration();
  input.channels.creative.defaults.model = 'reference-model';
  assert.equal(providers.save(input, []), true);
  await service.execute(providers.run(service.enqueue(group.id, 'creative').id));
  const [reference] = providers.artworkHistory(group.id, 'creative');
  assert.equal(reference.conclusion, 'unknown');
  assert.equal(await providers.readArtwork(providers.run(reference.id)), html);
  assert.equal(JSON.parse(providers.run(reference.id).response_json).prompt, 'original prompt');

  const updated = providers.configuration();
  updated.channels.creative.defaults.reasoning_effort = 'ultra';
  assert.equal(providers.save(updated, []), true);
  const unsupported = service.enqueue(group.id, 'creative');
  await service.execute(providers.run(unsupported.id));
  assert.equal(providers.run(unsupported.id).error_code, 'PROVIDER_CREATIVE_EFFORT_UNSUPPORTED');
  assert.equal(requests, 1);
});

test('artwork retention deletes generated files only in that platform, group and category', async t => {
  const { providers } = setup(t, async () => { throw new Error('No upstream requests expected'); });
  const input = providers.configuration();
  input.providers.manxue.artwork_retention = 1;
  assert.equal(providers.save(input, []), true);

  const fixture = async (groupId, platform, channel, at, finish = true) => {
    const existing = providers.group(group.id, channel);
    const run = providers.create({ ...existing, group_id: groupId, platform });
    providers.db.prepare('UPDATE degradation_provider_runs SET created_at=? WHERE id=?').run(at, run.id);
    await providers.saveArtwork(run.id, html);
    providers.response(run.id, { assessment: { quality: 'normal' }, result: { html: null } });
    if (finish) providers.finish(run.id, 'completed');
    return providers.run(run.id);
  };
  const kept = await fixture(group.id, 'openai', 'creative', 333);
  const expired = await fixture(group.id, 'openai', 'creative', 111);
  const protectedWorks = [
    kept,
    await fixture('2', 'openai', 'creative', 111),
    await fixture(group.id, 'anthropic', 'creative', 111),
    await fixture(group.id, 'openai', 'pelican', 111),
    await fixture(group.id, 'openai', 'creative', 222, false)
  ];
  assert.equal(providers.artworkExcess(1), 1);
  assert.equal((await providers.trimArtworkRetention(group.id, 'creative', 'openai')).removed, 1);
  await assert.rejects(fs.access(expired.artifact_path), { code: 'ENOENT' });
  assert.equal(providers.run(expired.id).conclusion, 'passed');
  for (const work of protectedWorks) assert.equal(await fs.readFile(work.artifact_path, 'utf8'), html);
  assert.deepEqual(providers.artworkHistory(group.id, 'creative').map(work => work.id), [kept.id]);
});

test('legacy SQLite history migrates artwork and thinking metadata, retains the configured newest works and removes overflow files', async t => {
  const { store, providers } = setup(t, async () => { throw new Error('No upstream requests expected'); });
  const ids = [];
  for (let index = 0; index < 4; index++) {
    const run = providers.create(providers.group(group.id, 'pelican'));
    providers.response(run.id, { status: 'succeeded', method: 'local_html',
      assessment: { quality: 'normal', label: '正常', reason: 'legacy classification' },
      result: { html: `<html><body>legacy ${index}</body></html>` }, prompt: 'legacy prompt' });
    providers.finish(run.id, 'completed');
    ids.push(run.id);
  }
  store.db.exec('DROP INDEX degradation_provider_artwork_path; ALTER TABLE degradation_provider_runs DROP COLUMN artifact_path; ALTER TABLE degradation_provider_runs DROP COLUMN reasoning_effort;');
  const migrated = new ProviderStore(store);
  assert(migrated.db.prepare('PRAGMA table_info(degradation_provider_runs)').all().some(column => column.name === 'artifact_path'));
  assert.equal(migrated.history(group.id, 'pelican').at(-1).reasoning_effort, 'low');
  const configuration = migrated.configuration();
  configuration.providers.manxue.artwork_retention = 2;
  store.db.prepare('UPDATE degradation_provider_settings SET config_json=? WHERE id=1').run(JSON.stringify(configuration));

  await migrated.maintain({ enabled: true, history_per_group: 60, history_days: 90, artifact_per_group: 60 });

  assert.equal(migrated.counts(group.id, 'pelican').total, 4, 'artwork retention does not delete historical result rows');
  const history = migrated.history(group.id, 'pelican', Number.MAX_SAFE_INTEGER, 10);
  assert.deepEqual(history.filter(run => run.artwork_available).map(run => run.id), ids.slice(-2).reverse());
  for (const id of ids.slice(0, 2)) {
    assert.equal(migrated.run(id).artifact_path, null);
    assert.equal(JSON.parse(migrated.run(id).response_json).result.html, undefined);
  }
  for (const id of ids.slice(-2)) {
    const run = migrated.run(id);
    assert.equal(await fs.readFile(run.artifact_path, 'utf8'), `<html><body>legacy ${ids.indexOf(id)}</body></html>`);
    assert.equal(JSON.parse(run.response_json).result.html, undefined);
    assert.equal(JSON.parse(run.response_json).prompt, 'legacy prompt');
  }
  const paths = ids.slice(-2).map(id => migrated.run(id).artifact_path);
  assert.equal(migrated.deleteHistory(group.id, 'pelican'), 4);
  for (const filename of paths) {
    for (let retry = 0; retry < 10; retry++) {
      try { await fs.access(filename); await new Promise(resolve => setTimeout(resolve, 2)); }
      catch { break; }
    }
    await assert.rejects(fs.access(filename));
  }
});

test('artwork maintenance removes stale unreferenced files but keeps referenced files', async t => {
  const { providers } = setup(t, async () => { throw new Error('No upstream requests expected'); });
  const run = providers.create(providers.group(group.id, 'creative'));
  await providers.saveArtwork(run.id, html);
  providers.response(run.id, { assessment: { quality: 'normal' }, result: { html: null } });
  providers.finish(run.id, 'completed');
  const referenced = providers.run(run.id).artifact_path;
  const orphan = await providers.writeArtworkFile(999, '<html>orphan</html>');
  const temporary = `${orphan}.tmp`;
  await fs.rename(orphan, temporary);
  const stale = new Date(Date.now() - 2 * 3600000);
  await fs.utimes(temporary, stale, stale);

  const result = await providers.maintain({ enabled: false, history_per_group: 60, history_days: 90, artifact_per_group: 60 });
  assert.equal(result.pending, false);
  assert.equal(result.artwork_files_removed, 1);
  await assert.rejects(fs.access(temporary));
  assert.equal(await fs.readFile(referenced, 'utf8'), html);
});
