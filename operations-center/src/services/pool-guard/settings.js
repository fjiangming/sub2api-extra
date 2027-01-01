'use strict';

const { z } = require('zod');
const { AppError } = require('../../errors');

const id = z.string().regex(/^[1-9]\d{0,18}$/);
const unique = (type, limit) => z.array(type).max(limit).refine(values => new Set(values).size === values.length, '不可重复选择');
const ids = unique(id, 5000);
const channels = unique(z.string().regex(/^[A-Za-z0-9_:.-]{1,100}$/), 100);
const integer = (min, max, initial) => z.number().int().min(min).max(max).default(initial);
const amount = (initial, max = 10000000) => z.number().finite().min(0).max(max).default(initial);
const model = z.string().trim().max(100).regex(/^[a-zA-Z0-9_.:/-]*$/);
const quota = z.object({
  low5h: integer(1, 99, 15), low7d: integer(1, 99, 15), urgent: integer(0, 99, 5),
  floor: integer(0, 100, 1), leadMinutes: integer(0, 1440, 30), reset: z.boolean().default(true)
}).strict().refine(v => v.urgent <= Math.min(v.low5h, v.low7d), '紧急阈值不能高于低额阈值');
const categories = ['quota', 'revoked', 'wallet', 'service', 'quality', 'action', 'source'];
const globalSchema = z.object({
  enabled: z.boolean().default(true), pollSeconds: integer(10, 300, 15),
  frozen: z.boolean().default(true), execute: z.boolean().default(false),
  autoDisableQuality: z.boolean().default(false),
  send: z.boolean().default(false), channelIds: channels.default([]),
  categories: unique(z.enum(categories), categories.length).default(categories),
  oauth401EveryRequest: z.boolean().default(true),
  oauth401AccountIds: ids.nullable().default(null),
  repeatMinutes: integer(0, 1440, 60),
  quota: quota.prefault({}), maxAgeMinutes: integer(5, 1440, 60),
  creditsLow: amount(5), expiryHours: integer(0, 720, 24),
  // Retained for backwards-compatible config parsing; runtime no longer caps change counts.
  maxChanges: integer(1, 30, 6), maxDailyChanges: integer(1, 500, 30),
  maxAffectedGroups: integer(1, 1000, 3),
  probe: z.boolean().default(false),
  // Retained for backwards-compatible config parsing; runtime no longer caps daily probe cost.
  probeBudget: integer(1, 5000, 120),
  prompt: z.string().trim().min(5).max(4000).default('请用独立的 HTML 和内联 SVG 画一只正在骑自行车的鹈鹕，直接返回完整 HTML。')
}).strict().superRefine((v, ctx) => {
  if (v.execute && (!v.send || !v.channelIds.length || !v.categories.includes('action'))) {
    ctx.addIssue({ code: 'custom', message: '开启真实变更须启用全站调度消息并指定渠道' });
  }
});
const probeSchema = z.object({
  ids: ids.default([]), enabled: z.boolean().default(false),
  pelican: z.boolean().default(true), fingerprint: z.boolean().default(true),
  rounds: integer(1, 10, 3), intervalMinutes: integer(5, 1440, 30),
  // Retained for backwards-compatible config parsing; runtime no longer caps daily probe cost.
  dailyBudget: integer(1, 5000, 60), maxAgeMinutes: integer(0, 10080, 1440),
  minPelican: integer(1, 5, 3), timeoutSeconds: z.number().int().min(15).max(86400).default(120),
  quietStart: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).nullable().default(null),
  quietEnd: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).nullable().default(null)
}).strict().superRefine((v, ctx) => {
  if (!v.pelican && !v.fingerprint) ctx.addIssue({ code: 'custom', message: '至少选择一种巡检方式' });
  if (v.enabled && !v.ids.length) ctx.addIssue({ code: 'custom', message: '启用轮询前先选择巡检范围' });
  if (Boolean(v.quietStart) !== Boolean(v.quietEnd) || v.quietStart && v.quietStart === v.quietEnd) {
    ctx.addIssue({ code: 'custom', message: '暂停时段须成对填写且首尾不同' });
  }
});
const groupSchema = z.object({
  enabled: z.boolean().default(true), quotaEnabled: z.boolean().default(true),
  quota: quota.nullable().default(null), quotaIds: ids.nullable().default(null),
  channelIds: channels.nullable().default(null),
  mode: z.enum(['advice', 'review', 'auto']).default('advice'),
  model: model.default(''), reserveIds: ids.default([]), tuneIds: ids.default([]), lockedIds: ids.default([]),
  windowSeconds: integer(30, 300, 60), minRequests: integer(1, 100000, 20),
  errorPercent: amount(8, 100).refine(v => v > 0), consecutive: integer(1, 100, 4),
  minReady: integer(1, 1000, 1), graceSeconds: integer(0, 600, 10),
  cooldownSeconds: integer(30, 3600, 60), maxStandby: integer(1, 20, 2),
  recoverPercent: amount(2, 99), stableSeconds: integer(60, 86400, 120),
  minQuality: integer(1, 100, 80), maxRate: amount(1.2, 1000),
  currency: z.enum(['USD', 'CNY', 'EUR', 'HKD', 'JPY']).default('USD'),
  minBalance: amount(10), lowBalance: amount(20),
  step: integer(1, 100, 5), tune: z.boolean().default(false), minGap: integer(1, 100, 5),
  probe: probeSchema.prefault({})
}).strict().superRefine((v, ctx) => {
  if (v.recoverPercent >= v.errorPercent) ctx.addIssue({ code: 'custom', message: '恢复阈值必须低于错误阈值' });
  if ((v.mode !== 'advice' || v.probe.enabled || v.probe.ids.length) && !v.model) {
    ctx.addIssue({ code: 'custom', message: '执行或主动巡检须指定目标模型' });
  }
  if (v.reserveIds.some(account => v.tuneIds.includes(account))) {
    ctx.addIssue({ code: 'custom', message: '冷备和常开调优名单不能重叠' });
  }
});
const guardVersion = {
  scope: z.string().uuid(), revision: z.number().int().nonnegative()
};
const accountCostSchema = z.object({
  ...guardVersion, accountId: id,
  cost: z.number().finite().min(0).max(1000000000000).nullable()
}).strict();
const saveSchema = z.discriminatedUnion('kind', [
  z.object({ ...guardVersion, kind: z.literal('global'), value: globalSchema }).strict(),
  z.object({ ...guardVersion, kind: z.literal('group'), groupId: id, value: groupSchema }).strict(),
  z.object({
    ...guardVersion,
    kind: z.literal('groups'),
    items: z.array(z.object({ groupId: id, value: groupSchema }).strict()).min(1).max(500)
      .refine(items => new Set(items.map(item => item.groupId)).size === items.length, '不可重复选择分组')
  }).strict()
]);
const commandSchema = z.discriminatedUnion('kind', [
  ...['ack', 'retry'].map(kind => z.object({ ...guardVersion, kind: z.literal(kind), event: id }).strict()),
  z.object({ ...guardVersion, kind: z.literal('probe'), groupId: id }).strict(),
  z.object({ ...guardVersion, kind: z.literal('freeze') }).strict(),
  z.object({ ...guardVersion, kind: z.literal('confirmChannels') }).strict(),
  z.object({ ...guardVersion, kind: z.literal('cancelProbe') }).strict(),
  z.object({ ...guardVersion, kind: z.literal('scan') }).strict(),
  z.object({ ...guardVersion, kind: z.literal('approve'), groupId: id, proposal: z.string().uuid() }).strict(),
  z.object({ ...guardVersion, kind: z.literal('release'), groupId: id, accountId: id, actionId: z.string().uuid() }).strict()
]);
const simulateSchema = z.object({
  ...guardVersion, groupId: id, policy: groupSchema.optional(),
  scenario: z.enum(['current', 'failure', 'capacity', 'revoked', 'replay']),
  errorPercent: integer(0, 100, 30), requests: integer(1, 100000, 100)
}).strict();
function parse(schema, body) {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new AppError('POOL_GUARD_INPUT', (issue.path.join('.') || '配置') + '：' +
      (issue.code === 'custom' ? issue.message : '请核对格式、范围和必填项'), { status: 400 });
  }
  return parsed.data;
}

