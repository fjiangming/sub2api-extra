'use strict';

const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const test = require('node:test');
const {
  defaultPlatformTest,
  loadConfig,
  validateAdminConfiguration,
  validateTestConfig
} = require('../src/config');
const { defaultTests, temporaryDirectory } = require('./helpers');

function env(t, overrides = {}) {
  return {
    NODE_ENV: 'test',
    DEGRADATION_DETECTOR_DATA_DIR: temporaryDirectory(t),
    SUB2API_BASE_URL: 'https://sub2api.example.test/',
    ...overrides
  };
}

test('runtime configuration only requires the Sub2API connection', (t) => {
  const config = loadConfig(env(t, {
    DEGRADATION_DETECTOR_TESTS_JSON: '{this-is-ignored',
    DEGRADATION_DETECTOR_GROUP_KEYS_JSON: '{also-ignored'
  }));
  assert.equal(config.sub2apiBaseUrl, 'https://sub2api.example.test');
  assert.equal(config.scheduleTimezone, 'Asia/Shanghai');
  assert.equal(config.concurrency, 2);
  assert.equal(config.requestTimeoutMs, 30 * 60 * 1000);
  assert.equal(config.recoveryRetries, 2);
  assert.equal(config.recoveryTimeoutMs, 3600000);
  assert.equal(config.listHistoryLimit, 60);
  assert.equal(config.listHistoryLimit, config.historyLimit);
  assert.equal(config.tests, undefined);
  assert.equal(config.groupKeys, undefined);
});

test('production requires a valid Sub2API URL and rejects demo mode', (t) => {
  assert.throws(() => loadConfig(env(t, {
    NODE_ENV: 'production',
    SUB2API_BASE_URL: ''
  })), /必须配置 SUB2API_BASE_URL/);
  assert.throws(() => loadConfig(env(t, {
    NODE_ENV: 'production',
    DEGRADATION_DETECTOR_DEMO_MODE: 'true'
  })), /生产环境禁止/);
  assert.throws(() => loadConfig(env(t, {
    SUB2API_BASE_URL: 'file:///etc/passwd'
  })), /不支持的 URL 协议/);
});

test('Sub2API database statistics are optional and connection errors omit credentials', (t) => {
  assert.equal(loadConfig(env(t)).sub2apiDatabaseUrl, '');
  const connection = 'postgresql://stats_reader:secret@postgres:5432/sub2api?sslmode=disable';
  assert.equal(loadConfig(env(t, { SUB2API_DATABASE_URL: connection })).sub2apiDatabaseUrl, connection);
  for (const invalid of ['https://stats_reader:secret@example.test/sub2api', 'postgresql://reader:secret@postgres', 'not-a-url']) {
    assert.throws(() => loadConfig(env(t, { SUB2API_DATABASE_URL: invalid })),
      (error) => /SUB2API_DATABASE_URL/.test(error.message) && !/secret|stats_reader/.test(error.message));
  }
});

