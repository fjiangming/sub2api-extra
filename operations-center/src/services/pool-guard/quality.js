'use strict';

const { randomUUID, createHash, createHmac } = require('node:crypto');
const { z } = require('zod');
const { fail } = require('../../pool-guard-store');
const { unavailable, fresh } = require('./policy');
const { routes, event } = require('./alerts');
const { groupSchema } = require('./settings');

function evidenceFresh(at, now, maxAgeMinutes) {
  if (maxAgeMinutes === 0) return Boolean(at && at <= now);
  return fresh(at, now, maxAgeMinutes * 60000);
}

function profile(global, policy) {
  const q = policy.probe;
  return createHash('sha256').update(JSON.stringify([policy.model, q.pelican ? global.prompt : null,
    q.fingerprint ? q.rounds : null])).digest('hex');
}

function quiet(q, now) {
  if (!q.quietStart || !q.quietEnd) return false;
  const t = new Date(now + 28800000).toISOString().slice(11, 16);
  return q.quietStart < q.quietEnd ? t >= q.quietStart && t < q.quietEnd : t >= q.quietStart || t < q.quietEnd;
}

const time = z.number().nonnegative().finite().nullable();
const response = z.object({
  id: z.string().uuid(), accountId: z.string(), version: z.string(), stamp: z.string().regex(/^[\da-f]{64}$/),
  library: z.string().max(160).nullable(),
  pelican: z.object({ verdict: z.enum(['normal', 'degraded']), firstMs: time, duration: time,
    inputTokens: time, outputTokens: time }).strict().optional(),
  fingerprint: z.object({ pass: z.boolean(), rounds: z.array(z.object({
    round: z.number().int().positive(), valid: z.boolean(), verdict: z.string().max(50),
    candidate: z.string().max(100).nullable()
  }).strict()).min(1).max(10) }).strict().optional()
}).strict();

class DetectorClient {
  constructor(options, { request = fetch, now = Date.now } = {}) {
    this.options = options;
    this.request = request;
    this.now = now;
  }

  configured() { return Boolean(this.options?.detectorUrl && this.options.detectorToken && this.options.site); }

  async requestJob(kind, id, account, groupId, global, policy, signal) {
    if (!this.configured()) fail('未接入降智检测的定向服务');
    const { detectorToken, detectorUrl, site } = this.options;
    const { pelican, fingerprint, rounds, timeoutSeconds } = policy.probe;
    const body = JSON.stringify({ kind, id, at: this.now(), site, groupId, accountId: account.id,
      accountType: account.type === 'oauth' ? 'oauth' : 'apikey',
      platform: account.platform || 'openai', model: policy.model, version: account.version,
      pelican, fingerprint, prompt: global.prompt, rounds, timeoutSeconds });
    const signature = createHmac('sha256', detectorToken).update(body).digest('hex');
    const result = await this.request(detectorUrl + '/api/integrations/account-quality', {
      method: 'POST', body, redirect: 'error', headers: { 'content-type': 'application/json', 'x-pool-guard-signature': signature },
      signal: AbortSignal.any([signal, AbortSignal.timeout(kind === 'inspect' ? 5000 : Math.min(2147480000, timeoutSeconds * 1000 + 3000))])
    });
    if (!result.ok) {
      let payload = null;
      try { payload = await result.json(); } catch { /* preserve a generic failure */ }
      const code = String(payload?.code || payload?.error?.code || '').trim();
      const message = String(payload?.message || payload?.error?.message || '').trim();
      const error = new Error(message || '定向质量检测未验证');
      if (/^[A-Z][A-Z0-9_.-]{2,80}$/.test(code)) error.code = code;
      throw error;
    }
    const data = response.parse(await result.json());
    if (data.id !== id || data.accountId !== account.id || data.version !== account.version ||
      kind === 'run' && (Boolean(data.pelican) !== pelican || Boolean(data.fingerprint) !== fingerprint ||
        fingerprint && (data.fingerprint.rounds.length !== rounds || !data.library))) throw new Error('unverified');
    return data;
  }
}

