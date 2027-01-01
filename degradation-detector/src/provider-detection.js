'use strict';

const { setTimeout: delay } = require('node:timers/promises');
const { AppError } = require('./errors');
const { channels, names, configurationSchema, groupKeyContext, providerFor, providerPlatform, testParams, normalizeConfiguration, validateEffective, PELICAN_REMOTE_METHOD } = require('./provider-config');
const { cleanManxue, cleanGenerationAttempts, cleanReport, runSummary } = require('./provider-results');
const { requestReviewJson, resolveReviewAddress, ReviewError, sanitizeReviewDiagnostic } = require('./review-http');
const { waitForTestLLM } = require('./provider-http');
const { usesManxueHtmlApi } = require('./visual-config');
const { generatePelican, PELICAN_METHOD, PELICAN_PROMPT } = require('./provider-pelican');
const { manxueHtmlBody } = require('./visual-review');

const fail = (code, message, status = 400) => new AppError(code, message, { status });
const remoteId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value) ? value : null;
function failure(error, stage, attempts = []) {
  const code = error.code || error.message;
  const unreachable = code === 'ENETUNREACH' || code === 'EHOSTUNREACH';
  if (code === 'PROVIDER_CONFIG_CHANGED') return '配置已变更或停用，任务已停止';
  if (code === 'PROVIDER_ARTIFACT_MISSING') return '已生成作品不可读取，为避免重复调用模型，任务已停止';
  if (stage === 'generate') {
    const recoveries = attempts.filter(attempt => attempt.kind === 'recovery').length;
    const retries = attempts.filter(attempt => attempt.kind === 'retry').length;
    const progress = (retries ? `；已重连 ${retries} 次` : '') + (recoveries ? `；已自动补测 ${recoveries} 次` : '');
    if (code === 'PROVIDER_SUBMISSION_UNKNOWN') return '作品生成请求结果未知，为避免重复调用模型，任务已停止';
    if (unreachable) return '无法连接作品生成接口，未提交分类' + progress;
    if (error.httpStatus === 401 || error.httpStatus === 403) return '作品生成鉴权失败，请检查分组专用 Key' + progress;
    if (['REVIEW_TIMEOUT', 'PROVIDER_TIMEOUT'].includes(code) || ['AbortError', 'TimeoutError'].includes(error.name)) return '作品生成超时，未提交分类' + progress;
    if (code === 'PROVIDER_GENERATION_INCOMPLETE' || code === 'PROVIDER_GENERATION_FAILED') return '模型响应未完整完成，未提交分类' + progress;
    if (code === 'REVIEW_INPUT_TOO_LARGE') return '完整作品超过 1 MiB 的分类上限，未截断或提交' + progress;
    return '作品生成失败，未提交分类' + progress;
  }
  if (unreachable) {
    if (stage === 'submit') return '无法连接第三方检测服务，未取得任务编号，未自动重发';
    if (stage === 'poll') return '无法连接第三方检测服务，保留已取得的结果';
    return '检测服务或上游网络不可达，请检查网络配置';
  }
  if (code === 'PROVIDER_CREATIVE_EFFORT_UNSUPPORTED') return '满血 AI 官方自由创作支持 low、medium、high，请调整思考等级';
  if (code === 'PROVIDER_PELICAN_EFFORT_UNSUPPORTED') return '满血 AI 出题的鹈鹕检测支持 low、medium、high，请调整思考等级';
  if (error.httpStatus === 429) return '第三方限流，已暂停该服务的新提交；本次未自动重发';
  if (stage === 'submit') return '提交未取得可确认的任务编号，未自动重发；请核对第三方任务后再检测';
  if (error.httpStatus === 404) return '第三方任务已失效或不存在，保留已取得的结果';
  if (code === 'REVIEW_URL_UNSAFE') return '检测服务或上游地址未通过公网校验';
  if (['REVIEW_TIMEOUT', 'PROVIDER_TIMEOUT'].includes(code) || error.name === 'AbortError' || error.name === 'TimeoutError') return '检测超时，保留已取得的结果；未重复提交';
  if (code === 'PROVIDER_REMOTE_FAILED') return '第三方检测失败，保留已取得的结果';
  if (code === 'PROVIDER_REMOTE_TIMEOUT') {
    const recoveries = attempts.filter(attempt => attempt.kind === 'recovery').length;
    return '满血 AI 生成超时，未取得作品' + (recoveries ? `；已自动补测 ${recoveries} 次` : '') + '；可稍后重新检测';
  }
  if (code === 'PROVIDER_NO_VERDICT') return '第三方未返回有效检测判定，保留已生成作品';
  return '第三方响应异常或不符合接入协议，保留已取得的结果';
}

