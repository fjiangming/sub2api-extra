'use strict';

const crypto = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { z } = require('zod');
const { generatePelican } = require('./provider-pelican');
const { requestReviewEvents, requestReviewJson, reviewUrl, resolveReviewAddress } = require('./review-http');
const { manxueHtmlBody } = require('./visual-review');
const { runFingerprintWorker } = require('./fingerpoint-runner');
const { fingerprintComparison } = require('./model-results');
const { PoolGuardOAuthProbeClient } = require('./pool-guard-oauth-client');

const id = z.string().regex(/^[1-9]\d{0,18}$/);
const jobSchema = z.object({
  kind: z.enum(['inspect', 'run']), id: z.string().uuid(), at: z.number().int(),
  site: z.string().regex(/^[\w-]{1,64}$/), groupId: id, accountId: id, model: z.string().regex(/^[\w./:-]{1,100}$/),
  accountType: z.enum(['apikey', 'oauth']).default('apikey'),
  platform: z.string().trim().regex(/^[a-zA-Z0-9_.:-]{1,40}$/).default('openai'),
  version: z.string().datetime({ offset: true }), pelican: z.boolean(), fingerprint: z.boolean(),
  prompt: z.string().trim().min(5).max(4000), rounds: z.number().int().min(1).max(10),
  timeoutSeconds: z.number().int().min(15).max(86400)
}).strict().refine(v => v.pelican || v.fingerprint);
const mac = (secret, values) => crypto.createHmac('sha256', secret).update(JSON.stringify(values)).digest('hex');
const normalize = value => reviewUrl(value).href.replace(/\/+$/, '');
const assert = ok => { if (!ok) throw new Error('QUALITY_NOT_VERIFIED'); };

// A grant names the exact account, site, group, model and URL. The caller can
// never submit an arbitrary URL, credential, proxy or classifier.
const accountSql = `SELECT a.credentials->>'api_key' AS key, a.credentials->>'base_url' AS url,
    a.credentials->'model_mapping'->$3::text AS mapped, a.credentials->'model_mapping' AS mapping
  FROM public.accounts a JOIN public.account_groups ag ON ag.account_id=a.id
  JOIN public.groups g ON g.id=ag.group_id
  WHERE a.id=$1::bigint AND ag.group_id=$2::bigint AND a.updated_at=$4::timestamptz
    AND a.type='apikey' AND a.platform='openai' AND a.status='active' AND a.deleted_at IS NULL
    AND a.concurrency>0 AND a.proxy_id IS NULL AND a.proxy_fallback_origin_id IS NULL
    AND a.parent_account_id IS NULL AND g.deleted_at IS NULL AND g.status='active'
    AND (a.expires_at IS NULL OR a.expires_at>now()) AND (a.rate_limit_reset_at IS NULL OR a.rate_limit_reset_at<=now())
    AND (a.overload_until IS NULL OR a.overload_until<=now())
    AND (a.temp_unschedulable_until IS NULL OR a.temp_unschedulable_until<=now())
    AND NOT EXISTS (SELECT 1 FROM public.account_groups x WHERE x.account_id=a.id AND x.group_id<>ag.group_id)
    AND NOT EXISTS (SELECT 1 FROM public.accounts s WHERE s.parent_account_id=a.id AND s.deleted_at IS NULL)`;

const oauthAccountSql = `SELECT a.id::text AS id,
    to_char(a.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS version,
    a.platform, a.expires_at, a.credentials->'model_mapping' AS mapping
  FROM public.accounts a JOIN public.account_groups ag ON ag.account_id=a.id
  JOIN public.groups g ON g.id=ag.group_id
  WHERE a.id=$1::bigint AND ag.group_id=$2::bigint
    AND (a.updated_at=$3::timestamptz OR (a.updated_at>$3::timestamptz AND a.last_used_at IS NOT NULL AND a.last_used_at>=$3::timestamptz))
    AND a.platform=$4
    AND a.type='oauth' AND a.status='active' AND a.deleted_at IS NULL
    AND a.concurrency>0 AND a.parent_account_id IS NULL
    AND g.deleted_at IS NULL AND g.status='active'
    AND (a.expires_at IS NULL OR a.expires_at>now())
    AND (a.rate_limit_reset_at IS NULL OR a.rate_limit_reset_at<=now())
    AND (a.overload_until IS NULL OR a.overload_until<=now())
    AND (a.temp_unschedulable_until IS NULL OR a.temp_unschedulable_until<=now())
    AND NOT EXISTS (SELECT 1 FROM public.accounts s WHERE s.parent_account_id=a.id AND s.deleted_at IS NULL)`;

