#!/usr/bin/env node
// Ranking quality (paper Table II: NDCG@5, learned ranker >= rule ranker; NFR-AIQ-04, FR-AI-15). ADR-038.
//
// In the usability study each participant rates the options of one generation run, 1 (would not consider) to
// 5 (would choose), not knowing the order the system gave them. NDCG@5 of the system's order against those ratings
// says how well the rule-based ranking puts what people like first; a random order is the floor. A learned ranker
// does not exist yet (there were no recorded choices to learn from), so "learned >= rule" waits for it.
//
//   node tests/evaluation/ranking.mjs docs/evaluation/ranking-responses.csv
//
// CSV: participant,run,option,system_rank,rating   (one row per option seen; system_rank 1 = shown first)
import { readFileSync } from 'node:fs';
import { mean, ci95 } from './stats.mjs';

/** DCG with gain 2^rel - 1 and log2 discount, over the first k. */
export function dcg(rels, k = 5) {
  return rels.slice(0, k).reduce((s, r, i) => s + (2 ** r - 1) / Math.log2(i + 2), 0);
}
/** NDCG@k of relevances listed in the order shown; 1 is the best possible order. */
export function ndcg(relsInShownOrder, k = 5) {
  const ideal = dcg([...relsInShownOrder].sort((a, b) => b - a), k);
  return ideal === 0 ? 1 : dcg(relsInShownOrder, k) / ideal;
}
/** Expected NDCG@k of a uniformly random order, by exact enumeration (at most 5! orders). */
export function randomNdcg(rels, k = 5) {
  const perms = xs => (xs.length <= 1 ? [xs] : xs.flatMap((x, i) => perms([...xs.slice(0, i), ...xs.slice(i + 1)]).map(p => [x, ...p])));
  const all = perms(rels);
  return all.reduce((s, p) => s + ndcg(p, k), 0) / all.length;
}

export function parse(csv) {
  const lines = csv.trim().split(/\r?\n/).filter(l => l.trim() && !l.startsWith('#'));
  const head = lines.shift()?.split(',').map(s => s.trim()).join(',');
  if (head !== 'participant,run,option,system_rank,rating') throw new Error('header must be participant,run,option,system_rank,rating');
  const runs = new Map();
  for (const l of lines) {
    const [participant, run, option, rank, rating] = l.split(',').map(s => s.trim());
    const key = `${participant}/${run}`;
    if (!runs.has(key)) runs.set(key, []);
    runs.get(key).push({ option, rank: Number(rank), rating: Number(rating) - 1 }); // 1..5 -> relevance 0..4
  }
  return [...runs.entries()].map(([key, opts]) => ({ key, rels: opts.sort((a, b) => a.rank - b.rank).map(o => o.rating) }));
}

export function summarize(runs) {
  const rule = runs.map(r => ndcg(r.rels)), random = runs.map(r => randomNdcg(r.rels));
  return { runs: runs.length, ruleNdcg5: mean(rule), ruleCi95: ci95(rule), randomNdcg5: mean(random), learned: null };
}

if (process.argv[1]?.endsWith('ranking.mjs')) {
  const s = summarize(parse(readFileSync(process.argv[2] ?? 'docs/evaluation/ranking-responses.csv', 'utf8')));
  if (!s.runs) { console.log('no ratings yet: they are collected in the usability study (docs/evaluation/USABILITY-STUDY.md)'); process.exit(1); }
  console.log(`NDCG@5 over ${s.runs} rated runs: rule ranking ${s.ruleNdcg5.toFixed(3)} (95% CI ${s.ruleCi95?.map(x => x.toFixed(3)).join(' to ') ?? '-'}), random order ${s.randomNdcg5.toFixed(3)}`);
  console.log('learned ranker: not built (FR-AI-15 keeps the rule ranking until one beats it by 5%, NFR-AIQ-04)');
}
