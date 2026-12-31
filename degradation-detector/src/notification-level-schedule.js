'use strict';

const { AppError } = require('./errors');

const BARK_LEVELS = new Set(['active', 'timeSensitive', 'critical', 'passive']);
const CLOCK_TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

function minutes(value) {
  const [hour, minute] = value.split(':').map(Number);
  return hour * 60 + minute;
}

function invalid(message) {
  throw new AppError('NOTIFICATION_CONFIG_INVALID', message, { status: 400 });
}

function validateBarkLevelSchedule(schedule) {
  if (schedule == null) return;
  if (typeof schedule !== 'object' || Array.isArray(schedule) || typeof schedule.enabled !== 'boolean') {
    invalid('分时段提醒配置无效');
  }
  if (!schedule.enabled) return;
  if (typeof schedule.timezone !== 'string' || !schedule.timezone || schedule.timezone.length > 80) {
    invalid('请选择有效的提醒时区');
  }
  try { new Intl.DateTimeFormat('en-GB', { timeZone: schedule.timezone }); }
  catch { invalid('提醒时区无效，请填写 Asia/Shanghai 等有效时区'); }
  if (!Array.isArray(schedule.periods) || schedule.periods.length < 1 || schedule.periods.length > 24) {
    invalid('分时段提醒需要配置 1 至 24 个时段');
  }
  const segments = [];
  for (const [index, period] of schedule.periods.entries()) {
    if (!period || typeof period !== 'object' ||
        typeof period.start !== 'string' || !CLOCK_TIME.test(period.start) ||
        typeof period.end !== 'string' || !CLOCK_TIME.test(period.end)) {
      invalid(`第 ${index + 1} 个提醒时段需要有效的开始和结束时间`);
    }
    if (!BARK_LEVELS.has(period.level)) invalid(`第 ${index + 1} 个提醒时段的提醒级别无效`);
    const start = minutes(period.start);
    const end = minutes(period.end);
    if (start === end) invalid(`第 ${index + 1} 个提醒时段的开始和结束时间不能相同`);
    if (start < end) segments.push([start, end]);
    else segments.push([start, 1440], [0, end]);
  }
  segments.sort((a, b) => a[0] - b[0]);
  for (let index = 1; index < segments.length; index += 1) {
    if (segments[index][0] < segments[index - 1][1]) invalid('提醒时段不能重叠，请调整开始或结束时间');
  }
}

function resolveBarkLevel(config, now = new Date()) {
  const fallback = config.level || 'active';
  const schedule = config.levelSchedule;
  if (schedule?.enabled !== true) return fallback;
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: schedule.timezone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  const current = Number(values.hour) * 60 + Number(values.minute);
  const period = schedule.periods.find((entry) => {
    const start = minutes(entry.start);
    const end = minutes(entry.end);
    return start < end ? current >= start && current < end : current >= start || current < end;
  });
  return period?.level || fallback;
}

module.exports = { BARK_LEVELS, validateBarkLevelSchedule, resolveBarkLevel };
