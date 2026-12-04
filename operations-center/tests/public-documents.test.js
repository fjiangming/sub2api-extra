'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startPreview } = require('../scripts/documents-preview.cjs');

const root = path.join(__dirname, '..');
const documents = path.join(root, 'public', 'documents');

async function preview(t) {
  const instance = await startPreview();
  t.after(() => instance.close());
  return instance;
}

test('public document directory and handbook resolve without an administrator session', async t => {
  const { base } = await preview(t);
  for (const slug of ['', '/yunhop-guide']) {
    const redirect = await fetch(`${base}/documents${slug}`, { redirect: 'manual' });
    assert.equal(redirect.status, 301);
    assert.equal(redirect.headers.get('location'), `/documents${slug}/`);
    assert.equal(redirect.headers.get('set-cookie'), null);
    for (const suffix of ['/', '/index.html']) {
      const response = await fetch(`${base}/documents${slug}${suffix}`);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.match(response.headers.get('content-type'), /text\/html/);
      assert.match(await response.text(), /YunHop/);
    }
  }
  const catalog = await (await fetch(`${base}/documents/`)).text();
  assert.match(catalog, /href="\.\/yunhop-guide\/"/);
  assert.doesNotMatch(catalog, /id="login-view"|id="app-shell"/);
  const handbook = await (await fetch(`${base}/documents/yunhop-guide/`)).text();
  assert.match(handbook, /<a href="\.\.\/">文档中心<\/a>/);
  assert.match(handbook, /id="open-search"/);
});

test('all public assets, Markdown attachments and machine-readable files are served intact with the existing CSP', async t => {
  const { base } = await preview(t);
  const files = fs.readdirSync(documents, { recursive: true }).filter(name => fs.statSync(path.join(documents, name)).isFile());
  assert.ok(files.length >= 21);
  for (const file of files) {
    const response = await fetch(`${base}/documents/${file.split(path.sep).map(encodeURIComponent).join('/')}`);
    assert.equal(response.status, 200, file);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), fs.readFileSync(path.join(documents, file)), file);
    assert.equal(response.headers.get('set-cookie'), null, file);
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff', file);
    assert.equal(response.headers.get('referrer-policy'), 'no-referrer', file);
    assert.equal(response.headers.get('cache-control'), path.basename(file) === 'index.html' ? 'no-store' : 'no-cache', file);
    const csp = response.headers.get('content-security-policy');
    assert.match(csp, /script-src 'self';/);
    assert.match(csp, /style-src 'self';/);
    assert.match(csp, /connect-src 'self'(?:;|$)/);
    assert.match(csp, /object-src 'none';/);
    assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval/);
    if (file.endsWith('.json')) {
      assert.match(response.headers.get('content-type'), /application\/json/);
      JSON.parse(fs.readFileSync(path.join(documents, file), 'utf8'));
    }
  }
  const openapi = await (await fetch(`${base}/documents/yunhop-guide/openapi.json`)).json();
  assert.equal(openapi.openapi, '3.1.0');
  assert.ok(openapi.paths['/chat/completions']);
  const reference = await (await fetch(`${base}/documents/yunhop-guide/ai-reference.md`)).text();
  assert.match(reference, /software-recipes\.json/);
});

test('missing, internal and hidden documents never return the admin shell and public docs remain read-only', async t => {
  const { base } = await preview(t);
  for (const resource of ['missing', 'yunhop-guide/missing.js', 'yunhop-guide/assets/missing.webp',
    '.env', '%2eenv', 'yunhop-guide/.git/config', 'conversation-storage-rates.md', '../docs/conversation-logs.md']) {
    const response = await fetch(`${base}/documents/${resource.replace('../', '%2e%2e%2f')}`);
    assert.equal(response.status, 404, resource);
    assert.equal(response.headers.get('cache-control'), 'no-store', resource);
    const body = await response.text();
    assert.equal(body, '文档不存在', resource);
    assert.doesNotMatch(body, /app-shell|login-view|[A-Z]:\\|\/app\//);
  }
  const response = await fetch(`${base}/documents/yunhop-guide/`, { method: 'POST' });
  assert.equal(response.status, 404);
  assert.equal((await fetch(`${base}/api/auth/me`)).status, 401);
  assert.equal((await fetch(`${base}/api/retention/policy`)).status, 401);
  const admin = await fetch(base);
  assert.equal(admin.status, 200);
  assert.match(await admin.text(), /id="login-view"/);
});

test('document credential parameters are removed without invoking administrator SSO or creating sessions', async t => {
  const { base, auth } = await preview(t);
  let ssoCalls = 0;
  auth.sso = async () => { ssoCalls += 1; throw new Error('Unexpected document SSO'); };
  for (const resource of ['', '/', '/yunhop-guide', '/yunhop-guide/', '/yunhop-guide/ai-reference.md', '/missing']) {
    for (const query of ['token=private-token', 'access_token=private-token', 'token=&access_token=&theme=dark',
      'token=one&token=two&theme=light']) {
      const response = await fetch(`${base}/documents${resource}?${query}`, { redirect: 'manual' });
      assert.equal(response.status, 303);
      const location = response.headers.get('location');
      assert.ok(location.startsWith('/documents/'));
      assert.equal(new URL(location, base).search, '');
      assert.equal(new URL(location, base).hash, '');
      assert.doesNotMatch(location, /private-token|oc_session|theme=/);
      assert.equal(response.headers.get('set-cookie'), null);
      assert.equal(response.headers.get('cache-control'), 'no-store');
    }
  }
  assert.equal(ssoCalls, 0);
  const admin = await fetch(`${base}/?token=admin-token`, { redirect: 'manual' });
  assert.equal(admin.status, 303);
  assert.equal(ssoCalls, 1, 'Administrator entry keeps its existing SSO behavior');
});

test('operations entry links to public docs without credentials and the Docker context retains AI Markdown', () => {
  const html = fs.readFileSync(path.join(root, 'public', 'index.html'), 'utf8');
  assert.match(html, /<a class="icon-button" href="\/documents\/" target="_blank" rel="noopener noreferrer"[^>]*aria-label="文档中心"><i data-lucide="book-open"><\/i><\/a>/);
  const ignore = fs.readFileSync(path.join(root, '.dockerignore'), 'utf8').split(/\r?\n/);
  assert.ok(ignore.indexOf('!public/documents/**') > ignore.indexOf('*.md'));
  const dockerfile = fs.readFileSync(path.join(root, 'Dockerfile'), 'utf8');
  assert.match(dockerfile, /^COPY public \.\/public$/m);
  assert.ok(ignore.includes('docs'), 'Internal engineering docs remain outside the image');
});
