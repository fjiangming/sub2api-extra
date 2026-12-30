'use strict';

const http = require('http');
const path = require('node:path');
const { loadConfig, resolveDataDir } = require('./config');
const { createDatabase } = require('./db');
const { RuntimeSettingsStore } = require('./runtime-settings-store');
const { CostLedgerStore } = require('./cost-ledger-store');
const { DailyProfitStore } = require('./daily-profit-store');
const { AccountingStore } = require('./accounting-store');
const { AccountingService } = require('./services/accounting-service');
const { CashFlowService } = require('./services/cash-flow-service');
const { UserMessageStore } = require('./user-message-store');
const { AuthService } = require('./auth');
const { SchemaInspector } = require('./schema-inspector');
const { Sub2ApiClient } = require('./sub2api-client');
const { ProviderMonitorClient } = require('./provider-monitor-client');
const { LatencyTelemetryStore } = require('./latency-telemetry-store');
const { LatencyService } = require('./services/latency-service');
const { RequestErrorsService } = require('./services/request-errors-service');
const { MetricsService } = require('./services/metrics-service');
const { UserProfilesService } = require('./services/user-profiles-service');
const { CostAnalysisService } = require('./services/cost-analysis-service');
const { DailyProfitService } = require('./services/daily-profit-service');
const { SupplierGroupStore } = require('./supplier-group-store');
const { SupplierGroupSource } = require('./services/supplier-group-source');
const { SupplierGroupService } = require('./services/supplier-group-service');
const { UserMessagesService } = require('./services/user-messages-service');
const { BillingRecoveryService } = require('./services/billing-recovery-service');
const { BillingRecoveryStore } = require('./billing-recovery-store');
const { BillingImportStore } = require('./billing-import-store');
const { BillingImportSource } = require('./services/billing-import-source');
const { BillingImportLogs } = require('./services/billing-import-logs');
const { BillingImportService } = require('./services/billing-import-service');
const { StorageService } = require('./services/storage-service');
const { RetentionService } = require('./services/retention-service');
const { CleanupScheduler } = require('./services/cleanup-scheduler');
const { SystemSettingsService } = require('./services/system-settings-service');
const { createApp } = require('./app');
const { DomainAccessStore } = require('./domain-access-store');
const { DomainAccessSource } = require('./services/domain-access-source');
const { DomainAccessService } = require('./services/domain-access-service');
const { GroupMonitorStore } = require('./group-monitor-store');
const { PoolGuardStore } = require('./pool-guard-store');
const { PoolGuardService } = require('./services/pool-guard/service');
const { PoolGuardSource } = require('./services/pool-guard/source');
const { GroupMonitorSource } = require('./services/group-monitor-source');
const { GroupMonitorService } = require('./services/group-monitor-service');
const { ConversationLogStore } = require('./conversation-log-store');
const { ConversationArchiveService } = require('./services/conversation-archive-service');
const { ConversationPushStore } = require('./conversation-push-store');
const { ConversationPushSupervisor } = require('./services/conversation-push-supervisor');
const { ConversationCompactionService } = require('./services/conversation-compaction-service');
const { ConversationCleanupService } = require('./services/conversation-cleanup-service');
const { ConversationRepairService } = require('./services/conversation-repair-service');
const { ConversationReadService } = require('./services/conversation-read-service');
const { ConversationExportService } = require('./services/conversation-export-service');

