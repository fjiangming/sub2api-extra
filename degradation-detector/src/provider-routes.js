'use strict';

const { AppError } = require('./errors');
const { channels, names, providerFor, providerParams, providerPlatform, testParams } = require('./provider-config');
const { runSummary, cleanGenerationAttempts } = require('./provider-results');
const { publicGroupCacheStats } = require('./group-metrics');
const { fittedArtwork } = require('./artwork-preview');
const { sanitizeReviewDiagnostic } = require('./review-http');
const { setImmediate: yieldToRequests } = require('node:timers/promises');
const { limits: queueLimits } = require('./provider-queue.json');

function installProviderRoutes(app, runtime, { requireAuth, requireAdmin, requireCsrf, runLimiter, configLimiter, historyLimiter, discoverGroups, setNoStore, previewHeaders, signedPreview, previewAncestors }) {
  const store = runtime.providerStore;
  const missing = () => new AppError('PROVIDER_RESULT_NOT_FOUND', '检测记录不存在、未启用或无权访问', { status: 404 });
  const invalid = message => new AppError('VALIDATION_ERROR', message, { status: 400 });
  const handler = fn => async (req, res, next) => {
    try { setNoStore(res); await fn(req, res); } catch (error) { next(error); }
  };
  const requireGroup = async (req, id, channel, admin = false) => {
    if (!channels.includes(channel)) throw missing();
    await runtime.auth.refreshUser(req.auth);
    const available = await discoverGroups(req, runtime);
    const group = available.find(group => String(group.id) === String(id));
    const stored = store.group(id, channel);
    if (!group || !stored || group.platform !== stored.platform || !admin && !store.enabled(stored)) throw missing();
    return group;
  };
  const queuePayload = (available, config, entries = store.queueEntries(config)) => {
    const groups = new Map(available.map(group => [String(group.id), group.platform]));
    const serverTime = Date.now();
    const tasks = entries.filter(run => groups.get(run.group_id) === run.platform);
    const waiting = tasks.filter(run => run.status === 'queued');
    const oldest = waiting.reduce((time, run) => Math.min(time, run.created_at), serverTime);
    return { server_time: serverTime, running: tasks.length - waiting.length, queued: waiting.length,
      longest_wait_ms: serverTime - oldest, total_concurrency: config.total_concurrency, tasks };
  };
  const adminPayload = async req => {
    const available = await discoverGroups(req, runtime);
    const configuration = store.configuration();
    const hierarchy = store.hierarchyPlatforms(available, configuration);
    return {
      ...configuration, hierarchy_platforms: hierarchy, timezone: runtime.config.scheduleTimezone, demo: runtime.config.demoMode,
      queue_limits: queueLimits, queue: queuePayload(available, configuration),
      groups: available.map(group => ({
        id: String(group.id), name: group.name, platform: group.platform, rate_multiplier: group.rate_multiplier ?? null,
        key_configured: Boolean(store.groupKey(group.id, group.platform)?.key_cipher),
        configurations: Object.fromEntries(channels.map(channel => {
          const saved = store.group(group.id, channel);
          const usable = saved?.platform === group.platform ? saved : null;
          const provider = providerFor(channel);
          const scope = providerPlatform({ provider_platforms: hierarchy }, provider, group.platform);
          const effective = usable ? store.effective(usable, configuration) : null;
          const params = effective ? providerParams(provider, effective) : null;
          const scoped = providerPlatform(configuration, provider, group.platform);
          // Materialize legacy differences as explicit group settings only when the new form is saved.
          const independent = usable?.override_json && !configuration.platforms.some(item => item.id === group.platform);
          const override = usable && scope ? scoped ? usable.override_json ? params : null
            : independent || JSON.stringify(params) !== JSON.stringify(testParams(scope, channel)) ? params : null : null;
          const schedule = usable ? store.schedule(usable, configuration) : null;
          return [channel, {
            enabled: Boolean(usable?.enabled), key_configured: Boolean(store.groupKey(group.id, group.platform)?.key_cipher), override: usable?.override_json ? JSON.parse(usable.override_json) : null,
            group_enabled: Boolean(usable?.enabled && usable.group_enabled),
            hierarchy_override: override,
            schedule_override: usable && scope && (usable.schedule_json || JSON.stringify(schedule) !== JSON.stringify(scope.schedule)) ? schedule : null,
            model: effective?.model || null,
            inherited_model: store.inheritedModel({ group_id: String(group.id), platform: group.platform }),
            next_run_at: usable?.next_run_at || null,
            latest: usable ? store.history(group.id, channel, Number.MAX_SAFE_INTEGER, 1)[0] || null : null,
            ...(usable ? store.counts(group.id, channel) : { total: 0, archived: 0, passed: 0, failed: 0 })
          }];
        }))
      }))
    };
  };
  app.get('/api/admin/provider-config', requireAuth, requireAdmin, handler(async (req, res) => res.json(await adminPayload(req))));
  app.get('/api/admin/provider-queue', requireAuth, requireAdmin, handler(async (req, res) => {
    const config = store.configuration();
    const entries = store.queueEntries(config);
    const available = entries.length ? await discoverGroups(req, runtime) : [];
    res.json(queuePayload(available, config, entries));
  }));
  app.get('/api/admin/provider-artwork-retention', requireAuth, requireAdmin, handler(async (req, res) => {
    const limit = Number(req.query.limit);
    if (typeof req.query.limit !== 'string' || !/^\d+$/.test(req.query.limit) || !Number.isSafeInteger(limit) || limit < 1) throw invalid('作品保留上限必须为正整数');
    res.json({ excess: store.artworkExcess(limit) });
  }));
  app.put('/api/admin/provider-config', requireAuth, requireAdmin, requireCsrf, configLimiter, handler(async (req, res) => {
    const prepared = runtime.providerDetection.prepareConfiguration(req.body, await discoverGroups(req, runtime));
    const previousRetention = store.configuration().providers.manxue.artwork_retention || 20;
    if (!store.save(prepared.input, prepared.groups)) throw new AppError('PROVIDER_CONFIG_CONFLICT', '配置已更新，请刷新后重试', { status: 409 });
    runtime.providerDetection.configurationChanged();
    if (prepared.input.providers.manxue.artwork_retention < previousRetention) {
      for (const { group_id, channel, platform } of store.artworkPartitions()) {
        try { await store.trimArtworkRetention(group_id, channel, platform); }
        catch (error) { console.error(JSON.stringify({ event: 'provider_artwork_retention_failed', channel, code: error.code || 'UNKNOWN' })); }
        await yieldToRequests();
      }
      runtime.maintenance?.requestRun?.();
    }
    res.json(await adminPayload(req));
  }));
  app.get('/api/provider-results', requireAuth, handler(async (req, res) => {
    const channel = req.query.channel || 'candy';
    if (!channels.includes(channel)) throw invalid('未知检测类别');
    await runtime.auth.refreshUser(req.auth);
    const discovered = await discoverGroups(req, runtime);
    const config = store.configuration();
    const visible = Object.fromEntries(channels.map(kind => [kind, store.visible(discovered, kind, config)]));
    const available = visible[channel];
    const metrics = available.length ? await runtime.groupMetrics.getRates([...new Set(store.groups().filter(group => store.enabled(group, config)).map(group => group.group_id))]) : null;
    res.json({ channel, name: names[channel], server_time: Date.now(), timezone: runtime.config.scheduleTimezone, demo: runtime.config.demoMode,
      available_channels: channels.filter(kind => visible[kind].length),
      channel_platforms: Object.fromEntries(channels.map(kind => [kind, [...new Set(visible[kind].map(group => group.platform))]])),
      schedule: config.channels[channel].schedule,
      providers: Object.fromEntries(Object.entries(config.providers).map(([id, value]) => [id, { enabled: value.enabled }])),
      groups: available.map(group => {
        const saved = store.group(group.id, channel);
        const effective = store.effective(saved, config);
        let history = ['creative', 'pelican'].includes(channel)
          ? store.artworkHistory(group.id, channel, config.providers.manxue.artwork_retention || 20)
          : store.history(group.id, channel, Number.MAX_SAFE_INTEGER, 60);
        if (['creative', 'pelican'].includes(channel)) history = history.map(run => run.artwork_available
          ? { ...run, preview_url: signedPreview(req, `provider-${run.id}`, `/api/provider-results/${run.id}/preview`) } : run);
        return { id: String(group.id), name: group.name, platform: group.platform, rate_multiplier: group.rate_multiplier ?? null,
          cache_stats: metrics ? publicGroupCacheStats(metrics, group.id) : null,
          model: effective.model, schedule: store.schedule(saved, config), next_run_at: saved.next_run_at,
          ...(channel === 'testllm' ? { test_options: { iq_test: true, cache_test: Boolean(effective.cache_test), thinking_test: Boolean(effective.thinking_test) } } : {}),
          history, latest: ['creative', 'pelican'].includes(channel)
            ? store.history(group.id, channel, Number.MAX_SAFE_INTEGER, 1)[0] || null : history[0] || null,
          ...store.counts(group.id, channel) };
      })
    });
  }));
  const history = async (req, res, admin = false) => {
    await requireGroup(req, req.params.groupId, req.params.channel, admin);
    const before = req.query.before == null ? Number.MAX_SAFE_INTEGER : Number(req.query.before);
    if (!Number.isSafeInteger(before) || before < 1 || req.query.window && req.query.window !== '24h') throw invalid('历史游标或时间范围无效');
    const since = req.query.window === '24h' ? Date.now() - 86400000 : 0;
    const rows = store.history(req.params.groupId, req.params.channel, before, 51, since);
    res.json({ runs: rows.slice(0, 50), next_cursor: rows.length > 50 ? rows[49].id : null, ...store.counts(req.params.groupId, req.params.channel) });
  };
  app.get('/api/provider/groups/:groupId/:channel/runs', requireAuth, handler(history));
  app.get('/api/admin/provider/groups/:groupId/:channel/runs', requireAuth, requireAdmin, handler((req, res) => history(req, res, true)));
  const requireRun = async (req, admin) => {
    const id = Number(req.params.id);
    const run = Number.isSafeInteger(id) && id > 0 ? store.run(id) : null;
    if (!run) throw missing();
    const group = await requireGroup(req, run.group_id, run.channel, admin);
    if (group.platform !== run.platform) throw missing();
    return run;
  };
  const detail = async (req, res, admin = false) => {
    const run = await requireRun(req, admin);
    const snapshot = JSON.parse(run.snapshot_json);
    const storedResponse = run.response_json ? JSON.parse(run.response_json) : null;
    const { diagnostic, ...publicResponse } = storedResponse || {};
    const html = publicResponse.result?.html || await store.readArtwork(run);
    const response = storedResponse || html ? publicResponse : null;
    if (html) { response.result ||= {}; response.result.html = html; }
    if (Array.isArray(response?.generation_attempts)) {
      const attempts = cleanGenerationAttempts(response.generation_attempts);
      response.generation_attempts = admin ? attempts : attempts.map(({ code, upstream_code, upstream_status, ...progress }) => progress);
    }
    const summary = runSummary({ ...run, reasoning_effort: run.reasoning_effort || snapshot.reasoning_effort, artwork_available: Boolean(html) });
    const path = `${admin ? '/api/admin' : '/api'}/provider-results/${run.id}/preview`;
    res.json({ ...summary, response,
      settings: { model: run.model, protocol: snapshot.protocol || null, reasoning_effort: run.reasoning_effort || snapshot.reasoning_effort || null, service_tier: snapshot.service_tier || null, cache_test: snapshot.cache_test ?? null, thinking_test: snapshot.thinking_test ?? null,
        ...(run.channel === 'pelican' ? { execution_method: snapshot.execution_method || summary.method || 'remote_pelican' } : {}) },
      ...(admin && diagnostic ? { diagnostic: sanitizeReviewDiagnostic(diagnostic) } : {}),
      preview_url: html ? signedPreview(req, `provider-${run.id}`, path) : null });
  };
  const preview = async (req, res, admin = false) => {
    const run = await requireRun(req, admin);
    const html = (run.response_json && JSON.parse(run.response_json).result?.html)
      || await store.readArtwork(run);
    if (!html) throw missing();
    previewHeaders(res, previewAncestors(req, `provider-${run.id}`));
    res.type('html').send(req.query.fit === '1' ? fittedArtwork(html, req.query.wall === '1' ? run.id : undefined) : html);
  };
  app.get('/api/provider-results/:id', requireAuth, handler(detail));
  app.get('/api/admin/provider-results/:id', requireAuth, requireAdmin, handler((req, res) => detail(req, res, true)));
  app.get('/api/provider-results/:id/preview', requireAuth, handler(preview));
  app.get('/api/admin/provider-results/:id/preview', requireAuth, requireAdmin, handler((req, res) => preview(req, res, true)));
  app.post('/api/admin/provider/groups/:groupId/:channel/runs', requireAuth, requireAdmin, requireCsrf, runLimiter, handler(async (req, res) => {
    await requireGroup(req, req.params.groupId, req.params.channel, true);
    if (!req.body || Array.isArray(req.body) || Object.keys(req.body).length) throw invalid('手动检测无需其他参数');
    res.status(202).json({ run: runtime.providerDetection.enqueue(req.params.groupId, req.params.channel) });
  }));
  app.post('/api/admin/provider/:channel/runs', requireAuth, requireAdmin, requireCsrf, runLimiter, handler(async (req, res) => {
    if (!channels.includes(req.params.channel) || !req.body || typeof req.body !== 'object' || Array.isArray(req.body) || Object.keys(req.body).some(key => key !== 'platform')
      || Object.hasOwn(req.body, 'platform') && (typeof req.body.platform !== 'string' || !req.body.platform || req.body.platform.length > 100)) throw invalid('批量检测请求无效');
    const groups = store.visible(await discoverGroups(req, runtime), req.params.channel).filter(group => !req.body.platform || group.platform === req.body.platform);
    if (!groups.length) throw missing();
    res.status(202).json({ runs: runtime.store.db.transaction(() => groups.map(group => runtime.providerDetection.enqueue(group.id, req.params.channel)))() });
  }));
  const enqueueScope = async (req, res) => {
    const { provider, platform, groupId } = req.params;
    if (!['manxue', 'testllm'].includes(provider) || !req.body || typeof req.body !== 'object' || Array.isArray(req.body) || Object.keys(req.body).length) throw invalid('平台检测请求无效');
    await runtime.auth.refreshUser(req.auth);
    const available = (await discoverGroups(req, runtime)).filter(group => group.platform === platform && (!groupId || String(group.id) === groupId));
    const choices = available.flatMap(group => channels.filter(channel => providerFor(channel) === provider).map(channel => ({ group, channel })))
      .filter(({ group, channel }) => { const saved = store.group(group.id, channel); return saved?.platform === platform && store.enabled(saved); });
    if (!choices.length) throw missing();
    res.status(202).json({ runs: runtime.store.db.transaction(() => choices.map(({ group, channel }) => runtime.providerDetection.enqueue(group.id, channel)))() });
  };
  app.post('/api/admin/provider-platforms/:provider/:platform/runs', requireAuth, requireAdmin, requireCsrf, runLimiter, handler(enqueueScope));
  app.post('/api/admin/provider-platforms/:provider/:platform/groups/:groupId/runs', requireAuth, requireAdmin, requireCsrf, runLimiter, handler(enqueueScope));
  app.delete('/api/admin/provider/groups/:groupId/:channel/runs', requireAuth, requireAdmin, requireCsrf, historyLimiter, handler(async (req, res) => {
    await requireGroup(req, req.params.groupId, req.params.channel, true);
    const body = req.body;
    if (!body || Array.isArray(body) || Object.keys(body).some(key => !['all', 'ids'].includes(key)) || (body.all === true ? body.ids != null : body.all != null || !Array.isArray(body.ids) || !body.ids.length || body.ids.length > 100 || body.ids.some(id => !Number.isSafeInteger(id) || id < 1))) throw invalid('请指定全部历史，或最多 100 条记录');
    const count = store.deleteHistory(req.params.groupId, req.params.channel, body.all === true ? null : [...new Set(body.ids)]);
    if (count == null) throw new AppError('PROVIDER_HISTORY_CONFLICT', '所选记录不存在、属于其他分组，或仍在执行', { status: 409 });
    res.json({ deleted: count });
  }));
}

module.exports = { installProviderRoutes };
