#!/usr/bin/env node
// System Usability Scale (paper Table II: mean >= 70 with n >= 15). ADR-038; protocol in docs/evaluation/USABILITY-STUDY.md.
//
//   node tests/evaluation/sus.mjs docs/evaluation/sus-responses.csv
//
// The CSV has a header `participant,q1,...,q10` and one row per participant, each answer 1 (strongly disagree) to
// 5 (strongly agree), in the standard item order (Brooke, 1996).
import { readFileSync } from 'node:fs';
import { mean, sd, ci95 } from './stats.mjs';

/** One participant's score, 0..100: odd items count (answer - 1), even items (5 - answer), times 2.5. */
export function susScore(answers) {
  if (answers.length !== 10 || answers.some(a => !Number.isInteger(a) || a < 1 || a > 5)) throw new Error(`need ten answers from 1 to 5, got ${answers.join(',')}`);
  return answers.reduce((s, a, i) => s + (i % 2 === 0 ? a - 1 : 5 - a), 0) * 2.5;
}

/** Bangor, Kortum and Miller (2009) adjective bands. */
export const adjective = s => (s >= 85 ? 'excellent' : s >= 72 ? 'good' : s >= 52 ? 'OK' : s >= 38 ? 'poor' : 'awful');

export function parse(csv) {
  const lines = csv.trim().split(/\r?\n/).filter(l => l.trim() && !l.startsWith('#'));
  const head = lines.shift()?.split(',').map(s => s.trim());
  if (!head || head[0] !== 'participant' || head.length !== 11) throw new Error('header must be participant,q1,...,q10');
  return lines.map(l => { const [p, ...a] = l.split(',').map(s => s.trim()); return { participant: p, answers: a.map(Number) }; });
}

export function summarize(rows) {
  const scores = rows.map(r => susScore(r.answers));
  const m = mean(scores);
  return { n: scores.length, mean: m, sd: sd(scores), ci95: ci95(scores), adjective: m === null ? null : adjective(m), meetsTarget: scores.length >= 15 && m >= 70, scores };
}

if (process.argv[1]?.endsWith('sus.mjs')) {
  const s = summarize(parse(readFileSync(process.argv[2] ?? 'docs/evaluation/sus-responses.csv', 'utf8')));
  if (!s.n) { console.log('no responses yet: the usability study has not been run (docs/evaluation/USABILITY-STUDY.md)'); process.exit(1); }
  console.log(`SUS: n = ${s.n}, mean ${s.mean.toFixed(1)} (${s.adjective}), sd ${s.sd?.toFixed(1) ?? '-'}, 95% CI ${s.ci95 ? s.ci95.map(x => x.toFixed(1)).join(' to ') : '-'}`);
  console.log(s.meetsTarget ? 'meets the target (mean >= 70, n >= 15)' : `does not meet the target (mean >= 70 with n >= 15)`);
  process.exit(s.meetsTarget ? 0 : 1);
}
