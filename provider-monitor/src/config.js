const fs = require('node:fs');
const path = require('path');
const { publicOrigins } = require('./public-origins');

function parseBoolean(value, fallback = false) {
  if (value == null || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).toLowerCase());
}

function parseInteger(value, fallback, min, max) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function parseList(value) {
  return String(value || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function normalizeUrl(value, fallback) {
  const raw = String(value || fallback || '').trim();
  if (!raw) return '';
  return raw.replace(/\/+$/, '');
}

function resolveProjectPath(value, fallback, projectRoot) {
  const raw = String(value || fallback || '').trim();
  if (!raw) return projectRoot;
  return path.isAbsolute(raw) ? path.normalize(raw) : path.resolve(projectRoot, raw);
}

function secretValue(env, valueName, fileName, projectRoot) {
  const direct = String(env[valueName] || '').trim();
  if (direct) return direct;
  const file = String(env[fileName] || '').trim();
  if (!file) return '';
  try {
    const filename = path.isAbsolute(file) ? file : path.resolve(projectRoot, file);
    return fs.readFileSync(filename, 'utf8').trim();
  } catch {
    return '';
  }
}

function loadConfig(env = process.env) {
  const projectRoot = path.resolve(__dirname, '..');
  const secret = String(env.PROVIDER_MONITOR_SECRET || '');
  if (secret.length < 32) {
    throw new Error('PROVIDER_MONITOR_SECRET is required and must contain at least 32 characters');
  }

  const sub2apiBaseUrl = normalizeUrl(env.SUB2API_BASE_URL, 'http://localhost:8080');
  const integrationToken = String(env.PROVIDER_MONITOR_INTEGRATION_TOKEN || '').trim();
  if (integrationToken && integrationToken.length < 32) {
    throw new Error('PROVIDER_MONITOR_INTEGRATION_TOKEN must contain at least 32 characters when configured');
  }
  const dataDir = resolveProjectPath(env.PROVIDER_MONITOR_DATA_DIR, 'data', projectRoot);
  const port = parseInteger(env.PORT, 9871, 1, 65535);
  const config = {
    env: env.NODE_ENV || 'development',
    port,
    bindHost: String(env.PROVIDER_MONITOR_BIND_HOST || '127.0.0.1').trim() || '127.0.0.1',
    projectRoot,
    dataDir,
    databasePath: env.PROVIDER_MONITOR_DATABASE
      ? resolveProjectPath(env.PROVIDER_MONITOR_DATABASE, '', projectRoot)
      : path.join(dataDir, 'provider-monitor.db'),
    secret,
    authMode: env.PROVIDER_MONITOR_AUTH_MODE || 'sub2api',
    sub2apiBaseUrl,
    sub2apiPublicUrl: normalizeUrl(env.SUB2API_PUBLIC_URL, sub2apiBaseUrl),
    sub2apiPublicOrigins: publicOrigins(normalizeUrl(env.SUB2API_PUBLIC_URL, sub2apiBaseUrl),
      env.SUB2API_PUBLIC_URLS, 'SUB2API_PUBLIC_URLS', (env.NODE_ENV || 'development') === 'production'),
    adminEmail: String(env.ADMIN_EMAIL || ''),
    adminPassword: String(env.ADMIN_PASSWORD || ''),
    sub2apiAdminToken: String(env.SUB2API_ADMIN_TOKEN || ''),
    sub2apiAdminApiKey: String(env.SUB2API_ADMIN_API_KEY || ''),
    localAdminUsername: String(env.PROVIDER_MONITOR_LOCAL_ADMIN_USER || 'admin'),
    localAdminPassword: String(env.PROVIDER_MONITOR_LOCAL_ADMIN_PASSWORD || ''),
    localAdminPasswordHash: String(env.PROVIDER_MONITOR_LOCAL_ADMIN_PASSWORD_HASH || ''),
    sessionTtlMinutes: parseInteger(env.PROVIDER_MONITOR_SESSION_TTL_MINUTES, 480, 15, 1440),
    providerMonitorPublicUrl: normalizeUrl(env.PROVIDER_MONITOR_PUBLIC_URL, ''),
    integrationToken,
    // This token is deliberately separate from the provider integration token.
    // The internal OAuth probe route remains disabled unless it is explicitly
    // provisioned through an environment variable or a Docker secret file.
    poolGuardProbeToken: secretValue(env, 'PROVIDER_MONITOR_POOL_GUARD_TOKEN', 'PROVIDER_MONITOR_POOL_GUARD_TOKEN_FILE', projectRoot),
    poolGuardProbeMaxConcurrency: parseInteger(env.PROVIDER_MONITOR_POOL_GUARD_MAX_CONCURRENCY, 2, 1, 20),
    poolGuardProbeCooldownMs: parseInteger(env.PROVIDER_MONITOR_POOL_GUARD_COOLDOWN_MS, 15000, 0, 3600000),
    poolGuardProbeTimeoutMs: parseInteger(env.PROVIDER_MONITOR_POOL_GUARD_TIMEOUT_MS, 120000, 5000, 300000),
    poolGuardProbeMaxResponseChars: parseInteger(env.PROVIDER_MONITOR_POOL_GUARD_MAX_RESPONSE_CHARS, 262144, 1024, 524288),
    poolGuardProbeClockSkewMs: parseInteger(env.PROVIDER_MONITOR_POOL_GUARD_CLOCK_SKEW_MS, 30000, 5000, 300000),
    rechargeLinkTtlMinutes: parseInteger(env.PROVIDER_MONITOR_RECHARGE_LINK_TTL_MINUTES, 60, 5, 1440),
    queryTimeoutMs: parseInteger(env.PROVIDER_MONITOR_QUERY_TIMEOUT_MS, 15000, 1000, 120000),
    // Group reads can require several paginated upstream requests. Keep their
    // budgets separate from ordinary balance and probe requests.
    groupProviderTimeoutMs: parseInteger(env.PROVIDER_MONITOR_GROUP_PROVIDER_TIMEOUT_MS, 30000, 1000, 600000),
    groupReportTimeoutMs: parseInteger(env.PROVIDER_MONITOR_GROUP_REPORT_TIMEOUT_MS, 180000, 5000, 1800000),
    groupLiveCacheMs: parseInteger(env.PROVIDER_MONITOR_GROUP_LIVE_CACHE_MS, 0, 0, 60000),
    groupKeyConcurrency: parseInteger(env.PROVIDER_MONITOR_GROUP_KEY_CONCURRENCY, 1, 1, 5),
    maxGroupIncrementalRecords: parseInteger(env.PROVIDER_MONITOR_GROUP_MAX_INCREMENTAL_RECORDS, 1000000, 1000, 10000000),
    maxKeyLogRecords: parseInteger(env.PROVIDER_MONITOR_NEW_API_MAX_KEY_LOG_RECORDS, 100000, 1000, 10000000),
    maxResponseBytes: parseInteger(env.PROVIDER_MONITOR_MAX_RESPONSE_BYTES, 2 * 1024 * 1024, 1024, 20 * 1024 * 1024),
    globalConcurrency: parseInteger(env.PROVIDER_MONITOR_CONCURRENCY, 5, 1, 20),
    perProviderConcurrency: parseInteger(env.PROVIDER_MONITOR_PROVIDER_CONCURRENCY, 2, 1, 5),
    keyHealthConcurrency: parseInteger(env.PROVIDER_MONITOR_KEY_HEALTH_CONCURRENCY, 3, 1, 10),
    defaultRefreshMinutes: parseInteger(env.PROVIDER_MONITOR_REFRESH_MINUTES, 15, 1, 1440),
    staleAfterMinutes: parseInteger(env.PROVIDER_MONITOR_STALE_MINUTES, 60, 5, 10080),
    rawSnapshotRetentionDays: parseInteger(env.PROVIDER_MONITOR_RAW_SNAPSHOT_RETENTION_DAYS, 30, 1, 3650),
    snapshotRetentionDays: parseInteger(env.PROVIDER_MONITOR_SNAPSHOT_RETENTION_DAYS, 180, 1, 3650),
    jobRetentionDays: parseInteger(env.PROVIDER_MONITOR_JOB_RETENTION_DAYS, 90, 1, 3650),
    auditRetentionDays: parseInteger(env.PROVIDER_MONITOR_AUDIT_RETENTION_DAYS, 365, 1, 3650),
    notificationRetentionDays: parseInteger(env.PROVIDER_MONITOR_NOTIFICATION_RETENTION_DAYS, 180, 1, 3650),
    assetChangeRetentionDays: parseInteger(env.PROVIDER_MONITOR_ASSET_CHANGE_RETENTION_DAYS, 180, 1, 3650),
    allowedHosts: parseList(env.PROVIDER_MONITOR_ALLOWED_HOSTS),
    allowPrivateNetworks: parseBoolean(env.PROVIDER_MONITOR_ALLOW_PRIVATE_NETWORKS, false),
    allowedOrigins: parseList(env.PROVIDER_MONITOR_ALLOWED_ORIGINS),
    metricsEnabled: parseBoolean(env.PROVIDER_MONITOR_METRICS_ENABLED, true),
    automationEnabled: parseBoolean(env.PROVIDER_MONITOR_AUTOMATION_ENABLED, false),
    logLevel: env.PROVIDER_MONITOR_LOG_LEVEL || 'info',
    timezone: env.PROVIDER_MONITOR_TIMEZONE || 'Asia/Shanghai',
    smtp: {
      host: env.PROVIDER_MONITOR_SMTP_HOST || '',
      port: parseInteger(env.PROVIDER_MONITOR_SMTP_PORT, 587, 1, 65535),
      secure: parseBoolean(env.PROVIDER_MONITOR_SMTP_SECURE, false),
      user: env.PROVIDER_MONITOR_SMTP_USER || '',
      password: env.PROVIDER_MONITOR_SMTP_PASSWORD || '',
      from: env.PROVIDER_MONITOR_SMTP_FROM || ''
    }
  };
  if (
    config.authMode === 'local' &&
    !config.localAdminPasswordHash &&
    !config.localAdminPassword
  ) {
    throw new Error(
      'Local authentication requires PROVIDER_MONITOR_LOCAL_ADMIN_PASSWORD_HASH or PROVIDER_MONITOR_LOCAL_ADMIN_PASSWORD'
    );
  }
  return config;
}

module.exports = {
  loadConfig,
  normalizeUrl,
  parseBoolean,
  parseInteger,
  parseList,
  resolveProjectPath,
  secretValue
};