test('platform test validation covers regex and protocol-output combinations', () => {
  const parsed = validateTestConfig('openai', defaultTests.openai);
  assert.equal(parsed.output_type, 'html');
  assert.equal(parsed.max_output_tokens, 16384);
  assert.equal(parsed.validation.version, 2);
  assert.deepEqual(parsed.validation.rules.map((rule) => rule.type), ['min_bytes', 'regex']);
  assert.equal(validateTestConfig('openai', {
    ...defaultTests.openai,
    reasoning_effort: 'max'
  }).reasoning_effort, 'max');

  const invalidRegex = structuredClone(defaultTests.openai);
  invalidRegex.validation.required_patterns = ['['];
  assert.throws(() => validateTestConfig('openai', invalidRegex), /正则表达式无效/);

  const unsafeRegex = defaultPlatformTest('openai');
  unsafeRegex.validation.rules[0] = {
    id: 'unsafe', label: '危险正则', type: 'regex', severity: 'hard', weight: 10,
    value: '(a+)+$', case_sensitive: false
  };
  assert.throws(() => validateTestConfig('openai', unsafeRegex), /超长计算/);

  const invalidThresholds = defaultPlatformTest('openai');
  invalidThresholds.validation.normal_threshold = 60;
  invalidThresholds.validation.degraded_threshold = 60;
  assert.throws(() => validateTestConfig('openai', invalidThresholds), /降智阈值必须小于正常阈值/);

  const invalidImage = structuredClone(defaultTests.openai);
  invalidImage.api = 'anthropic_messages';
  invalidImage.output_type = 'image';
  assert.throws(() => validateTestConfig('openai', invalidImage), /image 输出只支持/);

  const geometry = defaultPlatformTest('openai');
  geometry.validation.svg_math = { enabled: true, samples: 12, pass_ratio: 0.9 };
  geometry.validation.rules.push({
    id: 'feet', label: '脚踏接触', type: 'svg_geometry', severity: 'hard', weight: 20,
    geometry_operation: 'distance_lte', source_selector: '#left-foot', target_selector: '#left-pedal',
    reference_selector: '#front-wheel', geometry_threshold: 0.08, case_sensitive: false
  });
  const parsedGeometry = validateTestConfig('openai', geometry);
  assert.equal(parsedGeometry.validation.svg_math.enabled, true);
  assert.equal(parsedGeometry.validation.rules.at(-1).geometry_threshold, 0.08);

  const viewBoxGeometry = structuredClone(geometry);
  const viewBoxRule = viewBoxGeometry.validation.rules.at(-1);
  delete viewBoxRule.reference_selector;
  viewBoxRule.geometry_threshold_basis = 'viewbox_min';
  viewBoxRule.geometry_threshold = 0.01;
  const parsedViewBoxGeometry = validateTestConfig('openai', viewBoxGeometry);
  assert.equal(parsedViewBoxGeometry.validation.rules.at(-1).geometry_threshold_basis, 'viewbox_min');

  const missingReference = structuredClone(viewBoxGeometry);
  missingReference.validation.rules.at(-1).geometry_threshold_basis = 'reference';
  assert.throws(() => validateTestConfig('openai', missingReference), /必须填写尺寸参照选择器/);

  const conflictingReference = structuredClone(viewBoxGeometry);
  conflictingReference.validation.rules.at(-1).reference_selector = '#front-wheel';
  assert.throws(() => validateTestConfig('openai', conflictingReference), /只有参照元素比例/);

  const missingTarget = structuredClone(geometry);
  delete missingTarget.validation.rules.at(-1).target_selector;
  assert.throws(() => validateTestConfig('openai', missingTarget), /目标元素选择器/);

  const nonHtmlGeometry = structuredClone(geometry);
  nonHtmlGeometry.output_type = 'text';
  assert.throws(() => validateTestConfig('openai', nonHtmlGeometry), /SVG 数学关系只能用于 HTML 输出/);
});

test('administrator configuration rejects duplicates and disabled-platform groups', () => {
  const openai = defaultPlatformTest('openai');
  assert.throws(() => validateAdminConfiguration({
    schedule_time: '25:00',
    platforms: []
  }), /schedule_time/);
  assert.throws(() => validateAdminConfiguration({
    schedule_time: '09:30',
    platforms: [
      { id: 'openai', enabled: true, test: openai, groups: [{ id: '1', enabled: true, key: 'sk-test-dedicated-123456' }] },
      { id: 'openai', enabled: true, test: openai, groups: [] }
    ]
  }), /平台配置不能重复/);
  assert.throws(() => validateAdminConfiguration({
    schedule_time: '09:30',
    platforms: [
      { id: 'openai', enabled: false, test: openai, groups: [{ id: '1', enabled: true }] }
    ]
  }), /平台未启用/);

  const interval = validateAdminConfiguration({
    schedule_mode: 'interval',
    schedule_times: ['18:30', '08:15'],
    schedule_interval_minutes: 90,
    platforms: []
  });
  assert.equal(interval.schedule_mode, 'interval');
  assert.deepEqual(interval.schedule_times, ['08:15', '18:30']);
  assert.equal(interval.schedule_interval_minutes, 90);

  assert.throws(() => validateAdminConfiguration({
    schedule_mode: 'daily',
    schedule_times: ['09:00', '09:00'],
    schedule_interval_minutes: 60,
    platforms: []
  }), /不能重复/);
  assert.throws(() => validateAdminConfiguration({
    schedule_mode: 'interval',
    schedule_times: ['09:00'],
    schedule_interval_minutes: 0,
    platforms: []
  }), /schedule_interval_minutes/);
});

test('administrator configuration accepts and validates independent group tests', () => {
  const platformTest = defaultPlatformTest('openai');
  const groupTest = structuredClone(platformTest);
  groupTest.model = 'gpt-group-specific';
  groupTest.reasoning_effort = 'max';
  groupTest.prompt = 'Return the group-specific answer.';
  const parsed = validateAdminConfiguration({
    schedule_mode: 'daily',
    schedule_times: ['09:00'],
    schedule_interval_minutes: 60,
    platforms: [{
      id: 'openai',
      enabled: true,
      test: platformTest,
      groups: [{ id: '1', enabled: true, key: 'sk-test-group-specific-1234567890', test: groupTest }]
    }]
  });
  assert.equal(parsed.platforms[0].groups[0].test.model, 'gpt-group-specific');
  assert.equal(parsed.platforms[0].groups[0].test.reasoning_effort, 'max');

  const invalid = structuredClone(groupTest);
  invalid.model = '';
  assert.throws(() => validateAdminConfiguration({
    schedule_mode: 'daily',
    schedule_times: ['09:00'],
    schedule_interval_minutes: 60,
    platforms: [{
      id: 'openai', enabled: true, test: platformTest,
      groups: [{ id: '1', enabled: true, test: invalid }]
    }]
  }), /groups\.0\.test\.model/);
});

