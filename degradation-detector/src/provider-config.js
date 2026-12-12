'use strict';

const crypto = require('node:crypto');
const { z } = require('zod');
const { publicHttpsUrl, modelScheduleSchema, defaultSchedule } = require('./model-config');
const queueConfig = require('./provider-queue.json');

const concurrency = z.number().int().positive().max(queueConfig.limits.max_concurrency);
const queueSchema = z.object({
  total_concurrency: concurrency,
  manual_priority: z.boolean(),
  queue_refresh_seconds: z.number().int().min(queueConfig.limits.min_refresh_seconds).max(queueConfig.limits.max_refresh_seconds)
});
const queueDefaults = queueSchema.parse(queueConfig.defaults);
const platformConcurrency = concurrency.parse(queueConfig.platform_concurrency);

const channels = ['creative', 'pelican', 'candy', 'testllm'];
const names = { creative: '自由创作', candy: '糖果检测', pelican: '鹈鹕检测', testllm: 'TestLLM 推理检测' };
const PELICAN_METHOD = 'local_html';
const PELICAN_REMOTE_METHOD = 'remote_pelican';
// Public Manxue pelican result.prompt, verified on 2026-11-19. Snapshot each run.
const PELICAN_PROMPT = '请生成可直接运行的单文件HTML，使用内联SVG绘制鹈鹕骑自行车的二维循环动画。画面以鹈鹕和自行车为主体，展示清晰的身体结构、踩踏动作和车轮转动，配合协调的背景、配色与层次。动画应流畅自然、衔接连续，并适配不同屏幕尺寸。禁止依赖外部资源，只输出完整HTML，不要代码围栏或解释文字。';
const providerFor = channel => channel === 'testllm' ? 'testllm' : 'manxue';
const digest = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const keyContext = (channel, id) => `degradation:${channel}:${digest(String(id))}`;
const groupKeyContext = (id, platform) => `degradation:group:${digest([String(id), platform])}`;
const url = z.string().trim().max(2048).refine(value => !value || publicHttpsUrl(value), '必须填写无凭据、查询参数的公网 HTTPS 地址');
const model = z.string().trim().max(200).refine(value => !/[\x00-\x1f\x7f]/.test(value), '模型名称无效');
const paramsSchema = z.object({
  target_url: url, model, model_source: z.enum(['default', 'group']),
  protocol: z.enum(['auto', 'gpt', 'claude']),
  reasoning_effort: z.string().trim().min(1, '请填写推理程度').max(64, '推理程度最多 64 个字符')
    .refine(value => !/[\x00-\x1f\x7f]/.test(value), '推理程度不能包含控制字符'),
  service_tier: z.enum(['', 'priority', 'ultrafast']),
  cache_test: z.boolean(), thinking_test: z.boolean()
}).strict();
const channelSchema = z.object({
  enabled: z.boolean(), defaults: paramsSchema, schedule: modelScheduleSchema,
  timeout_seconds: z.number().int().min(30).max(1800),
  concurrency
}).strict();
const groupSchema = z.object({
  id: z.string().min(1).max(100), channel: z.enum(channels), enabled: z.boolean(),
  override: paramsSchema.nullable(), key: z.string().max(8192).optional(), clear_key: z.boolean().optional()
}).strict();
const platformParamsSchema = paramsSchema.extend({ model_source: z.literal('default') });
const platformSchema = z.object({
  id: z.string().min(1).max(100),
  params: platformParamsSchema
}).strict();
const timeout = z.number().int().min(30).max(1800);
const commonParams = { target_url: url, model, timeout_seconds: timeout };
const manxueParamsSchema = z.object({
  ...commonParams, reasoning_effort: paramsSchema.shape.reasoning_effort, service_tier: paramsSchema.shape.service_tier
}).strict();
const manxueTestParamsSchema = manxueParamsSchema.pick({ model: true, reasoning_effort: true });
const testllmParamsSchema = z.object({
  ...commonParams, protocol: z.enum(['gpt', 'claude']), cache_test: z.boolean(), thinking_test: z.boolean()
}).strict();
const scopeFields = {
  id: z.string().min(1).max(100), enabled: z.boolean(), schedule: modelScheduleSchema,
  concurrency
};
const providerPlatformSchema = z.discriminatedUnion('provider', [
  z.object({ ...scopeFields, provider: z.literal('manxue'), params: manxueParamsSchema,
    tests: z.object({ creative: z.boolean().optional(), candy: z.boolean(), pelican: z.boolean() }).strict(),
    test_params: z.object({ creative: manxueTestParamsSchema.optional(), candy: manxueTestParamsSchema, pelican: manxueTestParamsSchema }).strict().optional() }).strict(),
  z.object({ ...scopeFields, id: z.enum(['openai', 'anthropic']), provider: z.literal('testllm'), params: testllmParamsSchema }).strict()
]);
const scopedGroupSchema = z.discriminatedUnion('channel', channels.map(channel => groupSchema.extend({
  channel: z.literal(channel),
  override: z.union([paramsSchema, channel === 'testllm' ? testllmParamsSchema : manxueParamsSchema]).nullable(),
  group_enabled: z.boolean().optional(),
  schedule_override: modelScheduleSchema.nullable().optional()
})));
const configurationSchema = z.object({
  ...queueSchema.partial().shape,
  revision: z.number().int().nonnegative(),
  providers: z.object({
    manxue: z.object({
      enabled: z.boolean(), api_url: url, artwork_retention: z.number().int().positive().optional(),
      pelican_mode: z.enum([PELICAN_METHOD, PELICAN_REMOTE_METHOD]).optional(),
      pelican_prompt: z.string().max(100000, '鹈鹕题目最多 100000 个字符').optional()
    }).strict(),
    testllm: z.object({ enabled: z.boolean(), api_url: url }).strict()
  }).strict(),
  channels: z.object({
    candy: channelSchema, pelican: channelSchema, testllm: channelSchema, creative: channelSchema.optional()
  }).strict(),
  platforms: z.array(platformSchema).max(100).optional(),
  provider_platforms: z.array(providerPlatformSchema).max(200).optional(),
  groups: z.array(scopedGroupSchema).max(6000)
}).strict();