function score(history, setting, traffic, now) {
  const latest = history[0];
  if (!latest) return null;
  const result = latest.result;
  const base = { at: latest.at, valid: false, jobId: latest.id, verified: Boolean(result?.stamp), score: null,
    pelican: result?.pelican || null, fingerprint: result?.fingerprint || null, library: result?.library || null };
  if (!result) return { ...base, reason: '巡检中或等待核对' };
  if (!evidenceFresh(latest.at, now, setting.maxAgeMinutes)) return { ...base, reason: '质量证据过期' };
  if (result.failed) return { ...base, failed: true, reason: result.reason };
  if (setting.fingerprint && (!result.fingerprint?.pass ||
    !result.fingerprint.rounds.every(r => r.valid && r.verdict === 'candidate_match'))) {
    return { ...base, failed: true, reason: '指纹不符或有效样本不足' };
  }
  if (setting.pelican && result.pelican?.verdict !== 'normal') return { ...base, failed: true, reason: '鹈鹕未通过' };
  const samples = history.filter(row => row.result?.stamp === result.stamp && !row.result.failed &&
    evidenceFresh(row.at, now, setting.maxAgeMinutes)).slice(0, 5);
  if (setting.pelican && samples.length < setting.minPelican) {
    return { ...base, reason: `鹈鹕样本 ${samples.length}/${setting.minPelican}` };
  }
  let weighted = 0, total = 0;
  function add(value, weight) {
    if (Number.isFinite(value)) { weighted += Math.max(0, Math.min(100, value)) * weight; total += weight; }
  }
  if (traffic?.total >= 10) add(100 * (1 - traffic.failed / traffic.total), 40);
  if (setting.pelican) {
    add(100 * samples.filter(s => s.result.pelican?.verdict === 'normal').length / samples.length, 35);
    const gen = result.pelican;
    if (gen.firstMs != null) add(100 - (gen.firstMs - 500) / 35, 15);
    if (gen.outputTokens && gen.duration > 0) add(gen.outputTokens * 1000 / gen.duration / 1.2, 10);
  } else if (traffic?.p95 != null) add(100 - (traffic.p95 - 500) / 35, 15);
  if (!total) return { ...base, reason: '指纹已核对，缺少性能样本' };
  return { ...base, valid: true, score: Math.round(weighted / total), samples: samples.length,
    source: traffic?.total >= 10 ? '业务与巡检' : '定向巡检' };
}

function failedResult(result) {
  if (!result) return false;
  if (result.failed || result.pelican?.verdict === 'degraded') return true;
  const fingerprint = result.fingerprint;
  return Boolean(fingerprint && (!fingerprint.pass ||
    !fingerprint.rounds?.every(round => round.valid && round.verdict === 'candidate_match')));
}

function qualityView(jobs, groupId, global, policy, health, now, sharedIds = new Set()) {
  const tag = profile(global, policy);
  const byId = {};
  const shared = sharedIds instanceof Set ? sharedIds : new Set(sharedIds);
  if (!policy.probe.ids.length && !shared.size) return {};
  for (const row of jobs) if ((row.gid === groupId || shared.has(row.aid)) &&
    (row.profile === tag || shared.has(row.aid) && failedResult(row.result))) {
    (byId[row.aid] ??= []).push(row);
  }
  const result = {};
  if (!policy.probe.ids.length) {
    for (const aid of shared) {
      const value = byId[aid] && score(byId[aid], policy.probe, health.accounts[aid], now);
      const latest = byId[aid]?.[0];
      const explicitFailure = latest && failedResult(latest.result) &&
        evidenceFresh(latest.at, now, policy.probe.maxAgeMinutes);
      if (value && shared.has(aid) && explicitFailure && !value.failed) {
        result[aid] = { ...value, valid: false, failed: true, reason: value.reason || '其它分组巡检未通过' };
      } else if (value?.failed) result[aid] = value;
    }
    return result;
  }
  for (const aid of policy.probe.ids) {
    const value = score(byId[aid] || [], policy.probe, health.accounts[aid], now);
    const latest = byId[aid]?.[0];
    const explicitFailure = latest && failedResult(latest.result) &&
      evidenceFresh(latest.at, now, policy.probe.maxAgeMinutes);
    result[aid] = value && shared.has(aid) && explicitFailure && !value.failed
      ? { ...value, valid: false, failed: true, reason: value.reason || '其它分组巡检未通过' }
      : value;
  }
  return result;
}

class GuardQuality {
  constructor({ store, detector, isCurrent, now = Date.now, onFinish }) {
    Object.assign(this, { store, detector, isCurrent, now, onFinish });
  }

