const path = require('path');
const crypto = require('crypto');
const express = require('express');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const cron = require('node-cron');
const { z } = require('zod');
const { loadConfig } = require('./config');
const { createDatabase, nowIso, parseJson, stringifyJson } = require('./db');
const { AppError, errorResponse } = require('./errors');
const { resolvePagination } = require('./pagination');
const { maskKey, redact, redactText } = require('./security/redaction');
const { HttpClient } = require('./http/client');
const { createAdapter, listAdapterTypes } = require('./adapters/registry');
const {
  ProviderRepository,
  mergeProviderCredentials
} = require('./repositories/provider-repository');
const { QueryService } = require('./services/query-service');
const { JobQueue } = require('./services/job-queue');
const { NotificationService } = require('./services/notification-service');
const { AlertService } = require('./services/alert-service');
const { AutomationService } = require('./services/automation-service');
const { SyncService } = require('./services/sync-service');
const { BalanceMonitorService } = require('./services/balance-monitor-service');
const { AnalysisService } = require('./services/analysis-service');
const { KeyHealthService } = require('./services/key-health-service');
const { CatalogService } = require('./services/catalog-service');
const { CheckInService } = require('./services/checkin-service');
const { Sub2ApiAdminClient } = require('./services/sub2api-admin-client');
const { MappingService } = require('./services/mapping-service');
const { CredentialService } = require('./services/credential-service');
const { TransferService } = require('./services/transfer-service');
const { DetectionService } = require('./services/detection-service');
const { BackupService } = require('./services/backup-service');
const { RetentionService } = require('./services/retention-service');
const { SimulationService } = require('./services/simulation-service');
const { AccountMonitorService } = require('./services/account-monitor-service');
const { LatencySamplesService } = require('./services/latency-samples-service');
const { KeyProbeService } = require('./services/key-probe-service');
const { KeyTtftAlertService } = require('./services/key-ttft-alert-service');
const { GrossProfitService } = require('./services/gross-profit-service');
const { DailyCostService } = require('./services/daily-cost-service');
const { GroupDailyCostService } = require('./services/group-daily-cost-service');
const { PoolGuardOAuthProbeService } = require('./services/pool-guard-oauth-probe');
const { historyOptions, initialHistory } = require('./services/recharge-rate-history');
const {
  RechargeLinkService,
  pageHeaders,
  renderEntryPage,
  renderProviderLoginPage,
  renderErrorPage
} = require('./services/recharge-link-service');
const { Metrics } = require('./metrics');
const { AuthService } = require('./auth');

const providerSchema = z.object({
  name: z.string().trim().min(1).max(120),
  adapterType: z.string().trim().min(1),
  baseUrl: z.string().url(),
  authMode: z.string().trim().min(1).default('api_key'),
  credentials: z.record(z.string(), z.any()).optional(),
  remoteUserId: z.union([z.string(), z.number()]).optional().nullable(),
  enabled: z.boolean().optional(),
  refreshIntervalMinutes: z.number().int().min(1).max(1440).optional(),
  balanceRefreshIntervalMinutes: z.number().int().min(1).max(1440).optional(),
  warningThreshold: z.number().nonnegative().optional().nullable(),
  secondaryWarningThreshold: z.number().nonnegative().optional().nullable(),
  thresholdCurrency: z.string().trim().min(1).max(12).optional(),
  rechargeUrl: z.string().trim().url().max(2048)
    .refine((value) => {
      try {
        const url = new URL(value);
        return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password;
      } catch {
        return false;
      }
    }, '充值链接必须使用不含账号密码的 HTTP 或 HTTPS 地址')
    .optional().nullable(),
  rechargeMultiplier: z.number().positive().max(1000000).optional().nullable(),
  initialRechargeRate: z.object({
    multiplier: z.number().finite().positive().max(1000000),
    effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
  }).strict().optional(),
  typeConfig: z.record(z.string(), z.any()).optional(),
  tags: z.array(z.string().max(40)).max(20).optional(),
  note: z.string().max(2000).optional(),
  accountDedupeKey: z.string().max(200).optional().nullable()
});

const providerUpdateSchema = providerSchema.partial();
const accountMonitorSettingsSchema = z.object({
  syncEnabled: z.boolean().optional(),
  autoMappingEnabled: z.boolean().optional(),
  syncIntervalMinutes: z.number().int().min(5).max(1440).optional(),
  lookbackDays: z.number().int().min(1).max(90).optional(),
  sampleRetentionDays: z.number().int().min(1).max(3650).optional(),
  baseRechargeMultiplier: z.number().positive().max(1000000).optional(),
  probeEnabled: z.boolean().optional(),
  probeIntervalMinutes: z.number().int().min(15).max(10080).optional(),
  probePlatforms: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  probeModels: z.record(z.string(), z.string().max(200)).optional(),
  probeConcurrency: z.number().int().min(1).max(10).optional()
});
const accountMonitorSyncSchema = z.object({
  platform: z.string().trim().min(1).max(40).optional(),
  lookbackDays: z.number().int().min(1).max(90).optional()
});
const providerRechargeAuditSchema = z.object({
  rechargedAmount: z.number().finite().nonnegative().max(1000000000000),
  currency: z.string().trim().min(1).max(12).regex(/^[A-Za-z][A-Za-z0-9_-]*$/),
  note: z.string().trim().max(500).optional().default('')
});
const accountProbeSchema = z.object({
  accountIds: z.array(z.union([z.string().trim().min(1).max(40), z.number().int().nonnegative()])).max(5000).optional(),
  platforms: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  model: z.string().trim().max(200).optional(),
  concurrency: z.number().int().min(1).max(10).optional()
}).superRefine((input, context) => {
  if (!input.accountIds?.length && !input.platforms?.length) {
    context.addIssue({
      code: 'custom',
      path: ['accountIds'],
      message: 'Select at least one account or platform for a manual probe'
    });
  }
});
const keyProbePromptsSchema = z.object({
  simple: z.array(z.string().trim().min(1).max(4000)).min(1).max(5),
  medium: z.array(z.string().trim().min(1).max(4000)).min(1).max(5),
  complex: z.array(z.string().trim().min(1).max(4000)).min(1).max(5)
});
const keyProbeSettingsSchema = z.object({
  enabled: z.boolean().optional(),
  autoControlEnabled: z.boolean().optional(),
  autoDisableThresholdMs: z.number().int().min(100).max(600000).optional(),
  autoEnableThresholdMs: z.number().int().min(50).max(300000).optional(),
  recoveryIntervalMinutes: z.number().int().min(1).max(10080).optional(),
  defaultIntervalMinutes: z.number().int().min(1).max(10080).optional(),
  sampleCount: z.number().int().min(1).max(5).optional(),
  complexity: z.enum(['simple', 'medium', 'complex']).optional(),
  timeoutSeconds: z.number().int().min(5).max(300).optional(),
  warningThresholdMs: z.number().int().min(100).max(300000).optional(),
  criticalThresholdMs: z.number().int().min(200).max(600000).optional(),
  staleAfterMinutes: z.number().int().min(5).max(43200).optional(),
  concurrency: z.number().int().min(1).max(10).optional(),
  scheduledBatchSize: z.number().int().min(1).max(500).optional(),
  retentionDays: z.number().int().min(1).max(3650).optional(),
  models: z.record(z.string(), z.string().trim().max(200)).optional(),
  prompts: keyProbePromptsSchema.optional()
}).superRefine((input, context) => {
  if (
    input.warningThresholdMs != null && input.criticalThresholdMs != null &&
    input.criticalThresholdMs <= input.warningThresholdMs
  ) {
    context.addIssue({
      code: 'custom',
      path: ['criticalThresholdMs'],
      message: '红色阈值必须大于黄色阈值'
    });
  }
  if (
    input.autoEnableThresholdMs != null && input.autoDisableThresholdMs != null &&
    input.autoEnableThresholdMs >= input.autoDisableThresholdMs
  ) {
    context.addIssue({
      code: 'custom',
      path: ['autoEnableThresholdMs'],
      message: '自动启用阈值必须小于自动停用阈值'
    });
  }
});
const keyProbeAccountConfigSchema = z.object({
  enabled: z.boolean().optional(),
  intervalMinutes: z.number().int().min(1).max(10080).nullable().optional(),
  model: z.string().trim().max(200).nullable().optional(),
  complexity: z.enum(['simple', 'medium', 'complex']).nullable().optional(),
  sampleCount: z.number().int().min(1).max(5).nullable().optional(),
  timeoutSeconds: z.number().int().min(5).max(300).nullable().optional(),
  warningThresholdMs: z.number().int().min(100).max(300000).nullable().optional(),
  criticalThresholdMs: z.number().int().min(200).max(600000).nullable().optional()
});
const keyProbeBulkConfigSchema = keyProbeAccountConfigSchema.extend({
  accountIds: z.array(z.union([z.string().trim().min(1).max(80), z.number().int().nonnegative()])).min(1).max(5000)
});
const keyProbeRunSchema = z.object({
  accountIds: z.array(z.union([z.string().trim().min(1).max(80), z.number().int().nonnegative()])).max(5000).optional(),
  platforms: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  concurrency: z.number().int().min(1).max(10).optional()
});
const keyTtftAlertSettingsSchema = z.object({
  enabled: z.boolean().optional(),
  windowMinutes: z.number().int().min(1).max(1440).optional(),
  sampleCount: z.number().int().min(1).max(1000).optional(),
  thresholdMs: z.number().int().min(100).max(600000).optional(),
  activeProbeConsecutiveCount: z.number().int().min(1).max(100).optional(),
  cooldownMinutes: z.number().int().min(1).max(10080).optional(),
  channelIds: z.array(z.string().trim().min(1).max(80)).max(100).optional()
});
const sub2apiAdminApiKeySchema = z.object({
  adminApiKey: z.string().trim().min(16).max(4096)
});
const sub2apiPoolConfigSchema = z.object({
  retryCount: z.number().int().min(0).max(10),
  retryStatusCodes: z.array(z.number().int().min(100).max(599)).max(100)
    .transform((values) => [...new Set(values)].sort((left, right) => left - right))
});
const providerValidationSchema = providerSchema.extend({
  existingProviderId: z.string().uuid().optional()
});
const providerKeyOptionsSchema = z.object({
  existingProviderId: z.string().uuid().optional(),
  baseUrl: z.string().url(),
  authMode: z.enum(['account', 'token_pair', 'bearer', 'api_key']).optional(),
  credentials: z.record(z.string(), z.any()).optional()
});
const alertRuleThresholdTypes = new Set([
  'low_balance', 'runway_below', 'stale_data', 'key_expiry',
  'credential_expiry', 'rate_mismatch'
]);
const alertRuleCurrencyTypes = new Set(['low_balance', 'runway_below']);
const rateDifferenceOperators = new Set(['abs_gt', 'lt', 'lte', 'gt', 'gte']);
const notificationChannelIdsSchema = z.array(z.string().uuid()).max(100);
const alertRuleConfigSchema = z.object({
  notificationChannelIds: notificationChannelIdsSchema.optional()
}).passthrough();
const alertRuleBaseSchema = z.object({
  name: z.string().trim().min(1).max(120),
  enabled: z.boolean().optional(),
  connectionId: z.string().uuid().optional().nullable(),
  ruleType: z.enum([
    'low_balance', 'runway_below', 'stale_data', 'sync_failed', 'key_expiry',
    'key_disabled', 'asset_drift', 'contract_changed', 'anomaly',
    'credential_expiry', 'automation_failed', 'rate_mismatch'
  ]),
  scope: z.enum(['account', 'key', 'team']).optional(),
  currency: z.string().trim().max(12).optional().nullable(),
  threshold: z.number().finite().optional().nullable(),
  consecutiveMatches: z.number().int().min(1).max(20).optional(),
  cooldownMinutes: z.number().int().min(1).max(10080).optional(),
  config: alertRuleConfigSchema.optional()
});
const validateAlertRuleFields = (input, context) => {
  if (alertRuleThresholdTypes.has(input.ruleType) && input.threshold == null) {
    context.addIssue({ code: 'custom', path: ['threshold'], message: 'Threshold is required for this alert type' });
  }
  if (alertRuleCurrencyTypes.has(input.ruleType) && !input.currency?.trim()) {
    context.addIssue({ code: 'custom', path: ['currency'], message: 'Currency is required for this alert type' });
  }
  const comparisonOperator = input.config?.comparisonOperator || 'abs_gt';
  if (input.ruleType === 'rate_mismatch' && !rateDifferenceOperators.has(comparisonOperator)) {
    context.addIssue({ code: 'custom', path: ['config', 'comparisonOperator'], message: 'Unsupported rate difference operator' });
  }
  if (input.ruleType === 'rate_mismatch' && input.config?.groupId != null &&
      (!Number.isInteger(input.config.groupId) || input.config.groupId <= 0)) {
    context.addIssue({ code: 'custom', path: ['config', 'groupId'], message: 'Group ID must be a positive integer' });
  }
  if (input.threshold != null && input.threshold < 0 &&
      (input.ruleType !== 'rate_mismatch' || comparisonOperator === 'abs_gt')) {
    context.addIssue({ code: 'custom', path: ['threshold'], message: 'Threshold must not be negative for this alert type' });
  }
  if (['stale_data', 'credential_expiry'].includes(input.ruleType) && Number(input.threshold) < 1) {
    context.addIssue({ code: 'custom', path: ['threshold'], message: 'Threshold must be at least 1 for this alert type' });
  }
};
const alertRuleSchema = alertRuleBaseSchema.superRefine(validateAlertRuleFields);
const alertRuleUpdateSchema = alertRuleBaseSchema.partial();
const notificationSchema = z.object({
  name: z.string().trim().min(1).max(120),
  type: z.enum(['webhook', 'telegram', 'gotify', 'bark', 'email', 'wecom', 'serverchan', 'dingtalk', 'feishu']),
  enabled: z.boolean().optional(),
  config: z.record(z.string(), z.any()).optional(),
  credentials: z.record(z.string(), z.any()).optional()
});
const integrationNotificationEventSchema = z.object({
  title: z.string().trim().min(1).max(200),
  severity: z.enum(['info', 'warning', 'error', 'critical']).default('warning'),
  message: z.string().trim().min(1).max(10000),
  triggered_at: z.string().datetime({ offset: true }).optional(),
  details: z.record(z.string(), z.any()).optional()
});
const rechargeAlertSimulationSchema = z.object({
  connectionId: z.string().uuid(),
  channelId: z.string().uuid().optional().nullable(),
  previewOnly: z.boolean().optional().default(false)
}).superRefine((input, context) => {
  if (!input.previewOnly && !input.channelId) {
    context.addIssue({
      code: 'custom',
      path: ['channelId'],
      message: 'Notification channel is required when previewOnly is false'
    });
  }
});
const automationAccountActions = new Set([
  'disable_sub2api_account',
  'enable_sub2api_account'
]);
const automationChannelActions = new Set([
  'switch_to_backup',
  'remind_credential_rotation',
  'create_route_recommendation'
]);
const automationScheduledConditionSchema = z.object({
  type: z.literal('composite_rate_difference'),
  operator: z.enum(['lt', 'lte', 'gt', 'gte']),
  threshold: z.number()
});
const automationConfigSchema = z.object({
  currency: z.string().max(12).optional(),
  threshold: z.number().optional(),
  accountIds: z.array(z.number().int().positive()).optional(),
  channelIds: z.array(z.number().int().positive()).optional(),
  action: z.enum([
    'disable_sub2api_account', 'enable_sub2api_account', 'switch_to_backup',
    'trigger_recharge_webhook', 'remind_credential_rotation', 'create_route_recommendation',
    'rebuild_sub2api_mappings'
  ]),
  condition: automationScheduledConditionSchema.optional(),
  onMatchAction: z.enum(['disable_sub2api_account', 'enable_sub2api_account']).optional(),
  targetMode: z.literal('matched_mapping_accounts').optional(),
  scheduleIntervalMinutes: z.number().int().min(5).max(10080).optional(),
  consecutiveMatches: z.number().int().min(1).max(20).optional(),
  cooldownMinutes: z.number().int().min(1).max(10080).optional(),
  dailyMaximumActions: z.number().int().min(1).max(1000).optional(),
  contractPauseHours: z.number().min(1).max(720).optional(),
  notifyOnAction: z.boolean().optional(),
  notificationChannelIds: notificationChannelIdsSchema.optional(),
  webhookUrl: z.string().url().optional()
}).passthrough().superRefine((config, context) => {
  if (automationAccountActions.has(config.action) && !config.accountIds?.length) {
    context.addIssue({
      code: 'custom',
      path: ['accountIds'],
      message: 'At least one Sub2API account ID is required for this action'
    });
  }
  if (automationChannelActions.has(config.action) && !config.channelIds?.length) {
    context.addIssue({
      code: 'custom',
      path: ['channelIds'],
      message: 'At least one Sub2API channel ID is required for this action'
    });
  }
  if (config.action === 'trigger_recharge_webhook' && !config.webhookUrl) {
    context.addIssue({
      code: 'custom',
      path: ['webhookUrl'],
      message: 'Recharge webhook URL is required'
    });
  }
  if (config.notifyOnAction === true && !config.notificationChannelIds?.length) {
    context.addIssue({
      code: 'custom',
      path: ['notificationChannelIds'],
      message: 'At least one notification channel is required when action notifications are enabled'
    });
  }
  if (config.action === 'rebuild_sub2api_mappings' && config.scheduleIntervalMinutes == null) {
    context.addIssue({
      code: 'custom',
      path: ['scheduleIntervalMinutes'],
      message: 'A schedule interval is required for automatic mapping rebuilds'
    });
  }
  if (config.condition && !config.onMatchAction) {
    context.addIssue({
      code: 'custom',
      path: ['onMatchAction'],
      message: 'An action is required when a scheduled condition is configured'
    });
  }
  if (config.onMatchAction && !config.condition) {
    context.addIssue({
      code: 'custom',
      path: ['condition'],
      message: 'A scheduled condition is required for an on-match action'
    });
  }
  if (config.condition && config.targetMode !== 'matched_mapping_accounts') {
    context.addIssue({
      code: 'custom',
      path: ['targetMode'],
      message: 'Scheduled comparison conditions must target their matched mapping accounts'
    });
  }
});

