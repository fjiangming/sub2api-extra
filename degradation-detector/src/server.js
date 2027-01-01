'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const { rateLimit } = require('express-rate-limit');
const { AuthService, isAdminUser } = require('./auth');
const { defaultPlatformTest, loadConfig, validateAdminConfiguration } = require('./config');
const { CredentialVault } = require('./credential-vault');
const { DetectionRunner, deterministicVerdict } = require('./detection-runner');
const { AppError, publicError } = require('./errors');
const { GroupMetrics, publicGroupCacheStats } = require('./group-metrics');
const { sanitizeReviewDiagnostic } = require('./review-http');
const { Scheduler } = require('./scheduler');
const { MaintenanceService } = require('./maintenance');
const { ModelStore } = require('./model-store');
const { ModelDetection } = require('./model-detection');
const { FingerpointData } = require('./fingerpoint-data');
const { defaultModelPlatform, modelGroupContext, publicModelPlatform } = require('./model-config');
const { installModelRoutes } = require('./model-routes');
const { ProviderStore } = require('./provider-store');
const { ProviderDetection } = require('./provider-detection');
const { installProviderRoutes } = require('./provider-routes');
const { AccountQuality } = require('./account-quality');
const { Store, publicRun, publicValidationResult } = require('./store');
const { Sub2ApiClient } = require('./sub2api-client');
const { publicVisualSettings, storeVisualTest } = require('./visual-config');
const { AlertStore } = require('./alert-store');
const { AlertService } = require('./alert-service');
const { NotificationService } = require('./notification-service');
const { ModelAccountResolver } = require('./model-account-resolver');

const PREVIEW_CSP = [
  'sandbox allow-scripts',
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' data: blob:",
  "font-src data:",
  "connect-src 'none'",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'self'"
].join('; ');

function escapeHtml(value) {
  return String(value || '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
}

function bearerToken(req) {
  const header = String(req.get('authorization') || '');
  return header.startsWith('Bearer ') ? header.slice(7).trim() : '';
}

function demoGroups() {
  return [
    { id: '8', name: 'GPT｜不降智｜官Key', platform: 'openai', status: 'active', rate_multiplier: 1 },
    { id: '2', name: 'Claude｜企业', platform: 'anthropic', status: 'active', rate_multiplier: 0.8 },
    { id: '40', name: 'Gemini｜专属定制', platform: 'gemini', status: 'active', rate_multiplier: 0.6 },
    { id: '34', name: '未支持平台', platform: 'other', status: 'active', rate_multiplier: 1 }
  ];
}

function platformGroups(groups, runtime) {
  const enabled = new Map(runtime.store.listEnabledMonitors(runtime.config.serviceOwnerId)
    .map((monitor) => [String(monitor.group_id), monitor]));
  return groups.filter((group) => {
    const monitor = enabled.get(String(group.id));
    return monitor && monitor.platform === group.platform;
  });
}

function groupPayload(group, summary, runtime, cacheSnapshot) {
  const monitor = summary.monitor;
  const test = runtime.store.getMonitorTest(monitor);
  return {
    id: group.id,
    name: group.name,
    platform: group.platform,
    platform_label: test?.label || group.platform,
    rate_multiplier: group.rate_multiplier ?? null,
    cache_stats: publicGroupCacheStats(cacheSnapshot, group.id),
    model: test?.model || null,
    reasoning_effort: test?.reasoning_effort || 'none',
    output_type: test?.output_type || null,
    next_run_at: monitor?.next_run_at == null ? null : monitor.next_run_at / 1000,
    history_total: summary.historyTotal,
    history_archived: summary.historyArchived,
    totals: summary.totals,
    assessment: summary.assessment,
    history: summary.history
  };
}

async function discoverGroups(req, runtime) {
  return runtime.config.demoMode
    ? demoGroups()
    : await runtime.sub2api.listAvailableGroups(req.auth.upstreamToken);
}

async function availableGroups(req, runtime) {
  return platformGroups(await discoverGroups(req, runtime), runtime);
}

async function requireGroup(req, runtime) {
  const groups = await availableGroups(req, runtime);
  const group = groups.find((item) => String(item.id) === String(req.params.groupId));
  if (!group) {
    throw new AppError('GROUP_NOT_AVAILABLE', '该分组不存在、无权访问或平台未启用检测', { status: 404 });
  }
  return group;
}

async function requireAdminGroup(req, runtime) {
  const group = (await discoverGroups(req, runtime))
    .find((item) => String(item.id) === String(req.params.groupId));
  if (!group) {
    throw new AppError('GROUP_NOT_AVAILABLE', '该分组不存在或当前管理员无权管理', { status: 404 });
  }
  return group;
}

function requireConfiguredMonitor(group, runtime) {
  const monitor = runtime.store.getEnabledMonitor(runtime.config.serviceOwnerId, group.id);
  if (!monitor) {
    throw new AppError(
      'DETECTION_KEY_NOT_CONFIGURED',
      `分组 ${group.name} 未启用检测或未配置服务专用 Key`,
      { status: 409 }
    );
  }
  if (!runtime.config.demoMode) runtime.vault.decrypt(group.id, monitor.key_cipher);
  return monitor;
}

async function canAccessRun(req, runtime, run) {
  if (!run || String(run.user_id) !== runtime.config.serviceOwnerId) return false;
  const groups = await availableGroups(req, runtime);
  return groups.some((group) => String(group.id) === String(run.group_id));
}

function setNoStore(res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Pragma', 'no-cache');
}

function frontendAssetVersion(files) {
  const hash = crypto.createHash('sha256');
  for (const file of files) {
    hash.update(path.basename(file));
    hash.update('\0');
    hash.update(fs.readFileSync(file));
  }
  return hash.digest('hex').slice(0, 12);
}

function versionFrontendAssets(html, version) {
  return html
    .replaceAll('href="/styles.css"', `href="/styles.css?v=${version}"`)
    .replaceAll('src="/app.js"', `src="/app.js?v=${version}"`)
    .replaceAll('src="/session.js"', `src="/session.js?v=${version}"`)
    .replaceAll('href="/admin/config.css"', `href="/admin/config.css?v=${version}"`)
    .replaceAll('src="/admin/config.js"', `src="/admin/config.js?v=${version}"`)
    .replace(/(href|src)="(\/(?:model-results\.(?:js|css)|model-result-renderer\.js|provider-results\.(?:js|css)|admin\/(?:model-config|provider-config|alert-config)\.(?:js|css)))"/g, `$1="$2?v=${version}"`);
}

function normalizePreviewAncestors(values) {
  const origins = [];
  for (const value of Array.isArray(values) ? values : []) {
    try {
      const url = new URL(String(value));
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) continue;
      if (url.origin === 'null' || origins.includes(url.origin)) continue;
      origins.push(url.origin);
      if (origins.length === 4) break;
    } catch {
      // Invalid origins are omitted so the response remains fail-closed at 'self'.
    }
  }
  return origins;
}

