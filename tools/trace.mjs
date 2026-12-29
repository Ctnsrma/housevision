#!/usr/bin/env node
// NFR-OBS-03: follow one request through every service. Each log line carries the correlation id the gateway gave the
// request (also returned to the browser as x-correlation-id and in every error body), and events carry it on to their
// consumers. This reads the JSON log lines of the compose stack, keeps that id's lines and prints them in time order.
//
//   node tools/trace.mjs <correlationId> [--project housevision-demo] [--since 24h]
//   docker compose ... logs --no-log-prefix | node tools/trace.mjs <correlationId> --stdin
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const args = process.argv.slice(2);
const id = args.find(a => !a.startsWith('--') && !['--project', '--since'].includes(args[args.indexOf(a) - 1]));
const opt = (name, dflt) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : dflt; };
if (!id) { console.error('usage: node tools/trace.mjs <correlationId> [--project housevision-demo] [--since 24h] [--stdin]'); process.exit(2); }

let input = process.stdin;
if (!args.includes('--stdin')) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const env = path.join(root, 'infra', 'demo.env');
  const project = opt('--project', 'housevision-demo');
  const child = spawn('docker', ['compose', '-p', project, '--env-file', env, '-f', path.join(root, 'infra', 'docker-compose.yml'),
    '--profile', 'services', 'logs', '--no-color', '--no-log-prefix', '--since', opt('--since', '24h')], { stdio: ['ignore', 'pipe', 'inherit'] });
  input = child.stdout;
}

const hits = [];
for await (const raw of createInterface({ input })) {
  const brace = raw.indexOf('{');
  if (brace < 0 || !raw.includes(id)) continue;
  try {
    const l = JSON.parse(raw.slice(brace));
    if (l.correlationId === id) hits.push(l);
  } catch { /* not a JSON log line */ }
}
if (!hits.length) { console.log(`no log lines with correlationId ${id}`); process.exit(1); }
// A request line is written when the request ends; its start is that time minus its duration, so a gateway request
// starts before the service calls it made (a waterfall).
const when = l => (Date.parse(l.time ?? '') || 0) - (typeof l.ms === 'number' ? l.ms : 0);
hits.sort((a, b) => when(a) - when(b));
const t0 = when(hits[0]);
const skip = new Set(['level', 'time', 'service', 'msg', 'correlationId', 'name', 'pid', 'hostname', 'err', 'reqId']);
for (const l of hits) {
  const extra = Object.entries(l).filter(([k]) => !skip.has(k)).map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v) : v}`).join(' ');
  const err = l.err ? `  ${l.err.type}: ${l.err.message}` : '';
  console.log(`+${String(when(l) - t0).padStart(6)} ms  ${String(l.service ?? '?').padEnd(18)} ${String(l.level ?? '').padEnd(5)} ${l.msg ?? ''}  ${extra}${err}`);
}
console.log(`${hits.length} lines across ${new Set(hits.map(l => l.service)).size} services`);
