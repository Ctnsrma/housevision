#!/usr/bin/env node
// Paired tests on the generator evaluation (docs/reports/evaluation/generator.json from
// `npm run eval -w @housevision/design-engine -- 30 --json ...`). ADR-038.
import { readFileSync } from 'node:fs';
import { mean, wilcoxon } from './stats.mjs';

export function compare(rows, a, b, field) {
  const d = rows.map(r => (r[a][field] === null || r[b][field] === null ? null : r[a][field] - r[b][field])).filter(x => x !== null);
  const m = mean(d), s = Math.sqrt(d.reduce((x, y) => x + (y - m) ** 2, 0) / (d.length - 1)), h = 1.96 * s / Math.sqrt(d.length);
  const w = wilcoxon(d);
  return { pairs: d.length, nonZero: w.n, meanDiff: m, ci95: [m - h, m + h], z: w.z, p: w.p, wins: d.filter(x => x > 0).length, ties: d.filter(x => x === 0).length };
}

if (process.argv[1]?.endsWith('generator-stats.mjs')) {
  const { rows } = JSON.parse(readFileSync(process.argv[2] ?? 'docs/reports/evaluation/generator.json', 'utf8'));
  for (const [label, a, b, f] of [['distance, ours - random valid', 'ours', 'random', 'meanDist'], ['distance, ours - no diversity step', 'ours', 'noDiversity', 'meanDist'],
    ['quality, ours - random valid', 'ours', 'random', 'composite'], ['quality, ours - no diversity step', 'ours', 'noDiversity', 'composite']]) {
    const c = compare(rows, a, b, f);
    console.log(`${label.padEnd(36)} pairs ${c.pairs} (${c.ties} identical)  mean ${c.meanDiff >= 0 ? '+' : ''}${c.meanDiff.toFixed(4)}  95% CI ${c.ci95.map(x => x.toFixed(4)).join(' to ')}  ours higher in ${c.wins}  Wilcoxon z ${c.z.toFixed(2)}, p ${c.p < 0.0001 ? '< 0.0001' : c.p.toFixed(4)}`);
  }
}