function previewSignature(signingKey, userId, token, encodedAncestors) {
  return crypto.createHmac('sha256', signingKey)
    .update(JSON.stringify([String(userId), token, encodedAncestors]))
    .digest('base64url');
}

function signedPreviewUrl(req, token, signingKey, previewPath) {
  let submitted = [];
  const header = String(req.get('x-preview-ancestors') || '');
  if (header && header.length <= 2048) {
    try {
      submitted = JSON.parse(header);
    } catch {
      submitted = [];
    }
  }
  const ancestors = normalizePreviewAncestors(submitted);
  const path = previewPath || `/api/previews/${token}`;
  if (!ancestors.length) return path;
  const encoded = Buffer.from(JSON.stringify(ancestors)).toString('base64url');
  const signature = previewSignature(signingKey, req.auth.user.id, token, encoded);
  return `${path}?ancestors=${encoded}&signature=${signature}`;
}

function authorizedPreviewAncestors(req, token, signingKey) {
  const encoded = String(req.query.ancestors || '');
  const signature = String(req.query.signature || '');
  if (!encoded && !signature) return [];
  const invalid = () => {
    throw new AppError('PREVIEW_NOT_FOUND', '预览不存在或已过期', { status: 404 });
  };
  if (!/^[a-zA-Z0-9_-]{4,2048}$/.test(encoded) || !/^[a-zA-Z0-9_-]{43}$/.test(signature)) invalid();
  const expected = previewSignature(signingKey, req.auth.user.id, token, encoded);
  const actualBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);
  if (actualBuffer.length !== expectedBuffer.length || !crypto.timingSafeEqual(actualBuffer, expectedBuffer)) invalid();
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    const ancestors = normalizePreviewAncestors(parsed);
    const canonical = Buffer.from(JSON.stringify(ancestors)).toString('base64url');
    if (!Array.isArray(parsed) || ancestors.length !== parsed.length || canonical !== encoded) invalid();
    return ancestors;
  } catch (error) {
    if (error instanceof AppError) throw error;
    return invalid();
  }
}

function previewContentSecurityPolicy(ancestors = []) {
  if (!ancestors.length) return PREVIEW_CSP;
  return PREVIEW_CSP.replace(
    "frame-ancestors 'self'",
    `frame-ancestors 'self' ${ancestors.join(' ')}`
  );
}

function previewHeaders(res, ancestors = []) {
  setNoStore(res);
  res.setHeader('Content-Security-Policy', previewContentSecurityPolicy(ancestors));
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
}

function artifactMime(value) {
  const mime = String(value || '').split(';')[0].trim().toLowerCase();
  return /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/.test(mime)
    ? mime
    : 'application/octet-stream';
}

function safeArtifactPath(config, filename) {
  if (!filename) return null;
  const root = path.resolve(config.artifactDir);
  const resolved = path.resolve(filename);
  return resolved.startsWith(`${root}${path.sep}`) ? resolved : null;
}

async function removeArtifactFiles(config, filenames) {
  const paths = [...new Set(filenames.map((filename) => safeArtifactPath(config, filename)).filter(Boolean))];
  await Promise.all(paths.map((filename) => fs.promises.rm(filename, { force: true }).catch((error) => {
    console.error(JSON.stringify({
      event: 'history_artifact_cleanup_failed',
      code: error.code || 'UNKNOWN'
    }));
  })));
}

function adminHistoryRun(row) {
  const payload = publicRun(row);
  let diagnostic = null;
  try {
    const visual = JSON.parse(row.validation_result_json || '{}').visual;
    diagnostic = sanitizeReviewDiagnostic({
      ...visual?.diagnostic,
      http_status: visual?.http_status ?? visual?.diagnostic?.http_status
    }) || null;
  } catch {}
  return {
    ...payload,
    review_diagnostic: diagnostic,
    trigger_type: row.trigger_type,
    automatic_status: row.status,
    automatic_reason: row.reason,
    reviewable: ['normal', 'degraded', 'unknown'].includes(row.status),
    review: payload.review ? {
      ...payload.review,
      reviewed_by: String(row.manual_updated_by || '')
    } : null,
    deletable: !['queued', 'running'].includes(row.status)
  };
}

function publicTest(test) {
  if (!test) return null;
  const { platform: _platform, ...payload } = test;
  return { ...payload, validation: {
    ...payload.validation,
    ...(payload.validation?.visual ? { visual: publicVisualSettings(payload.validation.visual) } : {})
  } };
}

function credentialUsable(runtime, monitor) {
  if (!monitor?.key_cipher || !monitor?.key_fingerprint) return false;
  if (runtime.config.demoMode) return true;
  try {
    runtime.vault.decrypt(monitor.group_id, monitor.key_cipher);
    return true;
  } catch {
    return false;
  }
}