async function main() {
  const settingsStore = new RuntimeSettingsStore(resolveDataDir());
  const runtimeSettings = await settingsStore.initialize();
  const config = loadConfig(process.env, runtimeSettings);
  let conversations = null;
  const conversationStore = new ConversationLogStore(config.dataDir, { timezone: config.sub2apiTimezone });
  try { conversations = conversationStore.initialize(); }
  catch { conversationStore.close(); console.warn('conversation archive unavailable: CONVERSATION_INITIALIZATION_FAILED'); }
  let conversationCompaction = null;
  let conversationPush = null;
  const conversationArchive = conversations ? new ConversationArchiveService(conversations, { canWork: () => !conversationCompaction?.busy,
    onActivity: () => conversationPush?.refreshPriority() }) : null;
  if (conversationArchive) conversationArchive.start().catch(() => console.warn('conversation processor unavailable: CONVERSATION_PROCESSOR_START_FAILED'));
  let conversationCleanup = null;
  let conversationRepair = null;
  const conversationPushForegroundAvailable = () => !conversationCompaction?.busy && !conversationCleanup?.child && !conversationRepair?.busy && !conversationRead?.active && !conversationRead?.queue.length && !conversationRead?.draining
    && !conversationExport?.active && !conversationExport?.queue.length && !conversationExport?.draining;
  const conversationPushCleanupAvailable = () => conversationPushForegroundAvailable() && !conversationArchive?.busy && !conversationArchive?.processingBusy;
  if (conversations) {
    try { conversationPush = new ConversationPushSupervisor(new ConversationPushStore(conversations).initialize(), {
      canWork: conversationPushForegroundAvailable,
      canCleanup: conversationPushCleanupAvailable
    }); }
    catch { console.warn('conversation push unavailable: CONVERSATION_PUSH_INITIALIZATION_FAILED'); }
  }
  if (conversations) {
    try { conversationCleanup = new ConversationCleanupService(conversations, { canWork: () => !conversationCompaction?.busy && !conversationArchive?.busy && !conversationArchive?.processingBusy }); }
    catch { console.warn('conversation cleanup unavailable: CONVERSATION_CLEANUP_INITIALIZATION_FAILED'); }
  }
  if (conversations) {
    try { conversationRepair = new ConversationRepairService(conversations,{canWork:() => !conversationCompaction?.busy && conversationArchive?.idleForHistory && !conversationCleanup?.child
      && !conversationRead?.active && !conversationRead?.queue.length && !conversationRead?.draining
      && !conversationExport?.active && !conversationExport?.queue.length && !conversationExport?.draining}); }
    catch { console.warn('conversation repair unavailable: CONVERSATION_REPAIR_INITIALIZATION_FAILED'); }
  }
  const conversationRead = conversations ? new ConversationReadService(conversations, {
    configured:Boolean(config.conversationLogs?.token),
    canWork:() => !conversationCompaction?.busy && !conversationArchive?.busy && !conversationArchive?.processingBusy && !conversationCleanup?.child && !conversationRepair?.busy
  }) : null;
  const database = createDatabase(config);
  const groupMonitorStore = new GroupMonitorStore(config.dataDir, { key: settingsStore.key });
  let groupMonitor = null;
  try {
    groupMonitorStore.initialize();
    groupMonitor = new GroupMonitorService({ config, store: groupMonitorStore, source: new GroupMonitorSource({ pool: database.read, config }) });
  } catch {
    groupMonitorStore.close();
    console.warn('group monitor unavailable: GROUP_MONITOR_INITIALIZATION_FAILED');
  }
  const sub2api = new Sub2ApiClient(config);
  const providerMonitor = new ProviderMonitorClient(config);
  const billingRecoveryStore = new BillingRecoveryStore(path.join(config.dataDir, 'billing-recovery'));
  billingRecoveryStore.initialize();
  const billingRecovery = new BillingRecoveryService({ config, sub2api, providerMonitor, store: billingRecoveryStore });
  const telemetry = new LatencyTelemetryStore(config);
  try { telemetry.initialize(); } catch (error) {
    telemetry.close();
    telemetry.lastError = error.code || 'TELEMETRY_INITIALIZATION_FAILED';
    console.warn(`latency telemetry unavailable: ${telemetry.lastError}`);
  }
  const poolGuardStore = new PoolGuardStore(config.dataDir);
  let poolGuard = null;
  try {
    poolGuardStore.initialize();
    poolGuard = new PoolGuardService({ config, store: poolGuardStore, provider: providerMonitor, telemetry,
      source: new PoolGuardSource({ pool: database.read, config }) });
  } catch {
    poolGuardStore.close();
    console.warn('pool guard unavailable: POOL_GUARD_INITIALIZATION_FAILED');
  }
  const costStore = new CostLedgerStore(config.dataDir);
  await costStore.initialize();
  const messageStore = new UserMessageStore(config.dataDir);
  await messageStore.initialize();
  const messages = new UserMessagesService({ config, store: messageStore, sub2api });
  const domainStore = new DomainAccessStore(config.dataDir, { timezone: config.sub2apiTimezone });
  let domainAccess = null;
  try {
    domainStore.initialize();
    domainAccess = new DomainAccessService({ config, store: domainStore,
      source: new DomainAccessSource({ pool: database.read }), messages });
  } catch {
    domainStore.close();
    console.warn('domain access unavailable: DOMAIN_STORE_INITIALIZATION_FAILED');
  }
  const auth = new AuthService(config, {
    onAdminToken: (token, expiresAt) => sub2api.setRuntimeToken(token, expiresAt),
    onAdminTokenCleared: (token) => sub2api.clearRuntimeToken(token)
  });
  const conversationExport = conversations ? new ConversationExportService(conversations,auth,{
    canWork:() => !conversationCompaction?.busy && conversationArchive?.idleForHistory && !conversationCleanup?.child && !conversationRepair?.busy
      && !conversationRead?.active && !conversationRead?.queue.length && !conversationRead?.draining
  }) : null;
  if (conversations) {
    try { conversationCompaction = new ConversationCompactionService(conversations, {
      canStart: () => !conversationArchive?.busy && !conversationArchive?.processingBusy && !conversationCleanup?.child && !conversationRepair?.busy
        && !conversationPush?.pending?.size
        && !conversationRead?.active && !conversationRead?.queue.length && !conversationRead?.draining
        && !conversationExport?.active && !conversationExport?.queue.length && !conversationExport?.draining
    }); }
    catch { console.warn('conversation compaction unavailable: COMPACTION_INITIALIZATION_FAILED'); }
  }
  const inspector = new SchemaInspector(database.read);
  const billingImportStore = new BillingImportStore(billingRecoveryStore);
  billingImportStore.initialize();
  const billingImports = new BillingImportService({ store: billingImportStore, recovery: billingRecovery,
    source: new BillingImportSource({ pool: database.read, inspector, recovery: billingRecovery,
      logs: new BillingImportLogs(config.billingLogDir) }) });
  billingImports.start();
  const metrics = new MetricsService(database.read, inspector, config);
  const profiles = new UserProfilesService(database.read, inspector, config);
  const latency = new LatencyService({ pool: database.read, inspector, config, providerMonitor, telemetry });
  const requestErrors = new RequestErrorsService({ pool: database.read, inspector, config, providerMonitor, telemetry });
  const costAnalysis = new CostAnalysisService({
    pool: database.read,
    inspector,
    config,
    store: costStore,
    providerMonitor,
    sub2api
  });
  const dailyProfitStore = new DailyProfitStore(config.dataDir);
  dailyProfitStore.initialize();
  const dailyProfit = new DailyProfitService({ analysis: costAnalysis, store: dailyProfitStore, config,
    readPoolMaintenance: range => cashFlow.poolMaintenanceByDay(range) });
  const supplierGroupStore = new SupplierGroupStore(config.dataDir);
  let supplierGroups = null;
  try {
    supplierGroupStore.initialize();
    supplierGroups = new SupplierGroupService({ source: new SupplierGroupSource({ pool: database.read, config }),
      store: supplierGroupStore, providerMonitor, sub2api, config });
  } catch { console.warn('supplier group costs unavailable: STORE_INITIALIZATION_FAILED'); }
  const accountingStore = new AccountingStore(config.dataDir, AccountingService.scope(config));
  accountingStore.initialize();
  const accounting = new AccountingService({ pool: database.read, inspector, config,
    store: accountingStore, ledger: costStore, analysis: costAnalysis, dailyProfit });
  const cashFlow = new CashFlowService({ pool: database.read, inspector, config, store: accountingStore,
    ledger: costStore, analysis: costAnalysis, accounting });
  const storage = new StorageService(database.read, inspector, config);
  const retention = new RetentionService({
    readPool: database.read,
    maintenancePool: database.maintenance,
    inspector,
    sub2api,
    config
  });
  const scheduler = new CleanupScheduler({ retention, config });
  const settings = new SystemSettingsService({
    config,
    database,
    settingsStore,
    inspector,
    storage,
    retention,
    scheduler,
    sub2api
  });
  const app = createApp({
    config, database, auth, inspector, metrics, profiles, latency, requestErrors, telemetry, costAnalysis, dailyProfit, supplierGroups, providerMonitor, accounting, cashFlow, messages, domainAccess, groupMonitor, poolGuard, conversations, conversationArchive, conversationRead, conversationExport, conversationPush, conversationCleanup, conversationRepair, conversationCompaction, billingRecovery, billingImports, storage, retention, scheduler, sub2api, settings
  });
  const server = http.createServer(app);
  server.requestTimeout = 120000;
  server.headersTimeout = 65000;
  server.keepAliveTimeout = 5000;

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(config.port, config.bindHost, resolve);
  });
  storage.start();
  scheduler.start();
  dailyProfit.start();
  supplierGroups?.start();
  cashFlow.start();
  billingRecovery.start();
  domainAccess?.start();
  groupMonitor?.start();
  poolGuard?.start();
  conversationPush?.start();
  conversationCleanup?.start();
  conversationRepair?.start();
  conversationRead?.start();
  console.info(`operations-center listening on http://${config.bindHost}:${config.port}`);

  let stopping = false;
  const shutdown = async (signal) => {
    if (stopping) return;
    stopping = true;
    console.info(`operations-center shutting down (${signal})`);
    scheduler.stop();
    await poolGuard?.stop();
    await conversationCompaction?.stop();
    await groupMonitor?.stop();
    await conversationExport?.stop();
    await conversationRead?.stop();
    await conversationCleanup?.stop();
    await conversationRepair?.stop();
    await conversationPush?.stop();
    await conversationArchive?.stop();
    await domainAccess?.stop();
    await dailyProfit.stop();
    await supplierGroups?.stop();
    await cashFlow.stop();
    await billingImports.stop();
    await billingRecovery.stop();
    storage.stop();
    auth.close();
    await new Promise((resolve) => server.close(resolve));
    dailyProfitStore.close();
    supplierGroupStore.close();
    accountingStore.close();
    domainStore.close();
    groupMonitorStore.close();
    poolGuardStore.close();
    conversations?.close();
    billingRecoveryStore.close();
    telemetry.close();
    await database.close();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM').then(() => process.exit(0)));
  process.on('SIGINT', () => shutdown('SIGINT').then(() => process.exit(0)));
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}

module.exports = { main };