const automationSchemaBase = z.object({
  name: z.string().trim().min(1).max(120),
  enabled: z.boolean().optional(),
  dryRun: z.boolean().optional(),
  triggerType: z.enum(['low_balance', 'balance_recovered', 'key_failed', 'anomaly_detected', 'contract_changed', 'scheduled']),
  connectionId: z.string().uuid().optional().nullable(),
  config: automationConfigSchema
});
const validateAutomationRule = (input, context) => {
  if (!input.config || !input.triggerType) return;
  const rebuildAction = input.config.action === 'rebuild_sub2api_mappings';
  if (input.triggerType === 'scheduled' && !rebuildAction) {
    context.addIssue({
      code: 'custom',
      path: ['config', 'action'],
      message: 'Scheduled rules must rebuild Sub2API mappings'
    });
  }
  if (input.triggerType !== 'scheduled' && rebuildAction) {
    context.addIssue({
      code: 'custom',
      path: ['triggerType'],
      message: 'Sub2API mapping rebuilds require the scheduled trigger'
    });
  }
  if (input.triggerType !== 'scheduled' && (
    input.config.condition || input.config.onMatchAction || input.config.targetMode
  )) {
    context.addIssue({
      code: 'custom',
      path: ['config', 'condition'],
      message: 'Post-rebuild comparison conditions require the scheduled trigger'
    });
  }
};
const automationSchema = automationSchemaBase.superRefine(validateAutomationRule);
const automationUpdateSchema = automationSchemaBase.partial().superRefine(validateAutomationRule);

const mappingSchema = z.object({
  connectionId: z.string().uuid(),
  keyId: z.string().uuid().nullable().optional(),
  accountId: z.number().int().positive().nullable().optional(),
  groupId: z.number().int().positive(),
  role: z.enum(['primary', 'backup']).optional(),
  enabled: z.boolean().optional(),
  models: z.array(z.string().max(200)).max(500).optional(),
  config: z.record(z.string(), z.any()).optional()
});
const autoMappingSchema = z.object({
  mode: z.enum(['preview', 'apply'])
});
const sub2apiStepUpSchema = z.object({
  code: z.string().trim().regex(/^\d{6}$/)
});

const credentialRotationSchema = z.object({
  credentials: z.record(z.string(), z.any()),
  replace: z.boolean().optional(),
  retentionDays: z.number().int().min(1).max(30).optional(),
  reason: z.string().max(200).optional()
});
const backupTargetSchema = z.object({
  name: z.string().trim().min(1).max(120),
  type: z.enum(['local', 'webdav', 's3']),
  enabled: z.boolean().optional(),
  config: z.record(z.string(), z.any()).optional(),
  credentials: z.record(z.string(), z.any()).optional()
});
const passwordChangeSchema = z.object({
  currentPassword: z.string().min(1).max(1024),
  newPassword: z.string().min(12).max(256)
});

function validate(schema, value) {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new AppError('VALIDATION_ERROR', 'Request validation failed', {
      status: 400,
      details: result.error.flatten()
    });
  }
  return result.data;
}

function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

