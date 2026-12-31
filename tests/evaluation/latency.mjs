#!/usr/bin/env node
// Time to first options (paper Table II: p95 < 30 s; NFR-PERF-07: p95 <= 60 s), end to end on the demo stack.
// One user asks for designs again and again, across six typical requirements, one request at a time: the time a
// homeowner waits on an otherwise quiet system. Under a 200-run burst the figure is ADR-035's, not this one.
//
//   node tests/evaluation/latency.mjs [runs=30] [--json file]     # env BASE, MAIL as in tests/security
import { writeFileSync } from 'node:fs';
import { REQUIREMENTS } from '../load/seed.mjs';
import { ok, signUp, sleep, until, log } from '../security/lib.mjs';
import { percentile, mean } from './stats.mjs';

const R = REQUIREMENTS;
const rooms = o => ({ ...R.rooms, ...o });
export const CASES = [
  ['2BHK, 1 floor, 30x40', { ...R, plot: { width: 30, depth: 40 }, builtUpArea: 700, floors: 1, rooms: rooms({ bedrooms: 2 }) }],
  ['3BHK, 2 floors, 30x50', R],
  ['3BHK + parking + puja', { ...R, builtUpArea: 1800, rooms: rooms({ bathrooms: 3, attachedBathrooms: 2, livingDining: 'separate', parkingSlots: 1, extras: ['puja'] }) }],
  ['3BHK load-bearing', { ...R, constructionType: 'load_bearing', builtUpArea: 1800, rooms: rooms({ bathrooms: 3, attachedBathrooms: 2 }) }],
  ['4BHK, 3 floors, 40x60', { ...R, plot: { width: 40, depth: 60 }, builtUpArea: 3600, floors: 3, rooms: rooms({ bedrooms: 4, bathrooms: 4, attachedBathrooms: 3, livingDining: 'separate', parkingSlots: 2, extras: ['study', 'puja', 'store'] }) }],
  ['2BHK narrow plot, 18x60', { ...R, plot: { width: 18, depth: 60 }, builtUpArea: 1200, rooms: rooms({ bedrooms: 2, parkingSlots: 1 }) }],
];

async function main() {
  const runs = Number(process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : 30);
  const jsonAt = process.argv.indexOf('--json');
  const A = await signUp('Latency Eval');
  const t = A.token;
  // The free plan allows 3 projects and 10 runs a day; the sandbox payment gives Professional (100 a day).
  const order = await ok('POST', '/v1/billing/checkout', { token: t, body: { planId: 'professional', period: 'monthly' } });
  await ok('POST', `/v1/billing/sandbox/orders/${order.checkoutUrl.replace(/\/+$/, '').split('/').pop().split('?')[0]}/pay`, { token: t, body: { outcome: 'success' } });
  await until('the Professional plan', async () => { const b = await ok('GET', '/v1/billing/me', { token: t }); return (b.plan?.id ?? b.planId) === 'professional'; }, 60_000);
  const projects = [];
  for (const [name, doc] of CASES) {
    const P = (await ok('POST', '/v1/projects', { token: t, body: { name: `Latency: ${name}`, region: 'IN-PB-LDH' } })).id;
    await ok('POST', `/v1/projects/${P}/requirements`, { token: t, body: { document: doc, complete: true } });
    await ok('PUT', `/v1/projects/${P}/site`, { token: t, body: { northDeg: 0, roadSides: ['front'] } });
    projects.push(P);
  }
  const rows = [];
  for (let i = 0; i < runs; i++) {
    const c = i % CASES.length;
    const t0 = Date.now();
    const run = await ok('POST', `/v1/projects/${projects[c]}/design-requests`, { token: t, body: { seed: 2000 + i } });
    let r;
    do { await sleep(200); r = await ok('GET', `/v1/design-requests/${run.id}`, { token: t }); } while (r.status === 'queued');
    const observedMs = Date.now() - t0;
    const serverMs = r.finishedAt ? Date.parse(r.finishedAt) - Date.parse(r.createdAt) : null;
    rows.push({ case: CASES[c][0], seed: 2000 + i, status: r.status, designs: r.designs.length, serverMs, observedMs });
    log(`  ${String(i + 1).padStart(3)} ${CASES[c][0].padEnd(26)} ${r.status} ${r.designs.length} designs, ${(serverMs / 1000).toFixed(2)} s (seen after ${(observedMs / 1000).toFixed(2)} s)`);
  }
  const s = rows.filter(r => r.status === 'completed').map(r => r.serverMs), o = rows.map(r => r.observedMs);
  const sec = x => (x / 1000).toFixed(2);
  const summary = {
    runs: rows.length, completed: s.length, withOptions: rows.filter(r => r.designs >= 3).length,
    serverP50: percentile(s, .5), serverP95: percentile(s, .95), serverMax: Math.max(...s), serverMean: mean(s),
    observedP95: percentile(o, .95), targetP95Ms: 30_000,
  };
  log(`\n${summary.completed}/${summary.runs} completed, ${summary.withOptions} with at least 3 options`);
  log(`request to stored options: p50 ${sec(summary.serverP50)} s, p95 ${sec(summary.serverP95)} s, max ${sec(summary.serverMax)} s (target p95 < 30 s)`);
  log(`as the client saw it (polling every ~0.85 s): p95 ${sec(summary.observedP95)} s`);
  if (jsonAt > 0) writeFileSync(process.argv[jsonAt + 1], JSON.stringify({ at: new Date().toISOString(), summary, rows }, null, 1));
  process.exit(summary.completed === summary.runs && summary.serverP95 < 30_000 ? 0 : 1);
}

if (process.argv[1]?.endsWith('latency.mjs')) main().catch(e => { log('latency eval failed:', e.stack); process.exit(2); });
