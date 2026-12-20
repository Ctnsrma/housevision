import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createService } from '../create-service.mjs';

const tmp = () => mkdtempSync(join(tmpdir(), 'hv-svc-'));

test('generates a service with every placeholder replaced', () => {
  const out = join(tmp(), 'demo-svc');
  const files = createService({ name: 'demo-svc', port: 4999, out });
  assert.ok(files.length >= 8);
  for (const f of files) assert.doesNotMatch(readFileSync(f, 'utf8'), /__NAME__|__PORT__/, f);
  const pkg = JSON.parse(readFileSync(join(out, 'package.json'), 'utf8'));
  assert.equal(pkg.name, '@housevision/demo-svc');
  assert.match(readFileSync(join(out, 'src', 'config.ts'), 'utf8'), /default\(4999\)/);
  assert.match(readFileSync(join(out, 'Dockerfile'), 'utf8'), /EXPOSE 4999/);
  rmSync(out, { recursive: true, force: true });
});

test('allows a directory holding only the README stub', () => {
  const out = join(tmp(), 'x-svc'); mkdirSync(out); writeFileSync(join(out, 'README.md'), 'stub');
  createService({ name: 'x-svc', port: 4100, out });
  assert.ok(readdirSync(out).includes('src'));
});

test('refuses to overwrite a started service', () => {
  const out = join(tmp(), 'y-svc'); mkdirSync(join(out, 'src'), { recursive: true });
  assert.throws(() => createService({ name: 'y-svc', port: 4100, out }), /refusing/);
});

test('validates name and port', () => {
  assert.throws(() => createService({ name: 'Bad_Name', port: 4100, out: tmp() }), /invalid name/);
  assert.throws(() => createService({ name: 'ok-svc', port: 80, out: tmp() }), /invalid --port/);
});
