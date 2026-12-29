import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../trace.mjs', import.meta.url));
const run = (id, lines) => spawnSync(process.execPath, [script, id, '--stdin'], { input: lines.join('\n'), encoding: 'utf8' });

test('keeps one correlation id, across services and prefixes, as a waterfall by start time', () => {
  const r = run('req-1', [
    'api-gateway-1  | {"level":"info","time":"2026-12-29T06:00:00.050Z","service":"api-gateway","correlationId":"req-1","msg":"request","url":"/v1/designs/:id/commands","status":200,"ms":40}',
    '{"level":"info","time":"2026-12-29T06:00:00.040Z","service":"design-svc","correlationId":"req-1","msg":"request","url":"/v1/designs/:id/commands","status":200,"ms":12}',
    '{"level":"warn","time":"2026-12-29T06:00:00.300Z","service":"notification-svc","correlationId":"req-1","msg":"event handling failed","fingerprint":"abc123def456","err":{"type":"Error","message":"smtp down"}}',
    '{"level":"info","time":"2026-12-29T06:00:00.020Z","service":"design-svc","correlationId":"req-2","msg":"request"}',
    'plain text mentioning req-1',
  ]);
  assert.equal(r.status, 0, r.stderr);
  const out = r.stdout.trim().split('\n');
  assert.equal(out.length, 4);
  assert.match(out[0], /^\+ +0 ms {2}api-gateway +info {2}request {2}url=\/v1\/designs\/:id\/commands status=200 ms=40/);
  assert.match(out[1], /^\+ +18 ms {2}design-svc/);
  assert.match(out[2], /notification-svc +warn {2}event handling failed {2}fingerprint=abc123def456 {2}Error: smtp down/);
  assert.equal(out[3], '3 lines across 3 services');
});

test('says so when nothing matches', () => {
  const r = run('nope', ['{"service":"x","correlationId":"other","msg":"m"}']);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /no log lines with correlationId nope/);
});