  next(site, cfg, frames, manual = null, actor = null) {
    if (!this.detector.configured() || !cfg.global.probe || cfg.global.frozen || !cfg.global.enabled) {
      if (manual) fail('请检查全站冻结、监控、巡检开关和定向服务授权');
      return;
    }
    if (this.pending) {
      if (manual) fail('巡检正在进行');
      return;
    }
    const jobs = this.store.jobs(site);
    const now = this.now(), eligible = [];
    for (const frame of frames) {
      const { policy: p, group, accounts } = frame;
      const q = p.probe;
      if (!p.enabled || !p.model || !q.ids.length || group.status !== 'active' ||
        (manual ? group.id !== manual : !q.enabled) || quiet(q, now)) continue;
      const sharedIds = new Set(accounts.filter(a => a.type === 'oauth' && a.shared && !a.hasChildren && a.groupIds?.length > 1)
        .map(a => a.id));
      const tag = profile(cfg.global, p);
      const last = jobs.find(job => job.gid === group.id && job.profile === tag && job.result?.reason !== '巡检已中止');
      if (last && now - last.at < (manual ? 30 : q.intervalMinutes * 60) * 1000) continue;
      const accountRecent = a => jobs.find(j => j.aid === a.id && j.result?.reason !== '巡检已中止' &&
        (j.gid === group.id && j.profile === tag || sharedIds.has(a.id) && j.profile === tag))?.at || 0;
      const choices = accounts.filter(a => q.ids.includes(a.id) && !p.lockedIds.includes(a.id) &&
        !a.shadow && !a.hasChildren && (!a.shared || a.type === 'oauth' && a.groupIds?.length > 1) && a.direct &&
        !unavailable(a, p.model, now) &&
        (manual || !sharedIds.has(a.id) || now - accountRecent(a) >= q.intervalMinutes * 60 * 1000));
      if (!choices.length) continue;
      choices.sort((a, b) => accountRecent(a) - accountRecent(b));
      eligible.push({ frame, account: choices[0], last: last?.at || 0 });
    }
    eligible.sort((a, b) => a.last - b.last);
    for (const { frame, account } of eligible) {
      const { policy: p, group } = frame;
      const job = { gid: group.id, aid: account.id, id: randomUUID(), at: now,
        cost: Number(p.probe.pelican) + (p.probe.fingerprint ? 3 * p.probe.rounds : 0), profile: profile(cfg.global, p) };
      try { this.store.startJob(site, cfg, job); }
      catch (error) { if (manual || error.code !== 'POOL_GUARD_CONFLICT') throw error; continue; }
      this.controller = new AbortController();
      this.currentJob = { gid: job.gid, aid: job.aid, profile: job.profile };
      this.pending = this.run(site, cfg, job, account, p, actor).catch(() => {}).finally(() => {
        this.pending = this.controller = this.currentJob = null;
        if (this.isCurrent(site)) this.onFinish?.();
      });
      return job.id;
    }
    if (manual) fail('当前无可巡检账号，请检查范围、冷却、暂停时段或人工锁定');
  }

  async run(site, cfg, job, account, policy, actor) {
    let result;
    try {
      result = await this.detector.requestJob('run', job.id, account, job.gid, cfg.global, policy, this.controller.signal);
      const latestCfg = this.store.config(site);
      const latestPolicy = latestCfg.groups[job.gid] || groupSchema.parse({});
      const stillValid = !latestCfg.global.frozen && latestCfg.global.enabled && latestCfg.global.probe &&
        latestPolicy.enabled && latestPolicy.probe.ids.includes(job.aid) &&
        profile(latestCfg.global, latestPolicy) === job.profile;
      if (!this.isCurrent(site) || !stillValid || this.controller.signal.aborted) {
        throw new Error('obsolete');
      }
    } catch (error) {
      const code = String(error?.code || '').trim();
      const revoked = code === 'OAUTH_TOKEN_REVOKED';
      const budget = code === 'QUALITY_DAILY_BUDGET_EXCEEDED';
      result = {
        failed: true,
        code: code || null,
        reason: this.controller.signal.aborted
          ? '巡检已中止'
          : revoked ? 'OAuth 401 · Token 已撤销'
            : budget ? '降智检测端单号日预算已达上限'
              : '定向授权、版本或检测结果未验证'
      };
    }
    this.store.atomic(() => {
      this.store.finishJob(site, job.id, result);
      this.store.append(site, { category: 'quality', level: '记录', actor, groupId: job.gid, accountId: job.aid,
        title: result.failed ? '巡检未完成' : '定向巡检已完成',
        message: `账号 #${job.aid} · 预留 ${job.cost} 次目标请求 · ${result.reason || [
          result.pelican && '鹈鹕 ' + (result.pelican.verdict === 'normal' ? '正常' : '异常'),
          result.fingerprint && '指纹 ' + (result.fingerprint.pass ? '候选相符' : '未通过')
        ].filter(Boolean).join('，')}` });
      if (result.code === 'OAUTH_TOKEN_REVOKED') {
        this.store.append(site, {
          ...event('revoked', 'P1', 'OAuth 401 · Token 已撤销',
            `账号 #${job.aid} 的主动质量检测收到上游 OAuth 401。\n检测任务 ${job.id} 已失败，请重新授权并复核该账号；本提醒不自动恢复调度。`,
            job.gid, job.aid),
          perRequest: true, requestId: job.id, channelIds: routes(cfg.global, null, 'revoked')
        });
      }
    });
  }