function modelMatches(mapping, model) {
  if (mapping == null) return true;
  if (typeof mapping !== 'object' || Array.isArray(mapping)) return false;
  const names = Object.keys(mapping);
  return !names.length || names.some(name => name === model || name.endsWith('*') && model.startsWith(name.slice(0, -1)));
}

class AccountQuality {
  constructor(runtime, { worker = runFingerprintWorker, generate = generatePelican, json = requestReviewJson,
    resolve = resolveReviewAddress, now = Date.now, sleep = delay, oauthProbe, fingerprintSdk } = {}) {
    Object.assign(this, { runtime, worker, generate, json, resolve, now, sleep, fingerprintSdk });
    this.options = runtime.config.accountQuality;
    this.oauthProbe = oauthProbe || new PoolGuardOAuthProbeClient(this.options?.providerMonitor || {}, { now });
    this.db = runtime.store.db;
    this.db.exec(`CREATE TABLE IF NOT EXISTS account_quality_spend(
      id TEXT PRIMARY KEY,account_id TEXT NOT NULL,at INTEGER NOT NULL,cost INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS quality_spend_account ON account_quality_spend(account_id,at)`);
    this.stop = new AbortController();
  }

  async oauthGrant(job) {
    if (!this.options.oauthAll || job.accountType !== 'oauth') return null;
    const pool = this.runtime.groupMetrics?.pool;
    assert(pool);
    const { rows } = await pool.query(oauthAccountSql, [job.accountId, job.groupId, job.version, job.platform]);
    const row = rows[0];
    assert(rows.length === 1 && row.id === job.accountId && row.platform === job.platform && modelMatches(row.mapping, job.model));
    return {
      accountId: job.accountId, groupId: job.groupId, model: job.model, type: 'oauth', platform: job.platform,
      expires: row.expires_at ? new Date(row.expires_at).toISOString() : '9999-12-31T23:59:59.999Z',
      dailyBudget: this.options.oauthDailyBudget, methods: ['pelican', 'fingerprint']
    };
  }

  async target(job) {
    const grant = this.options.rules.find(g => g.accountId === job.accountId) || await this.oauthGrant(job);
    assert(grant && grant.groupId === job.groupId && grant.model === job.model &&
      grant.type === job.accountType && (!grant.platform || grant.platform === job.platform) &&
      Date.parse(grant.expires) > this.now() + job.timeoutSeconds * 1000 &&
      (!job.pelican || grant.methods.includes('pelican')) && (!job.fingerprint || grant.methods.includes('fingerprint')));
    const fp = job.fingerprint ? this.runtime.fingerprintData.status() : null;
    const reviewer = job.pelican ? this.runtime.providerStore.configuration().providers.manxue : null;
    if (job.fingerprint) assert(fp?.active?.hash && fp.sdk_version);
    if (job.pelican) assert(reviewer?.enabled && reviewer.api_url && !this.runtime.providerStore.throttled('pelican'));
    const library = fp ? fp.sdk_version + ':' + fp.active.hash : null;
    if (job.accountType === 'oauth') {
      assert(this.oauthProbe.configured());
      const stamp = mac(this.options.token, ['oauth-target-v1', job.site, job.accountId, job.groupId,
        job.platform, job.model, job.version, library, reviewer?.api_url, job.pelican ? job.prompt : null,
        job.fingerprint ? job.rounds : null]);
      return {
        grant, oauth: true, platform: job.platform, version: job.version, library,
        stamp, reviewer: reviewer?.api_url
      };
    }
    const { rows } = await this.runtime.groupMetrics.pool.query(accountSql, [job.accountId, job.groupId, job.model, job.version]);
    const row = rows[0];
    assert(rows.length === 1 && row.key && !/[\s\r\n]/.test(row.key) && row.url && normalize(row.url) === normalize(grant.url));
    // Do not silently probe a different model when an account uses a translation or an ambiguous wildcard.
    assert(row.mapping == null || typeof row.mapping === 'object' && !Array.isArray(row.mapping) &&
      (!Object.keys(row.mapping).length || row.mapped === job.model));
    const base = normalize(row.url);
    const url = base.endsWith('/v1') ? base : base + '/v1';
    const stamp = mac(this.options.token, ['target-v1', job.site, job.accountId, job.groupId, job.model, url,
      row.key, library, reviewer?.api_url, job.pelican ? job.prompt : null, job.fingerprint ? job.rounds : null]);
    return { grant, url, key: row.key, library, stamp, reviewer: reviewer?.api_url };
  }