function defaultConfiguration() {
  return {
    ...queueDefaults,
    providers: {
      manxue: { enabled: false, api_url: 'https://manxue.ai/api/v1/tests', artwork_retention: 20,
        pelican_mode: PELICAN_METHOD, pelican_prompt: PELICAN_PROMPT },
      testllm: { enabled: false, api_url: 'https://testllm.ai' }
    },
    platforms: [],
    channels: Object.fromEntries(channels.map(channel => [channel, {
      enabled: false, timeout_seconds: 900, concurrency: platformConcurrency,
      defaults: { target_url: '', model: 'gpt-6-astra', model_source: channel === 'testllm' ? 'group' : 'default', protocol: 'auto', reasoning_effort: 'low', service_tier: '', cache_test: true, thinking_test: true },
      schedule: structuredClone(defaultSchedule)
    }]))
  };
}

function providerParams(provider, value) {
  const keys = provider === 'manxue'
    ? ['target_url', 'model', 'timeout_seconds', 'reasoning_effort', 'service_tier']
    : ['target_url', 'model', 'timeout_seconds', 'protocol', 'cache_test', 'thinking_test'];
  return Object.fromEntries(keys.map(key => [key, value[key]]));
}

function providerPlatform(configuration, provider, platform) {
  return configuration.provider_platforms?.find(item => item.provider === provider && item.id === platform);
}

function normalizeConfiguration(stored) {
  const defaults = defaultConfiguration();
  const configuration = {
    ...defaults,
    ...stored,
    providers: { ...defaults.providers, ...stored.providers,
      manxue: { ...defaults.providers.manxue, ...stored.providers?.manxue } },
    channels: { ...defaults.channels, ...stored.channels }
  };
  configuration.channels.creative ||= structuredClone(defaults.channels.creative);
  configuration.providers.manxue.artwork_retention ||= defaults.providers.manxue.artwork_retention;
  configuration.provider_platforms = (configuration.provider_platforms || []).map(scope =>
    scope.provider === 'manxue' ? { ...scope, tests: { creative: false, ...scope.tests } } : scope);
  return configuration;
}

function testParams(scope, channel) {
  return { ...scope.params, ...scope.test_params?.[channel] };
}

function validateEffective(channel, params) {
  if (!params.target_url || !params.model) return '启用的分组必须有上游地址和模型';
  if (channel === 'testllm' && !['gpt', 'claude'].includes(params.protocol)) return 'TestLLM 目前只支持 GPT / Claude 协议';
  return '';
}

module.exports = { channels, names, providerFor, digest, keyContext, groupKeyContext, configurationSchema, defaultConfiguration, validateEffective,
  providerParams, providerPlatform, testParams, normalizeConfiguration, PELICAN_METHOD, PELICAN_REMOTE_METHOD, PELICAN_PROMPT };
