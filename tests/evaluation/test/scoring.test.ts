import { describe, it, expect } from 'vitest';
// @ts-expect-error plain ESM without types
import { percentile, mean, ci95, wilcoxon } from '../stats.mjs';
// @ts-expect-error plain ESM without types
import { susScore, summarize as sus, parse as parseSus, adjective } from '../sus.mjs';
// @ts-expect-error plain ESM without types
import { ndcg, randomNdcg, parse as parseRatings, summarize as ranking } from '../ranking.mjs';
// @ts-expect-error plain ESM without types
import { compare } from '../generator-stats.mjs';

describe('statistics (ADR-038)', () => {
  it('nearest-rank percentiles and a t-based interval', () => {
    const xs = Array.from({ length: 20 }, (_, i) => i + 1);
    expect(percentile(xs, 0.95)).toBe(19);
    expect(percentile(xs, 0.5)).toBe(10);
    const [lo, hi] = ci95([10, 12, 14]);
    expect(mean([10, 12, 14])).toBe(12);
    expect(lo).toBeCloseTo(12 - 4.30 * 2 / Math.sqrt(3), 6);
    expect(hi).toBeCloseTo(12 + 4.30 * 2 / Math.sqrt(3), 6);
  });
  it('Wilcoxon signed-rank matches a hand calculation, ties and zeros included', () => {
    const w = wilcoxon([1, 2, 3, 4, 5]); // W = 15, mean 7.5, sd sqrt(13.75)
    expect(w.w).toBe(15);
    expect(w.z).toBeCloseTo(7.5 / Math.sqrt(13.75), 6);
    expect(w.p).toBeCloseTo(0.0431, 3);
    expect(wilcoxon([0, 1, -1]).w).toBe(1.5); // the zero is dropped; |1| and |-1| share rank 1.5
    expect(wilcoxon([0, 0]).p).toBe(1);
  });
  it('compares paired runs, counting identical pairs', () => {
    const rows = [1, 2, 3].map(i => ({ a: { d: i }, b: { d: i === 2 ? 2 : 0 } }));
    expect(compare(rows, 'a', 'b', 'd')).toMatchObject({ pairs: 3, ties: 1, wins: 2, meanDiff: 4 / 3 });
  });
});

describe('System Usability Scale', () => {
  it('scores the standard way', () => {
    expect(susScore([3, 3, 3, 3, 3, 3, 3, 3, 3, 3])).toBe(50);
    expect(susScore([5, 1, 5, 1, 5, 1, 5, 1, 5, 1])).toBe(100);
    expect(susScore([1, 5, 1, 5, 1, 5, 1, 5, 1, 5])).toBe(0);
    expect(() => susScore([3, 3])).toThrow(/ten answers/);
    expect(adjective(73)).toBe('good');
  });
  it('needs fifteen participants and a mean of 70', () => {
    const csv = 'participant,q1,q2,q3,q4,q5,q6,q7,q8,q9,q10\n' + Array.from({ length: 15 }, (_, i) => `p${i},5,1,5,1,5,1,5,1,4,2`).join('\n');
    const s = sus(parseSus(csv));
    expect(s).toMatchObject({ n: 15, mean: 95, meetsTarget: true });
    expect(sus(parseSus(csv.split('\n').slice(0, 15).join('\n'))).meetsTarget).toBe(false); // 14 people
  });
});

describe('NDCG@5', () => {
  it('is 1 for the ideal order and lower otherwise; random order sits between', () => {
    expect(ndcg([4, 3, 2, 1, 0])).toBe(1);
    const worst = ndcg([0, 1, 2, 3, 4]);
    expect(worst).toBeLessThan(1);
    const r = randomNdcg([4, 3, 2, 1, 0]);
    expect(r).toBeGreaterThan(worst);
    expect(r).toBeLessThan(1);
    expect(ndcg([0, 0, 0])).toBe(1); // nothing liked: every order is as good
  });
  it('reads ratings in the order the system showed them', () => {
    const csv = 'participant,run,option,system_rank,rating\np1,r1,c2,2,5\np1,r1,c1,1,3\np1,r1,c3,3,1';
    const [run] = parseRatings(csv);
    expect(run.rels).toEqual([2, 4, 0]);
    expect(ranking([run]).ruleNdcg5).toBeCloseTo(ndcg([2, 4, 0]), 9);
  });
});