  reserve(job, grant) {
    this.db.transaction(() => {
      const at = this.now();
      const day = Math.floor((at + 28800000) / 86400000) * 86400000 - 28800000;
      this.db.prepare('DELETE FROM account_quality_spend WHERE at<?').run(day - 86400000);
      const used = this.db.prepare('SELECT sum(cost) AS n FROM account_quality_spend WHERE account_id=? AND at>=?')
        .get(job.accountId, day).n || 0;
      const cost = Number(job.pelican) + (job.fingerprint ? job.rounds * 3 : 0);
      if (grant.dailyBudget > 0 && used + cost > grant.dailyBudget) {
        const error = new Error('QUALITY_DAILY_BUDGET_EXCEEDED');
        error.code = 'QUALITY_DAILY_BUDGET_EXCEEDED';
        throw error;
      }
      this.db.prepare('INSERT INTO account_quality_spend VALUES(?,?,?,?)').run(job.id, job.accountId, at, cost);
    }).immediate();
  }

  async pelican(job, target, signal) {
    const api = normalize(target.reviewer);
    await this.resolve(reviewUrl(api), signal);
    if (target.oauth) {
      const stepTimeoutSeconds = job.timeoutSeconds > 120 ? Math.min(3600, job.timeoutSeconds) : null;
      const sampled = await this.oauthProbe.probe({
        requestId: crypto.randomUUID(), sessionId: job.id, accountId: job.accountId, groupId: job.groupId,
        platform: target.platform, model: job.model, version: target.version,
        prompt: job.prompt, purpose: 'pelican',
        ...(stepTimeoutSeconds ? { timeoutSeconds: stepTimeoutSeconds } : {})
      }, signal, { timeoutMs: Math.min(3600000, Math.max(120000, job.timeoutSeconds * 1000)) });
      assert(sampled.responseText && sampled.responseText.length <= 524288);
      const body = manxueHtmlBody(sampled.responseText);
      let data = await this.json(api, { signal, method: 'POST', body, taskKey: 'guard-' + job.id + '-classify' });
      const remote = data.id;
      assert(typeof remote === 'string' && /^[\w-]{1,128}$/.test(remote));
      for (let i = 0; i < 100; i++) {
        assert(data.id === remote && (!data.benchmark || data.benchmark === 'html'));
        if (data.status === 'succeeded') {
          const verdict = data.assessment?.quality;
          assert(data.benchmark === 'html' && ['normal', 'degraded'].includes(verdict));
          return { verdict, firstMs: sampled.firstTokenMs, duration: sampled.durationMs,
            inputTokens: null, outputTokens: null };
        }
        assert(!['failed', 'error', 'cancelled', 'canceled'].includes(data.status));
        await this.sleep(2500, null, { signal });
        data = await this.json(api + '/' + remote, { method: 'GET', signal });
      }
      throw new Error('QUALITY_TIMEOUT');
    }
    let submitted = false;
    const generated = await this.generate({
      snapshot: { target_url: target.url, model: job.model, timeout_seconds: job.timeoutSeconds,
        prompt: job.prompt, reasoning_effort: 'high' },
      key: target.key, signal, config: { recoveryRetries: 0 },
      maxResponseBytes: 2 * 1024 * 1024, runId: job.id, taskKey: 'guard-' + job.id
    }, (url, options, onEvent) => {
      assert(!submitted);
      submitted = true;
      return requestReviewEvents(url, { ...options, body: { ...options.body, max_output_tokens: 8192 } }, onEvent);
    });
    signal.throwIfAborted();
    assert(generated.html && !generated.html.includes(target.key));
    const body = manxueHtmlBody(generated.html);
    let data = await this.json(api, { signal, method: 'POST', body, taskKey: 'guard-' + job.id + '-classify' });
    const remote = data.id;
    assert(typeof remote === 'string' && /^[\w-]{1,128}$/.test(remote));
    for (let i = 0; i < 100; i++) {
      assert(data.id === remote && (!data.benchmark || data.benchmark === 'html'));
      if (data.status === 'succeeded') {
        const verdict = data.assessment?.quality;
        assert(data.benchmark === 'html' && ['normal', 'degraded'].includes(verdict));
        return { verdict, firstMs: generated.first_token_ms, duration: generated.duration_ms,
          inputTokens: generated.input_tokens, outputTokens: generated.output_tokens };
      }
      assert(!['failed', 'error', 'cancelled', 'canceled'].includes(data.status));
      await this.sleep(2500, null, { signal });
      data = await this.json(api + '/' + remote, { method: 'GET', signal });
    }
    throw new Error('QUALITY_TIMEOUT');
  }

