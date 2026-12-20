#!/usr/bin/env node
// Scaffold a service from templates/service.
// Usage: node tools/create-service.mjs <name> --port <port> [--out <dir>]
import { readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const TEMPLATE = join(root, 'templates', 'service');

export function createService({ name, port, out = join(root, 'services', name) }) {
  if (!/^[a-z][a-z0-9-]*-(svc|worker|gateway|bff)$/.test(name ?? ''))
    throw new Error(`invalid name "${name}": use kebab-case ending in -svc, -worker, -gateway or -bff`);
  const p = Number(port);
  if (!Number.isInteger(p) || p < 1024 || p > 65535) throw new Error(`invalid --port "${port}" (1024-65535)`);
  // services/<name>/README.md stubs already exist; anything else means the service was started.
  if (existsSync(out) && readdirSync(out).some(f => f !== 'README.md')) throw new Error(`${out} already has content; refusing to overwrite`);

  const written = [];
  const copy = (from, to) => {
    for (const entry of readdirSync(from)) {
      const src = join(from, entry), dst = join(to, entry);
      if (statSync(src).isDirectory()) { copy(src, dst); continue; }
      mkdirSync(to, { recursive: true });
      writeFileSync(dst, readFileSync(src, 'utf8').replaceAll('__NAME__', name).replaceAll('__PORT__', String(p)));
      written.push(dst);
    }
  };
  copy(TEMPLATE, out);
  return written;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2);
  const flag = f => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : undefined; };
  try {
    const files = createService({ name: args[0], port: flag('--port'), out: flag('--out') });
    console.log(`created ${files.length} files for ${args[0]}\nnext: npm install && npm test -w @housevision/${args[0]}`);
  } catch (e) { console.error(e.message); process.exit(1); }
}
