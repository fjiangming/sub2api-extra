'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const dns = require('node:dns').promises;
const { EventEmitter } = require('node:events');
const os = require('node:os');
const { Readable } = require('node:stream');
const { TLSSocket } = require('node:tls');
const { DetectionRunner } = require('../src/detection-runner');
const { downloadReference, securedModelFetch } = require('../src/fingerpoint-http');
const { waitForTestLLM } = require('../src/provider-http');
const { requestReviewJson, requestReviewEvents, resolveReviewAddress } = require('../src/review-http');

const url = 'https://detector.example.invalid/test';
const ipv4 = { address: '8.8.8.8', family: 4 };
const ipv6 = { address: '2606:4700:4700::1111', family: 6 };
const local = { address: '127.0.0.1', family: 4 };
const ipv4Only = () => ({
  lo: [{ family: 'IPv6', address: '::1', internal: true }],
  eth0: [{ family: 'IPv6', address: 'fe80::1', internal: false }]
});

test('dual stack and a DNS-only IPv4 retry each send one POST pinned to the validated IPv4 address', async t => {
  t.mock.method(os, 'networkInterfaces', ipv4Only);
  for (const mixed of [true, false]) {
    const families = [], calls = [];
    const lookup = async (hostname, options) => {
      assert.equal(hostname, 'detector.example.invalid');
      assert.equal(options.all, true);
      families.push(options.family);
      if (options.family === 4) return [ipv4];
      return mixed ? [ipv6, ipv4] : [ipv6];
    };
    const request = (target, options, receive) => {
      assert.equal(target.href, url);
      calls.push(options);
      const connection = new EventEmitter();
      connection.end = () => {
        const response = Readable.from([Buffer.from('{"id":"known"}')]);
        response.statusCode = 200;
        response.headers = {};
        receive(response);
      };
      return connection;
    };
    const result = await requestReviewJson(url, {
      method: 'POST', body: {}, taskKey: 'task-1', signal: AbortSignal.timeout(2000)
    }, { lookup, request });
    assert.equal(result.id, 'known');
    assert.equal(calls.length, 1);
    const [options] = calls;
    assert.equal(options.method, 'POST');
    assert.equal(options.headers['Idempotency-Key'], 'task-1');
    assert.equal(options.autoSelectFamily, false);
    assert.equal(options.family, 4);
    let synchronous = true;
    const pinned = new Promise(resolve => options.lookup('changed.invalid', {}, (error, address, family) =>
      resolve({ error, address, family, synchronous })));
    synchronous = false;
    assert.deepEqual(await pinned, { error: null, ...ipv4, synchronous: false });
    assert.deepEqual(families, mixed ? [0] : [0, 4]);
  }
});

test('IPv4-only hosts reject unreachable, unsafe and cancelled DNS answers before dispatch', async t => {
  t.mock.method(os, 'networkInterfaces', ipv4Only);
  const request = () => assert.fail('must not open a connection');
  const signal = AbortSignal.timeout(2000);
  const options = { method: 'POST', signal, body: {} };
  for (const [initial, fallback, code] of [
    [[ipv6], [ipv6], 'ENETUNREACH'],
    [[ipv6], [ipv4, local], 'REVIEW_URL_UNSAFE'],
    [[ipv6, local], [ipv4], 'REVIEW_URL_UNSAFE'],
    [[ipv6], Object.assign(new Error('no A record'), { code: 'ENOTFOUND' }), 'ENETUNREACH']
  ]) {
    const lookup = async (_host, { family }) => {
      if (!family) return initial;
      if (fallback instanceof Error) throw fallback;
      return fallback;
    };
    await assert.rejects(requestReviewJson(url, options, { lookup, request }), { code });
  }
  const literal = 'https://[' + ipv6.address + ']/test';
  assert.deepEqual(await resolveReviewAddress(new URL(literal), signal), ipv6);
  await assert.rejects(requestReviewJson(literal, options, { request }), { code: 'ENETUNREACH' });
  const controller = new AbortController();
  const lookup = async (_host, { family }) => {
    if (!family) return [ipv6];
    controller.abort();
    return new Promise(() => {});
  };
  await assert.rejects(requestReviewJson(url, { ...options, signal: controller.signal }, { lookup, request }),
    { code: 'REVIEW_TIMEOUT' });
});

test('immediate TLS failures on a configured IPv6 interface reject only the affected requests', async t => {
  t.mock.method(os, 'networkInterfaces', () => ({ eth0: [{ family: 'IPv6', address: '2001:db8::1', internal: false }] }));
  const attempts = [];
  // Use real HTTPS and Undici listeners, replacing only the socket connection. No network traffic.
  t.mock.method(TLSSocket.prototype, 'connect', function (options) {
    this.connecting = true;
    options.lookup(options.host, {}, (_error, address, family) => {
      attempts.push({ address, family });
      this.destroy(Object.assign(new Error('network unreachable'), { code: 'ENETUNREACH' }));
    });
    return this;
  });
  t.mock.method(dns, 'lookup', async () => [ipv6]);
  const signal = AbortSignal.timeout(3000);
  const network = securedModelFetch(url, signal);
  t.after(() => network.close());
  const runner = new DetectionRunner({ config: { requestTimeoutMs: 2000, maxResponseBytes: 1024 } });
  const failure = { code: 'ENETUNREACH' };
  await Promise.all([
    assert.rejects(requestReviewJson(url, { method: 'POST', signal, body: {} }), { ...failure, responseStarted: false }),
    assert.rejects(requestReviewEvents(url, { method: 'POST', signal }, () => {}), failure),
    assert.rejects(waitForTestLLM(url, { signal }), failure),
    assert.rejects(downloadReference(url, { signal, maxBytes: 1024 }), failure),
    assert.rejects(network.fetch(url, { method: 'POST' }), error => error.cause?.code === failure.code),
    assert.rejects(runner.remoteArtifact(url), { code: 'ARTIFACT_DOWNLOAD_FAILED' })
  ]);
  assert.deepEqual(attempts, Array(6).fill(ipv6));
});