  async fingerprint(job, target, signal) {
    if (target.oauth) return this.fingerprintOAuth(job, target, signal);
    const lease = await this.runtime.fingerprintData.acquire(signal);
    try {
      assert(target.library === lease.sdk_version + ':' + lease.hash);
      const rounds = [];
      await this.worker({ api: 'responses', model: job.model, effort: 'high', count: 3, parallel: 1, strict: true,
        rounds: job.rounds, requestLimit: job.rounds * 3, key: target.key, target_url: target.url,
        timeout_seconds: job.timeoutSeconds, directory: lease.directory }, signal, message => {
        if (message.type !== 'round') return;
        const { round, analysis } = message.result;
        const verdict = fingerprintComparison(analysis, job.model).verdictKey;
        const valid = analysis?.decision === 'scored' && analysis.used_outputs === 3;
        rounds.push({ round, valid, verdict: valid ? verdict : 'unscorable',
          candidate: /^[a-zA-Z0-9_.:/-]{1,100}$/.test(analysis?.prediction || '') ? analysis.prediction : null });
      });
      assert(rounds.length === job.rounds && rounds.every((row, i) => row.round === i + 1));
      return { rounds, pass: rounds.every(row => row.valid && row.verdict === 'candidate_match') };
    } finally { await lease.release(); }
  }