class ProviderDetection {
  constructor({ config, providerStore, vault, request = requestReviewJson, events = waitForTestLLM, generate = generatePelican, resolve = resolveReviewAddress, pollMs = 3000, sleep = delay, alertService = null }) {
    Object.assign(this, { config, providerStore, vault, request, events, generate, resolve, pollMs, sleep, alertService });
    this.active = new Map();
    this.timer = null;
    this.closed = false;
  }
  #notifyPelicanFailure(run, response) {
    if (run.channel !== 'pelican' || response?.assessment?.quality !== 'degraded' || typeof this.alertService?.notifyFailure !== 'function') return;
    const finished = this.providerStore.run(run.id);
    const group = this.providerStore.group(run.group_id, run.channel);
    void this.alertService.notifyFailure({
      detector: 'pelican',
      run: { id: run.id, quality: response.assessment.quality },
      platformId: run.platform,
      groupId: run.group_id,
      groupName: group?.group_name || run.group_id,
      conclusion: finished?.conclusion || 'failed',
      reason: response.assessment.reason || ''
    }).catch(() => {});
  }
  prepareConfiguration(body, discovered) {
    const parsed = configurationSchema.safeParse(body);
    if (!parsed.success) throw fail('VALIDATION_ERROR', parsed.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`).join('；').slice(0, 1500));
    const previous = this.providerStore.configuration();
    const scopesInput = parsed.data.provider_platforms?.map(scope => {
      if (scope.provider !== 'manxue') return scope;
      const old = providerPlatform(previous, 'manxue', scope.id);
      return { ...scope, tests: { ...old?.tests, ...scope.tests },
        ...(scope.test_params ? { test_params: { ...old?.test_params, ...scope.test_params } } : {}) };
    });
    const input = normalizeConfiguration({ ...parsed.data,
      total_concurrency: parsed.data.total_concurrency ?? previous.total_concurrency,
      manual_priority: parsed.data.manual_priority ?? previous.manual_priority,
      queue_refresh_seconds: parsed.data.queue_refresh_seconds ?? previous.queue_refresh_seconds,
      providers: { ...previous.providers, ...parsed.data.providers, manxue: { ...previous.providers.manxue, ...parsed.data.providers.manxue } },
      channels: { ...previous.channels, ...parsed.data.channels },
      platforms: parsed.data.platforms ?? previous.platforms,
      provider_platforms: scopesInput ?? previous.provider_platforms });
    if (input.revision !== previous.revision) throw fail('PROVIDER_CONFIG_CONFLICT', '配置已被其他管理员修改，请刷新后重试', 409);
    const manxue = input.providers.manxue;
    if (manxue.pelican_mode === PELICAN_METHOD && !manxue.pelican_prompt.trim()) {
      throw fail('VALIDATION_ERROR', '请填写鹈鹕自定义题目的提示词');
    }
    const changedPlatforms = new Set();
    const platformIds = new Set();
    for (const platform of input.platforms) {
      if (platformIds.has(platform.id)) throw fail('VALIDATION_ERROR', '平台配置不能重复');
      platformIds.add(platform.id);
      const old = previous.platforms.find(item => item.id === platform.id);
      if (JSON.stringify(platform.params) !== JSON.stringify(old?.params)) changedPlatforms.add(platform.id);
    }
    for (const old of previous.platforms) if (!platformIds.has(old.id)) changedPlatforms.add(old.id);
    const scopes = new Set();
    for (const scope of input.provider_platforms) {
      const identity = `${scope.provider}:${scope.id}`;
      if (scopes.has(identity)) throw fail('VALIDATION_ERROR', '同一检测平台下的 AI 平台配置不能重复');
      scopes.add(identity);
      if (scope.enabled && input.providers[scope.provider].enabled) {
        for (const channel of channels.filter(channel => providerFor(channel) === scope.provider && (scope.tests?.[channel] ?? channel !== 'creative'))) {
          const invalid = validateEffective(channel, testParams(scope, channel));
          if (invalid) throw fail('VALIDATION_ERROR', `${scope.provider} / ${scope.id} / ${names[channel]}：${invalid}`);
        }
        if (scope.tests && !Object.values(scope.tests).some(Boolean)) throw fail('VALIDATION_ERROR', '启用的满血 AI 平台至少需要选择一项检测');
      }
    }
    for (const [id, provider] of Object.entries(input.providers)) if (provider.enabled && !provider.api_url) throw fail('VALIDATION_ERROR', `${id} 必须配置检测接口地址`);
    const available = new Map(discovered.map(group => [String(group.id), group]));
    const keyChanges = new Map();
    for (const choice of input.groups) {
      if (!available.has(choice.id)) throw fail('GROUP_NOT_AVAILABLE', '分组无权访问');
      if (choice.key && choice.clear_key) throw fail('VALIDATION_ERROR', '不能同时设置和清除 Key');
      if (!choice.key && !choice.clear_key) continue;
      const change = choice.clear_key ? { clear: true } : { key: choice.key, fingerprint: this.vault.fingerprint(choice.key) };
      const previousChange = keyChanges.get(choice.id);
      if (previousChange && (previousChange.clear !== change.clear || previousChange.fingerprint !== change.fingerprint)) {
        throw fail('VALIDATION_ERROR', '同一分组的所有检测模式共用一个 Key，不能分别设置或清除');
      }
      keyChanges.set(choice.id, change);
    }
    const credentials = new Map();
    for (const [id, change] of keyChanges) {
      const platform = available.get(id).platform;
      credentials.set(id, { platform, key_context: groupKeyContext(id, platform),
        key_cipher: change.clear ? null : this.vault.encrypt(groupKeyContext(id, platform), change.key),
        key_fingerprint: change.fingerprint || null });
    }
    const credentialFor = (id, platform) => credentials.get(id)?.platform === platform ? credentials.get(id)
      : this.providerStore.groupKey(id, platform) || { key_cipher: null, key_fingerprint: null, key_context: groupKeyContext(id, platform) };
    const seen = new Set();
    const records = [];
    for (const choice of input.groups) {
      const found = available.get(choice.id);
      const pair = `${choice.channel}:${choice.id}`;
      if (!found || seen.has(pair)) throw fail('GROUP_NOT_AVAILABLE', '分组无权访问或存在重复配置');
      seen.add(pair);
      const old = this.providerStore.group(choice.id, choice.channel);
      const reusable = old?.platform === found.platform ? old : null;
      const scoped = providerPlatform(input, providerFor(choice.channel), found.platform);
      const credential = credentialFor(choice.id, found.platform);
      const group = {
        group_id: choice.id, channel: choice.channel, platform: found.platform, group_name: found.name,
        enabled: choice.enabled ? 1 : 0, override_json: choice.override && (scoped || !platformIds.has(found.platform) && !changedPlatforms.has(found.platform)) ? JSON.stringify(choice.override) : null,
        key_cipher: credential.key_cipher, key_fingerprint: credential.key_fingerprint, key_context: credential.key_context,
        group_enabled: choice.group_enabled === undefined ? reusable?.group_enabled ?? 1 : choice.group_enabled ? 1 : 0,
        schedule_json: Object.hasOwn(choice, 'schedule_override') ? choice.schedule_override ? JSON.stringify(choice.schedule_override) : null : reusable?.schedule_json || null
      };
      const effective = this.providerStore.effective(group, input);
      if (effective.enabled) {
        const invalid = validateEffective(choice.channel, effective);
        if (invalid) throw fail('VALIDATION_ERROR', `${found.name} / ${names[choice.channel]}：${invalid}`);
        if (!group.key_cipher) throw fail('PROVIDER_KEY_REQUIRED', `${found.name} / ${names[choice.channel]}：请配置分组专用 Key`);
        this.vault.decrypt(group.key_context, group.key_cipher);
      }
      records.push(group);
    }
    // Include records outside the current administrator's visible groups in duplicate-key protection.
    const fingerprints = new Map();
    const omitted = this.providerStore.groups().filter(group => !seen.has(`${group.channel}:${group.group_id}`))
      .map(group => ({ ...group,
        ...(credentials.get(group.group_id)?.platform === group.platform ? credentials.get(group.group_id) : {}),
        ...(!providerPlatform(input, providerFor(group.channel), group.platform) && (changedPlatforms.has(group.platform) || platformIds.has(group.platform)) ? { override_json: null } : {}) }));
    for (const group of [...omitted, ...records]) {
      const effective = this.providerStore.effective(group, input);
      if (effective.enabled) {
        const invalid = validateEffective(group.channel, effective);
        if (invalid) throw fail('VALIDATION_ERROR', `${names[group.channel]}：${invalid}`);
        if (!group.key_cipher) throw fail('PROVIDER_KEY_REQUIRED', `${names[group.channel]}：请配置分组专用 Key`);
        this.vault.decrypt(group.key_context, group.key_cipher);
      }
      if (!group.key_fingerprint) continue;
      const identity = group.key_fingerprint;
      if (fingerprints.has(identity) && fingerprints.get(identity) !== group.group_id) throw fail('PROVIDER_KEY_DUPLICATED', '不同分组不能共用专用 Key');
      fingerprints.set(identity, group.group_id);
    }
    return { input, groups: [...records, ...omitted.filter(group => credentials.get(group.group_id)?.platform === group.platform
      || changedPlatforms.has(group.platform) || platformIds.has(group.platform))] };
  }
  enqueue(id, channel, trigger = 'manual') {
    if (this.closed) throw fail('PROVIDER_CLOSED', '检测服务正在关闭', 503);
    const group = this.providerStore.group(id, channel);
    if (!group || !this.providerStore.enabled(group)) throw fail('PROVIDER_GROUP_NOT_CONFIGURED', '该分组未启用此检测或缺少有效专用 Key', 409);
    if (this.providerStore.throttled(channel)) throw fail('PROVIDER_THROTTLED', '第三方处于限流等待期，请稍后再试', 429);
    const run = this.providerStore.create(group, trigger);
    // tick() dispatches the complete scheduled batch. Coalesce manual batch
    // requests as well, so no task starts until the transaction commits.
    if (trigger === 'scheduled') this.providerStore.advance(group);
    else if (this.timer) {
      if (this.providerStore.db.inTransaction) {
        this.pendingPump ||= setImmediate(() => { this.pendingPump = null; this.pump(); });
      } else this.pump();
    }
    return runSummary(run);
  }
  start() {
    if (this.closed || this.timer) return;
    this.timer = setInterval(() => this.tick(), this.config.schedulerPollSeconds * 1000);
    this.timer.unref?.();
    this.tick();
  }
  tick() {
    if (this.closed) return;
    try {
      for (const group of this.providerStore.due()) {
        if (!this.providerStore.enabled(group)) { this.providerStore.advance(group); continue; }
        if (!this.providerStore.throttled(group.channel)) this.enqueue(group.group_id, group.channel, 'scheduled');
      }
      this.pump();
    } catch (error) { console.error(JSON.stringify({ event: 'provider_scheduler_failed', code: error.code || 'UNKNOWN' })); }
  }
  pump() {
    if (this.closed) return;
    const config = this.providerStore.configuration();
    if (this.active.size >= config.total_concurrency) return;
    const used = new Map();
    for (const task of this.active.values()) {
      const { id } = this.providerStore.concurrencyScope(task, config);
      used.set(id, (used.get(id) || 0) + 1);
    }
    for (const candidate of this.providerStore.queueEntries(config)) {
      if (this.active.size >= config.total_concurrency) break;
      if (this.active.has(candidate.id)) continue;
      const scope = this.providerStore.concurrencyScope(candidate, config);
      if ((used.get(scope.id) || 0) >= scope.limit) continue;
      const run = this.providerStore.run(candidate.id);
      if (!this.providerStore.current(run)) { this.providerStore.finish(run.id, 'error', '配置已变更或停用，任务已停止', 'PROVIDER_CONFIG_CHANGED'); continue; }
      if (this.providerStore.throttled(run.channel) && !Object.keys(JSON.parse(run.parts_json)).length) continue;
      const controller = new AbortController();
      const promise = this.execute(run, controller).catch(() => {
        this.providerStore.finish(run.id, 'error', '检测执行异常', 'PROVIDER_INTERNAL');
      }).finally(() => { this.active.delete(run.id); if (!this.closed) this.pump(); });
      this.active.set(run.id, { channel: run.channel, platform: run.platform, scope: scope.id, controller, promise });
      used.set(scope.id, (used.get(scope.id) || 0) + 1);
    }
  }
  configurationChanged() {
    for (const [id, task] of this.active) if (!this.providerStore.current(this.providerStore.run(id))) task.controller.abort(new Error('PROVIDER_CONFIG_CHANGED'));
    if (this.timer) this.pump();
  }
  async close() {
    this.closed = true;
    if (this.timer) clearInterval(this.timer);
    if (this.pendingPump) clearImmediate(this.pendingPump);
    this.timer = null;
    for (const task of this.active.values()) task.controller.abort();
    await Promise.allSettled([...this.active.values()].map(task => task.promise));
  }
  async executePelican({ run, snapshot, key, signal, response, check, json, read, setStage }) {
    const store = this.providerStore;
    if (!response.result?.html && store.run(run.id).artifact_path) {
      const html = await store.readArtwork(store.run(run.id));
      if (html) { response.result ||= {}; response.result.html = html; }
    }
    let generation = JSON.parse(store.run(run.id).parts_json).generation;
    setStage('generate');
    if (!generation) {
      Object.assign(response, cleanManxue({ status: 'running', phase: 'generating', method: PELICAN_METHOD, prompt: snapshot.prompt }, [key]));
      store.db.transaction(() => {
        store.response(run.id, response);
        store.part(run.id, 'generation', { state: 'submitting' });
      })();
      const result = await this.generate({ snapshot, key, signal, config: this.config,
        deadline: run.started_at + snapshot.timeout_seconds * 1000, ensureCurrent: check, runId: run.id,
        maxResponseBytes: this.config.maxResponseBytes, taskKey: `degradation-pelican-${run.id}-generate`,
        onAttempts: attempts => {
          response.generation_attempts = cleanGenerationAttempts(attempts, [key]);
          store.response(run.id, response);
        } });
      check();
      Object.assign(response, cleanManxue({ ...response, result, phase: 'classifying' }, [key]));
      manxueHtmlBody(response.result?.html);
      store.db.transaction(() => {
        store.response(run.id, response);
        store.part(run.id, 'generation', { state: 'done' });
      })();
      generation = { state: 'done' };
    }
    if (generation.state === 'submitting') throw new Error('PROVIDER_SUBMISSION_UNKNOWN');
    if (generation.state !== 'done' || !response.result?.html || !response.prompt) throw new Error('PROVIDER_ARTIFACT_MISSING');
    setStage('submit');
    let part = JSON.parse(store.run(run.id).parts_json).pelican;
    if (part?.state === 'done') return;
    if (part?.state === 'submitting') throw new Error('PROVIDER_SUBMISSION_UNKNOWN');
    let data;
    if (!part?.remote_id) {
      setStage('submit');
      check();
      if (store.throttled(run.channel)) throw new Error('PROVIDER_THROTTLED');
      const body = manxueHtmlBody(response.result.html);
      store.part(run.id, 'pelican', { state: 'submitting', benchmark: 'html' });
      data = await json(snapshot.api_url, { method: 'POST', body, taskKey: `degradation-pelican-${run.id}-classify` });
      const id = remoteId(data.id);
      if (!id) throw new Error('PROVIDER_RESPONSE_INVALID');
      part = { state: 'submitted', benchmark: 'html', remote_id: id };
      store.part(run.id, 'pelican', part);
      setStage('poll');
      if (data.benchmark != null && data.benchmark !== 'html') throw new Error('PROVIDER_TASK_MISMATCH');
      if (data.status == null) data = null;
    }
    setStage('poll');
    while (true) {
      check();
      if (!data) data = await read(() => json(`${snapshot.api_url}/${part.remote_id}`, { method: 'GET' }));
      if (data.id !== part.remote_id || data.benchmark != null && data.benchmark !== 'html') throw new Error('PROVIDER_TASK_MISMATCH');
      if (data.status === 'succeeded') {
        if (data.benchmark !== 'html' || !['normal', 'degraded'].includes(data.assessment?.quality)) throw new Error('PROVIDER_NO_VERDICT');
        response.assessment = cleanManxue(data, [key]).assessment;
        response.status = 'succeeded'; response.phase = 'complete';
        await store.saveArtwork(run.id, response.result.html);
        response.result.html = null;
        store.db.transaction(() => {
          store.response(run.id, response);
          store.part(run.id, 'pelican', { ...part, state: 'done' });
        })();
        return;
      }
      if (['failed', 'error', 'cancelled', 'canceled'].includes(data.status)) {
        throw new ReviewError('PROVIDER_REMOTE_FAILED', { diagnostic: { provider_code: data.error?.code, provider_message: typeof data.error === 'string' ? data.error : data.error?.message } });
      }
      if (!['queued', 'pending', 'running'].includes(data.status)) throw new Error('PROVIDER_RESPONSE_INVALID');
      await delay(this.pollMs, undefined, { signal });
      data = null;
    }
  }
  async executeRemoteArtwork({ run, snapshot, key, signal, response, check, json, read, setStage, official }) {
    const store = this.providerStore;
    const channel = run.channel;
    const creative = channel === 'creative';
    const method = creative ? 'remote_creative' : PELICAN_REMOTE_METHOD;
    let part = JSON.parse(store.run(run.id).parts_json)[channel] || {};
    let data;
    response.method = method;
    response.generation_attempts = cleanGenerationAttempts(response.generation_attempts, [key]);
    const attempts = response.generation_attempts;
    if (part.remote_id && !attempts.length) attempts.push({ number: 1, kind: part.recovery_attempts ? 'recovery' : 'initial', state: 'running', started_at: run.started_at });
    while (true) {
      check();
      if (part.state === 'submitting') throw new Error('PROVIDER_SUBMISSION_UNKNOWN');
      if (!part.remote_id) {
        if (part.state === 'retry_wait') {
          setStage('poll');
          await this.sleep(Math.max(0, part.retry_at - Date.now()), undefined, { signal });
          check();
        }
        setStage('submit');
        if (official && !['low', 'medium', 'high'].includes(snapshot.reasoning_effort)) {
          throw new Error(creative ? 'PROVIDER_CREATIVE_EFFORT_UNSUPPORTED' : 'PROVIDER_PELICAN_EFFORT_UNSUPPORTED');
        }
        if (store.throttled(run.channel)) throw new Error('PROVIDER_THROTTLED');
        attempts.push({ number: attempts.length + 1, kind: part.recovery_attempts ? 'recovery' : 'initial', state: 'running', started_at: Date.now() });
        response.status = 'running'; response.phase = 'generating';
        part = { ...part, state: 'submitting' };
        store.db.transaction(() => { store.response(run.id, response); store.part(run.id, channel, part); })();
        const body = { benchmark: channel, base_url: snapshot.target_url, api_key: key, model: snapshot.model,
          reasoning_effort: snapshot.reasoning_effort, ...(snapshot.service_tier ? { service_tier: snapshot.service_tier } : {}) };
        data = await json(snapshot.api_url, { method: 'POST', body,
          taskKey: `degradation-${channel}-${run.id}-${channel}${part.recovery_attempts ? `-recovery-${part.recovery_attempts}` : ''}` });
        const id = remoteId(data.id);
        if (!id) throw new Error('PROVIDER_RESPONSE_INVALID');
        part = { ...part, state: 'submitted', remote_id: id };
        store.part(run.id, channel, part);
        if (data.status == null) data = null;
      }
      setStage('poll');
      if (!data) data = await read(() => json(`${snapshot.api_url}/${part.remote_id}`, { method: 'GET' }));
      if ((official || data.id != null) && data.id !== part.remote_id ||
          (official || data.benchmark != null) && data.benchmark !== channel) throw new Error('PROVIDER_TASK_MISMATCH');
      if (data.status === 'succeeded') {
        const cleaned = cleanManxue(data, [key]);
        if (creative && !cleaned.result?.html) throw new Error('PROVIDER_NO_VERDICT');
        if (official && snapshot.model !== 'gpt-6-astra' && cleaned.assessment && (creative || cleaned.assessment.quality !== 'unknown')) {
          cleaned.assessment.label = '参考';
        }
        if (cleaned.result?.html) {
          await store.saveArtwork(run.id, cleaned.result.html);
          cleaned.result.html = null;
        }
        if (attempts.length) Object.assign(attempts.at(-1), { state: 'completed', finished_at: Date.now() });
        Object.assign(response, cleaned, { method, generation_attempts: attempts });
        delete response.diagnostic;
        store.db.transaction(() => {
          store.response(run.id, response);
          store.part(run.id, channel, { ...part, state: 'done' });
        })();
        if (!validArtworkVerdict(cleaned)) throw new Error('PROVIDER_NO_VERDICT');
        return;
      }
      if (['failed', 'error', 'cancelled', 'canceled'].includes(data.status)) {
        const message = typeof data.error === 'string' ? data.error : data.error?.message;
        const timedOut = official && data.status === 'failed' && !data.result?.html && !data.assessment && message === '检测请求超时，请重新检测';
        const error = new ReviewError(timedOut ? 'PROVIDER_REMOTE_TIMEOUT' : 'PROVIDER_REMOTE_FAILED', {
          diagnostic: { provider_code: data.error?.code, provider_message: message }
        });
        Object.assign(response, cleanManxue(data, [key]), { method, generation_attempts: attempts });
        response.diagnostic = sanitizeReviewDiagnostic({ ...error.diagnostic, stage: 'poll' }, [key]);
        if (attempts.length) Object.assign(attempts.at(-1), { state: 'failed', finished_at: Date.now(), code: error.code, outcome_unknown: timedOut });
        // Retry only an identified, terminal timeout. Unknown POST outcomes and query errors never enter this path.
        if (creative && timedOut && this.config.recoveryRetries !== 0 && !part.recovery_attempts && Date.now() + 30000 < run.started_at + snapshot.timeout_seconds * 1000) {
          if (attempts.length) Object.assign(attempts.at(-1), { next_action: 'recovery', delay_ms: 30000 });
          part = { state: 'retry_wait', recovery_attempts: 1, failed_remote_id: part.remote_id, retry_at: Date.now() + 30000 };
          response.phase = 'generating';
          store.db.transaction(() => { store.response(run.id, response); store.part(run.id, channel, part); })();
          data = null;
          continue;
        }
        throw error;
      }
      if (!['queued', 'pending', 'running'].includes(data.status)) throw new Error('PROVIDER_RESPONSE_INVALID');
      await delay(this.pollMs, undefined, { signal });
      data = null;
    }
  }
  async execute(original, controller = new AbortController()) {
    const store = this.providerStore;
    if (!store.current(original)) { store.finish(original.id, 'error', '配置已变更或停用，任务已停止', 'PROVIDER_CONFIG_CHANGED'); return; }
    store.markRunning(original.id);
    const run = store.run(original.id);
    const snapshot = JSON.parse(run.snapshot_json);
    const remaining = snapshot.timeout_seconds * 1000 - (Date.now() - run.started_at);
    if (remaining <= 0) { store.finish(run.id, 'error', '检测超时；未重复提交', 'PROVIDER_TIMEOUT'); return; }
    const timeout = setTimeout(() => controller.abort(new Error('PROVIDER_TIMEOUT')), remaining);
    const signal = controller.signal;
    let stage = 'prepare';
    let key;
    const response = JSON.parse(run.response_json || '{}');
    const remoteArtwork = run.channel === 'creative' || run.channel === 'pelican' && snapshot.execution_method === PELICAN_REMOTE_METHOD;
    try {
      if (this.config.demoMode) {
        const sample = demoResponse(run.channel, snapshot);
        if (sample.result?.html) {
          await store.saveArtwork(run.id, sample.result.html);
          sample.result.html = null;
        }
        store.response(run.id, sample);
        store.finish(run.id, 'completed', '演示数据，未调用真实第三方');
        return;
      }
      if (remoteArtwork && JSON.parse(run.parts_json)[run.channel]?.state === 'done') {
        const hasVerdict = validArtworkVerdict(response);
        store.finish(run.id, hasVerdict ? 'completed' : 'error', hasVerdict ? '' : failure(new Error('PROVIDER_NO_VERDICT'), 'poll'), hasVerdict ? '' : 'PROVIDER_NO_VERDICT');
        return;
      }
      await this.resolve(new URL(snapshot.api_url), signal);
      await this.resolve(new URL(snapshot.target_url), signal);
      key = this.vault.decrypt(snapshot.key_context, snapshot.key_cipher);
      const check = () => {
        signal.throwIfAborted();
        if (!store.current(run)) throw new Error('PROVIDER_CONFIG_CHANGED');
      };
      const json = async (url, options) => {
        check();
        return this.request(url, { ...options, signal, secrets: [key], maxResponseBytes: 2 * 1024 * 1024 });
      };
      const read = async fn => {
        for (let retry = 0; ; retry++) {
          try { check(); return await fn(); } catch (error) {
            if (retry >= 3 || error.httpStatus && error.httpStatus < 500 || signal.aborted || !store.current(run)) throw error;
            await delay(this.pollMs * (retry + 1), undefined, { signal });
          }
        }
      };
      if (run.channel === 'pelican' && snapshot.execution_method === PELICAN_METHOD) {
        await this.executePelican({ run, snapshot, key, signal, response, check, json, read, setStage: value => { stage = value; } });
        check();
        store.finish(run.id, 'completed');
        this.#notifyPelicanFailure(run, response);
        return;
      }
      if (remoteArtwork) {
        const official = usesManxueHtmlApi({ protocol: 'manxue', api_url: snapshot.api_url });
        await this.executeRemoteArtwork({ run, snapshot, key, signal, response, check, json, read, setStage: value => { stage = value; }, official });
        check();
        store.finish(run.id, 'completed');
        this.#notifyPelicanFailure(run, response);
        return;
      }
      const modes = run.channel === 'testllm' ? ['iq', ...(snapshot.cache_test ? ['cache'] : []), ...(snapshot.thinking_test ? ['think'] : [])] : [run.channel];
      for (const mode of modes) {
        let part = JSON.parse(store.run(run.id).parts_json)[mode];
        if (part?.state === 'done' || part?.state === 'error') continue;
        if (part?.state === 'submitting') throw new Error('PROVIDER_SUBMISSION_UNKNOWN');
        let data;
        if (!part?.remote_id) {
          stage = 'submit';
          check();
          if (store.throttled(run.channel)) throw new Error('PROVIDER_THROTTLED');
          store.part(run.id, mode, { state: 'submitting' });
          const body = run.channel === 'testllm'
            ? { protocol: snapshot.protocol, base_url: snapshot.target_url, api_key: key, model: snapshot.model, mode }
            : { benchmark: mode, base_url: snapshot.target_url, api_key: key, model: snapshot.model, reasoning_effort: snapshot.reasoning_effort, ...(snapshot.service_tier ? { service_tier: snapshot.service_tier } : {}) };
          data = await json(run.channel === 'testllm' ? `${snapshot.api_url}/api/detect` : snapshot.api_url, { method: 'POST', body, taskKey: `degradation-${run.channel}-${run.id}-${mode}` });
          const id = remoteId(run.channel === 'testllm' ? data.job_id : data.id);
          if (!id) throw new Error('PROVIDER_RESPONSE_INVALID');
          part = { state: 'submitted', remote_id: id };
          store.part(run.id, mode, part);
          if (run.channel !== 'testllm' && data.status == null) data = null;
        }
        stage = 'poll';
        check();
        if (run.channel === 'testllm') {
          try {
            const reportUrl = `${snapshot.api_url}/api/reports/${part.remote_id}`;
            let report;
            // Reports are durable; after a restart try the saved job's report before reconnecting to events.
            try { report = await json(reportUrl, { method: 'GET' }); } catch (error) { if (error.httpStatus !== 404) throw error; }
            if (!report) {
              await read(() => this.events(`${snapshot.api_url}/api/jobs/${part.remote_id}/events`, { signal }));
              report = await read(() => json(reportUrl, { method: 'GET' }));
            }
            if (report.id != null && report.id !== part.remote_id || report.job_id != null && report.job_id !== part.remote_id) throw new Error('PROVIDER_TASK_MISMATCH');
            response[mode] = cleanReport(report, mode);
            store.response(run.id, response);
            store.part(run.id, mode, { ...part, state: 'done' });
          } catch (error) {
            if (signal.aborted || !store.current(run) || error.httpStatus === 429) throw error;
            response.errors ||= {};
            response.errors[mode] = failure(error, stage);
            store.response(run.id, response);
            store.part(run.id, mode, { ...part, state: 'error' });
          }
        } else {
          while (true) {
            if (!data) data = await read(() => json(`${snapshot.api_url}/${part.remote_id}`, { method: 'GET' }));
            if (data.id != null && data.id !== part.remote_id || data.benchmark != null && data.benchmark !== mode) throw new Error('PROVIDER_TASK_MISMATCH');
            if (data.status === 'succeeded') {
              const cleaned = cleanManxue(data, [key]);
              store.db.transaction(() => {
                store.response(run.id, cleaned);
                store.part(run.id, mode, { ...part, state: 'done' });
              })();
              break;
            }
            if (['failed', 'error', 'cancelled', 'canceled'].includes(data.status)) throw new ReviewError('PROVIDER_REMOTE_FAILED', {
              diagnostic: { provider_code: data.error?.code, provider_message: typeof data.error === 'string' ? data.error : data.error?.message }
            });
            if (!['queued', 'pending', 'running'].includes(data.status)) throw new Error('PROVIDER_RESPONSE_INVALID');
            await delay(this.pollMs, undefined, { signal });
            data = null;
          }
        }
      }
      check();
      const partial = run.channel === 'testllm' && Object.keys(response.errors || {}).length;
      store.finish(run.id, run.channel === 'testllm' && !response.iq ? 'error' : 'completed', partial ? '部分检测未取得结果，详见各项记录' : '');
    } catch (error) {
      if (this.closed) return;
      if (stage !== 'generate' && (error.httpStatus === 429 || error.httpStatus === 503)) store.throttle(providerFor(run.channel), error.retryAfterSeconds || 60);
      const changed = !store.current(run);
      const cause = changed ? new Error('PROVIDER_CONFIG_CHANGED') : signal.aborted ? signal.reason || error : error;
      if (run.channel !== 'testllm') {
        if (!response.status || run.channel === 'pelican') response.status = 'failed';
        response.diagnostic = sanitizeReviewDiagnostic({ ...cause.diagnostic, stage, http_status: cause.httpStatus }, [key]);
        if (remoteArtwork && response.generation_attempts?.at(-1)?.state === 'running') {
          Object.assign(response.generation_attempts.at(-1), { state: 'failed', finished_at: Date.now(), code: cause.code || 'PROVIDER_FAILED' });
        }
        if (response.result?.html) {
          try { await store.saveArtwork(run.id, response.result.html); response.result.html = null; } catch { /* Keep the inline source if durable storage is unavailable. */ }
        }
        store.response(run.id, response);
      }
      store.finish(run.id, 'error', failure(cause, changed ? 'poll' : stage, response.generation_attempts), typeof cause.code === 'string' ? cause.code : /^PROVIDER_[A-Z_]+$/.test(cause.message) ? cause.message : 'PROVIDER_FAILED');
    } finally {
      clearTimeout(timeout);
      if (!this.closed && ['creative', 'pelican'].includes(run.channel)) {
        try { await store.trimArtworkRetention(run.group_id, run.channel, run.platform); }
        catch (error) { console.error(JSON.stringify({ event: 'provider_artwork_retention_failed', channel: run.channel, code: error.code || 'UNKNOWN' })); }
      }
    }
  }
}

function validArtworkVerdict(response) {
  return ['normal', 'degraded', 'suspicious', 'unknown'].includes(response.assessment?.quality);
}

function demoResponse(channel, snapshot = { execution_method: PELICAN_METHOD, prompt: PELICAN_PROMPT }) {
  if (channel === 'candy') return { status: 'succeeded', candy: { status: 'passed', answer: '9', duration_ms: 42000, input_tokens: 4300, output_tokens: 1000 }, prompt: null };
  if (channel === 'pelican') return { status: 'succeeded', method: snapshot.execution_method || PELICAN_REMOTE_METHOD, assessment: { quality: 'normal', label: '正常', reason: '演示作品，非真实检测' }, result: { html: '<!doctype html><html><body><h1>演示作品</h1><p>未调用第三方检测</p></body></html>' }, prompt: snapshot.execution_method === PELICAN_METHOD ? snapshot.prompt : null };
  if (channel === 'creative') return { status: 'succeeded', assessment: { quality: 'normal', label: '正常', reason: '演示作品，非真实检测' }, result: { html: '<!doctype html><html><body><h1>自由创作演示</h1><p>未调用第三方检测</p></body></html>' } };
  return { iq: { level: 'excellent', duration: 18.2, timeout: false }, cache: { supported: true, total: 4, hit_rate: 87.5, request_hit_rate: 75, duration: 6 }, think: { has_thinking: true, has_signature: true, duration: 3.2 } };
}

module.exports = { ProviderDetection, demoResponse, failure };