  diagnose(site, cfg, frames) {
    const now = this.now();
    const globalBlockers = [];
    if (!this.detector.configured()) globalBlockers.push('未配置降智检测定向服务（POOL_GUARD_DETECTOR_URL / TOKEN / SITE）');
    if (!cfg.global.enabled) globalBlockers.push('全站后台采集已暂停');
    if (cfg.global.frozen) globalBlockers.push('全站处于「变更冻结」状态，自动巡检不会运行（请到全站设置取消冻结）');
    if (!cfg.global.probe) globalBlockers.push('全站未开启「允许质量巡检」（请到全站设置勾选开启）');
    const jobs = this.store.jobs(site);
    const groups = {};
    for (const frame of frames) {
      const { policy: p, group, accounts } = frame;
      const q = p.probe;
      if (!q.enabled) { groups[group.id] = { state: 'off', reason: '未开启定时轮询' }; continue; }
      if (group.status !== 'active') { groups[group.id] = { state: 'blocked', reason: '分组在主站已停用' }; continue; }
      if (!p.enabled) { groups[group.id] = { state: 'blocked', reason: '分组监控已暂停（请在调度策略开启分组监控）' }; continue; }
      if (!p.model) { groups[group.id] = { state: 'blocked', reason: '未指定目标模型' }; continue; }
      if (!q.ids.length) { groups[group.id] = { state: 'blocked', reason: '未勾选巡检账号' }; continue; }
      if (quiet(q, now)) { groups[group.id] = { state: 'quiet', reason: `暂停时段中（${q.quietStart}-${q.quietEnd}）` }; continue; }
      const sharedIds = new Set(accounts.filter(a => a.type === 'oauth' && a.shared && !a.hasChildren && a.groupIds?.length > 1)
        .map(a => a.id));
      const tag = profile(cfg.global, p);
      const last = jobs.find(job => job.gid === group.id && job.profile === tag && job.result?.reason !== '巡检已中止');
      const intervalMs = q.intervalMinutes * 60 * 1000;
      if (last && now - last.at < intervalMs) {
        groups[group.id] = { state: 'cooldown', nextAt: last.at + intervalMs, reason: '轮询间隔冷却中' };
        continue;
      }
      const accountRecent = a => jobs.find(j => j.aid === a.id && j.result?.reason !== '巡检已中止' &&
        (j.gid === group.id && j.profile === tag || sharedIds.has(a.id) && j.profile === tag))?.at || 0;
      const reasons = new Map();
      const eligible = [];
      for (const id of q.ids) {
        const a = accounts.find(item => item.id === id);
        let skip = null;
        if (!a) skip = '不在当前分组';
        else if (p.lockedIds.includes(a.id)) skip = '人工锁定';
        else if (a.shadow || a.hasChildren || (a.shared && !(a.type === 'oauth' && a.groupIds?.length > 1)) || !a.direct) skip = '不可定向';
        else skip = unavailable(a, p.model, now);
        if (!skip && sharedIds.has(a.id) && now - accountRecent(a) < intervalMs) skip = '跨组刚巡检冷却中';
        if (skip) reasons.set(skip, (reasons.get(skip) || 0) + 1);
        else eligible.push(a);
      }
      if (!eligible.length) {
        const summary = [...reasons.entries()].map(([name, count]) => `${name} ${count} 个`).join('、');
        groups[group.id] = { state: 'no_eligible', reason: '已选账号当前均不可巡检：' + (summary || '无可用账号') };
        continue;
      }
      eligible.sort((a, b) => accountRecent(a) - accountRecent(b));
      groups[group.id] = { state: 'ready', nextAccountId: eligible[0].id, eligibleCount: eligible.length,
        reason: `就绪，下一目标 #${eligible[0].id}（共 ${eligible.length} 个可测）` };
    }
    return {
      globalBlockers,
      running: this.currentJob ? { gid: this.currentJob.gid, aid: this.currentJob.aid } : null,
      groups
    };
  }

  cancel() { this.controller?.abort(); }
}

module.exports = { DetectorClient, GuardQuality, profile, score, qualityView, quiet };