async function adminConfigurationPayload(req, runtime) {
  const discovered = (await discoverGroups(req, runtime))
    .filter((group) => /^[a-z0-9][a-z0-9_-]{0,63}$/.test(group.platform))
    .filter((group) => /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,99}$/.test(String(group.id)));
  const storedPlatforms = new Map(runtime.store.listPlatformConfigs()
    .map((platform) => [platform.platform, platform]));
  const monitors = new Map(runtime.store.listMonitors(runtime.config.serviceOwnerId)
    .map((monitor) => [String(monitor.group_id), monitor]));
  const historyCounts = new Map(runtime.store.historyCounts(runtime.config.serviceOwnerId)
    .map((item) => [item.group_id, item.count]));
  const archiveCounts = new Map(runtime.store.archiveCounts(runtime.config.serviceOwnerId)
    .map((item) => [item.group_id, item.count]));
  const grouped = new Map();
  for (const group of discovered) {
    if (!grouped.has(group.platform)) grouped.set(group.platform, []);
    grouped.get(group.platform).push(group);
  }
  const platforms = [...grouped.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([id, groups]) => {
      const stored = storedPlatforms.get(id);
      const test = stored?.test || { ...defaultPlatformTest(id), platform: id };
      return {
        id,
        label: test.label || id,
        enabled: Boolean(stored?.enabled && stored?.test),
        test: publicTest(test),
        model_detection: publicModelPlatform(runtime.modelStore.platform(id) || defaultModelPlatform(id)),
        groups: groups
          .sort((left, right) => left.name.localeCompare(right.name, 'zh-CN'))
          .map((group) => {
            const monitor = monitors.get(String(group.id));
            const keyConfigured = credentialUsable(runtime, monitor);
            const groupTest = runtime.store.getMonitorTestOverride(monitor);
            return {
              id: String(group.id),
              name: group.name,
              status: group.status,
              rate_multiplier: group.rate_multiplier ?? null,
              enabled: Boolean(stored?.enabled && monitor?.enabled && keyConfigured),
              key_configured: keyConfigured,
              test: publicTest(groupTest),
              history_count: historyCounts.get(String(group.id)) || 0,
              history_archived: archiveCounts.get(String(group.id)) || 0,
              model_detection: (() => {
                const modelGroup = runtime.modelStore.group(group.id);
                let configured = false;
                if (modelGroup?.key_cipher) {
                  try { runtime.vault.decrypt(modelGroupContext(group.id), modelGroup.key_cipher); configured = true; } catch {}
                }
                return { enabled: Boolean(modelGroup?.enabled), key_configured: configured, models: modelGroup ? JSON.parse(modelGroup.models_json) : {} };
              })()
            };
          })
      };
    });
  const settings = runtime.store.getServiceSettings();
  return {
    schedule_time: settings.schedule_times[0],
    schedule_mode: settings.schedule_mode,
    schedule_times: settings.schedule_times,
    schedule_interval_minutes: settings.schedule_interval_minutes,
    schedule_timezone: settings.schedule_timezone,
    storage_policy: settings.storage_policy,
    maintenance_last_run_at: settings.maintenance_last_run_at == null ? null : settings.maintenance_last_run_at / 1000,
    maintenance_last_result: settings.maintenance_last_result,
    updated_at: settings.updated_at / 1000,
    model_schedule: runtime.modelStore.schedule(),
    fingerprint_data: runtime.fingerprintData.status(),
    platforms
  };
}

async function saveAdminConfiguration(req, runtime) {
  let submitted;
  try {
    submitted = validateAdminConfiguration(req.body);
  } catch (error) {
    throw new AppError('VALIDATION_ERROR', error.message, { status: 400 });
  }
  const discovered = await discoverGroups(req, runtime);
  const availablePlatforms = new Map();
  const availableGroups = new Map();
  for (const group of discovered) {
    if (!availablePlatforms.has(group.platform)) availablePlatforms.set(group.platform, []);
    availablePlatforms.get(group.platform).push(group);
    availableGroups.set(String(group.id), group);
  }

  const fingerprints = new Set();
  const configuredGroups = [];
  for (const platform of submitted.platforms) {
    if (!availablePlatforms.has(platform.id)) {
      throw new AppError('PLATFORM_NOT_AVAILABLE', `平台 ${platform.id} 不存在或当前管理员无权配置`, { status: 400 });
    }
    platform.test = storeVisualTest(platform.test, runtime.vault, `platform:${platform.id}`,
      runtime.store.getPlatformTest(platform.id, false));
    for (const selection of platform.groups) {
      const group = availableGroups.get(String(selection.id));
      if (!group || group.platform !== platform.id) {
        throw new AppError('GROUP_NOT_AVAILABLE', '分组不存在、无权配置或平台不匹配', { status: 400 });
      }
      const existing = runtime.store.getMonitor(runtime.config.serviceOwnerId, group.id);
      const groupTest = selection.test ? storeVisualTest(selection.test, runtime.vault,
        `group:${platform.id}:${group.id}`, runtime.store.getMonitorTestOverride(existing), platform.test) : null;
      const submittedKey = String(selection.key || '').trim();
      if (!selection.enabled) {
        if (submittedKey) {
          throw new AppError('VALIDATION_ERROR', '未启用的分组不能提交专用 Key', { status: 400 });
        }
        configuredGroups.push({
          id: String(group.id),
          name: group.name,
          platform: group.platform,
          keyCipher: null,
          keyFingerprint: null,
          test: groupTest,
          enabled: false
        });
        continue;
      }
      let keyCipher;
      let keyFingerprint;
      if (submittedKey) {
        keyCipher = runtime.vault.encrypt(group.id, submittedKey);
        keyFingerprint = runtime.vault.fingerprint(submittedKey);
      } else if (credentialUsable(runtime, existing)) {
        keyCipher = existing.key_cipher;
        keyFingerprint = existing.key_fingerprint;
      } else {
        throw new AppError(
          'DETECTION_KEY_REQUIRED',
          `分组 ${group.name} 必须填写完整的专用 Key`,
          { status: 400 }
        );
      }
      if (fingerprints.has(keyFingerprint)) {
        throw new AppError('DETECTION_KEY_DUPLICATED', '不同分组不能重复使用同一个专用 Key', { status: 400 });
      }
      fingerprints.add(keyFingerprint);
      configuredGroups.push({
        id: String(group.id),
        name: group.name,
        platform: group.platform,
        keyCipher,
        keyFingerprint,
        test: groupTest,
        enabled: true
      });
    }
  }

  const modelInput = runtime.modelDetection.prepareConfiguration(submitted, discovered);
  runtime.store.db.transaction(() => {
    runtime.store.saveAdminConfiguration({
      scheduleMode: submitted.schedule_mode,
      scheduleTimes: submitted.schedule_times,
      scheduleIntervalMinutes: submitted.schedule_interval_minutes,
      scheduleTimezone: runtime.config.scheduleTimezone,
      storagePolicy: submitted.storage_policy,
      updatedBy: String(req.auth.user.id),
      serviceOwnerId: runtime.config.serviceOwnerId,
      platforms: submitted.platforms,
      groups: configuredGroups
    });
    if (modelInput) runtime.modelStore.save(modelInput);
    if (submitted.fingerprint_data) runtime.fingerprintData.saveSettings(submitted.fingerprint_data);
  })();
  runtime.runner.configurationChanged?.();
  runtime.modelDetection.configurationChanged?.();
  return adminConfigurationPayload(req, runtime);
}