  async fingerprintOAuth(job, target, signal) {
    const lease = await this.runtime.fingerprintData.acquire(signal);
    try {
      assert(target.library === lease.sdk_version + ':' + lease.hash);
      const sdk = this.fingerprintSdk || await import('lmfpd-sdk');
      const detector = await sdk.loadDetector({ source: lease.directory });
      const rounds = [];
      for (let round = 1; round <= job.rounds; round += 1) {
        const challenges = sdk.generateChallenges(3);
        const outputs = [];
        for (const challenge of challenges) {
          const stepTimeoutSeconds = job.timeoutSeconds > 120 ? Math.min(3600, job.timeoutSeconds) : null;
          const sampled = await this.oauthProbe.probe({
            requestId: crypto.randomUUID(), sessionId: job.id, accountId: job.accountId, groupId: job.groupId,
            platform: target.platform, model: job.model, version: target.version,
            prompt: challenge.prompt, purpose: 'fingerprint',
            ...(stepTimeoutSeconds ? { timeoutSeconds: stepTimeoutSeconds } : {})
          }, signal, { timeoutMs: Math.min(3600000, Math.max(120000, job.timeoutSeconds * 1000)) });
          assert(sampled.responseText && sampled.responseText.length <= 524288);
          outputs.push({ text: sampled.responseText, expected_count: challenge.expected_count });
        }
        const analysis = detector.analyze(outputs, { strict: true });
        const verdict = fingerprintComparison(analysis, job.model).verdictKey;
        const valid = analysis?.decision === 'scored' && analysis.used_outputs === 3;
        rounds.push({
          round,
          valid,
          verdict: valid ? verdict : 'unscorable',
          candidate: /^[a-zA-Z0-9_.:/-]{1,100}$/.test(analysis?.prediction || '') ? analysis.prediction : null
        });
      }
      assert(rounds.length === job.rounds && rounds.every((row, index) => row.round === index + 1));
      return { rounds, pass: rounds.every(row => row.valid && row.verdict === 'candidate_match') };
    } finally { await lease.release(); }
  }

  async execute(job, signal) {
    const target = await this.target(job);
    signal.throwIfAborted();
    const result = { id: job.id, accountId: job.accountId, version: job.version, stamp: target.stamp, library: target.library };
    if (job.kind === 'inspect') return result;
    this.reserve(job, target.grant);
    if (!target.oauth) await this.resolve(reviewUrl(target.url), signal);
    if (job.pelican) result.pelican = await this.pelican(job, target, signal);
    if (job.fingerprint) result.fingerprint = await this.fingerprint(job, target, signal);
    signal.throwIfAborted();
    assert((await this.target(job)).stamp === target.stamp);
    return result;
  }

  async handle(req, res) {
    res.set('Cache-Control', 'no-store');
    const signature = String(req.get('x-pool-guard-signature') || '');
    if (!/^[0-9a-f]{64}$/.test(signature) ||
      !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(mac(this.options.token, req.body || {})))) {
      return res.status(401).json({ error: 'QUALITY_UNAUTHORIZED' });
    }
    const parsed = jobSchema.safeParse(req.body);
    if (!parsed.success || parsed.data.site !== this.options.site || Math.abs(parsed.data.at - this.now()) > 30000) {
      return res.status(400).json({ error: 'QUALITY_JOB_INVALID' });
    }
    const job = parsed.data;
    if (job.kind === 'run' && this.running) return res.status(409).json({ error: 'QUALITY_BUSY' });
    const close = new AbortController();
    res.once('close', () => close.abort());
    const signal = AbortSignal.any([this.stop.signal, close.signal, AbortSignal.timeout(job.timeoutSeconds * 1000)]);
    try {
      const task = this.execute(job, signal);
      if (job.kind === 'run') this.running = task;
      res.json(await task);
    } catch (error) {
      if (!res.headersSent && !res.destroyed) {
        // Keep only a small, non-sensitive error vocabulary.  In particular,
        // the operations center must be able to distinguish a revoked OAuth
        // token from an ordinary failed quality run without receiving a URL,
        // response body, or credential.
        const code = ['OAUTH_TOKEN_REVOKED', 'QUALITY_DAILY_BUDGET_EXCEEDED'].includes(error?.code)
          ? error.code : 'QUALITY_UNVERIFIED';
        const message = code === 'OAUTH_TOKEN_REVOKED'
          ? 'OAuth 账号收到上游 401，Token 可能已撤销'
          : code === 'QUALITY_DAILY_BUDGET_EXCEEDED'
            ? '降智检测端单号日预算已达上限'
            : '定向质量检测未验证';
        res.status(409).json({ error: 'QUALITY_UNVERIFIED', code, message });
      }
    } finally {
      if (job.kind === 'run') this.running = null;
    }
  }

  async close() {
    this.stop.abort();
    await this.running?.catch(() => {});
  }
}

module.exports = { AccountQuality, mac, jobSchema };