function csvEscape(value) {
  if (value == null) return '';
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function audit(db, req, action, targetType, targetId, details = {}) {
  db.prepare(`
    INSERT INTO audit_logs(
      actor_id, actor_name, action, target_type, target_id, ip_address,
      details_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    req.auth?.actorId || null,
    req.auth?.actorName || null,
    action,
    targetType || null,
    targetId || null,
    req.ip || null,
    stringifyJson(redact(details)),
    nowIso()
  );
}

function hasPagination(query) {
  return query.page != null || query.pageSize != null || query.page_size != null;
}

function pageSize(query) {
  return query.pageSize ?? query.page_size;
}

function listResponse(result) {
  return Array.isArray(result) ? { items: result } : result;
}

async function validateConfiguredApiKeyMonitoring(adapter, adapterType, authMode) {
  if (adapterType !== 'sub2api' || authMode !== 'api_key') return;
  const keys = await adapter.listKeys();
  const failed = keys.filter((key) => key.metadata?.usageError || key.metadata?.billingError);
  if (failed.length === 0) return;
  throw new AppError(
    'CONFIGURED_API_KEY_VALIDATION_FAILED',
    `${failed.length} 个 API Key 无法完成用量或倍率验证`,
    {
      status: 409,
      details: {
        keys: failed.map((key) => ({
          id: key.remoteId,
          name: key.name,
          usageError: key.metadata?.usageError || null,
          billingError: key.metadata?.billingError || null
        }))
      }
    }
  );
}

const SUB2API_UPSTREAM_KEY_ACCOUNT_TYPES = new Set(['api_key', 'apikey', 'upstream']);

function sub2apiAccountType(account) {
  return String(account?.type ?? account?.account_type ?? account?.accountType ?? '')
    .trim()
    .toLowerCase();
}

function sub2apiAccountId(account) {
  const value = Number(account?.id ?? account?.account_id ?? account?.accountId);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

async function sub2apiPoolConfigTargets(sub2api, { accessToken = null } = {}) {
  const result = await sub2api.listAll('/api/v1/admin/accounts', {}, {
    maxItems: 50000,
    ...(accessToken ? { accessToken } : {})
  });
  if (result.truncated) {
    throw new AppError(
      'SUB2API_ACCOUNT_LIST_TRUNCATED',
      'Sub2API 账号数量超过批量编辑上限，未执行任何更新',
      { status: 409, details: { loaded: result.items.length, total: result.total } }
    );
  }

  const matches = result.items.filter((account) =>
    SUB2API_UPSTREAM_KEY_ACCOUNT_TYPES.has(sub2apiAccountType(account))
  );
  const invalid = matches.filter((account) => sub2apiAccountId(account) == null);
  if (invalid.length > 0) {
    throw new AppError(
      'SCHEMA_MISMATCH',
      'Sub2API 上游 Key 账号列表包含无效账号 ID，未执行任何更新',
      { status: 502, details: { invalidAccountCount: invalid.length } }
    );
  }

  const uniqueMatches = new Map();
  for (const account of matches) {
    const accountId = sub2apiAccountId(account);
    if (!uniqueMatches.has(accountId)) uniqueMatches.set(accountId, account);
  }
  const accountIds = [...uniqueMatches.keys()];
  const accountTypes = {};
  for (const account of uniqueMatches.values()) {
    const type = sub2apiAccountType(account);
    accountTypes[type] = (accountTypes[type] || 0) + 1;
  }
  return { accountIds, accountTypes };
}

function sub2apiBulkResultCount(result, countField, idsField, expectedStatus) {
  const direct = Number(result?.[countField]);
  if (Number.isInteger(direct) && direct >= 0) return direct;
  const ids = result?.[idsField] ?? result?.[idsField.replace(/_([a-z])/g, (_match, letter) => letter.toUpperCase())];
  if (Array.isArray(ids)) return ids.length;
  if (Array.isArray(result?.results)) {
    return result.results.filter((item) => Boolean(item?.success) === expectedStatus).length;
  }
  return null;
}

async function updateSub2apiPoolConfig(sub2api, input, options = {}) {
  const targets = await sub2apiPoolConfigTargets(sub2api, options);
  if (targets.accountIds.length === 0) {
    return {
      targetCount: 0,
      success: 0,
      failed: 0,
      failedAccountIds: [],
      retryCount: input.retryCount,
      retryStatusCodes: input.retryStatusCodes
    };
  }

  const result = await sub2api.data('/api/v1/admin/accounts/bulk-update', {
    method: 'POST',
    body: {
      account_ids: targets.accountIds,
      credentials: {
        pool_mode_retry_count: input.retryCount,
        pool_mode_retry_status_codes: input.retryStatusCodes
      }
    },
    ...(options.accessToken ? { accessToken: options.accessToken } : {})
  });
  const success = sub2apiBulkResultCount(result, 'success', 'success_ids', true);
  const failed = sub2apiBulkResultCount(result, 'failed', 'failed_ids', false);
  if (success == null || failed == null || success + failed !== targets.accountIds.length) {
    throw new AppError(
      'SCHEMA_MISMATCH',
      'Sub2API 批量更新结果与目标账号数量不一致',
      {
        status: 502,
        details: {
          targetCount: targets.accountIds.length,
          reportedSuccess: success,
          reportedFailed: failed
        }
      }
    );
  }
  const failedIds = result?.failed_ids ?? result?.failedIds ?? [];
  return {
    targetCount: targets.accountIds.length,
    success,
    failed,
    failedAccountIds: Array.isArray(failedIds) ? failedIds.slice(0, 100) : [],
    retryCount: input.retryCount,
    retryStatusCodes: input.retryStatusCodes
  };
}

function auditLogList(db, query) {
  if (hasPagination(query)) {
    const total = db.prepare('SELECT COUNT(*) AS total FROM audit_logs').get().total;
    const resolved = resolvePagination({ page: query.page, pageSize: pageSize(query), total });
    const items = db.prepare(`
      SELECT * FROM audit_logs ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?
    `).all(resolved.limit, resolved.offset);
    return { items, pagination: resolved.pagination };
  }
  const limit = Math.min(500, Math.max(1, Number(query.limit) || 200));
  return {
    items: db.prepare('SELECT * FROM audit_logs ORDER BY created_at DESC, id DESC LIMIT ?').all(limit)
  };
}

function frameAncestorSources(config) {
  const sources = new Set(["'self'"]);
  for (const value of [...(config.sub2apiPublicOrigins || [config.sub2apiPublicUrl]), ...(config.allowedOrigins || [])]) {
    if (value === '*') {
      sources.add('*');
      continue;
    }
    try {
      sources.add(new URL(value).origin);
    } catch {}
  }
  return [...sources];
}

function bearerToken(req) {
  const authorization = String(req.get('authorization') || '');
  return authorization.startsWith('Bearer ') ? authorization.slice(7).trim() : null;
}

function secureTokenEqual(left, right) {
  const leftHash = crypto.createHash('sha256').update(String(left || '')).digest();
  const rightHash = crypto.createHash('sha256').update(String(right || '')).digest();
  return crypto.timingSafeEqual(leftHash, rightHash) && Boolean(left) && Boolean(right);
}

function createApplication(options = {}) {
  const config = options.config || loadConfig();
  const db = options.db || createDatabase(config.databasePath);
  const providers = new ProviderRepository(db, config);
  const transfers = new TransferService({ db, config, providers });
  transfers.applyRuntimeSettings();
  const adminApiKeyStatus = transfers.sub2apiAdminApiKeyStatus();
  const http = options.http || new HttpClient(config);
  const queries = new QueryService(db, config);
  const rechargeLinks = new RechargeLinkService({ db, config, providers, http });
  const notifications = new NotificationService({ db, config, rechargeLinks });
  const simulations = new SimulationService({ providers, notifications, rechargeLinks });
  const alerts = new AlertService({ db, config, queries, notifications });
  const sub2api = options.sub2api || new Sub2ApiAdminClient(config);
  sub2api.setAdminApiKey?.(
    transfers.sub2apiAdminApiKey(),
    adminApiKeyStatus.capabilities?.accountKeyExport === true ? 'verified' : null
  );
  const accountMonitor = new AccountMonitorService({ db, config, sub2api, http });
  const poolGuardOAuthProbe = new PoolGuardOAuthProbeService({ db, sub2api, config });
  const latencySamples = new LatencySamplesService(db);
  const keyProbes = new KeyProbeService({ db, config, sub2api, http });
  const keyTtftAlerts = new KeyTtftAlertService({ db, notifications });
  const grossProfit = new GrossProfitService({ db, config });
  const dailyCosts = new DailyCostService({ db, config, providers, http, grossProfit });
  const groupDailyCosts = new GroupDailyCostService({ db, config, providers, http, dailyCosts });
  const mappings = new MappingService({ db, config, sub2api, http });
  const automation = new AutomationService({ db, config, sub2api, mappings, notifications });
  const analysis = new AnalysisService({ db, config });
  const keyHealth = new KeyHealthService({ db, config, providers, http });
  const catalog = new CatalogService({ db, config, providers, http, queries });
  const checkins = new CheckInService({ db, config, providers, http });
  const credentials = new CredentialService({ db, config, providers, http });
  const detection = new DetectionService({ http });
  const backups = new BackupService({ db, config, transfers });
  const retention = new RetentionService({ db, config, credentials });
  const metrics = new Metrics(db, config.metricsEnabled);
  const auth = new AuthService(config, {
    db,
    onAdminToken: (token, expiresAt) => sub2api.setRuntimeToken(token, expiresAt),
    onAdminTokenCleared: (token) => sub2api.clearRuntimeToken(token)
  });
  const queue = new JobQueue({
    db,
    concurrency: config.globalConcurrency,
    perConnectionConcurrency: config.perProviderConcurrency
  });
  const balances = new BalanceMonitorService({ db, config, providers, http,
    onCompleted: async ({ connectionId }) => {
      await alerts.evaluateConnection(connectionId, { balancesOnly: true });
      await automation.evaluateConnection(connectionId, { balancesOnly: true });
    }
  });
  const sync = new SyncService({
    db,
    config,
    providers,
    http,
    metrics,
    analysis,
    balances,
    onCompleted: async ({ connectionId }) => {
      if (mappings.list({ connectionId }).length > 0) {
        await mappings.refreshComparisons({ connectionId, force: true }).catch(() => null);
      }
      await alerts.evaluateConnection(connectionId);
      await automation.evaluateConnection(connectionId);
      const connection = providers.get(connectionId);
      if (connection.typeConfig?.autoKeyHealth) {
        queue.enqueue('key_health', {
          connectionId,
          payload: { level: connection.typeConfig.keyHealthLevel || 'metadata' },
          priority: -1
        });
      }
      if (connection.capabilities?.priceCatalog) {
        const latestPrice = db.prepare(`SELECT MAX(captured_at) captured_at FROM model_prices WHERE connection_id = ?`).get(connectionId)?.captured_at;
        const latestJob = db.prepare(`
          SELECT MAX(updated_at) updated_at FROM jobs
          WHERE connection_id = ? AND type = 'catalog_sync' AND status = 'succeeded'
        `).get(connectionId)?.updated_at;
        const latestCatalogAt = [latestPrice, latestJob]
          .filter(Boolean)
          .sort((left, right) => Date.parse(right) - Date.parse(left))[0];
        const hours = Number(transfers.settings().catalogRefreshHours || 24);
        if (!latestCatalogAt || Date.now() - Date.parse(latestCatalogAt) >= hours * 3600000) {
          queue.enqueue('catalog_sync', { connectionId, priority: -2 });
        }
      }
    }
  });
  mappings.setProviderSync((connectionId, syncOptions) => sync.run(connectionId, syncOptions));
  const syncAccountMonitorData = async (payload = {}) => {
    const { providerManual = false, ...input } = payload;
    const base = await accountMonitor.sync(input);
    const resultsByConnectionId = new Map();
    const syncConnections = async (connectionIds) => {
      const pending = [...new Set(connectionIds.filter(Boolean))];
      const results = new Array(pending.length);
      let cursor = 0;
      const workers = Array.from(
        { length: Math.min(config.globalConcurrency, pending.length) },
        async () => {
          while (cursor < pending.length) {
            const index = cursor;
            cursor += 1;
            const connectionId = pending[index];
            try {
              const result = await sync.run(connectionId, {
                jobType: 'account_monitor_supplier_sync',
                manual: Boolean(providerManual)
              });
              results[index] = { connectionId, status: result.status };
            } catch (error) {
              results[index] = {
                connectionId,
                status: 'failed',
                errorCode: error?.code || 'PROVIDER_SYNC_FAILED',
                errorMessage: redactText(error?.message || error).slice(0, 500)
              };
            }
          }
        }
      );
      await Promise.all(workers);
      for (const result of results) resultsByConnectionId.set(result.connectionId, result);
    };
    await syncConnections(accountMonitor.mappedConnectionIds());
    let autoMapping = null;
    let mappingRefresh = null;
    if (accountMonitor.settings().autoMappingEnabled) {
      try {
        autoMapping = await mappings.autoMappings({ mode: 'apply', safeOnly: true });
      } catch (error) {
        autoMapping = {
          mode: 'apply',
          status: 'failed',
          errorCode: error?.code || 'AUTO_MAPPING_FAILED',
          errorMessage: redactText(error?.message || error).slice(0, 500)
        };
      }
    }
    await syncConnections(
      Array.isArray(autoMapping?.items)
        ? autoMapping.items
          .filter((item) => item.status === 'created')
          .map((item) => item.providerId)
        : []
    );
    if (!autoMapping?.comparisons) {
      try {
        mappingRefresh = await mappings.refreshComparisons({ force: true });
      } catch (error) {
        mappingRefresh = {
          status: 'failed',
          errorCode: error?.code || 'MAPPING_REFRESH_FAILED',
          errorMessage: redactText(error?.message || error).slice(0, 500)
        };
      }
    }
    const keyProbeAutomationJobId = keyProbes.settings().autoControlEnabled
      ? queue.enqueue('key_probe_automation', { priority: -2 })
      : null;
    const keyTtftAlertJobId = keyTtftAlerts.settings().enabled
      ? queue.enqueue('key_ttft_alert_evaluation', { priority: -2 })
      : null;
    const results = [...resultsByConnectionId.values()];
    return {
      ...base,
      autoMapping,
      mappingRefresh,
      keyProbeAutomationJobId,
      keyTtftAlertJobId,
      supplierSync: {
        connectionCount: resultsByConnectionId.size,
        succeeded: results.filter((item) => item?.status === 'succeeded').length,
        partial: results.filter((item) => item?.status === 'partial').length,
        failed: results.filter((item) => item?.status === 'failed').length,
        results
      }
    };
  };
  queue.register('provider_sync', (job) => sync.run(job.connection_id, {
    jobType: job.type,
    manual: Boolean(job.payload.manual)
  }));
  queue.register('alert_evaluation', () => alerts.evaluateAll());
  queue.register('scheduled_automation', () => automation.evaluateScheduled());
  queue.register('catalog_sync', (job) => catalog.sync(job.connection_id));
  queue.register('key_health', (job) => keyHealth.checkConnection(job.connection_id, job.payload.level || 'metadata'));
  queue.register('provider_checkin', (job) => checkins.run(job.connection_id, { throwOnRetryable: true }));
  queue.register('reconciliation', (job) => mappings.reconcile(job.payload.mappingId, job.payload));
  queue.register('sub2api_mapping_sync', async () => {
    const result = await mappings.refreshComparisons({ force: true });
    await alerts.evaluateAll();
    return result;
  });
  queue.register('snapshot_retention', () => ({
    snapshots: retention.run(),
    accountMonitor: accountMonitor.cleanup(),
    keyProbes: keyProbes.cleanup()
  }));
  queue.register('remote_backup', (job) => backups.runAll(job.payload.targetIds || null, job.payload.label || 'scheduled'));
  queue.register('account_monitor_sync', (job) => syncAccountMonitorData(job.payload || {}));
  queue.register('account_monitor_probe', async (job) => {
    const activeAccounts = db.prepare(`
      SELECT COUNT(*) AS count FROM sub2api_monitored_accounts WHERE missing_since IS NULL
    `).get().count;
    if (activeAccounts === 0) await accountMonitor.sync({ lookbackDays: 1 });
    return accountMonitor.probe(job.payload || {});
  });
  queue.register('key_probe_run', async (job) => {
    const activeAccounts = db.prepare(`
      SELECT COUNT(*) AS count FROM sub2api_monitored_accounts WHERE missing_since IS NULL
    `).get().count;
    if (activeAccounts === 0) await accountMonitor.sync({ lookbackDays: 1 });
    return keyProbes.run(job.payload || {});
  });
  queue.register('key_probe_automation', async () => {
    const accountCount = db.prepare(`
      SELECT COUNT(*) AS count FROM sub2api_monitored_accounts WHERE missing_since IS NULL
    `).get().count;
    if (accountCount === 0) await accountMonitor.sync({ lookbackDays: 1 });
    return keyProbes.reconcileAutomation();
  });
  queue.register('key_ttft_alert_evaluation', () => keyTtftAlerts.evaluate());

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(helmet({
    frameguard: false,
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        frameAncestors: [() => frameAncestorSources(config).join(' ')]
      }
    },
    crossOriginEmbedderPolicy: false
  }));
  app.use((req, res, next) => {
    const supplied = String(req.get('x-request-id') || '');
    req.id = /^[a-zA-Z0-9._:-]{1,100}$/.test(supplied) ? supplied : crypto.randomUUID();
    res.setHeader('X-Request-ID', req.id);
    const started = Date.now();
    if (config.env !== 'test') {
      res.on('finish', () => {
        console.log(JSON.stringify({
          level: res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info',
          requestId: req.id,
          method: req.method,
          path: req.path,
          status: res.statusCode,
          durationMs: Date.now() - started
        }));
      });
    }
    next();
  });
  app.use((req, res, next) => {
    const origin = req.get('origin');
    if (origin && config.allowedOrigins.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-CSRF-Token, X-Request-ID');
      res.setHeader('Access-Control-Expose-Headers', 'X-Request-ID');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    }
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    return next();
  });
  app.use(express.json({ limit: '1mb' }));

  const loginLimiter = rateLimit({ windowMs: 15 * 60000, limit: 20, standardHeaders: true, legacyHeaders: false });
  const passwordChangeLimiter = rateLimit({ windowMs: 15 * 60000, limit: 10, standardHeaders: true, legacyHeaders: false });
  const sub2apiStepUpLimiter = rateLimit({ windowMs: 15 * 60000, limit: 10, standardHeaders: true, legacyHeaders: false });
  const rechargeEntryLimiter = rateLimit({ windowMs: 15 * 60000, limit: 30, standardHeaders: true, legacyHeaders: false });
  const simulationLimiter = rateLimit({ windowMs: 15 * 60000, limit: 30, standardHeaders: true, legacyHeaders: false });
  const poolGuardProbeLimiter = rateLimit({ windowMs: 60000, limit: 120, standardHeaders: true, legacyHeaders: false });
  const enqueueSub2ApiRefresh = () => {
    if (mappings.list().some((mapping) => mapping.enabled)) {
      queue.enqueue('sub2api_mapping_sync', { priority: 5 });
    }
  };
  app.get('/api/auth/config', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      mode: config.authMode,
      ssoEnabled: config.authMode === 'sub2api' && Boolean(config.sub2apiBaseUrl),
      sub2apiUrl: config.sub2apiPublicUrl || null
    });
  });
  app.post('/api/auth/sso', loginLimiter, asyncRoute(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const session = await auth.sso(req, res, bearerToken(req) || req.body?.token);
    enqueueSub2ApiRefresh();
    res.json(session);
  }));
  // This route is intentionally outside the browser session router. It is
  // disabled unless a dedicated service token is provisioned, and every
  // request carries a short-lived HMAC signature. It never returns credentials.
  app.post('/api/internal/pool-guard/oauth-probe', poolGuardProbeLimiter, asyncRoute(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!poolGuardOAuthProbe.enabled) return res.status(404).json({ error: 'NOT_FOUND' });
    if (!poolGuardOAuthProbe.authenticate(req, req.body || {}, req.path)) {
      return res.status(401).json({ error: 'POOL_GUARD_UNAUTHORIZED' });
    }
    return res.json(await poolGuardOAuthProbe.probe(req.body || {}));
  }));
  app.use(asyncRoute(async (req, res, next) => {
    if (req.method !== 'GET' || req.path.startsWith('/api/') || req.path === '/metrics') return next();
    const token = String(req.query.token || req.query.access_token || '').trim();
    if (!token) return next();
    res.setHeader('Cache-Control', 'no-store');
    const search = new URLSearchParams();
    const theme = String(req.query.theme || '').toLowerCase();
    if (theme === 'dark' || theme === 'light') search.set('theme', theme);
    const cleanPath = req.path === '/index.html' ? '/' : req.path;
    try {
      const session = await auth.sso(req, res, token);
      enqueueSub2ApiRefresh();
      const location = `${cleanPath}${search.size ? `?${search}` : ''}#pm_session=${encodeURIComponent(session.sessionToken)}`;
      return res.redirect(303, location);
    } catch (error) {
      const exposedCode = [
        'AUTH_FAILED',
        'ADMIN_REQUIRED',
        'AUTH_UPSTREAM_TIMEOUT',
        'SUB2API_SESSION_BINDING_INCOMPATIBLE'
      ].includes(error?.code)
        ? error.code
        : 'AUTH_FAILED';
      search.set('sso_error', exposedCode);
      if (config.env !== 'test') {
        console.warn(JSON.stringify({
          level: 'warn',
          requestId: req.id,
          message: 'Sub2API SSO exchange failed',
          code: exposedCode,
          remoteStatus: error?.details?.remoteStatus || null
        }));
      }
      return res.redirect(303, `${cleanPath}?${search}`);
    }
  }));
  app.get('/healthz', (_req, res) => res.json({ status: 'ok', time: nowIso() }));
  app.get('/api/health', (_req, res) => res.json({ status: 'ok', time: nowIso() }));
  app.get('/readyz', (_req, res) => {
    try {
      db.prepare('SELECT 1 value').get();
      res.json({ status: 'ready', database: 'ok' });
    } catch (error) {
      res.status(503).json({ status: 'not_ready', database: error.message });
    }
  });
  app.get('/api/ready', (_req, res) => {
    try {
      db.prepare('SELECT 1 value').get();
      res.json({ status: 'ready', database: 'ok' });
    } catch (error) {
      res.status(503).json({ status: 'not_ready', database: error.message });
    }
  });
  app.get('/api/integrations/providers', (req, res, next) => {
    if (!secureTokenEqual(bearerToken(req), config.integrationToken)) {
      return next(new AppError('INTEGRATION_AUTH_REQUIRED', 'A valid integration token is required', { status: 401 }));
    }
    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      items: providers.list().map((provider) => ({
        id: provider.id,
        name: provider.name,
        adapterType: provider.adapter_type,
        enabled: Boolean(provider.enabled),
        currency: provider.threshold_currency || 'USD'
      }))
    });
  });
  app.get('/api/integrations/daily-costs', async (req, res, next) => {
    if (!secureTokenEqual(bearerToken(req), config.integrationToken)) {
      return next(new AppError('INTEGRATION_AUTH_REQUIRED', 'A valid integration token is required', { status: 401 }));
    }
    try { res.set('Cache-Control', 'no-store').json(await dailyCosts.report(req.query)); }
    catch (error) { next(error); }
  });
  app.get('/api/integrations/financial-balances', (req, res, next) => {
    if (!secureTokenEqual(bearerToken(req), config.integrationToken)) return next(new AppError('INTEGRATION_AUTH_REQUIRED', 'A valid integration token is required', { status: 401 }));
    try { res.set('Cache-Control', 'no-store').json(dailyCosts.balanceReport()); } catch (error) { next(error); }
  });
  app.get('/api/integrations/group-daily-costs', async (req, res, next) => {
    if (!secureTokenEqual(bearerToken(req), config.integrationToken)) return next(new AppError('INTEGRATION_AUTH_REQUIRED', 'A valid integration token is required', { status: 401 }));
    try { res.set('Cache-Control', 'no-store').json(await groupDailyCosts.report(req.query)); } catch (error) { next(error); }
  });
  app.get('/api/integrations/notification-channels', (req, res, next) => {
    if (!secureTokenEqual(bearerToken(req), config.integrationToken)) return next(new AppError('INTEGRATION_AUTH_REQUIRED', 'A valid integration token is required', { status: 401 }));
    res.set('Cache-Control', 'no-store').json({ items: notifications.listChannels() });
  });
  app.post('/api/integrations/notification-channels', (req, res, next) => {
    if (!secureTokenEqual(bearerToken(req), config.integrationToken)) return next(new AppError('INTEGRATION_AUTH_REQUIRED', 'A valid integration token is required', { status: 401 }));
    const channel = notifications.save(validate(notificationSchema, req.body || {}));
    res.status(201).json(channel);
  });
  app.put('/api/integrations/notification-channels/:id', (req, res, next) => {
    if (!secureTokenEqual(bearerToken(req), config.integrationToken)) return next(new AppError('INTEGRATION_AUTH_REQUIRED', 'A valid integration token is required', { status: 401 }));
    res.json(notifications.save(validate(notificationSchema.partial(), req.body || {}), req.params.id));
  });
  app.delete('/api/integrations/notification-channels/:id', (req, res, next) => {
    if (!secureTokenEqual(bearerToken(req), config.integrationToken)) return next(new AppError('INTEGRATION_AUTH_REQUIRED', 'A valid integration token is required', { status: 401 }));
    notifications.delete(req.params.id);
    res.status(204).end();
  });
  app.post('/api/integrations/notification-channels/:id/test', asyncRoute(async (req, res, next) => {
    if (!secureTokenEqual(bearerToken(req), config.integrationToken)) return next(new AppError('INTEGRATION_AUTH_REQUIRED', 'A valid integration token is required', { status: 401 }));
    res.json(await notifications.test(req.params.id));
  }));
  app.post('/api/integrations/notifications/dispatch', asyncRoute(async (req, res, next) => {
    if (!secureTokenEqual(bearerToken(req), config.integrationToken)) return next(new AppError('INTEGRATION_AUTH_REQUIRED', 'A valid integration token is required', { status: 401 }));
    const input = validate(z.object({ event: integrationNotificationEventSchema, channelIds: z.array(z.string().trim().min(1).max(100)).max(100) }), req.body || {});
    const event = { ...input.event, id: crypto.randomUUID(), triggered_at: input.event.triggered_at || nowIso() };
    res.json({ items: await notifications.dispatch(event, { channelIds: input.channelIds }) });
  }));
  app.get('/api/integrations/latency-samples', (req, res, next) => {
    if (!secureTokenEqual(bearerToken(req), config.integrationToken)) {
      return next(new AppError('INTEGRATION_AUTH_REQUIRED', 'A valid integration token is required', { status: 401 }));
    }
    try {
      res.set('Cache-Control', 'no-store').json(latencySamples.query(req.query));
    } catch (error) { next(error); }
  });
  app.get('/api/integrations/request-error-mappings', (req, res, next) => {
    if (!secureTokenEqual(bearerToken(req), config.integrationToken)) return next(new AppError('INTEGRATION_AUTH_REQUIRED', 'A valid integration token is required', { status: 401 }));
    try { res.set('Cache-Control', 'no-store').json(latencySamples.requestErrorMappings(req.query)); } catch (error) { next(error); }
  });
  app.post('/api/integrations/billing-samples/refresh', asyncRoute(async (req, res) => {
    if (!secureTokenEqual(bearerToken(req), config.integrationToken)) {
      throw new AppError('INTEGRATION_AUTH_REQUIRED', 'A valid integration token is required', { status: 401 });
    }
    latencySamples.query(req.body || {});
    res.set('Cache-Control', 'no-store').json(await sync.refreshBillingSamples(req.body));
  }));
  app.get('/metrics', asyncRoute(async (_req, res) => {
    if (!config.metricsEnabled) return res.status(404).end();
    res.type(metrics.contentType()).send(await metrics.render());
  }));
  app.get('/recharge-entry', rechargeEntryLimiter, (req, res) => {
    try {
      const token = String(req.query.ticket || '');
      const preview = rechargeLinks.preview(token);
      pageHeaders(res, ["'self'", preview.targetOrigin]);
      res.type('html').send(renderEntryPage(preview, token));
    } catch (error) {
      pageHeaders(res);
      res.status(error.status || 404).type('html').send(renderErrorPage(error.message || '充值入口无效'));
    }
  });
  app.post(
    '/recharge-entry',
    rechargeEntryLimiter,
    express.urlencoded({ extended: false, limit: '8kb' }),
    asyncRoute(async (req, res) => {
      try {
        const descriptor = await rechargeLinks.consume(String(req.body?.ticket || ''));
        audit(db, req, 'recharge_entry.consume', 'provider', descriptor.connectionId, {
          adapterType: descriptor.adapterType,
          mode: descriptor.mode
        });
        if (descriptor.mode === 'redirect') {
          pageHeaders(res, ["'self'", new URL(descriptor.url).origin]);
          return res.redirect(303, descriptor.url);
        }
        if (descriptor.mode === 'json_form_popup') {
          pageHeaders(res, ["'self'", new URL(descriptor.loginUrl).origin]);
          return res.type('html').send(renderProviderLoginPage(descriptor));
        }
        throw new AppError('RECHARGE_LOGIN_MODE_UNSUPPORTED', '不支持该供应商的充值登录方式', { status: 409 });
      } catch (error) {
        pageHeaders(res);
        const fallbackUrl = error?.details?.fallbackUrl || null;
        return res.status(error.status || 502).type('html').send(
          renderErrorPage(error.message || '无法建立供应商登录会话', fallbackUrl)
        );
      }
    })
  );

  app.post('/api/auth/login', loginLimiter, asyncRoute(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const session = await auth.login(req, res, req.body || {});
    enqueueSub2ApiRefresh();
    res.json(session);
  }));

  const api = express.Router();
  api.use(auth.middleware());
  api.use((req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    return auth.mutationGuard()(req, res, next);
  });

  api.get('/auth/me', (req, res) => res.json(auth.publicSession(req.auth)));
  api.post('/auth/reauth', asyncRoute(async (req, res) => {
    const result = await auth.reauth(req, req.body || {});
    audit(db, req, 'auth.reauthenticate', 'session', req.sessionId);
    res.json(result);
  }));
  api.post('/auth/password', passwordChangeLimiter, (req, res) => {
    const input = validate(passwordChangeSchema, req.body || {});
    const result = auth.changeLocalPassword(req, input);
    audit(db, req, 'auth.password_change', 'administrator', req.auth.actorId, {
      revokedSessions: result.revokedSessions
    });
    res.json(result);
  });
  api.post('/auth/logout', (req, res) => {
    auth.logout(req, res);
    res.status(204).end();
  });
  api.get('/adapters', (_req, res) => res.json({ items: listAdapterTypes() }));
  api.get('/summary', (_req, res) => res.json(queries.summary()));

  api.get('/providers', (_req, res) => res.json({ items: providers.list(), rechargeHistory: historyOptions(config) }));
  api.get('/providers/:id/recharge-history', (req, res) => {
    providers.get(req.params.id);
    res.set('Cache-Control', 'no-store').json(initialHistory(db, req.params.id, config));
  });
  api.post('/providers/detect', asyncRoute(async (req, res) => {
    const input = validate(z.object({ baseUrl: z.string().url() }), req.body || {});
    const result = await detection.detect(input.baseUrl);
    audit(db, req, 'provider.detect', 'provider', null, {
      baseUrl: result.baseUrl,
      recommended: result.recommended,
      ambiguous: result.ambiguous
    });
    res.json(result);
  }));
  api.post('/providers/key-options', asyncRoute(async (req, res) => {
    const input = validate(providerKeyOptionsSchema, req.body || {});
    const existing = input.existingProviderId
      ? providers.get(input.existingProviderId, { forAdapter: true })
      : null;
    const storedCredentials = existing ? providers.getCredentials(existing) : {};
    const submittedCredentials = input.credentials || {};
    const requestedAuthMode = String(input.authMode || existing?.auth_mode || '').toLowerCase();
    const explicitSessionModes = new Set(['account', 'token_pair', 'bearer']);
    const combinedCredentials = { ...storedCredentials, ...submittedCredentials };
    const submittedTokenPair = Boolean(
      submittedCredentials.accessToken || submittedCredentials.refreshToken
    );
    const submittedAccount = Boolean(
      submittedCredentials.email || submittedCredentials.password
    );
    const discoveryAuthMode = explicitSessionModes.has(requestedAuthMode)
      ? requestedAuthMode
      : submittedTokenPair
        ? 'token_pair'
        : submittedAccount
          ? 'account'
          : combinedCredentials.accessToken || combinedCredentials.refreshToken
            ? 'token_pair'
            : 'account';
    const credentials = mergeProviderCredentials(
      storedCredentials,
      submittedCredentials,
      'sub2api',
      discoveryAuthMode
    );
    const discoveryConnection = {
      id: existing?.id || crypto.randomUUID(),
      name: existing?.name || 'Sub2API Key inventory',
      adapter_type: 'sub2api',
      base_url: input.baseUrl.replace(/\/+$/, ''),
      auth_mode: discoveryAuthMode,
      remote_user_id: existing?.remote_user_id || null,
      account_dedupe_key: existing?.account_dedupe_key || null,
      type_config_json: {}
    };
    const mayPersistRefreshedSession = existing && Object.keys(submittedCredentials).length === 0 &&
      existing.base_url === discoveryConnection.base_url;
    const adapter = createAdapter('sub2api', mayPersistRefreshedSession ? {
      ...providers.adapterContext(existing, http), connection: discoveryConnection
    } : {
      connection: discoveryConnection,
      credentials,
      http,
      config,
      onCredentialsUpdated: async (next) => {
        if (mayPersistRefreshedSession) providers.updateCredentials(existing, next);
      }
    });
    const keys = await adapter.listKeys();
    const items = keys.map((key) => ({
      connection_id: existing?.id || '',
      remote_id: String(key.remoteId),
      name: key.name || `Key ${key.remoteId}`,
      masked_key: maskKey(key.maskedKey || ''),
      status: key.status || 'unknown',
      primary_group_ref: key.primaryGroupRef == null ? null : String(key.primaryGroupRef),
      expires_at: key.expiresAt || null,
      last_used_at: key.lastUsedAt || null
    }));
    audit(db, req, 'provider.key_options', 'provider', existing?.id || null, {
      baseUrl: discoveryConnection.base_url,
      keyCount: items.length
    });
    res.json({ items });
  }));
  api.post('/providers', asyncRoute(async (req, res) => {
    const input = validate(providerSchema, req.body);
    if (!listAdapterTypes().includes(input.adapterType)) {
      throw new AppError('ADAPTER_NOT_FOUND', 'Unsupported provider adapter', { status: 400 });
    }
    const provider = providers.create(input);
    audit(db, req, 'provider.create', 'provider', provider.id, { input });
    const jobId = provider.enabled
      ? queue.enqueue('provider_sync', { connectionId: provider.id, priority: 10 })
      : null;
    res.status(201).json({ provider, jobId });
  }));
  api.post('/providers/validate', asyncRoute(async (req, res) => {
    const input = validate(providerValidationSchema, req.body);
    if (!listAdapterTypes().includes(input.adapterType)) {
      throw new AppError('ADAPTER_NOT_FOUND', 'Unsupported provider adapter', { status: 400 });
    }
    const existing = input.existingProviderId
      ? providers.get(input.existingProviderId, { forAdapter: true })
      : null;
    const storedCredentials = existing ? providers.getCredentials(existing) : {};
    const submittedCredentials = input.credentials || {};
    const credentials = mergeProviderCredentials(
      storedCredentials,
      submittedCredentials,
      input.adapterType,
      input.authMode
    );
    const fakeConnection = {
      id: existing?.id || crypto.randomUUID(),
      name: input.name,
      adapter_type: input.adapterType,
      base_url: input.baseUrl.replace(/\/+$/, ''),
      auth_mode: input.authMode,
      remote_user_id: input.remoteUserId || null,
      account_dedupe_key: input.accountDedupeKey || null,
      type_config_json: input.typeConfig || {}
    };
    const mayPersistRefreshedSession = existing && Object.keys(submittedCredentials).length === 0 &&
      existing.adapter_type === fakeConnection.adapter_type && existing.base_url === fakeConnection.base_url &&
      existing.auth_mode === fakeConnection.auth_mode;
    const adapter = createAdapter(input.adapterType, mayPersistRefreshedSession ? {
      ...providers.adapterContext(existing, http), connection: fakeConnection
    } : {
      connection: fakeConnection,
      credentials,
      http,
      config,
      onCredentialsUpdated: async (next) => {
        if (mayPersistRefreshedSession) providers.updateCredentials(existing, next);
      }
    });
    const probe = await adapter.probe();
    const account = await adapter.getAccount();
    const balances = await adapter.getAccountBalances(account);
    await validateConfiguredApiKeyMonitoring(adapter, input.adapterType, input.authMode);
    const recharge = await adapter.getRechargeQuote();
    res.json({ valid: true, probe, account, balances, recharge });
  }));
  api.get('/providers/:id', (req, res) => res.json(providers.get(req.params.id)));
  api.post('/providers/:id/probe', asyncRoute(async (req, res) => {
    const connection = providers.get(req.params.id, { forAdapter: true });
    const adapter = createAdapter(connection.adapter_type, providers.adapterContext(connection, http));
    const probe = await adapter.probe();
    audit(db, req, 'provider.probe', 'provider', connection.id, { probe });
    res.json(probe);
  }));
  api.post('/providers/:id/validate', asyncRoute(async (req, res) => {
    const connection = providers.get(req.params.id, { forAdapter: true });
    const submittedCredentials = req.body?.credentials || {};
    const candidate = mergeProviderCredentials(
      providers.getCredentials(connection),
      submittedCredentials,
      connection.adapter_type,
      connection.auth_mode
    );
    const mayPersistRefreshedSession = Object.keys(submittedCredentials).length === 0;
    const adapter = createAdapter(connection.adapter_type, mayPersistRefreshedSession
      ? providers.adapterContext(connection, http) : {
      connection,
      credentials: candidate,
      http,
      config,
      onCredentialsUpdated: async (next) => {
        if (mayPersistRefreshedSession) providers.updateCredentials(connection, next);
      }
    });
    const probe = await adapter.probe();
    const account = await adapter.getAccount();
    const balances = await adapter.getAccountBalances(account);
    await validateConfiguredApiKeyMonitoring(
      adapter,
      connection.adapter_type,
      connection.auth_mode
    );
    const recharge = await adapter.getRechargeQuote();
    audit(db, req, 'provider.validate', 'provider', connection.id, { balanceCount: balances.length });
    res.json({ valid: true, probe, account, balances, recharge });
  }));
  api.post('/providers/:id/clone', (req, res) => {
    const source = providers.get(req.params.id);
    const clone = providers.create({
      name: req.body?.name || `${source.name} Copy`,
      adapterType: source.adapter_type,
      baseUrl: source.base_url,
      authMode: source.auth_mode,
      credentials: {},
      remoteUserId: null,
      enabled: false,
      refreshIntervalMinutes: source.refresh_interval_minutes,
      balanceRefreshIntervalMinutes: source.balance_refresh_interval_minutes,
      warningThreshold: source.warning_threshold,
      secondaryWarningThreshold: source.secondary_warning_threshold,
      thresholdCurrency: source.threshold_currency,
      rechargeUrl: source.rechargeUrl,
      rechargeMultiplier: source.recharge?.manualMultiplier,
      typeConfig: source.typeConfig,
      tags: source.tags,
      note: source.note,
      accountDedupeKey: null
    });
    audit(db, req, 'provider.clone_without_credentials', 'provider', clone.id, { sourceId: source.id });
    res.status(201).json(clone);
  });
  api.post('/providers/:id/recharge-link', auth.requireRecentReauth(), (req, res) => {
    const result = rechargeLinks.issue(req.params.id);
    audit(db, req, 'recharge_entry.issue', 'provider', req.params.id, {
      mode: result.mode,
      reason: result.reason || null,
      expiresAt: result.expiresAt || null
    });
    res.json(result);
  });
  api.get('/providers/:id/assets', (req, res) => {
    providers.get(req.params.id);
    res.json(queries.providerAssets(req.params.id));
  });
  api.get('/providers/:id/accounts', (req, res) => {
    providers.get(req.params.id);
    res.json({ items: db.prepare(`SELECT * FROM remote_accounts WHERE connection_id = ? ORDER BY display_name`).all(req.params.id).map((row) => ({
      ...row, metadata: parseJson(row.metadata_json, {}), metadata_json: undefined
    })) });
  });
  api.get('/providers/:id/groups', (req, res) => {
    providers.get(req.params.id);
    res.json({ items: queries.groups(req.params.id) });
  });
  api.get('/providers/:id/keys', (req, res) => {
    providers.get(req.params.id);
    res.json({ items: queries.keys({ connectionId: req.params.id, status: req.query.status, search: req.query.search }) });
  });
  api.put('/providers/:id', (req, res) => {
    const input = validate(providerUpdateSchema, req.body);
    if (input.adapterType && !listAdapterTypes().includes(input.adapterType)) {
      throw new AppError('ADAPTER_NOT_FOUND', 'Unsupported provider adapter', { status: 400 });
    }
    const provider = providers.update(req.params.id, input);
    audit(db, req, 'provider.update', 'provider', provider.id, { input });
    if (provider.enabled) queue.enqueue('provider_sync', { connectionId: provider.id, priority: 10 });
    res.json(provider);
  });
  api.delete('/providers/:id', (req, res) => {
    providers.delete(req.params.id);
    audit(db, req, 'provider.delete', 'provider', req.params.id);
    res.status(204).end();
  });
  api.post('/providers/:id/balance/refresh', asyncRoute(async (req, res) => {
    const result = await balances.run(req.params.id, { manual: true });
    audit(db, req, 'provider.balance.refresh', 'provider', req.params.id, { status: result.status });
    res.json({ status: result.status, capturedAt: result.capturedAt });
  }));
  api.post('/providers/:id/sync', asyncRoute(async (req, res) => {
    providers.get(req.params.id);
    if (req.query.wait === 'true') {
      const result = await sync.run(req.params.id, { jobType: 'manual_sync', manual: true });
      audit(db, req, 'provider.sync', 'provider', req.params.id, { status: result.status });
      return res.json(result);
    }
    const jobId = queue.enqueue('provider_sync', {
      connectionId: req.params.id,
      priority: 20,
      payload: { manual: true }
    });
    audit(db, req, 'provider.sync.enqueue', 'provider', req.params.id, { jobId });
    return res.status(202).json({ jobId });
  }));
  api.post('/providers/:id/refresh', asyncRoute(async (req, res) => {
    providers.get(req.params.id);
    if (req.query.wait === 'true') {
      const result = await sync.run(req.params.id, { jobType: 'manual_refresh', manual: true });
      audit(db, req, 'provider.refresh', 'provider', req.params.id, { status: result.status });
      return res.json(result);
    }
    const jobId = queue.enqueue('provider_sync', {
      connectionId: req.params.id,
      priority: 20,
      payload: { manual: true }
    });
    audit(db, req, 'provider.refresh.enqueue', 'provider', req.params.id, { jobId });
    return res.status(202).json({ jobId });
  }));
  api.post(['/providers/sync-all', '/providers/check-all'], (req, res) => {
    const jobIds = providers.list().filter((provider) => provider.enabled).map((provider) =>
      queue.enqueue('provider_sync', {
        connectionId: provider.id,
        priority: 10,
        payload: { manual: true }
      })
    );
    audit(db, req, 'provider.sync_all', 'provider', null, { jobIds });
    res.status(202).json({ jobIds });
  });
  api.post('/providers/:id/keys/:keyId/check', asyncRoute(async (req, res) => {
    providers.get(req.params.id);
    const key = db.prepare('SELECT id FROM remote_keys WHERE id = ? AND connection_id = ?').get(req.params.keyId, req.params.id);
    if (!key) throw new AppError('KEY_NOT_FOUND', 'Remote key was not found', { status: 404 });
    const level = validate(z.enum(['metadata', 'models', 'paid', 'capabilities']), req.body?.level || 'metadata');
    const result = await keyHealth.check(key.id, level);
    audit(db, req, 'key.health_check', 'key', key.id, { level, status: result.status });
    res.json(result);
  }));
  api.post('/providers/:id/accounts/:accountId/refresh', (req, res) => {
    const account = db.prepare('SELECT id FROM remote_accounts WHERE id = ? AND connection_id = ?').get(req.params.accountId, req.params.id);
    if (!account) throw new AppError('ACCOUNT_NOT_FOUND', 'Remote account was not found', { status: 404 });
    const jobId = queue.enqueue('provider_sync', {
      connectionId: req.params.id,
      priority: 20,
      payload: { manual: true }
    });
    audit(db, req, 'account.refresh.enqueue', 'account', account.id, { jobId });
    res.status(202).json({ jobId, scope: 'provider_full_sync' });
  });
  api.post('/providers/:id/keys/:keyId/refresh', (req, res) => {
    const key = db.prepare('SELECT id FROM remote_keys WHERE id = ? AND connection_id = ?').get(req.params.keyId, req.params.id);
    if (!key) throw new AppError('KEY_NOT_FOUND', 'Remote key was not found', { status: 404 });
    const jobId = queue.enqueue('provider_sync', {
      connectionId: req.params.id,
      priority: 20,
      payload: { manual: true }
    });
    audit(db, req, 'key.refresh.enqueue', 'key', key.id, { jobId });
    res.status(202).json({ jobId, scope: 'provider_full_sync' });
  });
  api.post('/providers/:id/keys/:keyId/reveal', auth.requireRecentReauth(), (req, res) => {
    providers.get(req.params.id);
    const key = db.prepare('SELECT id FROM remote_keys WHERE id = ? AND connection_id = ?').get(req.params.keyId, req.params.id);
    if (!key) throw new AppError('KEY_NOT_FOUND', 'Remote key was not found', { status: 404 });
    audit(db, req, 'key.reveal.denied', 'key', key.id, { reason: 'adapter_capability_unsupported' });
    throw new AppError('CAPABILITY_UNSUPPORTED', 'This adapter does not provide a secure full-key reveal API', { status: 409 });
  });

  api.get('/keys', (req, res) => res.json({ items: queries.keys({
    connectionId: req.query.connectionId,
    status: req.query.status,
    group: req.query.group,
    search: req.query.search
  }) }));
  api.get('/keys/export.csv', (req, res) => {
    const rows = queries.keys({ connectionId: req.query.connectionId, status: req.query.status });
    const headers = ['provider', 'name', 'masked_key', 'status', 'primary_group', 'backup_group', 'quota_limit', 'quota_used', 'quota_remaining', 'currency', 'expires_at'];
    const lines = [headers.join(',')];
    for (const row of rows) {
      lines.push([
        row.provider_name, row.name, row.masked_key, row.status, row.primary_group_ref,
        row.backup_group_ref, row.quota_limit, row.quota_used, row.quota_remaining,
        row.currency, row.expires_at
      ].map(csvEscape).join(','));
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="provider-keys.csv"');
    res.send(`\uFEFF${lines.join('\r\n')}`);
  });
  api.get('/groups', (req, res) => {
    const result = hasPagination(req.query)
      ? queries.groupsPage({
          connectionId: req.query.connectionId,
          platform: req.query.platform,
          nameQuery: req.query.nameQuery,
          nameMode: req.query.nameMode,
          rateSort: req.query.rateSort,
          excludeMissing: req.query.excludeMissing === 'true',
          requireRatio: req.query.requireRatio === 'true',
          page: req.query.page,
          pageSize: pageSize(req.query)
        })
      : queries.groups(req.query.connectionId || null, {
          excludeUnresolved: req.query.excludeUnresolved === 'true',
          requireRatio: req.query.requireRatio === 'true'
        });
    res.json(listResponse(result));
  });
  api.get('/balances', (req, res) => {
    const clauses = ['r.row_number = 1'];
    const params = [];
    if (req.query.connectionId) { clauses.push('r.connection_id = ?'); params.push(req.query.connectionId); }
    if (req.query.currency) { clauses.push('r.currency = ?'); params.push(req.query.currency); }
    if (req.query.subjectType) { clauses.push('r.subject_type = ?'); params.push(req.query.subjectType); }
    res.json({ items: db.prepare(`
      WITH ranked AS (
        SELECT s.*, ROW_NUMBER() OVER (
          PARTITION BY s.connection_id, s.subject_type, s.subject_id, s.currency
          ORDER BY s.captured_at DESC, s.id DESC
        ) row_number FROM balance_snapshots s
      ) SELECT r.*, p.name provider_name FROM ranked r
      JOIN provider_connections p ON p.id = r.connection_id
      WHERE ${clauses.join(' AND ')} ORDER BY p.name, r.subject_type, r.currency
    `).all(...params).map((row) => ({ ...row, unlimited: Boolean(row.unlimited), raw: parseJson(row.raw_json, {}), raw_json: undefined, row_number: undefined })) });
  });
  api.get('/financial-balances', (req, res) => res.set('Cache-Control', 'no-store').json(dailyCosts.balanceReport()));
  api.get('/balances/history', (req, res) => res.json({ items: queries.history({
    connectionId: req.query.connectionId,
    currency: req.query.currency,
    days: Number(req.query.days || 30),
    subjectType: req.query.subjectType || 'account'
  }) }));
  api.get('/history', (req, res) => res.json({ items: queries.history({
    connectionId: req.query.connectionId,
    currency: req.query.currency,
    days: Number(req.query.days || 30),
    subjectType: req.query.subjectType || 'account'
  }) }));
  api.get('/forecast/:connectionId', (req, res) => res.json(
    queries.forecast(req.params.connectionId, req.query.currency || 'USD', Number(req.query.days || 14))
  ));
  api.get('/forecasts', (req, res) => {
    const ids = req.query.connectionId ? [req.query.connectionId] : providers.list().map((provider) => provider.id);
    res.json({ items: ids.map((id) => ({ connectionId: id, ...queries.forecast(id, req.query.currency || 'USD', Number(req.query.days || 14)) })) });
  });
  api.get('/burn-rates', (req, res) => {
    if (!req.query.connectionId) throw new AppError('VALIDATION_ERROR', 'connectionId is required', { status: 400 });
    res.json(queries.burnRates(req.query.connectionId, req.query.currency || 'USD', Number(req.query.days || 30)));
  });
  api.get('/usage', (req, res) => {
    const connectionClause = req.query.connectionId ? 'AND u.connection_id = ?' : '';
    const params = req.query.connectionId ? [req.query.connectionId] : [];
    res.json({ items: db.prepare(`
      WITH ranked AS (
        SELECT u.*, ROW_NUMBER() OVER (
          PARTITION BY u.connection_id, u.subject_type, u.subject_id, u.currency, COALESCE(u.model, ''), u.period
          ORDER BY u.captured_at DESC, u.id DESC
        ) row_number FROM usage_snapshots u WHERE 1 = 1 ${connectionClause}
      ) SELECT r.*, p.name provider_name FROM ranked r
      JOIN provider_connections p ON p.id = r.connection_id
      WHERE r.row_number = 1 ORDER BY p.name, r.subject_type, r.model
    `).all(...params).map((row) => ({ ...row, raw: parseJson(row.raw_json, {}), raw_json: undefined, row_number: undefined })) });
  });
  api.get('/usage/history', (req, res) => res.json({ items: queries.usageHistory({
    connectionId: req.query.connectionId,
    days: Number(req.query.days || 30)
  }) }));
  api.get('/asset-changes', (req, res) => res.json(listResponse(analysis.listChanges({
    connectionId: req.query.connectionId,
    limit: Number(req.query.limit || 200),
    page: req.query.page,
    pageSize: pageSize(req.query)
  }))));
  api.get('/anomalies', (req, res) => res.json(listResponse(analysis.listAnomalies({
    connectionId: req.query.connectionId,
    activeOnly: req.query.activeOnly === 'true',
    limit: Number(req.query.limit || 200),
    page: req.query.page,
    pageSize: pageSize(req.query)
  }))));
  api.get('/key-health', (req, res) => res.json(listResponse(keyHealth.list({
    connectionId: req.query.connectionId,
    keyId: req.query.keyId,
    limit: Number(req.query.limit || 200),
    page: req.query.page,
    pageSize: pageSize(req.query)
  }))));
  api.post('/providers/:id/key-health', asyncRoute(async (req, res) => {
    const level = validate(z.enum(['metadata', 'models', 'paid', 'capabilities']), req.body?.level || 'metadata');
    const result = await keyHealth.checkConnection(req.params.id, level);
    audit(db, req, 'provider.key_health', 'provider', req.params.id, { level, checked: result.checked });
    res.json(result);
  }));
  api.get('/models', (req, res) => res.json({ items: catalog.models(req.query.connectionId || null) }));
  api.get('/models/options', (req, res) => res.json(catalog.modelOptions({
    query: req.query.query,
    limit: req.query.limit
  })));
  api.get('/prices', (req, res) => res.json(listResponse(catalog.prices({
    connectionId: req.query.connectionId,
    model: req.query.model,
    platform: req.query.platform,
    rateSort: req.query.rateSort,
    limit: Number(req.query.limit || 5000),
    page: req.query.page,
    pageSize: pageSize(req.query)
  }))));
  api.get('/comparisons', (req, res) => {
    if (!req.query.model) throw new AppError('VALIDATION_ERROR', 'model is required', { status: 400 });
    res.json({ items: catalog.comparisons(req.query.model) });
  });
  api.post('/providers/:id/catalog/sync', asyncRoute(async (req, res) => {
    const result = await catalog.sync(req.params.id);
    audit(db, req, 'provider.catalog_sync', 'provider', req.params.id, result);
    res.json(result);
  }));
  api.get('/checkins', (req, res) => res.json({ items: checkins.list(req.query.connectionId || null, Number(req.query.limit || 200)) }));
  api.post('/providers/:id/checkin', asyncRoute(async (req, res) => {
    const result = await checkins.run(req.params.id);
    audit(db, req, 'provider.checkin', 'provider', req.params.id, { status: result.status, rewardAmount: result.rewardAmount });
    res.json(result);
  }));
  api.get('/checks', (req, res) => res.json(listResponse(queries.checkRuns({
    connectionId: req.query.connectionId,
    limit: req.query.limit,
    page: req.query.page,
    pageSize: pageSize(req.query)
  }))));
  api.get('/jobs', (req, res) => {
    const result = hasPagination(req.query)
      ? queue.list({ page: req.query.page, pageSize: pageSize(req.query) })
      : queue.list(req.query.limit);
    res.json(listResponse(result));
  });
  api.get('/jobs/:id', (req, res) => {
    const job = queue.get(req.params.id);
    if (!job) throw new AppError('JOB_NOT_FOUND', 'Job was not found', { status: 404 });
    res.json(job);
  });

  api.get('/rules', (_req, res) => {
    const items = [
      ...alerts.listRules().map((rule) => ({
        ...rule,
        kind: 'alert',
        triggerType: rule.rule_type,
        actionType: 'create_alert_event',
        executionMode: 'event'
      })),
      ...automation.listRules().map((rule) => ({
        ...rule,
        kind: 'automation',
        triggerType: rule.trigger_type,
        actionType: rule.config?.action || null,
        executionMode: rule.dryRun ? 'dry_run' : 'live'
      }))
    ].sort((left, right) => left.name.localeCompare(right.name));
    res.json({ items });
  });
  api.get('/alert-rules', (_req, res) => res.json({ items: alerts.listRules() }));
  api.post('/alert-rules', (req, res) => {
    const rule = alerts.saveRule(validate(alertRuleSchema, req.body));
    audit(db, req, 'alert_rule.create', 'alert_rule', rule.id, { rule });
    res.status(201).json(rule);
  });
  api.put('/alert-rules/:id', (req, res) => {
    const input = validate(alertRuleUpdateSchema, req.body);
    const existing = alerts.listRules().find((item) => item.id === req.params.id);
    if (!existing) throw new AppError('ALERT_RULE_NOT_FOUND', 'Alert rule was not found', { status: 404 });
    validate(alertRuleSchema, {
      name: existing.name,
      enabled: existing.enabled,
      connectionId: existing.connection_id,
      ruleType: existing.rule_type,
      scope: existing.scope,
      currency: existing.currency,
      threshold: existing.threshold,
      consecutiveMatches: existing.consecutive_matches,
      cooldownMinutes: existing.cooldown_minutes,
      config: existing.config,
      ...input
    });
    const rule = alerts.saveRule(input, req.params.id);
    audit(db, req, 'alert_rule.update', 'alert_rule', rule.id, { rule });
    res.json(rule);
  });
  api.delete('/alert-rules/:id', (req, res) => {
    alerts.deleteRule(req.params.id);
    audit(db, req, 'alert_rule.delete', 'alert_rule', req.params.id);
    res.status(204).end();
  });
  api.post('/alerts/evaluate', asyncRoute(async (req, res) => {
    await alerts.evaluateAll();
    audit(db, req, 'alerts.evaluate', 'alert', null);
    res.json({ status: 'completed' });
  }));
  api.get('/alerts', (req, res) => res.json({ items: alerts.listEvents(req.query.status || null) }));
  api.post('/alerts/:id/acknowledge', (req, res) => {
    const event = alerts.acknowledge(req.params.id);
    audit(db, req, 'alert.acknowledge', 'alert', req.params.id);
    res.json(event);
  });
  api.post('/alerts/:id/ack', (req, res) => {
    const event = alerts.acknowledge(req.params.id);
    audit(db, req, 'alert.acknowledge', 'alert', req.params.id);
    res.json(event);
  });

  api.get('/notification-channels', (_req, res) => res.json({ items: notifications.listChannels() }));
  api.post('/notification-channels', (req, res) => {
    const channel = notifications.save(validate(notificationSchema, req.body));
    audit(db, req, 'notification_channel.create', 'notification_channel', channel.id, { channel });
    res.status(201).json(channel);
  });
  api.put('/notification-channels/:id', (req, res) => {
    const channel = notifications.save(validate(notificationSchema.partial(), req.body), req.params.id);
    audit(db, req, 'notification_channel.update', 'notification_channel', channel.id, { channel });
    res.json(channel);
  });
  api.delete('/notification-channels/:id', (req, res) => {
    notifications.delete(req.params.id);
    audit(db, req, 'notification_channel.delete', 'notification_channel', req.params.id);
    res.status(204).end();
  });
  api.post('/notification-channels/:id/test', asyncRoute(async (req, res) => {
    const result = await notifications.test(req.params.id);
    audit(db, req, 'notification_channel.test', 'notification_channel', req.params.id);
    res.json(result);
  }));
  api.post('/notifications/test', asyncRoute(async (req, res) => {
    if (!req.body?.channelId) throw new AppError('VALIDATION_ERROR', 'channelId is required', { status: 400 });
    const result = await notifications.test(req.body.channelId);
    audit(db, req, 'notification_channel.test', 'notification_channel', req.body.channelId);
    res.json(result);
  }));

  api.post(
    '/simulations/recharge-alert',
    simulationLimiter,
    auth.requireRecentReauth(),
    asyncRoute(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const input = validate(rechargeAlertSimulationSchema, req.body || {});
      const result = await simulations.rechargeAlert(input);
      audit(db, req, 'simulation.recharge_alert', 'provider', input.connectionId, {
        channelId: input.channelId || null,
        previewOnly: input.previewOnly,
        deliveryStatus: result.status,
        rechargeMode: result.recharge?.mode || null,
        rechargeReason: result.recharge?.reason || null
      });
      res.json(result);
    })
  );

  const updateAutomationRule = (id, body) => {
    const patch = validate(automationUpdateSchema, body);
    const existing = automation.listRules().find((rule) => rule.id === id);
    if (!existing) {
      throw new AppError('AUTOMATION_RULE_NOT_FOUND', 'Automation rule was not found', { status: 404 });
    }
    const input = validate(automationSchema, {
      name: patch.name ?? existing.name,
      enabled: patch.enabled ?? existing.enabled,
      dryRun: patch.dryRun ?? existing.dryRun,
      triggerType: patch.triggerType ?? existing.trigger_type,
      connectionId: patch.connectionId === undefined ? existing.connection_id : patch.connectionId,
      config: patch.config ?? existing.config
    });
    return automation.saveRule(input, id);
  };

  api.get('/automation-rules', (_req, res) => res.json({ items: automation.listRules() }));
  api.post('/automation-rules', (req, res) => {
    const rule = automation.saveRule(validate(automationSchema, req.body));
    audit(db, req, 'automation_rule.create', 'automation_rule', rule.id, { rule });
    res.status(201).json(rule);
  });
  api.put('/automation-rules/:id', (req, res) => {
    const rule = updateAutomationRule(req.params.id, req.body);
    audit(db, req, 'automation_rule.update', 'automation_rule', rule.id, { rule });
    res.json(rule);
  });
  api.delete('/automation-rules/:id', (req, res) => {
    automation.deleteRule(req.params.id);
    audit(db, req, 'automation_rule.delete', 'automation_rule', req.params.id);
    res.status(204).end();
  });
  api.get('/automation-actions', (req, res) => res.json({ items: automation.listActions(req.query.limit) }));
  api.post('/automation-actions/:id/rollback', asyncRoute(async (req, res) => {
    const result = await automation.rollback(req.params.id);
    audit(db, req, 'automation_action.rollback', 'automation_action', req.params.id);
    res.json(result);
  }));

  api.get('/automation/rules', (_req, res) => res.json({ items: automation.listRules() }));
  api.post('/automation/rules', (req, res) => {
    const rule = automation.saveRule(validate(automationSchema, req.body));
    audit(db, req, 'automation_rule.create', 'automation_rule', rule.id, { rule });
    res.status(201).json(rule);
  });
  api.put('/automation/rules/:id', (req, res) => {
    const rule = updateAutomationRule(req.params.id, req.body);
    audit(db, req, 'automation_rule.update', 'automation_rule', rule.id, { rule });
    res.json(rule);
  });
  api.delete('/automation/rules/:id', (req, res) => {
    automation.deleteRule(req.params.id);
    audit(db, req, 'automation_rule.delete', 'automation_rule', req.params.id);
    res.status(204).end();
  });
  api.post('/automation/rules/:id/dry-run', (req, res) => {
    const result = automation.previewRule(req.params.id, req.body?.connectionId || null);
    audit(db, req, 'automation_rule.dry_run', 'automation_rule', req.params.id, { result });
    res.json({ items: result });
  });
  api.get('/automation/actions', (req, res) => res.json({ items: automation.listActions(req.query.limit) }));
  api.post('/automation/actions/:id/rollback', asyncRoute(async (req, res) => {
    const result = await automation.rollback(req.params.id);
    audit(db, req, 'automation_action.rollback', 'automation_action', req.params.id);
    res.json(result);
  }));

  api.get('/mappings', (req, res) => res.json({ items: mappings.list({
    connectionId: req.query.connectionId
  }) }));
  api.delete('/mappings', (req, res) => {
    const result = mappings.deleteAll();
    audit(db, req, 'mapping.delete_all', 'mapping', null, result);
    res.json(result);
  });
  api.post('/mappings', asyncRoute(async (req, res) => {
    const mapping = await mappings.saveValidated(validate(mappingSchema, req.body), null, {
      accessToken: req.auth?.upstreamTokens?.accessToken || null
    });
    queue.enqueue('sub2api_mapping_sync', { priority: 5 });
    audit(db, req, 'mapping.create', 'mapping', mapping.id, { mapping });
    res.status(201).json(mapping);
  }));
  api.put('/mappings/:id', asyncRoute(async (req, res) => {
    const mapping = await mappings.saveValidated(
      validate(mappingSchema.partial(), req.body),
      req.params.id,
      { accessToken: req.auth?.upstreamTokens?.accessToken || null }
    );
    queue.enqueue('sub2api_mapping_sync', { priority: 5 });
    audit(db, req, 'mapping.update', 'mapping', mapping.id, { mapping });
    res.json(mapping);
  }));
  api.delete('/mappings/:id', (req, res) => {
    mappings.delete(req.params.id);
    audit(db, req, 'mapping.delete', 'mapping', req.params.id);
    res.status(204).end();
  });
  api.post('/mappings/:id/activate-backup', (req, res) => {
    const mapping = mappings.activateBackup(req.params.id);
    queue.enqueue('sub2api_mapping_sync', { priority: 5 });
    audit(db, req, 'mapping.activate_backup', 'mapping', mapping.id, { groupId: mapping.group_id });
    res.json(mapping);
  });

  api.get('/account-monitor/config', (_req, res) => res.json({
    settings: accountMonitor.settings(),
    state: accountMonitor.state(),
    authentication: sub2api.authenticationStatus()
  }));
  api.put('/account-monitor/config', (req, res) => {
    const settings = accountMonitor.saveSettings(validate(accountMonitorSettingsSchema, req.body || {}));
    audit(db, req, 'account_monitor.settings_update', 'account_monitor', null, { settings });
    res.json({ settings, state: accountMonitor.state() });
  });
  api.get('/account-monitor/accounts', (req, res) => res.json(accountMonitor.accounts({
    platform: req.query.platform || null,
    status: req.query.status || null,
    search: req.query.search || null,
    groupId: req.query.groupId || req.query.group_id || null,
    display: req.query.display || null,
    window: req.query.window || req.query.timeWindow || req.query.period || null,
    days: req.query.days,
    page: req.query.page,
    pageSize: req.query.pageSize || req.query.page_size,
    sortBy: req.query.sortBy || req.query.sort_by,
    order: req.query.order || req.query.sort_order
  })));
  api.get('/account-monitor/accounts/:id', (req, res) => res.json(accountMonitor.account(
    req.params.id,
    {
      window: req.query.window || req.query.timeWindow || req.query.period || null,
      days: req.query.days
    }
  )));
  api.get('/daily-costs', async (req, res) => res.set('Cache-Control', 'no-store').json(await dailyCosts.report(req.query)));
  api.get('/group-daily-costs', async (req, res) => res.set('Cache-Control', 'no-store').json(await groupDailyCosts.report(req.query)));
  api.get('/gross-profit', (req, res) => res.json(grossProfit.report({
    dimension: req.query.dimension,
    granularity: req.query.granularity,
    from: req.query.from,
    to: req.query.to,
    connectionId: req.query.connectionId || req.query.connection_id,
    currency: req.query.currency,
    accountingMode: req.query.accountingMode || req.query.accounting_mode ||
      req.query.statisticalMode || req.query.statistical_mode || req.query.mode
  })));
  api.put('/account-monitor/providers/:id/recharge-audit', (req, res) => {
    const input = validate(providerRechargeAuditSchema, req.body || {});
    const result = accountMonitor.saveProviderRechargeAudit(req.params.id, input);
    audit(db, req, 'account_monitor.provider_recharge_update', 'provider', req.params.id, {
      rechargedAmount: result.rechargedAmount,
      currency: result.currency,
      note: result.note
    });
    res.json(result);
  });
  api.get('/account-monitor/probes', (req, res) => res.json(accountMonitor.runs({
    accountId: req.query.accountId || req.query.account_id,
    batchId: req.query.batchId || req.query.batch_id,
    limit: req.query.limit
  })));
  api.post('/account-monitor/sync', asyncRoute(async (req, res) => {
    const input = validate(accountMonitorSyncSchema, req.body || {});
    await sub2api.adminToken();
    if (req.query.wait === 'true') {
      const result = await syncAccountMonitorData({ ...input, providerManual: true });
      audit(db, req, 'account_monitor.sync', 'account_monitor', null, result);
      return res.json(result);
    }
    const jobId = queue.enqueue('account_monitor_sync', {
      payload: { ...input, providerManual: true },
      priority: 15
    });
    audit(db, req, 'account_monitor.sync_enqueue', 'account_monitor', null, { jobId, ...input });
    return res.status(202).json({ jobId });
  }));
  api.post('/account-monitor/probes', asyncRoute(async (req, res) => {
    const input = validate(accountProbeSchema, req.body || {});
    await sub2api.adminToken();
    if (db.prepare('SELECT COUNT(*) AS count FROM sub2api_monitored_accounts WHERE missing_since IS NULL').get().count === 0) {
      await accountMonitor.sync({ lookbackDays: 1 });
    }
    const payload = await accountMonitor.prepareProbe({ ...input, triggerType: 'manual' });
    if (req.query.wait === 'true') {
      const result = await accountMonitor.probe(payload);
      audit(db, req, 'account_monitor.probe', 'account_monitor', result.batchId, {
        accountCount: result.accountCount,
        succeeded: result.succeeded,
        failed: result.failed
      });
      return res.json(result);
    }
    const jobId = queue.enqueue('account_monitor_probe', {
      payload,
      priority: 20,
      dedupe: false
    });
    audit(db, req, 'account_monitor.probe_enqueue', 'account_monitor', null, {
      jobId,
      accountCount: input.accountIds?.length || null,
      platforms: input.platforms || []
    });
    return res.status(202).json({ jobId });
  }));

  api.get('/key-probes/config', (_req, res) => res.json({
    settings: keyProbes.settings(),
    authentication: sub2api.authenticationStatus()
  }));
  api.put('/key-probes/config', (req, res) => {
    const settings = keyProbes.saveSettings(validate(keyProbeSettingsSchema, req.body || {}));
    audit(db, req, 'key_probe.settings_update', 'key_probe', null, { settings });
    res.json({ settings });
  });
  api.get('/key-probes/keys', (req, res) => res.json(keyProbes.list({
    groupId: req.query.groupId || req.query.group_id || null,
    platform: req.query.platform || null,
    health: req.query.health || null,
    accountStatus: req.query.accountStatus || req.query.account_status || null,
    enabled: req.query.enabled,
    search: req.query.search || null,
    sortBy: req.query.sortBy || req.query.sort_by,
    order: req.query.order,
    page: req.query.page,
    pageSize: req.query.pageSize || req.query.page_size
  })));
  api.get('/key-probes/history', (req, res) => res.json(keyProbes.history({
    accountId: req.query.accountId || req.query.account_id,
    runId: req.query.runId || req.query.run_id,
    limit: req.query.limit
  })));
  api.put('/key-probes/keys/:id', (req, res) => {
    const result = keyProbes.saveAccountConfig(
      req.params.id,
      validate(keyProbeAccountConfigSchema, req.body || {})
    );
    audit(db, req, 'key_probe.account_config_update', 'sub2api_account', req.params.id, {
      config: result.config
    });
    res.json(result);
  });
  api.post('/key-probes/keys/bulk-config', (req, res) => {
    const input = validate(keyProbeBulkConfigSchema, req.body || {});
    const { accountIds, ...configInput } = input;
    const result = keyProbes.saveBulkConfig(accountIds, configInput);
    audit(db, req, 'key_probe.bulk_config_update', 'key_probe', null, {
      accountCount: result.count,
      config: configInput
    });
    res.json(result);
  });
  api.post('/key-probes/sync', asyncRoute(async (req, res) => {
    await sub2api.adminToken();
    if (req.query.wait === 'true') {
      const result = await syncAccountMonitorData({ lookbackDays: 1, providerManual: true });
      audit(db, req, 'key_probe.sync', 'key_probe', null, result);
      return res.json(result);
    }
    const jobId = queue.enqueue('account_monitor_sync', {
      payload: { lookbackDays: 1, providerManual: true },
      priority: 15
    });
    audit(db, req, 'key_probe.sync_enqueue', 'key_probe', null, { jobId });
    return res.status(202).json({ jobId });
  }));
  api.post('/key-probes/run', asyncRoute(async (req, res) => {
    const input = validate(keyProbeRunSchema, req.body || {});
    await sub2api.adminToken();
    if (db.prepare('SELECT COUNT(*) AS count FROM sub2api_monitored_accounts WHERE missing_since IS NULL').get().count === 0) {
      await accountMonitor.sync({ lookbackDays: 1 });
    }
    const payload = { ...input, triggerType: 'manual' };
    if (req.query.wait === 'true') {
      const result = await keyProbes.run(payload);
      audit(db, req, 'key_probe.run', 'key_probe', result.runId, {
        accountCount: result.accountCount,
        succeeded: result.succeeded,
        warning: result.warning,
        failed: result.failed
      });
      return res.json(result);
    }
    const jobId = queue.enqueue('key_probe_run', {
      payload,
      priority: 20,
      dedupe: false
    });
    audit(db, req, 'key_probe.run_enqueue', 'key_probe', null, {
      jobId,
      accountCount: input.accountIds?.length || null,
      platforms: input.platforms || []
    });
    return res.status(202).json({ jobId });
  }));
  api.post('/key-probes/automation/run', asyncRoute(async (req, res) => {
    await sub2api.adminToken();
    if (req.query.wait === 'true') {
      const result = await keyProbes.reconcileAutomation();
      audit(db, req, 'key_probe.automation_run', 'key_probe', result.runId, {
        disabled: result.disabled,
        reenabled: result.reenabled,
        disableFailed: result.disableFailed,
        enableFailed: result.enableFailed
      });
      return res.json(result);
    }
    const jobId = queue.enqueue('key_probe_automation', { priority: 10 });
    audit(db, req, 'key_probe.automation_enqueue', 'key_probe', null, { jobId });
    return res.status(202).json({ jobId });
  }));

  api.get('/key-ttft-alerts/config', (_req, res) => res.json({
    settings: keyTtftAlerts.settings(),
    channels: notifications.listChannels()
  }));
  api.put('/key-ttft-alerts/config', (req, res) => {
    const settings = keyTtftAlerts.saveSettings(
      validate(keyTtftAlertSettingsSchema, req.body || {})
    );
    audit(db, req, 'key_ttft_alert.settings_update', 'key_ttft_alert', null, { settings });
    res.json({ settings });
  });
  api.post('/key-ttft-alerts/evaluate', asyncRoute(async (req, res) => {
    if (req.query.wait === 'true') {
      const result = await keyTtftAlerts.evaluate();
      audit(db, req, 'key_ttft_alert.evaluate', 'key_ttft_alert', null, result);
      return res.json(result);
    }
    const jobId = queue.enqueue('key_ttft_alert_evaluation', {
      priority: 15,
      dedupe: false
    });
    audit(db, req, 'key_ttft_alert.evaluate_enqueue', 'key_ttft_alert', null, { jobId });
    return res.status(202).json({ jobId });
  }));

  api.get('/sub2api/channels', asyncRoute(async (_req, res) => res.json(await mappings.channels())));
  api.get('/sub2api/groups', asyncRoute(async (_req, res) => res.json(await mappings.groups())));
  api.get('/sub2api/status', (_req, res) => res.json(mappings.status()));
  api.get('/sub2api/admin-api-key', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(transfers.sub2apiAdminApiKeyStatus());
  });
  api.put('/sub2api/admin-api-key', auth.requireRecentReauth(), asyncRoute(async (req, res) => {
    const input = validate(sub2apiAdminApiKeySchema, req.body || {});
    const verification = await sub2api.verifyAdminApiKey(input.adminApiKey);
    const status = transfers.saveSub2ApiAdminApiKey(input.adminApiKey, verification);
    sub2api.setAdminApiKey?.(input.adminApiKey, 'verified');
    audit(db, req, 'sub2api.admin_api_key.update', 'sub2api', null, {
      source: status.source,
      verifiedAt: verification.verifiedAt,
      capabilities: verification.capabilities
    });
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ...status, verification });
  }));
  api.delete('/sub2api/admin-api-key', auth.requireRecentReauth(), (req, res) => {
    const result = transfers.deleteSub2ApiAdminApiKey();
    const fallbackKey = transfers.sub2apiAdminApiKey();
    sub2api.setAdminApiKey?.(fallbackKey);
    audit(db, req, 'sub2api.admin_api_key.delete', 'sub2api', null, {
      deletedStoredKey: result.deleted,
      fallbackSource: result.status.source
    });
    res.setHeader('Cache-Control', 'no-store');
    res.json(result.status);
  });
  api.get('/sub2api/accounts/pool-config-targets', asyncRoute(async (req, res) => {
    const targets = await sub2apiPoolConfigTargets(sub2api, {
      accessToken: req.auth?.upstreamTokens?.accessToken || null
    });
    res.setHeader('Cache-Control', 'no-store');
    res.json({ count: targets.accountIds.length, accountTypes: targets.accountTypes });
  }));
  api.post('/sub2api/accounts/pool-config', asyncRoute(async (req, res) => {
    const input = validate(sub2apiPoolConfigSchema, req.body || {});
    const result = await updateSub2apiPoolConfig(sub2api, input, {
      accessToken: req.auth?.upstreamTokens?.accessToken || null
    });
    audit(db, req, 'sub2api.pool_config.bulk_update', 'sub2api_account', null, {
      targetCount: result.targetCount,
      success: result.success,
      failed: result.failed,
      retryCount: result.retryCount,
      retryStatusCodes: result.retryStatusCodes
    });
    res.setHeader('Cache-Control', 'no-store');
    res.json(result);
  }));
  api.get('/latency-samples', (req, res) => res.json(latencySamples.query(req.query)));
  api.get('/request-error-mappings', (req, res) => res.set('Cache-Control', 'no-store').json(latencySamples.requestErrorMappings(req.query)));
  api.post('/billing-samples/refresh', asyncRoute(async (req, res) => {
    latencySamples.query(req.body || {});
    res.set('Cache-Control', 'no-store').json(await sync.refreshBillingSamples(req.body));
  }));
  api.get('/sub2api/comparisons', asyncRoute(async (req, res) => res.json(await mappings.comparisons({
    connectionId: req.query.connectionId || null
  }))));
  api.post('/sub2api/step-up', sub2apiStepUpLimiter, asyncRoute(async (req, res) => {
    const input = validate(sub2apiStepUpSchema, req.body || {});
    const result = await sub2api.verifyStepUp(req.auth?.upstreamTokens?.accessToken, input.code);
    audit(db, req, 'sub2api.step_up.verify', 'sub2api', null, { expiresIn: result.expiresIn });
    res.setHeader('Cache-Control', 'no-store');
    res.json(result);
  }));
  api.post('/sub2api/auto-mappings', asyncRoute(async (req, res) => {
    const input = validate(autoMappingSchema, req.body || {});
    const result = await mappings.autoMappings(input, {
      accessToken: req.auth?.upstreamTokens?.accessToken || null
    });
    if (input.mode === 'apply') {
      await alerts.evaluateAll();
      audit(db, req, 'sub2api.auto_mappings.apply', 'sub2api', null, { summary: result.summary });
    }
    res.json(result);
  }));
  api.post('/sub2api/comparisons/refresh', asyncRoute(async (req, res) => {
    const result = await mappings.refreshComparisons({
      connectionId: req.body?.connectionId || null,
      force: true
    });
    await alerts.evaluateAll();
    audit(db, req, 'sub2api.comparisons.refresh', 'sub2api', null, { summary: result.summary });
    res.json(result);
  }));
  api.get('/sub2api/channel-monitors', asyncRoute(async (_req, res) => res.json(await mappings.channelMonitors())));
  api.get('/reconciliations', (req, res) => res.json({ items: mappings.listReconciliations({
    mappingId: req.query.mappingId,
    limit: Number(req.query.limit || 200)
  }) }));
  api.post('/mappings/:id/reconcile', asyncRoute(async (req, res) => {
    if (req.query.wait === 'false') {
      mappings.get(req.params.id);
      const jobId = queue.enqueue('reconciliation', {
        connectionId: mappings.get(req.params.id).connection_id,
        payload: { ...(req.body || {}), mappingId: req.params.id },
        dedupe: false
      });
      audit(db, req, 'reconciliation.enqueue', 'mapping', req.params.id, { jobId });
      return res.status(202).json({ jobId });
    }
    const result = await mappings.reconcile(req.params.id, req.body || {});
    audit(db, req, 'reconciliation.run', 'mapping', req.params.id, { status: result.status, differenceRatio: result.difference_ratio });
    return res.json(result);
  }));

  api.get('/credentials/lifecycle', (_req, res) => res.json({ items: credentials.listLifecycle() }));
  api.get('/providers/:id/credential-backups', (req, res) => res.json({ items: credentials.listBackups(req.params.id) }));
  api.post('/providers/:id/credentials/rotate', auth.requireRecentReauth(), asyncRoute(async (req, res) => {
    const input = validate(credentialRotationSchema, req.body);
    const result = await credentials.rotate(req.params.id, input.credentials, input);
    audit(db, req, 'credential.rotate', 'provider', req.params.id, { backupId: result.backupId, fields: result.fields.map((field) => field.name) });
    queue.enqueue('provider_sync', { connectionId: req.params.id, priority: 30 });
    res.json(result);
  }));
  api.post('/providers/:id/credentials/rollback/:backupId', auth.requireRecentReauth(), (req, res) => {
    const result = credentials.rollback(req.params.id, req.params.backupId);
    audit(db, req, 'credential.rollback', 'provider', req.params.id, { backupId: req.params.backupId });
    res.json(result);
  });
  api.post('/credentials/master-secret/rotate', auth.requireRecentReauth(), (req, res) => {
    const result = credentials.reencryptMasterSecret(req.body?.newSecret);
    audit(db, req, 'credential.master_secret_rotate', 'credential', null, { reencrypted: result.reencrypted });
    res.json(result);
  });

  api.get('/settings', (_req, res) => res.json(transfers.settings()));
  api.put('/settings', (req, res) => {
    const previousOfficialPrices = transfers.settings().officialModelPrices;
    const settings = transfers.saveSettings(req.body || {});
    const officialPricesChanged = Object.prototype.hasOwnProperty.call(req.body || {}, 'officialModelPrices') &&
      JSON.stringify(previousOfficialPrices) !== JSON.stringify(settings.officialModelPrices);
    let dynamicRateSyncCount = 0;
    if (officialPricesChanged) {
      const dynamicProviders = db.prepare(`
        SELECT id FROM provider_connections
        WHERE enabled = 1 AND adapter_type = 'new-api'
          AND (
            json_extract(type_config_json, '$.dynamicRouteRate') = 1 OR
            json_extract(type_config_json, '$.dynamicRouteRate.enabled') = 1
          )
      `).all();
      const updatedAt = nowIso();
      db.prepare(`
        UPDATE provider_dynamic_route_rates
        SET selected_multiplier = NULL, sample_count = 0,
          min_multiplier = NULL, median_multiplier = NULL, p90_multiplier = NULL,
          max_multiplier = NULL, weighted_average_multiplier = NULL,
          latest_multiplier = NULL, status = 'recalculation_required', updated_at = ?
        WHERE connection_id IN (
          SELECT id FROM provider_connections
          WHERE adapter_type = 'new-api'
            AND (
              json_extract(type_config_json, '$.dynamicRouteRate') = 1 OR
              json_extract(type_config_json, '$.dynamicRouteRate.enabled') = 1
            )
        )
      `).run(updatedAt);
      for (const provider of dynamicProviders) {
        queue.enqueue('provider_sync', { connectionId: provider.id, priority: 20 });
      }
      dynamicRateSyncCount = dynamicProviders.length;
    }
    audit(db, req, 'settings.update', 'settings', null, {
      keys: Object.keys(req.body || {}),
      dynamicRateSyncCount
    });
    res.json(settings);
  });
  api.post('/imports/preview', (req, res) => res.json(transfers.previewImport(req.body || {})));
  api.post('/imports/apply', auth.requireRecentReauth(), (req, res) => {
    const result = transfers.applyImport(req.body || {});
    for (const item of result.results || []) {
      if (item.providerId && providers.get(item.providerId).enabled) queue.enqueue('provider_sync', { connectionId: item.providerId, priority: 5 });
    }
    audit(db, req, 'import.apply', 'import', result.id, { format: result.format, created: result.created, updated: result.updated });
    res.json(result);
  });
  api.get('/exports/config', (req, res) => {
    const payload = transfers.exportConfiguration();
    audit(db, req, 'export.configuration', 'export', null, { providerCount: payload.providers.length });
    res.setHeader('Content-Disposition', 'attachment; filename="provider-monitor-config.json"');
    res.json(payload);
  });
  api.get('/exports/env', (req, res) => {
    audit(db, req, 'export.environment_template', 'export', null);
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="provider-monitor-import.env"');
    res.send(transfers.exportEnvironmentTemplate());
  });
  api.get('/exports/:kind.csv', (req, res) => {
    const content = transfers.exportCsv(req.params.kind);
    audit(db, req, 'export.csv', 'export', req.params.kind);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="provider-monitor-${req.params.kind}.csv"`);
    res.send(content);
  });
  api.get('/exports/credential-profiles', (req, res) => {
    const includeSecrets = req.query.includeSecrets === 'true';
    if (includeSecrets) return auth.requireRecentReauth()(req, res, () => {
      const items = transfers.credentialProfiles({ includeSecrets: true });
      audit(db, req, 'export.credential_profiles_sensitive', 'export', null, { count: items.length });
      res.json({ items });
    });
    return res.json({ items: transfers.credentialProfiles() });
  });
  api.post('/exports/disaster-bundle', auth.requireRecentReauth(), (req, res) => {
    const bundle = transfers.exportDisasterBundle(req.body?.password);
    audit(db, req, 'export.disaster_bundle', 'export', null, { schema: bundle.schema });
    res.json(bundle);
  });
  api.post('/imports/disaster-bundle', auth.requireRecentReauth(), (req, res) => {
    const decoded = transfers.decodeDisasterBundle(req.body?.bundle, req.body?.password);
    const result = transfers.applyImport({ format: 'provider-monitor', content: decoded });
    if (decoded.settings) transfers.saveSettings(decoded.settings);
    const restored = transfers.restoreDisasterConfiguration(decoded, result);
    sub2api.setAdminApiKey?.(transfers.sub2apiAdminApiKey());
    for (const item of result.results || []) {
      if (item.providerId && providers.get(item.providerId).enabled) queue.enqueue('provider_sync', { connectionId: item.providerId, priority: 5 });
    }
    audit(db, req, 'import.disaster_bundle', 'import', result.id, {
      created: result.created,
      updated: result.updated,
      restored
    });
    res.json({ ...result, restored });
  });
  api.get('/backups', (_req, res) => res.json({ items: transfers.listBackups() }));
  api.post('/backups', auth.requireRecentReauth(), asyncRoute(async (req, res) => {
    const backup = await transfers.backupDatabase(req.body?.label);
    audit(db, req, 'backup.create', 'backup', backup.filename, { size: backup.size });
    res.status(201).json(backup);
  }));
  api.get('/backup-targets', (_req, res) => res.json({ items: backups.listTargets() }));
  api.post('/backup-targets', auth.requireRecentReauth(), (req, res) => {
    const target = backups.saveTarget(validate(backupTargetSchema, req.body || {}));
    audit(db, req, 'backup_target.create', 'backup_target', target.id, { name: target.name, type: target.type });
    res.status(201).json(target);
  });
  api.put('/backup-targets/:id', auth.requireRecentReauth(), (req, res) => {
    const input = validate(backupTargetSchema.partial(), req.body || {});
    const target = backups.saveTarget(input, req.params.id);
    audit(db, req, 'backup_target.update', 'backup_target', target.id, { name: target.name, type: target.type });
    res.json(target);
  });
  api.delete('/backup-targets/:id', auth.requireRecentReauth(), (req, res) => {
    backups.deleteTarget(req.params.id);
    audit(db, req, 'backup_target.delete', 'backup_target', req.params.id);
    res.status(204).end();
  });
  api.post('/backup-targets/:id/test', auth.requireRecentReauth(), asyncRoute(async (req, res) => {
    const result = await backups.runTarget(req.params.id, 'target-test');
    audit(db, req, 'backup_target.test', 'backup_target', req.params.id, { status: result.status, location: result.location });
    res.json(result);
  }));
  api.get('/backup-runs', (req, res) => res.json({ items: backups.listRuns(req.query.limit) }));
  api.post('/backups/remote', auth.requireRecentReauth(), asyncRoute(async (req, res) => {
    const targetIds = Array.isArray(req.body?.targetIds) ? req.body.targetIds : null;
    const results = await backups.runAll(targetIds, req.body?.label || 'manual');
    const items = results.map((result) => result.status === 'fulfilled'
      ? { status: 'succeeded', value: result.value }
      : { status: 'failed', error: { code: result.reason?.code || 'BACKUP_UPLOAD_FAILED', message: redactText(result.reason?.message) } });
    audit(db, req, 'backup.remote', 'backup', null, { targetIds, results: items.map((item) => item.status) });
    res.json({ items });
  }));

  api.get('/audit-logs', (req, res) => res.json(auditLogList(db, req.query)));
  api.get('/audit', (req, res) => res.json(auditLogList(db, req.query)));
  app.use('/api', api);

  const nodeModules = path.join(config.projectRoot, 'node_modules');
  app.use('/vendor/echarts', express.static(path.join(nodeModules, 'echarts', 'dist'), { maxAge: '7d' }));
  app.use('/vendor/lucide', express.static(path.join(nodeModules, 'lucide', 'dist', 'umd'), { maxAge: '7d' }));
  app.use(express.static(path.join(config.projectRoot, 'public'), {
    maxAge: 0,
    setHeaders: (res) => res.setHeader('Cache-Control', 'no-store, max-age=0')
  }));
  app.get('/{*splat}', (req, res, next) => {
    if (req.path.startsWith('/api/') || req.path === '/metrics') return next();
    return res.sendFile(path.join(config.projectRoot, 'public', 'index.html'));
  });

  app.use((req, _res, next) => next(new AppError('NOT_FOUND', 'Route was not found', { status: 404 })));
  app.use((error, req, res, _next) => {
    const status = error.status || 500;
    if (status >= 500 && config.env !== 'test') {
      console.error(JSON.stringify({ level: 'error', requestId: req.id, message: redactText(error.message), code: error.code, path: req.path }));
    }
    res.status(status).json(errorResponse(error));
  });

  const cronTasks = [];
  let backgroundStarted = false;
  const enqueueDueKeyProbes = () => {
    const accountIds = keyProbes.dueAccountIds();
    if (accountIds.length === 0) return null;
    return queue.enqueue('key_probe_run', {
      payload: { triggerType: 'scheduled', accountIds },
      priority: -3
    });
  };
  const enqueueKeyProbeAutomation = () => {
    if (!keyProbes.settings().autoControlEnabled) return null;
    return queue.enqueue('key_probe_automation', { priority: -2 });
  };
  const enqueueKeyTtftAlerts = () => {
    if (!keyTtftAlerts.settings().enabled) return null;
    return queue.enqueue('key_ttft_alert_evaluation', { priority: -2 });
  };
  const startBackground = () => {
    if (backgroundStarted) return;
    backgroundStarted = true;
    balances.start();
    queue.start();
    enqueueSub2ApiRefresh();
    queue.enqueue('scheduled_automation', { priority: -1 });
    if (accountMonitor.syncDue()) {
      queue.enqueue('account_monitor_sync', { priority: -2 });
    }
    if (accountMonitor.probeDue()) {
      queue.enqueue('account_monitor_probe', {
        payload: { triggerType: 'scheduled' },
        priority: -3
      });
    }
    enqueueDueKeyProbes();
    enqueueKeyProbeAutomation();
    enqueueKeyTtftAlerts();
    cronTasks.push(cron.schedule('* * * * *', () => {
      const due = db.prepare(`
        SELECT id FROM provider_connections
        WHERE enabled = 1 AND (next_check_at IS NULL OR next_check_at <= ?)
      `).all(nowIso());
      for (const provider of due) queue.enqueue('provider_sync', { connectionId: provider.id });
      queue.enqueue('alert_evaluation', { priority: -1 });
      queue.enqueue('scheduled_automation', { priority: -1 });
      if (accountMonitor.syncDue()) {
        queue.enqueue('account_monitor_sync', { priority: -2 });
      }
      if (accountMonitor.probeDue()) {
        queue.enqueue('account_monitor_probe', {
          payload: { triggerType: 'scheduled' },
          priority: -3
        });
      }
      enqueueDueKeyProbes();
      enqueueKeyProbeAutomation();
      enqueueKeyTtftAlerts();
    }, { timezone: config.timezone }));
    cronTasks.push(cron.schedule('17 3 * * *', () => {
      queue.enqueue('snapshot_retention', { priority: -5 });
    }, { timezone: config.timezone }));
    cronTasks.push(cron.schedule('15 9 * * *', () => {
      for (const connectionId of checkins.dueConnections()) {
        queue.enqueue('provider_checkin', { connectionId, priority: 5 });
      }
    }, { timezone: config.timezone }));
    cronTasks.push(cron.schedule('25 2 * * *', () => {
      for (const provider of providers.list().filter((item) => item.enabled && item.capabilities?.priceCatalog)) {
        queue.enqueue('catalog_sync', { connectionId: provider.id, priority: -3 });
      }
    }, { timezone: config.timezone }));
    cronTasks.push(cron.schedule('45 3 * * *', () => {
      for (const mapping of mappings.list().filter((item) => item.enabled && item.config?.autoReconcile)) {
        queue.enqueue('reconciliation', {
          connectionId: mapping.connection_id,
          payload: { mappingId: mapping.id },
          priority: -3,
          dedupe: false
        });
      }
    }, { timezone: config.timezone }));
    cronTasks.push(cron.schedule('*/5 * * * *', () => {
      if (mappings.list().some((item) => item.enabled)) {
        queue.enqueue('sub2api_mapping_sync', { priority: -2 });
      }
    }, { timezone: config.timezone }));
    cronTasks.push(cron.schedule('35 3 * * *', () => {
      const targetIds = backups.listTargets().filter((target) => target.enabled).map((target) => target.id);
      if (targetIds.length > 0) {
        queue.enqueue('remote_backup', { payload: { targetIds, label: 'scheduled' }, priority: -5 });
      }
    }, { timezone: config.timezone }));
  };
  const close = async () => {
    for (const task of cronTasks) task.stop();
    await queue.stop();
    await balances.stop();
    auth.close();
    db.close();
  };

  app.locals.services = {
    config, db, providers, queries, notifications, alerts, automation, analysis,
    keyHealth, catalog, checkins, mappings, credentials, transfers, sub2api,
    metrics, auth, queue, sync, balances, detection, backups, retention, rechargeLinks,
    simulations, accountMonitor, poolGuardOAuthProbe, keyProbes, keyTtftAlerts, grossProfit, dailyCosts
  };
  app.locals.startBackground = startBackground;
  app.locals.close = close;
  if (options.startBackground) startBackground();
  return app;
}

function startServer() {
  const app = createApplication({ startBackground: true });
  const config = app.locals.services.config;
  const server = app.listen(config.port, config.bindHost, () => {
    console.log(`Provider Monitor listening on http://${config.bindHost}:${config.port}`);
  });
  const shutdown = async () => {
    server.close(async () => {
      await app.locals.close();
      process.exit(0);
    });
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
  return { app, server };
}

if (require.main === module) startServer();

module.exports = {
  createApplication,
  startServer,
  validate,
  providerSchema
};