function guardOptions(env) {
  const allowInternalHttp = ['1', 'true', 'yes', 'on'].includes(String(env.POOL_GUARD_ALLOW_INTERNAL_HTTP || '').toLowerCase());
  const oauthAll = ['1', 'true', 'yes', 'on'].includes(String(env.POOL_GUARD_WRITER_OAUTH_ALL || '').toLowerCase());
  const internalHost = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
  const base = raw => {
    if (!raw?.trim()) return null;
    const url = new URL(raw);
    const localHttp = url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    const internalHttp = url.protocol === 'http:' && allowInternalHttp && internalHost.test(url.hostname);
    if ((url.protocol !== 'https:' && !localHttp && !internalHttp) ||
      url.username || url.password || url.hash || url.search || url.pathname !== '/') throw new Error();
    return url.origin;
  };
  try {
    const detectorUrl = base(env.POOL_GUARD_DETECTOR_URL);
    const detectorToken = String(env.POOL_GUARD_DETECTOR_TOKEN || '').trim();
    const writerUrl = base(env.POOL_GUARD_WRITER_URL);
    const writerKey = String(env.POOL_GUARD_WRITER_KEY || '').trim();
    const site = String(env.POOL_GUARD_SITE || '').trim();
    const grants = z.array(z.object({ accountId: id, groupId: id, model: model.refine(Boolean),
      fields: unique(z.enum(['schedulable', 'priority']), 2).refine(list => list.length > 0),
      expires: z.iso.datetime({ offset: true }) }).strict()).max(1000).parse(JSON.parse(env.POOL_GUARD_WRITER_GRANTS || '[]'));
    const exclude = ids.parse(String(env.POOL_GUARD_EXCLUDE_API_KEY_IDS || '').split(',').map(s => s.trim()).filter(Boolean));
    if (site && !/^[\w-]{1,64}$/.test(site) || new Set(grants.map(g => g.accountId)).size !== grants.length ||
      (detectorUrl || detectorToken) && (!site || !detectorUrl || detectorToken.length < 32 || detectorToken.length > 512) ||
      (writerUrl || writerKey || grants.length || oauthAll) &&
        (!site || !writerUrl || !writerKey || (!grants.length && !oauthAll) || writerKey === detectorToken)) {
      throw new Error();
    }
    return { detectorUrl, detectorToken, writerUrl, writerKey, site, grants, oauthAll, exclude, allowInternalHttp };
  } catch { throw new Error('号池维护服务地址、站点标识、独立授权或排除的 Key ID 无效'); }
}

module.exports = { globalSchema, groupSchema, saveSchema, commandSchema, simulateSchema, accountCostSchema,
  parse, categories, guardOptions };