function seedDemo(config, store, vault) {
  if (!config.demoMode) return;
  const userId = config.serviceOwnerId;
  const seed = [
    ['8', 'GPT｜不降智｜官Key', 'openai', 'normal'],
    ['2', 'Claude｜企业', 'anthropic', 'normal'],
    ['40', 'Gemini｜专属定制', 'gemini', 'degraded']
  ];
  store.saveAdminConfiguration({
    scheduleMode: 'daily',
    scheduleTimes: ['09:00', '18:00'],
    scheduleIntervalMinutes: 60,
    scheduleTimezone: config.scheduleTimezone,
    updatedBy: 'demo-user',
    serviceOwnerId: userId,
    platforms: [...new Set(seed.map((item) => item[2]))].map((platform) => ({
      id: platform,
      enabled: true,
      test: { ...defaultPlatformTest(platform), platform },
      groups: []
    })),
    groups: seed.map(([groupId, groupName, platform]) => {
      const key = `demo-dedicated-key-${groupId}-1234567890`;
      return {
        id: groupId,
        name: groupName,
        platform,
        keyCipher: vault.encrypt(groupId, key),
        keyFingerprint: vault.fingerprint(key),
        enabled: true
      };
    })
  });
  for (const [groupId, groupName, platform, status] of seed) {
    const monitor = store.getMonitor(userId, groupId);
    const test = store.getMonitorTest(monitor);
    if (!test || store.listHistory(userId, groupId, 1).length > 0) continue;
    const run = store.createRun(monitor, test, 'demo');
    store.markRunRunning(run.id);
    const isHtml = test.output_type === 'html';
    const html = isHtml ? `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>
      html,body{height:100%;margin:0}body{display:grid;place-items:center;background:#bfe9f4}.scene{width:min(820px,94vw)}
      #pelican{animation:ride 1.2s ease-in-out infinite;transform-origin:center}.wheel{animation:spin 1s linear infinite;transform-box:fill-box;transform-origin:center}
      @keyframes ride{50%{transform:translateY(-8px) rotate(-1deg)}}@keyframes spin{to{transform:rotate(360deg)}}
    </style></head><body><svg class="scene" viewBox="0 0 800 440" role="img" aria-label="鹈鹕骑自行车动画">
      <rect width="800" height="440" fill="#dff7fb"/><path d="M0 350H800" stroke="#334155" stroke-width="16"/>
      <g id="bicycle" fill="none" stroke="#0f766e" stroke-width="12"><circle class="wheel" cx="270" cy="330" r="76"/><circle class="wheel" cx="560" cy="330" r="76"/><path d="M270 330l105-120 95 120H270l72-115h128l90 115M470 210l52-34M375 210l-30-28"/></g>
      <g id="pelican"><ellipse cx="410" cy="150" rx="105" ry="70" fill="#f8fafc" stroke="#334155" stroke-width="7"/><circle cx="500" cy="102" r="48" fill="#f8fafc" stroke="#334155" stroke-width="7"/><path d="M530 100l132 34-126 32z" fill="#fbbf24"/><circle cx="512" cy="88" r="6" fill="#172133"/><path d="M360 160q55 52 105 5" fill="#cbd5e1"/><path d="M382 205l-12 54M455 208l34 52" stroke="#334155" stroke-width="10"/></g>
    </svg></body></html>` : (status === 'normal' ? '1161' : '1160');
    const verdict = deterministicVerdict(test, { text: html, mime: isHtml ? 'text/html' : 'text/plain' });
    store.completeRun(run.id, {
      ...verdict,
      source: 'demo_fixture',
      outputText: html,
      artifactMime: isHtml ? 'text/html' : 'text/plain',
      previewToken: isHtml ? `demo-service-${groupId}-preview-token` : null
    }, store.nextScheduledAt());
  }
}

function createRuntime(config, overrides = {}) {
  const store = overrides.store || new Store(config);
  store.prepareServiceOwnership?.(config.serviceOwnerId);
  const vault = overrides.vault || new CredentialVault(config);
  const modelStore = overrides.modelStore || new ModelStore(store);
  const fingerprintData = overrides.fingerprintData || new FingerpointData({ config, store, modelStore, ...overrides.fingerprintDependencies });
  const alertStore = overrides.alertStore || new AlertStore(store);
  const notifications = overrides.notifications || new NotificationService({ db: store.db, config, vault, fetchImpl: overrides.fetchImpl });
  const alertService = overrides.alertService || new AlertService({ config, store, alertStore, notifications });
  const modelDetection = overrides.modelDetection || new ModelDetection({ config, store, modelStore, vault, fingerprintData, alertService, ...overrides.modelDependencies });
  const providerStore = overrides.providerStore || new ProviderStore(store);
  const providerDetection = overrides.providerDetection || new ProviderDetection({ config, providerStore, vault, alertService, ...overrides.providerDependencies });
  const sub2api = overrides.sub2api || new Sub2ApiClient(config, overrides.fetchImpl);
  const auth = overrides.auth || new AuthService(config, sub2api);
  const groupMetrics = overrides.groupMetrics || new GroupMetrics(config);
  const modelAccountResolver = overrides.modelAccountResolver || new ModelAccountResolver(config, { modelStore, pool: groupMetrics.pool });
  const runner = overrides.runner || new DetectionRunner({
    config,
    store,
    sub2api,
    vault,
    alertService
  });
  const maintenance = overrides.maintenance || new MaintenanceService({
    config, store, modelStore, providerStore, isIdle: () => scheduler.active?.size === 0 && scheduler.queue?.length === 0 && modelDetection.active.size === 0 && providerDetection.active.size === 0
  });
  const scheduler = overrides.scheduler || new Scheduler({ config, store, runner, maintenance, modelDetection, providerDetection });
  return { config, store, vault, sub2api, auth, groupMetrics, modelAccountResolver, runner, scheduler, maintenance, modelStore, modelDetection, fingerprintData, providerStore, providerDetection, notifications, alertStore, alertService };
}

