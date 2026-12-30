'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.resolve(process.argv[2] || '.');
const apply = process.argv.includes('--apply');
const files = new Map();
const read = name => fs.readFileSync(name, 'utf8').replaceAll('\r\n', '\n');
function edit(relative, markers, transform) {
  const target = path.join(root, relative);
  const original = read(target);
  if (markers.every(mark => original.includes(mark))) return;
  if (original.includes('latencytrace.') || original.includes('middleware2.LatencyTrace()')) throw new Error(`Partial latency integration: ${relative}`);
  const dirty = execFileSync('git', ['status', '--porcelain', '--', relative], { cwd: root, encoding: 'utf8' }).trim();
  if (dirty) throw new Error(`Target has local changes: ${relative}`);
  files.set(target, transform(original));
}
function replace(source, before, after, expected = 1) {
  if (source.split(before).length - 1 !== expected) throw new Error(`Unsupported Sub2API source near: ${before.slice(0, 100)}`);
  return source.replaceAll(before, after);
}
function addImport(source, library) {
  return replace(source, 'import (\n', `import (\n\t"${library}"\n`);
}

edit('backend/internal/server/router.go', ['r.Use(middleware2.LatencyTrace())'], (source) => replace(source,
  '\tr.Use(middleware2.RequestLogger())', '\tr.Use(middleware2.RequestLogger())\n\tr.Use(middleware2.LatencyTrace())'));
edit('backend/internal/repository/http_upstream.go', ['latencytrace.BeginAttempt(', 'latencyAttempt.Headers(', 'latencyAttempt.WrapBody('], (source) => {
  source = addImport(source, 'github.com/Wei-Shaw/sub2api/internal/pkg/latencytrace');
  // Fork v0.2.30 routes TLS and ordinary requests through one cancellable
  // attempt. Keep the archive tail and cancellation wrapper outermost.
  const doCall = '\tresp, err := servertiming.Do(client, req.WithContext(ctx))';
  if (source.includes(doCall) && source.includes('conversationlog.WithAccount(req.Context(), accountID)')) {
    source = replace(source, doCall,
      '\tobservedReq, latencyAttempt := latencytrace.BeginAttempt(req.WithContext(ctx), conversationlog.Account(req.Context()))\n' +
      '\tresp, err := servertiming.Do(client, observedReq)\n\tlatencyAttempt.Headers(resp, err)');
    return replace(source, '\tdecompressResponseBody(resp)',
      '\tdecompressResponseBody(resp)\n\tresp.Body = latencyAttempt.WrapBody(resp.Body)');
  }
  source = replace(source, '\tresp, err := servertiming.Do(client, req)',
    '\treq, latencyAttempt := latencytrace.BeginAttempt(req, accountID)\n\tresp, err := servertiming.Do(client, req)\n\tlatencyAttempt.Headers(resp, err)', 2);
  return replace(source, '\tdecompressResponseBody(resp)',
    '\tdecompressResponseBody(resp)\n\tresp.Body = latencyAttempt.WrapBody(resp.Body)', 2);
});
edit('backend/internal/handler/request_body_limit.go', ['latencytrace.Mark(req.Context(), "prepare_start"'], (source) => {
  source = addImport(source, 'github.com/Wei-Shaw/sub2api/internal/pkg/latencytrace');
  source = addImport(source, 'github.com/tidwall/gjson');
  return replace(source, '\treturn pkghttputil.ReadLenientJSONRequestBodyWithPrealloc(req, gatewayMaxBodySize(cfg))',
    '\tbody, err := pkghttputil.ReadLenientJSONRequestBodyWithPrealloc(req, gatewayMaxBodySize(cfg))\n' +
    '\tif err == nil && req != nil && latencytrace.FromContext(req.Context()) != nil {\n' +
    '\t\teffort := gjson.GetBytes(body,"reasoning.effort").String()\n\t\tif effort == "" { effort = gjson.GetBytes(body,"reasoning_effort").String() }\n' +
    '\t\tlatencytrace.Mark(req.Context(), "prepare_start", latencytrace.Attributes{Model:gjson.GetBytes(body,"model").String(), Effort:effort})\n\t}\n\treturn body, err');
});
edit('backend/internal/handler/gateway_helper.go', ['trace.Record("", "queue_start"', 'trace.Record("", "queue_end"'], (source) => {
  source = addImport(source, 'github.com/Wei-Shaw/sub2api/internal/pkg/latencytrace');
  return replace(source, '\t// Determine if ping is needed (streaming + ping format defined)',
    '\tif trace := latencytrace.FromContext(ctx); trace != nil {\n' +
    '\t\ttrace.Record("", "queue_start", latencytrace.Attributes{})\n\t\tdefer trace.Record("", "queue_end", latencytrace.Attributes{})\n\t}\n\n\t// Determine if ping is needed (streaming + ping format defined)');
});
for (const [from, to] of [
  ['latencytrace/trace.go', 'backend/internal/pkg/latencytrace/trace.go'],
  ['latencytrace/trace_test.go', 'backend/internal/pkg/latencytrace/trace_test.go'],
  ['latencytrace/delivery.go', 'backend/internal/pkg/latencytrace/delivery.go'],
  ['latencytrace/delivery_test.go', 'backend/internal/pkg/latencytrace/delivery_test.go'],
  ['latency_middleware.go', 'backend/internal/server/middleware/latency_middleware.go'],
  ['latency_middleware_test.go', 'backend/internal/server/middleware/latency_middleware_test.go']
]) {
  const target = path.join(root, to);
  const expected = read(path.join(__dirname, from));
  if (fs.existsSync(target)) {
    if (read(target) !== expected) throw new Error(`Installed latency source differs: ${to}`);
    continue;
  }
  files.set(target, expected);
}
if (apply && files.size) {
  for (const [target, data] of files) { fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, data); }
  execFileSync('gofmt', ['-w', ...files.keys()].filter((file) => file === '-w' || file.endsWith('.go')), { cwd: root, stdio: 'inherit' });
}
console.log(`${apply ? 'Applied' : 'Validated'} latency instrumentation in ${files.size} files (${root})`);
