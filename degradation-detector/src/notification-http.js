'use strict';

const dns = require('node:dns').promises;
const net = require('node:net');
const ipaddr = require('ipaddr.js');
const { Agent } = require('undici');
const { AppError } = require('./errors');

const BLOCKED_HOSTNAMES = new Set([
  'metadata.google.internal',
  'metadata.azure.internal',
  'instance-data.ec2.internal'
]);
const BLOCKED_IPV4 = new Set(['169.254.169.254', '169.254.170.2', '100.100.100.200']);

function normalizedIp(address) {
  const value = String(address || '').replace(/^\[|\]$/g, '').split('%')[0];
  try {
    const parsed = ipaddr.parse(value);
    return parsed.kind() === 'ipv6' && parsed.isIPv4MappedAddress() ? parsed.toIPv4Address() : parsed;
  } catch { return null; }
}

function isPrivateIp(address) {
  const parsed = normalizedIp(address);
  if (!parsed) return false;
  if (parsed.kind() === 'ipv4' && BLOCKED_IPV4.has(parsed.toString())) return true;
  return parsed.range() !== 'unicast';
}

function hostMatches(hostname, patterns) {
  const host = hostname.toLowerCase();
  return patterns.some((pattern) => {
    const value = String(pattern).toLowerCase();
    return value.startsWith('*.') ? host.endsWith(value.slice(1)) : host === value;
  });
}

async function resolveSafeNotificationUrl(input, config = {}) {
  let url;
  try { url = new URL(input); }
  catch { throw new AppError('NOTIFICATION_URL_INVALID', '通知通道地址无效', { status: 400 }); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new AppError('NOTIFICATION_URL_INVALID', '通知通道只允许不带凭据的 HTTP(S) 地址', { status: 400 });
  }
  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (BLOCKED_HOSTNAMES.has(hostname) || BLOCKED_IPV4.has(hostname)) {
    throw new AppError('NOTIFICATION_SSRF_BLOCKED', '通知通道地址指向被禁止的云元数据服务', { status: 400 });
  }
  const allowedHosts = Array.isArray(config.notificationAllowedHosts) ? config.notificationAllowedHosts : [];
  const explicitlyAllowed = hostMatches(hostname, allowedHosts);
  const privateHostsRestricted = !config.notificationAllowPrivateNetworks && !explicitlyAllowed;
  const directIp = net.isIP(hostname);
  const addresses = directIp
    ? [{ address: hostname, family: directIp }]
    : await dns.lookup(hostname, { all: true, verbatim: true }).catch((error) => {
      throw new AppError('NOTIFICATION_DNS_FAILED', '通知通道域名解析失败', { status: 502, retryable: true, cause: error });
    });
  for (const item of addresses) {
    if (BLOCKED_IPV4.has(item.address) || (isPrivateIp(item.address) && privateHostsRestricted)) {
      throw new AppError('NOTIFICATION_SSRF_BLOCKED', '通知通道地址不允许访问内网或云元数据服务', { status: 400 });
    }
  }
  return { url, hostname, addresses: addresses.map((item) => ({ address: item.address, family: Number(item.family || net.isIP(item.address)) })) };
}

function createPinnedDispatcher(resolution) {
  let cursor = 0;
  const addresses = [...resolution.addresses].sort((left, right) => left.family - right.family);
  return new Agent({ connect: { lookup(hostname, options, callback) {
    if (String(hostname).toLowerCase() !== resolution.hostname) {
      process.nextTick(callback, new Error('Resolved hostname changed before connection'));
      return;
    }
    if (options?.all) {
      process.nextTick(callback, null, addresses.map((item) => ({ ...item })));
      return;
    }
    const selected = addresses[cursor % addresses.length];
    cursor += 1;
    process.nextTick(callback, null, selected.address, selected.family);
  } } });
}

async function safeNotificationFetch(input, config, options = {}, fetchImpl = globalThis.fetch) {
  const resolution = await resolveSafeNotificationUrl(input, config);
  const dispatcher = createPinnedDispatcher(resolution);
  const controller = new AbortController();
  const { timeoutMs = config.notificationTimeoutMs || 15000, readBody = false, ...requestOptions } = options;
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(resolution.url, {
      ...requestOptions,
      redirect: 'error',
      signal: controller.signal,
      dispatcher
    });
    const body = readBody ? await response.text() : null;
    if (!readBody) await response.body?.cancel?.();
    return { ok: response.ok, status: response.status, headers: response.headers, ...(readBody ? { body } : {}) };
  } catch (error) {
    if (error?.name === 'AbortError' || controller.signal.aborted) {
      throw new AppError('NOTIFICATION_TIMEOUT', '通知通道请求超时', { status: 504, retryable: true });
    }
    if (error instanceof AppError) throw error;
    throw new AppError('NOTIFICATION_NETWORK_ERROR', '通知通道请求失败', { status: 502, retryable: true, cause: error });
  } finally {
    clearTimeout(timeout);
    await dispatcher.close();
  }
}

module.exports = { isPrivateIp, resolveSafeNotificationUrl, safeNotificationFetch };