function createApp(config, overrides = {}) {
  const runtime = overrides.runtime || createRuntime(config, overrides);
  // Sessions vary between tabs; preview signatures stay scoped to the authenticated user.
  const previewSigningKey = crypto.randomBytes(32);
  seedDemo(config, runtime.store, runtime.vault);
  const app = express();
  if (config.trustProxy) app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(helmet({
    frameguard: false,
    crossOriginEmbedderPolicy: false,
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        connectSrc: ["'self'"],
        frameSrc: ["'self'"],
        mediaSrc: ["'self'", 'blob:'],
        fontSrc: ["'self'", 'data:'],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ['*']
      }
    },
    referrerPolicy: { policy: 'no-referrer' }
  }));
  app.use(express.json({ limit: '512kb' }));

  const authLimiter = rateLimit({ windowMs: 60000, limit: 30, standardHeaders: true, legacyHeaders: false });
  const runLimiter = rateLimit({ windowMs: 60000, limit: 20, standardHeaders: true, legacyHeaders: false });
  const configLimiter = rateLimit({ windowMs: 60000, limit: 10, standardHeaders: true, legacyHeaders: false });
  const historyLimiter = rateLimit({ windowMs: 60000, limit: 20, standardHeaders: true, legacyHeaders: false });
  const requireAuth = runtime.auth.middleware();
  const requireAdmin = runtime.auth.adminMiddleware();
  const requireCsrf = runtime.auth.csrfMiddleware();
  if (config.accountQuality && !config.demoMode && runtime.groupMetrics?.pool) {
    const quality = runtime.accountQuality = overrides.accountQuality || new AccountQuality(runtime);
    app.post('/api/integrations/account-quality',
      rateLimit({ windowMs: 60000, limit: 60, standardHeaders: true, legacyHeaders: false }),
      (req, res) => quality.handle(req, res));
  }
  installModelRoutes(app, runtime, { requireAuth, requireAdmin, requireCsrf, runLimiter, historyLimiter, discoverGroups, setNoStore });
  installProviderRoutes(app, runtime, {
    requireAuth, requireAdmin, requireCsrf, runLimiter, configLimiter, historyLimiter, discoverGroups, setNoStore, previewHeaders,
    signedPreview: (req, token, previewPath) => signedPreviewUrl(req, token, previewSigningKey, previewPath),
    previewAncestors: (req, token) => authorizedPreviewAncestors(req, token, previewSigningKey)
  });

  app.get('/healthz', (_req, res) => res.json({ ok: true }));

  const publicRoot = path.join(config.projectRoot, 'public');
  const adminRoot = path.join(config.projectRoot, 'admin');
  const assetVersion = frontendAssetVersion([
    path.join(publicRoot, 'app.js'),
    path.join(publicRoot, 'session.js'),
    path.join(publicRoot, 'styles.css'),
    path.join(adminRoot, 'app.js'),
    path.join(adminRoot, 'styles.css'),
    ...['model-results.js', 'model-results.css', 'model-result-renderer.js'].map(file => path.join(publicRoot, file)),
    ...['model-config.js', 'model-config.css', 'provider-config.js', 'provider-config.css'].map(file => path.join(adminRoot, file)),
    ...['alert-config.js', 'alert-config.css'].map(file => path.join(adminRoot, file)),
    ...['provider-results.js', 'provider-results.css'].map(file => path.join(publicRoot, file))
  ]);
  const publicIndexHtml = versionFrontendAssets(
    fs.readFileSync(path.join(publicRoot, 'provider-results.html'), 'utf8'),
    assetVersion
  );
  const adminIndexHtml = versionFrontendAssets(
    fs.readFileSync(path.join(adminRoot, 'index.html'), 'utf8'),
    assetVersion
  );
  const modelIndexHtml = versionFrontendAssets(
    fs.readFileSync(path.join(publicRoot, 'model-results.html'), 'utf8'),
    assetVersion
  );
  const sendHtml = (html) => (_req, res) => {
    setNoStore(res);
    res.type('html').send(html);
  };
  const sendAdminFile = (filename) => (_req, res) => {
    setNoStore(res);
    res.sendFile(path.join(adminRoot, filename));
  };

  app.get(['/', '/index.html', '/results', '/results/'], sendHtml(publicIndexHtml));
  app.get(['/legacy-results', '/legacy-results/'], sendHtml(versionFrontendAssets(fs.readFileSync(path.join(publicRoot, 'index.html'), 'utf8'), assetVersion)));
  app.get(['/model-results', '/model-results/', '/model-results.html'], sendHtml(modelIndexHtml));

  const establishAdminEntrySession = async (req, res, next) => {
    const accessToken = String(req.query.token || req.query.access_token || '').trim();
    const demo = String(req.query.demo || '').trim();
    if (!accessToken && !demo) return next();
    setNoStore(res);
    try {
      if (accessToken) {
        if (accessToken.length > 16384) {
          throw new AppError('AUTH_REQUIRED', '缺少有效的 Sub2API 登录令牌', { status: 401 });
        }
        const user = await runtime.sub2api.verifyUser(accessToken);
        if (!isAdminUser(user)) {
          throw new AppError('ADMIN_REQUIRED', '只有 Sub2API 管理员可以访问检测管理页面', { status: 403 });
        }
        runtime.auth.createSession(req, res, user, accessToken, 'sso');
      } else {
        if (demo !== '1') {
          throw new AppError('ADMIN_REQUIRED', '只有 Sub2API 管理员可以访问检测管理页面', { status: 403 });
        }
        runtime.auth.demo(req, res, false);
      }
      const theme = ['dark', 'light'].includes(String(req.query.theme || ''))
        ? `?theme=${encodeURIComponent(String(req.query.theme))}`
        : '';
      return res.redirect(303, `/admin/config${theme}`);
    } catch (error) {
      return next(error);
    }
  };

  app.get(
    ['/admin/config', '/admin/config/'],
    authLimiter,
    establishAdminEntrySession,
    requireAuth,
    requireAdmin,
    sendHtml(adminIndexHtml)
  );
  app.get('/admin/config.js', requireAuth, requireAdmin, sendAdminFile('app.js'));
  app.get('/admin/config.css', requireAuth, requireAdmin, sendAdminFile('styles.css'));
  app.get('/admin/model-config.js', requireAuth, requireAdmin, sendAdminFile('model-config.js'));
  app.get('/admin/model-config.css', requireAuth, requireAdmin, sendAdminFile('model-config.css'));
  app.get('/admin/provider-config.js', requireAuth, requireAdmin, sendAdminFile('provider-config.js'));
  app.get('/admin/provider-config.css', requireAuth, requireAdmin, sendAdminFile('provider-config.css'));
  app.get('/admin/alert-config.js', requireAuth, requireAdmin, sendAdminFile('alert-config.js'));
  app.get('/admin/alert-config.css', requireAuth, requireAdmin, sendAdminFile('alert-config.css'));

  app.get('/api/previews/:token', requireAuth, async (req, res, next) => {
    try {
      const token = String(req.params.token || '');
      if (!/^[a-zA-Z0-9_-]{20,100}$/.test(token)) throw new AppError('PREVIEW_NOT_FOUND', '预览不存在', { status: 404 });
      const run = runtime.store.getRunByPreviewToken(token);
      if (!await canAccessRun(req, runtime, run)) {
        throw new AppError('PREVIEW_NOT_FOUND', '预览不存在或已过期', { status: 404 });
      }
      previewHeaders(res, authorizedPreviewAncestors(req, token, previewSigningKey));
      if (run.output_type === 'html' && run.output_text) {
        res.type('html').send(run.output_text);
        return;
      }
      const artifactPath = safeArtifactPath(config, run.artifact_path);
      if (!artifactPath || !fs.existsSync(artifactPath)) {
        throw new AppError('PREVIEW_NOT_FOUND', '预览文件不存在或已过期', { status: 404 });
      }
      const mime = artifactMime(run.artifact_mime);
      if (mime.startsWith('image/')) {
        const title = escapeHtml(run.artifact_name || '检测图片');
        res.type('html').send(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>*{box-sizing:border-box}html,body{width:100%;height:100%;margin:0;background:#f8fafc}body{display:grid;place-items:center;padding:12px}img{display:block;max-width:100%;max-height:100%;object-fit:contain}</style></head><body><img src="/api/artifacts/${encodeURIComponent(token)}" alt="${title}"></body></html>`);
        return;
      }
      if (mime === 'application/pdf') {
        res.setHeader('Content-Type', mime);
        const filename = encodeURIComponent(run.artifact_name || `result-${run.id}.pdf`);
        res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${filename}`);
        res.sendFile(artifactPath);
        return;
      }
      if (mime.startsWith('audio/') || mime.startsWith('video/')) {
        const title = escapeHtml(run.artifact_name || '检测媒体');
        const element = mime.startsWith('audio/') ? 'audio' : 'video';
        res.type('html').send(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>*{box-sizing:border-box}html,body{width:100%;height:100%;margin:0;background:#f8fafc}body{display:grid;place-items:center;padding:12px}${element}{display:block;max-width:100%;max-height:100%}</style></head><body><${element} src="/api/artifacts/${encodeURIComponent(token)}" controls></${element}></body></html>`);
        return;
      }
      if (mime.startsWith('text/') || mime === 'application/json') {
        const text = fs.readFileSync(artifactPath, 'utf8');
        res.type('html').send(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0;min-height:100%;background:#f8fafc;color:#172133}pre{white-space:pre-wrap;overflow-wrap:anywhere;margin:0;padding:20px;font:13px/1.6 ui-monospace,monospace}</style></head><body><pre>${escapeHtml(text)}</pre></body></html>`);
        return;
      }
      res.type('html').send(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>html,body{height:100%;margin:0}body{display:grid;place-items:center;font:14px system-ui;background:#f8fafc;color:#334155}a{color:#0f766e}</style></head><body><a href="/api/artifacts/${encodeURIComponent(token)}?download=1">下载 ${escapeHtml(run.artifact_name || '检测产物')}</a></body></html>`);
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/artifacts/:token', requireAuth, async (req, res, next) => {
    try {
      const token = String(req.params.token || '');
      if (!/^[a-zA-Z0-9_-]{20,100}$/.test(token)) {
        throw new AppError('ARTIFACT_NOT_FOUND', '检测产物不存在或已过期', { status: 404 });
      }
      const run = runtime.store.getRunByPreviewToken(token);
      if (!await canAccessRun(req, runtime, run)) {
        throw new AppError('ARTIFACT_NOT_FOUND', '检测产物不存在或已过期', { status: 404 });
      }
      const artifactPath = safeArtifactPath(config, run?.artifact_path);
      if (!run || !artifactPath || !fs.existsSync(artifactPath)) {
        throw new AppError('ARTIFACT_NOT_FOUND', '检测产物不存在或已过期', { status: 404 });
      }
      previewHeaders(res);
      res.setHeader('Content-Type', artifactMime(run.artifact_mime));
      const disposition = req.query.download === '1' ? 'attachment' : 'inline';
      const filename = encodeURIComponent(run.artifact_name || `result-${run.id}`);
      res.setHeader('Content-Disposition', `${disposition}; filename*=UTF-8''${filename}`);
      res.sendFile(artifactPath);
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/auth/sso', authLimiter, async (req, res, next) => {
    try {
      setNoStore(res);
      res.json(await runtime.auth.sso(req, res, bearerToken(req)));
    } catch (error) {
      next(error);
    }
  });
  app.post('/api/auth/demo', authLimiter, (req, res, next) => {
    try {
      setNoStore(res);
      res.json(runtime.auth.demo(req, res, req.body?.readOnly === true));
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/auth/me', requireAuth, async (req, res, next) => {
    try {
      await runtime.auth.refreshUser(req.auth);
      setNoStore(res);
      res.json(runtime.auth.publicSession(req.auth));
    } catch (error) {
      next(error);
    }
  });
  app.delete('/api/auth/session', requireAuth, requireCsrf, (req, res) => {
    runtime.auth.logout(req, res);
    res.status(204).end();
  });

  app.get('/api/admin/config', requireAuth, requireAdmin, async (req, res, next) => {
    try {
      setNoStore(res);
      res.json(await adminConfigurationPayload(req, runtime));
    } catch (error) {
      next(error);
    }
  });

  app.put(
    '/api/admin/config',
    requireAuth,
    requireAdmin,
    requireCsrf,
    configLimiter,
    async (req, res, next) => {
      try {
        setNoStore(res);
        res.json(await saveAdminConfiguration(req, runtime));
      } catch (error) {
        next(error);
      }
    }
  );

  const alertGroupDirectory = async (req) => {
    // Keep the reminder picker tied to the current main-site directory. Local
    // detector rows are retained for history, so they cannot be the source of
    // truth for whether a group was deleted or suspended upstream.
    const discovered = await discoverGroups(req, runtime);
    const liveGroups = new Map(
      discovered
        .filter((group) => String(group.status || 'active').toLowerCase() === 'active')
        .map((group) => [`${String(group.platform || 'other').toLowerCase()}:${String(group.id)}`, group])
    );
    const activeKeys = new Set([
      ...runtime.store.listEnabledMonitors(config.serviceOwnerId)
        .map((group) => `${String(group.platform || 'other').toLowerCase()}:${String(group.group_id)}`),
      ...runtime.modelStore.enabledGroups()
        .filter((group) => group.key_cipher)
        .map((group) => `${String(group.platform || 'other').toLowerCase()}:${String(group.group_id)}`)
    ]);
    const platforms = new Map();
    const ensurePlatform = (platformId) => {
      const id = String(platformId || 'other').toLowerCase();
      if (!platforms.has(id)) platforms.set(id, {
        id,
        label: runtime.store.getPlatformTest(id, false)?.label || id,
        groups: new Map()
      });
      return platforms.get(id);
    };
    for (const [key, group] of liveGroups) {
      if (!activeKeys.has(key)) continue;
      const platformId = String(group.platform || 'other').toLowerCase();
      ensurePlatform(platformId).groups.set(String(group.id), {
        id: String(group.id), name: group.name, platformId, platform: platformId
      });
    }
    const result = [...platforms.values()].map(platform => ({
      id: platform.id,
      label: platform.label,
      groups: [...platform.groups.values()].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
    })).sort((a, b) => a.label.localeCompare(b.label, 'zh-CN'));
    return { platforms: result, groups: result.flatMap(platform => platform.groups) };
  };

  app.get('/api/admin/alerts', requireAuth, requireAdmin, async (_req, res, next) => {
    try {
      setNoStore(res);
      const directory = await alertGroupDirectory(_req);
      res.json({ settings: runtime.alertStore.settings(), rules: runtime.alertStore.rules(), ...directory });
    } catch (error) { next(error); }
  });

  app.get('/api/admin/alerts/channels', requireAuth, requireAdmin, async (_req, res, next) => {
    try {
      setNoStore(res);
      res.json({ items: runtime.notifications.listChannels() });
    } catch (error) { next(error); }
  });

  app.post('/api/admin/alerts/channels', requireAuth, requireAdmin, requireCsrf, configLimiter, (req, res, next) => {
    try { setNoStore(res); res.status(201).json(runtime.notifications.save(req.body || {})); }
    catch (error) { next(error); }
  });

  app.put('/api/admin/alerts/channels/:id', requireAuth, requireAdmin, requireCsrf, configLimiter, (req, res, next) => {
    try { setNoStore(res); res.json(runtime.notifications.save(req.body || {}, req.params.id)); }
    catch (error) { next(error); }
  });

  app.delete('/api/admin/alerts/channels/:id', requireAuth, requireAdmin, requireCsrf, configLimiter, (req, res, next) => {
    try { setNoStore(res); runtime.notifications.delete(req.params.id); res.status(204).end(); }
    catch (error) { next(error); }
  });

  app.post('/api/admin/alerts/channels/:id/test', requireAuth, requireAdmin, requireCsrf, configLimiter, async (req, res, next) => {
    try { setNoStore(res); res.json(await runtime.notifications.test(req.params.id)); }
    catch (error) { next(error); }
  });

  app.get('/api/admin/alerts/events', requireAuth, requireAdmin, (req, res, next) => {
    try {
      setNoStore(res);
      res.json({ items: runtime.alertStore.events(req.query.limit) });
    } catch (error) { next(error); }
  });

  app.put('/api/admin/alerts', requireAuth, requireAdmin, requireCsrf, configLimiter, async (req, res, next) => {
    try {
      setNoStore(res);
      const body = req.body || {};
      const submittedRules = Array.isArray(body.rules) ? body.rules : null;
      const settingsInput = body.settings || body;
      runtime.notifications.validateIds(settingsInput.channelIds || settingsInput.channel_ids || []);
      for (const rule of submittedRules || []) runtime.notifications.validateIds(rule.channelIds || rule.channel_ids || []);
      const saved = submittedRules
        ? runtime.alertStore.saveAll(settingsInput, submittedRules, req.auth.user.id)
        : { settings: runtime.alertStore.saveSettings(settingsInput, req.auth.user.id), rules: runtime.alertStore.rules() };
      const settings = saved.settings;
      const rules = saved.rules;
      const directory = await alertGroupDirectory(req);
      res.json({ settings, rules: rules.length ? rules : runtime.alertStore.rules(), ...directory });
    } catch (error) {
      next(error instanceof AppError ? error : new AppError('ALERT_CONFIG_INVALID', error.message || '提醒配置无效', { status: 400 }));
    }
  });

  app.get('/api/results', requireAuth, async (req, res, next) => {
    try {
      setNoStore(res);
      await runtime.auth.refreshUser(req.auth);
      const discovered = await discoverGroups(req, runtime);
      const groups = platformGroups(discovered, runtime);
      const cacheSnapshot = groups.length ? await runtime.groupMetrics.getRates(
        runtime.store.listEnabledMonitors(config.serviceOwnerId).map((monitor) => monitor.group_id)
      ) : null;
      const payload = groups.map((group) => groupPayload(
        group,
        runtime.store.groupSummary(config.serviceOwnerId, group.id, config.listHistoryLimit),
        runtime,
        cacheSnapshot
      ));
      const nextRunTimes = payload.map((group) => group.next_run_at).filter(Number.isFinite);
      const nextRunAt = nextRunTimes.length > 0 ? Math.min(...nextRunTimes) : null;
      const platformIds = [...new Set(payload.map((group) => group.platform))];
      const settings = runtime.store.getServiceSettings();
      res.json({
        groups: payload,
        detection_tabs: { iq: groups.length > 0, model: runtime.modelStore.visibleGroups(discovered).length > 0 },
        platforms: platformIds.map((platform) => ({
          id: platform,
          label: runtime.store.getPlatformTest(platform)?.label || platform
        })),
        schedule_time: settings.schedule_times[0],
        schedule_mode: settings.schedule_mode,
        schedule_times: settings.schedule_times,
        schedule_interval_minutes: settings.schedule_interval_minutes,
        schedule_timezone: settings.schedule_timezone,
        next_run_at: nextRunAt,
        server_time: Date.now() / 1000
      });
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/results/:id', requireAuth, async (req, res, next) => {
    try {
      setNoStore(res);
      const run = runtime.store.getRun(req.params.id);
      if (!await canAccessRun(req, runtime, run)) {
        throw new AppError('RESULT_NOT_FOUND', '检测记录不存在', { status: 404 });
      }
      res.json({
        ...publicRun(run),
        prompt: typeof run.prompt === 'string' ? run.prompt : null,
        validation: publicValidationResult(run, true),
        html: run.output_type === 'html' ? run.output_text : null,
        text: run.output_type === 'text' ? run.output_text : null,
        artifact: run.preview_token && run.artifact_path ? {
          name: run.artifact_name,
          mime_type: run.artifact_mime,
          content_url: `/api/artifacts/${run.preview_token}`,
          download_url: `/api/artifacts/${run.preview_token}?download=1`
        } : null,
        preview_url: run.preview_token ? signedPreviewUrl(req, run.preview_token, previewSigningKey) : null
      });
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/admin/groups/:groupId/runs', requireAuth, requireAdmin, async (req, res, next) => {
    try {
      setNoStore(res);
      const group = await requireAdminGroup(req, runtime);
      const rawBeforeId = String(req.query.before_id || '').trim();
      const beforeId = rawBeforeId ? Number(rawBeforeId) : null;
      if (rawBeforeId && (!/^[1-9][0-9]{0,15}$/.test(rawBeforeId) || !Number.isSafeInteger(beforeId))) {
        throw new AppError('VALIDATION_ERROR', '历史记录游标无效', { status: 400 });
      }
      const limit = Math.floor(Math.max(1, Math.min(100, Number(req.query.limit) || 50)));
      const rows = runtime.store.listHistoryPage(
        config.serviceOwnerId,
        group.id,
        limit + 1,
        beforeId
      );
      const page = rows.slice(0, limit);
      const stats = runtime.store.historyStats(config.serviceOwnerId, group.id);
      res.json({
        group: { id: String(group.id), name: group.name, platform: group.platform },
        runs: page.map(adminHistoryRun),
        total: stats.total,
        deletable_count: stats.deletable,
        archived_count: runtime.store.archivedCount(config.serviceOwnerId, group.id),
        next_cursor: rows.length > limit ? page.at(-1)?.id || null : null
      });
    } catch (error) {
      next(error);
    }
  });

  app.patch(
    '/api/admin/groups/:groupId/runs/:runId/review',
    requireAuth,
    requireAdmin,
    requireCsrf,
    historyLimiter,
    async (req, res, next) => {
      try {
        setNoStore(res);
        const group = await requireAdminGroup(req, runtime);
        const rawRunId = String(req.params.runId || '').trim();
        const runId = Number(rawRunId);
        if (!/^[1-9][0-9]{0,15}$/.test(rawRunId) || !Number.isSafeInteger(runId)) {
          throw new AppError('VALIDATION_ERROR', '检测记录编号无效', { status: 400 });
        }

        const body = req.body;
        if (!body || typeof body !== 'object' || Array.isArray(body) ||
            Object.keys(body).some((key) => !['status', 'reason'].includes(key))) {
          throw new AppError('VALIDATION_ERROR', '人工复核参数无效', { status: 400 });
        }
        const clearing = body.status === null;
        const status = clearing ? null : String(body.status || '');
        const reason = String(body.reason || '').trim();
        if (!clearing && !['normal', 'degraded', 'unknown'].includes(status)) {
          throw new AppError('VALIDATION_ERROR', '人工状态只能设为正常、疑似降智或无法判定', { status: 400 });
        }
        if (!clearing && (reason.length < 2 || reason.length > 500)) {
          throw new AppError('VALIDATION_ERROR', '人工复核理由需要填写 2 至 500 个字符', { status: 400 });
        }
        if (clearing && reason) {
          throw new AppError('VALIDATION_ERROR', '撤销人工复核时不能提交复核理由', { status: 400 });
        }

        const result = runtime.store.reviewRun(
          config.serviceOwnerId,
          group.id,
          runId,
          { status, reason },
          req.auth.user.id
        );
        if (result.outcome === 'not_found') {
          throw new AppError('RESULT_NOT_FOUND', '检测记录不存在或不属于该分组', { status: 404 });
        }
        if (result.outcome === 'not_reviewable') {
          throw new AppError('RESULT_NOT_REVIEWABLE', '只有已完成且产生判定的记录可以人工复核', { status: 409 });
        }
        res.json({ run: adminHistoryRun(result.run) });
      } catch (error) {
        next(error);
      }
    }
  );

  app.delete(
    '/api/admin/groups/:groupId/runs',
    requireAuth,
    requireAdmin,
    requireCsrf,
    historyLimiter,
    async (req, res, next) => {
      try {
        setNoStore(res);
        const group = await requireAdminGroup(req, runtime);
        const clearAll = req.body?.all === true;
        const submittedIds = req.body?.run_ids;
        const hasSubmittedIds = submittedIds !== undefined;
        const validIds = Array.isArray(submittedIds) && submittedIds.length >= 1 && submittedIds.length <= 100 &&
          submittedIds.every((id) => Number.isSafeInteger(id) && id > 0);
        if ((clearAll && hasSubmittedIds) || (!clearAll && !validIds)) {
          throw new AppError(
            'VALIDATION_ERROR',
            '必须选择 1 至 100 条历史记录，或明确清空该分组全部历史',
            { status: 400 }
          );
        }
        const result = runtime.store.deleteHistory(
          config.serviceOwnerId,
          group.id,
          clearAll ? null : submittedIds
        );
        if (result.missingIds.length) {
          throw new AppError('HISTORY_NOT_FOUND', '部分历史记录不存在或不属于该分组', { status: 404 });
        }
        if (result.activeIds.length) {
          throw new AppError('HISTORY_ACTIVE', '正在排队或检测中的记录不能删除', { status: 409 });
        }
        await removeArtifactFiles(config, result.artifactPaths);
        const stats = runtime.store.historyStats(config.serviceOwnerId, group.id);
        res.json({
          deleted: result.deleted,
          total: stats.total,
          deletable_count: stats.deletable,
          archived_count: runtime.store.archivedCount(config.serviceOwnerId, group.id)
        });
      } catch (error) {
        next(error);
      }
    }
  );

  app.post('/api/admin/groups/:groupId/runs', requireAuth, requireAdmin, requireCsrf, runLimiter, async (req, res, next) => {
    try {
      const group = await requireGroup(req, runtime);
      const monitor = requireConfiguredMonitor(group, runtime);
      res.status(202).json(runtime.scheduler.enqueue(monitor, 'manual'));
    } catch (error) {
      next(error);
    }
  });

  const nodeModules = path.join(config.projectRoot, 'node_modules');
  app.use('/vendor/lucide', express.static(path.join(nodeModules, 'lucide', 'dist', 'umd'), {
    immutable: true,
    maxAge: '7d'
  }));
  app.use(express.static(publicRoot, {
    etag: true,
    maxAge: config.env === 'production' ? '1h' : 0,
    index: false
  }));

  app.use((_req, _res, next) => next(new AppError('NOT_FOUND', '接口不存在', { status: 404 })));
  app.use((error, req, res, _next) => {
    const response = publicError(error);
    if (response.status >= 500) {
      console.error(JSON.stringify({
        event: 'request_failed',
        method: req.method,
        path: req.path,
        code: error.code || 'INTERNAL_ERROR',
        message: error.message
      }));
    }
    if (!res.headersSent) res.status(response.status).json(response.body);
  });

  if (overrides.startScheduler !== false) runtime.scheduler.start();
  return { app, runtime };
}

async function main() {
  const config = loadConfig();
  const { app, runtime } = createApp(config);
  const server = app.listen(config.port, config.bindHost, () => {
    console.log(JSON.stringify({
      event: 'server_started',
      host: config.bindHost,
      port: config.port,
      platforms: runtime.store.listPlatformConfigs(true).map((platform) => platform.platform)
    }));
  });
  server.requestTimeout = Math.max(300000, Number(config.requestTimeoutMs || 1800000));
  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    server.close();
    await runtime.scheduler.close();
    await runtime.accountQuality?.close();
    await runtime.sub2api.close?.();
    await runtime.groupMetrics.close();
    await runtime.modelAccountResolver?.close();
    runtime.auth.close();
    runtime.store.close();
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = {
  PREVIEW_CSP,
  adminConfigurationPayload,
  artifactMime,
  availableGroups,
  createApp,
  createRuntime,
  demoGroups,
  discoverGroups,
  escapeHtml,
  groupPayload,
  platformGroups,
  requireGroup,
  safeArtifactPath,
  saveAdminConfiguration,
  seedDemo
};