test('default platform templates cover known and generic platforms', () => {
  assert.equal(defaultPlatformTest('openai').api, 'responses');
  assert.ok(defaultPlatformTest('openai').validation.rules.some((rule) => rule.type === 'html_selector'));
  assert.equal(defaultPlatformTest('anthropic').api, 'anthropic_messages');
  assert.equal(defaultPlatformTest('gemini').api, 'gemini_generate_content');
  assert.equal(defaultPlatformTest('custom').api, 'chat_completions');
});

test('storage policies enforce bounded retention and preserve older configuration payloads', () => {
  const input = { schedule_mode: 'daily', schedule_times: ['09:00'], schedule_interval_minutes: 60, platforms: [] };
  assert.equal(validateAdminConfiguration(input).storage_policy, undefined);
  const policy = { enabled: true, history_days: 90, history_per_group: 2000, artifact_per_group: 60 };
  assert.deepEqual(validateAdminConfiguration({ ...input, storage_policy: policy }).storage_policy, policy);
  assert.throws(() => validateAdminConfiguration({
    ...input, storage_policy: { ...policy, history_per_group: 59 }
  }), /history_per_group/);
  assert.throws(() => validateAdminConfiguration({
    ...input, storage_policy: { ...policy, history_per_group: 60, artifact_per_group: 61 }
  }), /作品保留数量不能超过/);
  assert.throws(() => validateAdminConfiguration({
    ...input, storage_policy: { ...policy, history_days: 0 }
  }), /history_days/);
});

test('optional recovery limits are bounded and can disable generation replays', (t) => {
  const config = loadConfig(env(t, { DEGRADATION_DETECTOR_RECOVERY_RETRIES: '0', DEGRADATION_DETECTOR_RECOVERY_TIMEOUT_SECONDS: '90' }));
  assert.equal(config.recoveryRetries, 0);
  assert.equal(config.recoveryTimeoutMs, 90000);
  const bounded = loadConfig(env(t, { DEGRADATION_DETECTOR_RECOVERY_RETRIES: '99', DEGRADATION_DETECTOR_RECOVERY_TIMEOUT_SECONDS: '99999' }));
  assert.ok(bounded.recoveryRetries <= 3);
  assert.ok(bounded.recoveryTimeoutMs <= 7200000);
});

test('.env.example contains connections and optional bounded recovery settings', () => {
  const content = fs.readFileSync(path.join(__dirname, '..', '.env.example'), 'utf8');
  const variables = content.split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => line.slice(0, line.indexOf('=')));
  assert.deepEqual(variables, ['SUB2API_BASE_URL', 'SUB2API_DATABASE_URL',
    'DEGRADATION_DETECTOR_NOTIFICATION_ALLOWED_HOSTS', 'DEGRADATION_DETECTOR_NOTIFICATION_ALLOW_PRIVATE_NETWORKS',
    'DEGRADATION_DETECTOR_NOTIFICATION_TIMEOUT_MS', 'DEGRADATION_DETECTOR_SMTP_HOST',
    'DEGRADATION_DETECTOR_SMTP_PORT', 'DEGRADATION_DETECTOR_SMTP_SECURE',
    'DEGRADATION_DETECTOR_SMTP_USER', 'DEGRADATION_DETECTOR_SMTP_PASSWORD', 'DEGRADATION_DETECTOR_SMTP_FROM',
    'DEGRADATION_DETECTOR_RECOVERY_RETRIES', 'DEGRADATION_DETECTOR_RECOVERY_TIMEOUT_SECONDS',
    'POOL_GUARD_SITE', 'POOL_GUARD_DETECTOR_TOKEN', 'POOL_GUARD_DETECTOR_GRANTS',
    'POOL_GUARD_DETECTOR_OAUTH_ALL', 'POOL_GUARD_DETECTOR_OAUTH_DAILY_BUDGET',
    'POOL_GUARD_PROVIDER_MONITOR_URL', 'POOL_GUARD_PROVIDER_MONITOR_TOKEN',
    'POOL_GUARD_PROVIDER_MONITOR_TOKEN_FILE', 'POOL_GUARD_PROVIDER_MONITOR_TIMEOUT_MS']);
  assert.doesNotMatch(content, /GROUP_KEYS|SUPPORTED_PLATFORMS|TESTS_JSON|INTERVAL_SECONDS/);
});
