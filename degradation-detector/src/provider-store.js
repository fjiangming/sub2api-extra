'use strict';

const { setImmediate: yieldToRequests } = require('node:timers/promises');
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { nextScheduledRunAt } = require('./schedule');
const { defaultConfiguration, channels, providerFor, digest, keyContext, groupKeyContext, providerParams, providerPlatform, testParams, normalizeConfiguration, PELICAN_METHOD, PELICAN_REMOTE_METHOD, PELICAN_PROMPT } = require('./provider-config');
const { compactResult, conclusion, runSummary } = require('./provider-results');

const works = "(artifact_path IS NOT NULL OR CASE WHEN json_valid(response_json) THEN COALESCE(json_type(response_json,'$.result.html')='text',0) ELSE 0 END)";
const finished = "status NOT IN ('queued','running')";
const rowScope = 'group_id=? AND channel=? AND platform=?';
const newestWork = 'created_at DESC,id DESC';
const isWorkChannel = channel => channel === 'creative' || channel === 'pelican';
function pelicanTaskSettings(manxue) {
  return manxue.pelican_mode === PELICAN_REMOTE_METHOD
    ? { execution_method: PELICAN_REMOTE_METHOD }
    : { execution_method: PELICAN_METHOD, prompt: manxue.pelican_prompt };
}
const groupWithKey = row => {
  if (!row) return row;
  const { shared_cipher, shared_fingerprint, ...group } = row;
  return { ...group, key_cipher: shared_cipher, key_fingerprint: shared_fingerprint };
};
const keyedGroups = `SELECT g.*, k.key_cipher AS shared_cipher, k.key_fingerprint AS shared_fingerprint, k.key_context
  FROM degradation_provider_groups g LEFT JOIN degradation_provider_group_keys k ON k.group_id=g.group_id AND k.platform=g.platform`;

class ProviderStore {
  constructor(store) {
    this.store = store;
    this.db = store.db;
    this.maintenanceCursor = ['', '', ''];
    this.artworkDirectoryReader = null;
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS degradation_provider_settings (id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, config_json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS degradation_provider_groups (
        group_id TEXT NOT NULL, channel TEXT NOT NULL, platform TEXT NOT NULL, group_name TEXT NOT NULL,
        enabled INTEGER NOT NULL, override_json TEXT, key_cipher TEXT, key_fingerprint TEXT, key_destination TEXT,
        next_run_at INTEGER, PRIMARY KEY(group_id,channel)
      );
      CREATE TABLE IF NOT EXISTS degradation_provider_group_keys (
        group_id TEXT NOT NULL, platform TEXT NOT NULL, key_cipher TEXT, key_fingerprint TEXT, key_context TEXT NOT NULL,
        PRIMARY KEY(group_id,platform)
      );
      CREATE TABLE IF NOT EXISTS degradation_provider_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT, group_id TEXT NOT NULL, platform TEXT NOT NULL, channel TEXT NOT NULL,
        model TEXT NOT NULL, trigger_type TEXT NOT NULL, status TEXT NOT NULL, conclusion TEXT NOT NULL,
        revision TEXT NOT NULL, snapshot_json TEXT NOT NULL, parts_json TEXT NOT NULL DEFAULT '{}',
        summary_json TEXT NOT NULL DEFAULT '{}', response_json TEXT, reason TEXT, error_code TEXT,
        created_at INTEGER NOT NULL, started_at INTEGER, finished_at INTEGER, duration_ms INTEGER,
        artifact_path TEXT, reasoning_effort TEXT, prioritized_at INTEGER
      );
      CREATE UNIQUE INDEX IF NOT EXISTS degradation_provider_active ON degradation_provider_runs(group_id,channel) WHERE status IN ('queued','running');
      CREATE INDEX IF NOT EXISTS degradation_provider_history ON degradation_provider_runs(group_id,channel,id DESC);
      CREATE INDEX IF NOT EXISTS degradation_provider_queue ON degradation_provider_runs(status,id);
      CREATE INDEX IF NOT EXISTS degradation_provider_due ON degradation_provider_groups(enabled,next_run_at);
      CREATE TABLE IF NOT EXISTS degradation_provider_archives (group_id TEXT NOT NULL, channel TEXT NOT NULL, platform TEXT NOT NULL, count INTEGER NOT NULL, PRIMARY KEY(group_id,channel,platform));
      CREATE TABLE IF NOT EXISTS degradation_provider_throttles (provider TEXT PRIMARY KEY, until_at INTEGER NOT NULL);
    `);
    if (!this.db.prepare('PRAGMA table_info(degradation_provider_groups)').all().some(column => column.name === 'schedule_json')) {
      this.db.exec('ALTER TABLE degradation_provider_groups ADD COLUMN schedule_json TEXT');
    }
    if (!this.db.prepare('PRAGMA table_info(degradation_provider_groups)').all().some(column => column.name === 'group_enabled')) {
      this.db.exec('ALTER TABLE degradation_provider_groups ADD COLUMN group_enabled INTEGER NOT NULL DEFAULT 1');
    }
    if (!this.db.prepare('PRAGMA table_info(degradation_provider_runs)').all().some(column => column.name === 'artifact_path')) {
      this.db.exec('ALTER TABLE degradation_provider_runs ADD COLUMN artifact_path TEXT');
    }
    if (!this.db.prepare('PRAGMA table_info(degradation_provider_runs)').all().some(column => column.name === 'reasoning_effort')) {
      this.db.exec('ALTER TABLE degradation_provider_runs ADD COLUMN reasoning_effort TEXT');
    }
    if (!this.db.prepare('PRAGMA table_info(degradation_provider_runs)').all().some(column => column.name === 'prioritized_at')) {
      this.db.exec('ALTER TABLE degradation_provider_runs ADD COLUMN prioritized_at INTEGER');
    }
    this.db.exec(`CREATE INDEX IF NOT EXISTS degradation_provider_artwork_scope ON degradation_provider_runs(group_id,channel,platform,created_at DESC,id DESC)
      WHERE channel IN ('creative','pelican');
      CREATE INDEX IF NOT EXISTS degradation_provider_artwork_path ON degradation_provider_runs(artifact_path) WHERE artifact_path IS NOT NULL;`);
    this.artifactDirectory = path.join(this.store.config.artifactDir, 'provider-artwork');
    this.db.prepare('INSERT OR IGNORE INTO degradation_provider_settings VALUES (1,0,?)').run(JSON.stringify(defaultConfiguration()));
    this.migrateGroupKeys();
    // A crash between sending a POST and saving its ID must never replay that POST.
    this.db.prepare(`UPDATE degradation_provider_runs SET status='error', conclusion='error', error_code='SERVICE_RESTARTED',
      reason=CASE WHEN channel='pelican' AND json_extract(parts_json,'$.generation.state')='submitting'
        THEN '服务重启中断了作品生成，模型请求结果未知，未自动重发。尚未提交分类，请核对上游请求记录'
        ELSE '服务重启中断了提交，结果未知；未自动重发，请核对第三方任务后再检测' END,
      finished_at=?,duration_ms=MAX(0,?-COALESCE(started_at,created_at))
      WHERE status='running' AND EXISTS (SELECT 1 FROM json_each(parts_json) WHERE json_extract(value,'$.state')='submitting')`).run(Date.now(), Date.now());
  }

  configuration() {
    const row = this.db.prepare('SELECT * FROM degradation_provider_settings WHERE id=1').get();
    return normalizeConfiguration({ revision: row.revision, platforms: [], provider_platforms: [], ...JSON.parse(row.config_json) });
  }
  groupKey(id, platform) { return this.db.prepare('SELECT * FROM degradation_provider_group_keys WHERE group_id=? AND platform=?').get(String(id), platform); }
  group(id, channel) { return groupWithKey(this.db.prepare(`${keyedGroups} WHERE g.group_id=? AND g.channel=?`).get(String(id), channel)); }
  groups() { return this.db.prepare(`${keyedGroups} ORDER BY g.group_id,g.channel`).all().map(groupWithKey); }
  migrateGroupKeys() {
    const configuration = this.configuration();
    const priority = ['candy', 'pelican', 'creative', 'testllm'];
    const legacy = this.db.prepare('SELECT * FROM degradation_provider_groups').all().sort((a, b) =>
      Number(this.effective(b, configuration).enabled) - Number(this.effective(a, configuration).enabled)
      || priority.indexOf(a.channel) - priority.indexOf(b.channel));
    const insert = this.db.prepare('INSERT OR IGNORE INTO degradation_provider_group_keys VALUES (?,?,?,?,?)');
    const preserveRun = this.db.prepare(`UPDATE degradation_provider_runs SET revision=?
      WHERE group_id=? AND channel=? AND platform=? AND revision=? AND status IN ('queued','running')`);
    this.db.transaction(() => {
      const migrated = new Map();
      for (const group of legacy) {
        if (!group.key_cipher) continue;
        if (insert.run(group.group_id, group.platform, group.key_cipher, group.key_fingerprint, keyContext(group.channel, group.group_id)).changes) {
          migrated.set(JSON.stringify([group.group_id, group.platform]), group.key_fingerprint);
        }
      }
      for (const group of legacy) {
        insert.run(group.group_id, group.platform, null, null, groupKeyContext(group.group_id, group.platform));
        const identity = JSON.stringify([group.group_id, group.platform]);
        // Keep known tasks on their original encrypted snapshot through the credential migration.
        if (migrated.has(identity)) preserveRun.run(this.revision({ ...group, key_fingerprint: migrated.get(identity) }),
          group.group_id, group.channel, group.platform, this.revision(group));
      }
      this.db.prepare('UPDATE degradation_provider_groups SET key_cipher=NULL,key_fingerprint=NULL WHERE key_cipher IS NOT NULL OR key_fingerprint IS NOT NULL').run();
    })();
  }
  inheritedModel(group) {
    const monitor = this.store.getMonitor(this.store.config.serviceOwnerId, group.group_id);
    const legacy = monitor?.platform === group.platform ? this.store.getMonitorTest(monitor) : this.store.getPlatformTest(group.platform, false);
    return legacy?.model || null;
  }
  effective(group, configuration = this.configuration()) {
    const channel = configuration.channels[group.channel];
    const platform = configuration.platforms?.find(item => item.id === group.platform);
    const providerId = providerFor(group.channel);
    const scope = providerPlatform(configuration, providerId, group.platform);
    const override = group.override_json ? JSON.parse(group.override_json) : {};
    const params = scope ? { ...testParams(scope, group.channel), ...override } : { ...channel.defaults, ...override, ...platform?.params };
    if (group.channel === 'testllm' && params.model_source === 'group') {
      params.model = this.inheritedModel(group) || params.model;
    }
    if (params.protocol === 'auto') params.protocol = group.platform === 'anthropic' ? 'claude' : group.platform === 'openai' ? 'gpt' : 'unsupported';
    const provider = configuration.providers[providerId];
    return { ...(scope ? providerParams(providerId, params) : params), api_url: provider.api_url.replace(/\/$/, ''), timeout_seconds: scope ? params.timeout_seconds : channel.timeout_seconds,
      enabled: Boolean(group.enabled && group.group_enabled !== 0 && provider.enabled && (scope ? scope.enabled && (scope.tests?.[group.channel] ?? group.channel !== 'creative') : channel.enabled)) };
  }
  schedule(group, configuration = this.configuration()) {
    return group.schedule_json ? JSON.parse(group.schedule_json)
      : providerPlatform(configuration, providerFor(group.channel), group.platform)?.schedule || configuration.channels[group.channel].schedule;
  }
  concurrencyScope(run, configuration = this.configuration()) {
    const provider = providerFor(run.channel);
    const scope = providerPlatform(configuration, provider, run.platform);
    return scope ? { id: `${provider}:${run.platform}`, limit: scope.concurrency }
      : { id: run.channel, limit: configuration.channels[run.channel].concurrency };
  }
  hierarchyPlatforms(discovered, configuration = this.configuration()) {
    const result = structuredClone(configuration.provider_platforms || []);
    for (const scope of result) if (scope.provider === 'manxue') {
      scope.tests = { creative: false, candy: true, pelican: true, ...scope.tests };
      scope.test_params ||= {};
      for (const channel of ['creative', 'candy', 'pelican']) {
        scope.test_params[channel] ||= { model: scope.params.model, reasoning_effort: scope.params.reasoning_effort };
      }
    }
    const available = new Map(discovered.map(group => [String(group.id), group.platform]));
    const saved = this.groups();
    for (const id of new Set(discovered.map(group => group.platform))) for (const provider of ['manxue', 'testllm']) {
      if (provider === 'testllm' && !['openai', 'anthropic'].includes(id) || providerPlatform(configuration, provider, id)) continue;
      const kinds = channels.filter(channel => providerFor(channel) === provider);
      const legacyKinds = kinds.filter(channel => channel !== 'creative' || configuration.channels.creative.enabled);
      const active = saved.filter(group => group.platform === id && available.get(group.group_id) === id && kinds.includes(group.channel)
        && group.enabled && group.group_enabled && configuration.channels[group.channel].enabled);
      const channel = active[0]?.channel || legacyKinds.find(channel => configuration.channels[channel].enabled) || legacyKinds[0];
      const sample = discovered.find(group => group.platform === id);
      let params = providerParams(provider, this.effective({ group_id: String(sample.id), platform: id, channel, enabled: 0 }, configuration));
      if ((!params.target_url || !params.model) && active.length) params = providerParams(provider, this.effective(active[0], configuration));
      result.push({ provider, id, enabled: Boolean(kinds.some(channel => configuration.channels[channel].enabled) && params.target_url && params.model), params,
        ...(provider === 'manxue' ? { tests: Object.fromEntries(kinds.map(kind => [kind, configuration.channels[kind].enabled])),
          test_params: Object.fromEntries(kinds.map(kind => {
            const inherited = this.effective({ group_id: String(sample.id), platform: id, channel: kind, enabled: 0 }, configuration);
            return [kind, { model: inherited.model || params.model, reasoning_effort: inherited.reasoning_effort }];
          })) } : {}),
        concurrency: Math.min(...legacyKinds.map(kind => configuration.channels[kind].concurrency)),
        schedule: structuredClone(configuration.channels[channel].schedule) });
    }
    return result;
  }
  revision(group, configuration = this.configuration()) {
    const parts = [this.effective(group, configuration), group.platform, group.key_fingerprint];
    if (group.channel === 'pelican') {
      const settings = pelicanTaskSettings(configuration.providers.manxue);
      // Keep the pre-upgrade revision for tasks queued with the original fixed question.
      if (settings.execution_method !== PELICAN_METHOD || settings.prompt !== PELICAN_PROMPT) parts.push(settings);
    }
    return digest(parts);
  }
  enabled(group, configuration) { return this.effective(group, configuration).enabled && Boolean(group.key_cipher); }
  visible(groups, channel, configuration = this.configuration()) {
    return groups.filter(item => {
      const group = this.group(item.id, channel);
      return group?.platform === item.platform && this.enabled(group, configuration);
    });
  }
  nextAt(group, from = Date.now(), configuration = this.configuration()) {
    const schedule = this.schedule(group, configuration);
    return schedule.enabled ? nextScheduledRunAt({ mode: schedule.mode, times: schedule.times, intervalMinutes: schedule.interval_minutes }, from, this.store.config.scheduleTimezone) : null;
  }
  save(input, groups) {
    return this.db.transaction(() => {
      const old = this.configuration();
      if (old.revision !== input.revision) return false;
      const oldSchedules = new Map(this.groups().map(group => [`${group.channel}:${group.group_id}`, JSON.stringify(this.schedule(group, old))]));
      const config = { providers: { ...input.providers, manxue: { ...input.providers.manxue,
        artwork_retention: input.providers.manxue.artwork_retention ?? old.providers.manxue.artwork_retention ?? 20 } },
        total_concurrency: input.total_concurrency ?? old.total_concurrency,
        manual_priority: input.manual_priority ?? old.manual_priority,
        queue_refresh_seconds: input.queue_refresh_seconds ?? old.queue_refresh_seconds,
        channels: { ...old.channels, ...input.channels }, platforms: input.platforms ?? old.platforms,
        provider_platforms: input.provider_platforms ?? old.provider_platforms };
      this.db.prepare('UPDATE degradation_provider_settings SET revision=revision+1,config_json=? WHERE id=1').run(JSON.stringify(config));
      const keyUpsert = this.db.prepare(`INSERT INTO degradation_provider_group_keys (group_id,platform,key_cipher,key_fingerprint,key_context)
        VALUES (@group_id,@platform,@key_cipher,@key_fingerprint,@key_context)
        ON CONFLICT(group_id,platform) DO UPDATE SET key_cipher=excluded.key_cipher,key_fingerprint=excluded.key_fingerprint,key_context=excluded.key_context`);
      const upsert = this.db.prepare(`INSERT INTO degradation_provider_groups (group_id,channel,platform,group_name,enabled,override_json,schedule_json,group_enabled)
        VALUES (@group_id,@channel,@platform,@group_name,@enabled,@override_json,@schedule_json,@group_enabled)
        ON CONFLICT(group_id,channel) DO UPDATE SET platform=excluded.platform,group_name=excluded.group_name,enabled=excluded.enabled,
        override_json=excluded.override_json,schedule_json=excluded.schedule_json,group_enabled=excluded.group_enabled`);
      for (const group of groups) { keyUpsert.run(group); upsert.run(group); }
      for (const group of this.groups()) {
        const changed = oldSchedules.get(`${group.channel}:${group.group_id}`) !== JSON.stringify(this.schedule(group, config));
        const next = this.enabled(group) ? !group.next_run_at || changed ? this.nextAt(group) : group.next_run_at : null;
        this.db.prepare('UPDATE degradation_provider_groups SET next_run_at=? WHERE group_id=? AND channel=?').run(next, group.group_id, group.channel);
      }
      return true;
    })();
  }
  create(group, trigger = 'manual') {
    const active = this.db.prepare("SELECT * FROM degradation_provider_runs WHERE group_id=? AND channel=? AND status IN ('queued','running')").get(group.group_id, group.channel);
    if (active) {
      // A manual request can promote the original job without replacing its snapshot or schedule.
      if (trigger === 'manual' && active.status === 'queued' && active.trigger_type === 'scheduled'
        && active.prioritized_at == null && this.configuration().manual_priority) {
        this.db.prepare("UPDATE degradation_provider_runs SET prioritized_at=? WHERE id=? AND status='queued'").run(Date.now(), active.id);
        return this.run(active.id);
      }
      return active;
    }
    const configuration = this.configuration();
    const snapshot = { ...this.effective(group, configuration), key_cipher: group.key_cipher, key_context: group.key_context,
      ...(group.channel === 'pelican' ? pelicanTaskSettings(configuration.providers.manxue) : {}) };
    const result = this.db.prepare(`INSERT INTO degradation_provider_runs (group_id,platform,channel,model,trigger_type,status,conclusion,revision,snapshot_json,created_at,reasoning_effort)
      VALUES (?,?,?,?,?,'queued','queued',?,?,?,?)`).run(group.group_id, group.platform, group.channel, snapshot.model, trigger, this.revision(group, configuration), JSON.stringify(snapshot), Date.now(), snapshot.reasoning_effort || null);
    return this.run(result.lastInsertRowid);
  }
  run(id) { return this.db.prepare('SELECT * FROM degradation_provider_runs WHERE id=?').get(id); }
  queued(limit = 100) { return this.db.prepare("SELECT * FROM degradation_provider_runs WHERE status IN ('queued','running') ORDER BY id LIMIT ?").all(limit); }
  queueEntries(configuration = this.configuration()) {
    // Resume started jobs first. Scan only lightweight columns so a saturated scope
    // cannot hide runnable work beyond the first page of the queue.
    const priority = configuration.manual_priority
      ? "CASE WHEN trigger_type='manual' THEN created_at ELSE prioritized_at END" : 'NULL';
    return this.db.prepare(`SELECT id, group_id, platform, channel, trigger_type, status, created_at, started_at,
      ${priority} AS priority_at FROM degradation_provider_runs WHERE status IN ('queued','running')
      ORDER BY status='running' DESC, priority_at ASC NULLS LAST, id`).all();
  }
  due() { return this.db.prepare(`${keyedGroups} WHERE g.enabled=1 AND g.next_run_at<=? ORDER BY g.next_run_at LIMIT 100`).all(Date.now()).map(groupWithKey); }
  advance(group) { this.db.prepare('UPDATE degradation_provider_groups SET next_run_at=? WHERE group_id=? AND channel=?').run(this.nextAt(group), group.group_id, group.channel); }
  current(run) {
    const group = this.group(run.group_id, run.channel);
    return Boolean(group && this.enabled(group) && group.platform === run.platform && this.revision(group) === run.revision);
  }
  markRunning(id) { this.db.prepare("UPDATE degradation_provider_runs SET status='running',conclusion='running',started_at=COALESCE(started_at,?) WHERE id=? AND status='queued'").run(Date.now(), id); }
  part(id, mode, value) {
    const row = this.run(id);
    const parts = JSON.parse(row.parts_json);
    parts[mode] = value;
    this.db.prepare('UPDATE degradation_provider_runs SET parts_json=? WHERE id=?').run(JSON.stringify(parts), id);
  }
  response(id, value) {
    const run = this.run(id);
    this.db.prepare('UPDATE degradation_provider_runs SET response_json=?,summary_json=? WHERE id=?').run(JSON.stringify(value), JSON.stringify(compactResult(run.channel, value)), id);
  }
  async saveArtwork(id, html) {
    const run = this.run(id);
    if (!run || !isWorkChannel(run.channel)) throw new Error('PROVIDER_ARTIFACT_INVALID');
    if (run.artifact_path && await this.readArtwork(run) === html) return run.artifact_path;
    const filename = await this.writeArtworkFile(id, html);
    try {
      const updated = this.db.prepare('UPDATE degradation_provider_runs SET artifact_path=? WHERE id=? AND status IN (\'queued\',\'running\')').run(filename, id);
      if (!updated.changes) throw new Error('PROVIDER_ARTIFACT_INVALID');
      if (run.artifact_path) await this.removeArtwork(run.artifact_path);
      return filename;
    } catch (error) {
      await this.removeArtwork(filename);
      throw error;
    }
  }
  async readArtwork(run) {
    if (!this.isArtworkPath(run?.artifact_path)) return null;
    try {
      const stat = await fs.lstat(run.artifact_path);
      return stat.isFile() && stat.size <= 2 * 1024 * 1024 ? await fs.readFile(run.artifact_path, 'utf8') : null;
    } catch { return null; }
  }
  artworkPartitions() {
    return this.db.prepare("SELECT DISTINCT group_id,channel,platform FROM degradation_provider_runs WHERE channel IN ('creative','pelican')").all();
  }
  artworkExcess(retention) {
    return this.db.prepare(`SELECT COALESCE(SUM(MAX(total-?,0)),0) AS excess FROM
      (SELECT COUNT(*) AS total FROM degradation_provider_runs
       WHERE channel IN ('creative','pelican') AND ${finished} AND ${works} GROUP BY group_id,channel,platform)`).get(retention).excess;
  }
  async trimArtworkRetention(groupId, channel, platform = this.group(groupId, channel)?.platform) {
    if (!isWorkChannel(channel) || !platform) return { removed: 0, files_removed: 0, pending: false };
    const retention = this.configuration().providers.manxue.artwork_retention;
    const excess = this.db.prepare(`SELECT id,artifact_path FROM degradation_provider_runs
      WHERE ${rowScope} AND ${works} AND ${finished} ORDER BY ${newestWork} LIMIT 201 OFFSET ?`)
      .all(String(groupId), channel, platform, retention);
    const rows = excess.slice(0, 200);
    const clear = this.db.prepare(`UPDATE degradation_provider_runs SET artifact_path=NULL,
      response_json=CASE WHEN json_valid(response_json) THEN json_remove(response_json,'$.result.html') ELSE response_json END WHERE id=?`);
    this.db.transaction(() => {
      for (const row of rows) clear.run(row.id);
    })();
    let pending = excess.length > 200;
    let filesRemoved = 0;
    for (const filename of rows.map(row => row.artifact_path).filter(Boolean)) {
      if (await this.removeArtwork(filename)) filesRemoved++;
      else pending = true;
    }
    return { removed: rows.length, files_removed: filesRemoved, pending };
  }
  finish(id, status, reason = '', code = '') {
    const run = this.run(id);
    if (!['queued', 'running'].includes(run.status)) return;
    this.db.prepare('UPDATE degradation_provider_runs SET status=?,conclusion=?,reason=?,error_code=?,finished_at=?,duration_ms=? WHERE id=?')
      .run(status, status === 'completed' ? conclusion(run.channel, JSON.parse(run.response_json || '{}')) : 'error', reason, code || null, Date.now(), Date.now() - (run.started_at || run.created_at), id);
  }
  throttle(provider, seconds) { this.db.prepare('INSERT INTO degradation_provider_throttles VALUES (?,?) ON CONFLICT(provider) DO UPDATE SET until_at=MAX(until_at,excluded.until_at)').run(provider, Date.now() + Math.min(86400, seconds) * 1000); }
  throttled(channel) { return (this.db.prepare('SELECT until_at FROM degradation_provider_throttles WHERE provider=?').get(providerFor(channel))?.until_at || 0) > Date.now(); }
  history(id, channel, before = Number.MAX_SAFE_INTEGER, limit = 50, since = 0) {
    return this.db.prepare(`SELECT id,group_id,channel,model,
      COALESCE(reasoning_effort,CASE WHEN json_valid(snapshot_json) THEN json_extract(snapshot_json,'$.reasoning_effort') END) AS reasoning_effort,
      status,conclusion,reason,trigger_type,summary_json,created_at,started_at,finished_at,duration_ms,${works} AS artwork_available
      FROM degradation_provider_runs WHERE ${rowScope} AND id<? AND created_at>=? ORDER BY id DESC LIMIT ?`)
      .all(String(id), channel, this.group(id, channel)?.platform || '', before, since, limit).map(runSummary);
  }
  artworkHistory(id, channel, limit = 20) {
    if (!isWorkChannel(channel)) return [];
    return this.db.prepare(`SELECT id,group_id,channel,model,
      COALESCE(reasoning_effort,CASE WHEN json_valid(snapshot_json) THEN json_extract(snapshot_json,'$.reasoning_effort') END) AS reasoning_effort,
      status,conclusion,reason,trigger_type,summary_json,created_at,started_at,finished_at,duration_ms,1 AS artwork_available
      FROM degradation_provider_runs WHERE ${rowScope} AND ${works} AND ${finished}
      ORDER BY ${newestWork} LIMIT ?`)
      .all(String(id), channel, this.group(id, channel)?.platform || '', limit).map(runSummary);
  }
  counts(id, channel) {
    const platform = this.group(id, channel)?.platform || '';
    const counts = this.db.prepare("SELECT COUNT(*) AS total,SUM(conclusion='passed') AS passed,SUM(conclusion='failed') AS failed FROM degradation_provider_runs WHERE group_id=? AND channel=? AND platform=?").get(String(id), channel, platform);
    const archived = this.db.prepare('SELECT count FROM degradation_provider_archives WHERE group_id=? AND channel=? AND platform=?').get(String(id), channel, platform)?.count || 0;
    return { ...counts, archived };
  }
  deleteHistory(id, channel, ids = null) {
    const removedPaths = [];
    const count = this.db.transaction(() => {
      const platform = this.group(id, channel)?.platform || '';
      if (ids && ids.some(value => { const run = this.run(value); return !run || run.group_id !== String(id) || run.channel !== channel || run.platform !== platform || ['queued', 'running'].includes(run.status); })) return null;
      let count = 0;
      if (ids) for (const value of ids) {
        const run = this.run(value);
        if (run?.artifact_path) removedPaths.push(run.artifact_path);
        count += this.db.prepare('DELETE FROM degradation_provider_runs WHERE id=?').run(value).changes;
      }
      else {
        removedPaths.push(...this.db.prepare("SELECT artifact_path FROM degradation_provider_runs WHERE group_id=? AND channel=? AND platform=? AND artifact_path IS NOT NULL AND status NOT IN ('queued','running')").all(String(id), channel, platform).map(row => row.artifact_path));
        count = this.db.prepare("DELETE FROM degradation_provider_runs WHERE group_id=? AND channel=? AND platform=? AND status NOT IN ('queued','running')").run(String(id), channel, platform).changes;
        this.db.prepare('DELETE FROM degradation_provider_archives WHERE group_id=? AND channel=? AND platform=?').run(String(id), channel, platform);
      }
      return count;
    })();
    if (count != null) for (const filename of removedPaths) this.removeArtwork(filename);
    return count;
  }
  isArtworkPath(filename) {
    return typeof filename === 'string' && path.dirname(path.resolve(filename)) === path.resolve(this.artifactDirectory)
      && /^provider-\d+-[a-f0-9-]+\.html$/i.test(path.basename(filename));
  }
  async removeArtwork(filename) {
    if (!this.isArtworkPath(filename) || this.db.prepare('SELECT 1 FROM degradation_provider_runs WHERE artifact_path=? LIMIT 1').get(filename)) return true;
    try {
      if ((await fs.lstat(filename)).isFile()) await fs.rm(filename, { force: true });
      return true;
    } catch (error) { return error.code === 'ENOENT'; }
  }
  async maintain(policy, now = Date.now()) {
    const pairs = this.db.prepare('SELECT DISTINCT group_id,channel,platform FROM degradation_provider_runs WHERE (group_id,channel,platform)>(?,?,?) ORDER BY group_id,channel,platform LIMIT 21').all(...this.maintenanceCursor);
    let archived = 0;
    let filesRemoved = 0;
    let pending = pairs.length > 20;
    for (const pair of pairs.slice(0, 20)) {
      const args = [pair.group_id, pair.channel, pair.platform];
      const workwall = isWorkChannel(pair.channel);
      if (workwall) {
        const trimmed = await this.trimArtworkRetention(...args);
        filesRemoved += trimmed.files_removed;
        pending ||= trimmed.pending;
        if (!trimmed.pending) pending = await this.migrateArtwork(args) || pending;
      }
      const removedArtwork = [];
      this.db.transaction(() => {
        const boundary = this.db.prepare(`SELECT id FROM degradation_provider_runs WHERE ${rowScope} ORDER BY id DESC LIMIT 1 OFFSET ?`).get(...args, Math.max(60, policy.history_per_group) - 1)?.id || 0;
        const keep = this.db.prepare(`SELECT id FROM degradation_provider_runs WHERE ${rowScope} ORDER BY id DESC LIMIT 1 OFFSET 59`).get(...args)?.id || 0;
        const protectArtwork = workwall ? ` AND NOT (${works})` : '';
        const remove = policy.enabled ? this.db.prepare(`SELECT id,artifact_path FROM degradation_provider_runs WHERE ${rowScope}
          AND id<? AND (id<? OR created_at<?) AND ${finished}${protectArtwork} LIMIT 201`)
          .all(...args, keep, boundary, now - policy.history_days * 86400000) : [];
        pending ||= remove.length > 200;
        for (const row of remove.slice(0, 200)) {
          if (row.artifact_path) removedArtwork.push(row.artifact_path);
          this.db.prepare('DELETE FROM degradation_provider_runs WHERE id=?').run(row.id);
        }
        if (remove.length) {
          const count = Math.min(200, remove.length);
          archived += count;
          this.db.prepare('INSERT INTO degradation_provider_archives VALUES (?,?,?,?) ON CONFLICT(group_id,channel,platform) DO UPDATE SET count=count+excluded.count').run(...args, count);
        }
        const payloadBoundary = this.db.prepare(`SELECT id FROM degradation_provider_runs WHERE ${rowScope} ORDER BY id DESC LIMIT 1 OFFSET ?`)
          .get(...args, Math.max(60, policy.artifact_per_group) - 1)?.id || 0;
        const payloads = this.db.prepare(`SELECT id FROM degradation_provider_runs WHERE ${rowScope} AND id<? AND ${finished}
          AND (response_json IS NOT NULL OR snapshot_json<>'{}' OR parts_json<>'{}')${protectArtwork} LIMIT 201`)
          .all(...args, payloadBoundary);
        const prune = this.db.prepare(`UPDATE degradation_provider_runs SET response_json=NULL,snapshot_json='{}',parts_json='{}',
          reasoning_effort=COALESCE(reasoning_effort,CASE WHEN json_valid(snapshot_json) THEN json_extract(snapshot_json,'$.reasoning_effort') END) WHERE id=?`);
        for (const row of payloads.slice(0, 200)) prune.run(row.id);
        pending ||= payloads.length > 200;
      })();
      for (const filename of removedArtwork) {
        if (await this.removeArtwork(filename)) filesRemoved++;
        else pending = true;
      }
      await yieldToRequests();
    }
    this.maintenanceCursor = pairs.length > 20 ? [pairs[19].group_id, pairs[19].channel, pairs[19].platform] : ['', '', ''];
    const orphans = await this.sweepArtworkOrphans(now);
    return { archived, pending: pending || orphans.pending, artwork_files_removed: filesRemoved + orphans.removed };
  }

  async migrateArtwork(scope) {
    const legacy = this.db.prepare(`SELECT id,response_json FROM degradation_provider_runs
      WHERE ${rowScope} AND artifact_path IS NULL AND ${works} AND ${finished}
      ORDER BY ${newestWork} LIMIT 21`).all(...scope);
    let pending = legacy.length > 20;
    const publish = this.db.prepare(`UPDATE degradation_provider_runs SET artifact_path=?,response_json=json_remove(response_json,'$.result.html')
      WHERE id=? AND artifact_path IS NULL AND response_json=? AND ${finished}`);
    for (const row of legacy.slice(0, 20)) {
      try {
        const filename = await this.writeArtworkFile(row.id, JSON.parse(row.response_json).result.html);
        if (!publish.run(filename, row.id, row.response_json).changes) await this.removeArtwork(filename);
      } catch (error) {
        pending = true;
        console.error(JSON.stringify({ event: 'provider_artwork_migration_failed', id: row.id, code: error.code || 'UNKNOWN' }));
        break;
      }
    }
    return pending;
  }

  async sweepArtworkOrphans(now = Date.now()) {
    try {
      if (!this.artworkDirectoryReader) this.artworkDirectoryReader = await fs.opendir(this.artifactDirectory);
      let removed = 0;
      for (let scanned = 0; scanned < 500; scanned++) {
        const entry = await this.artworkDirectoryReader.read();
        if (!entry) { await this.closeArtworkDirectory(); return { removed, pending: false }; }
        if (!entry.isFile() || !/^provider-\d+-[a-f0-9-]+\.html(?:\.tmp)?$/i.test(entry.name)) continue;
        const filename = path.join(this.artifactDirectory, entry.name);
        try {
          const stat = await fs.lstat(filename);
          if (!stat.isFile() || now - stat.mtimeMs < 3600000 || this.db.prepare('SELECT 1 FROM degradation_provider_runs WHERE artifact_path=? LIMIT 1').get(filename)) continue;
          await fs.rm(filename, { force: true });
          removed++;
        } catch (error) { if (error.code !== 'ENOENT') return { removed, pending: true }; }
      }
      return { removed, pending: true };
    } catch (error) {
      if (error.code === 'ENOENT') { await this.closeArtworkDirectory(); return { removed: 0, pending: false }; }
      await this.closeArtworkDirectory();
      return { removed: 0, pending: true };
    }
  }

  async closeArtworkDirectory() {
    const directory = this.artworkDirectoryReader;
    this.artworkDirectoryReader = null;
    await directory?.close().catch(() => {});
  }

  async writeArtworkFile(id, html) {
    if (typeof html !== 'string' || !html || Buffer.byteLength(html) > 2 * 1024 * 1024) throw new Error('PROVIDER_ARTIFACT_INVALID');
    await fs.mkdir(this.artifactDirectory, { recursive: true });
    const filename = path.join(this.artifactDirectory, `provider-${id}-${crypto.randomUUID()}.html`);
    const temporary = `${filename}.tmp`;
    try {
      await fs.writeFile(temporary, html, { flag: 'wx', mode: 0o600 });
      await fs.rename(temporary, filename);
      return filename;
    } catch (error) {
      await Promise.all([fs.rm(temporary, { force: true }), fs.rm(filename, { force: true })]);
      throw error;
    }
  }

  async close() { await this.closeArtworkDirectory(); }
}

module.exports = { ProviderStore };
