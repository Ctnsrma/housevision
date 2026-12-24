import { describe, it, expect, afterAll } from 'vitest';
import { validate, designChecks } from '@housevision/design-engine';
import { ThreadPool } from '../src/pool.js';
import { costScorer } from '@housevision/estimation';
import { costModel, input } from './fixtures.js';

describe('engine thread pool', () => {
  const pool = new ThreadPool(2, 2000);
  afterAll(() => pool.close());

  it('runs the engine in threads: deterministic, valid, with progress (FR-GEN-31, NFR-CORR-01)', async () => {
    const progress: number[] = [];
    const req = { ...input(), seed: 11 };
    const [a, b] = await Promise.all([pool.run(req, { onProgress: p => progress.push(p.generation) }), pool.run(req)]);
    expect(a.candidates.length).toBeGreaterThanOrEqual(3);
    expect(JSON.stringify(a.candidates)).toBe(JSON.stringify(b.candidates));
    const { rules, options } = designChecks(req);
    for (const c of a.candidates) expect(validate(c.layout, rules, options).valid).toBe(true);
    expect(progress.length).toBeGreaterThan(1);
    expect(progress[progress.length - 1]).toBe(24);
  }, 30_000);

  it('prices candidates in the thread when given a cost model (FR-EST-28)', async () => {
    const r = await pool.run({ ...input(), seed: 12 }, { cost: costModel() });
    const score = costScorer(costModel())!;
    for (const c of r.candidates) expect(c.scores.budget).toBeCloseTo(score(c.layout).score, 2); // scores keep 3 decimals
  }, 30_000);

  it('queues work beyond its threads and stops a run on abort', async () => {
    const slow = { ...input(), seed: 3, settings: { populationSize: 48, generations: 2000, islands: 1 } };
    const c = new AbortController();
    const runs = [pool.run(slow, { signal: c.signal }), pool.run({ ...input(), seed: 4 }), pool.run({ ...input(), seed: 5 })];
    setTimeout(() => c.abort(), 300);
    const [stopped, x, y] = await Promise.all(runs);
    expect(stopped.cancelled).toBe(true);
    expect(stopped.stats.generations).toBeLessThan(2000);
    expect(x.candidates.length && y.candidates.length).toBeGreaterThan(0);
    expect(pool.alive).toBe(true);
    expect(pool.busy).toBe(0);
  }, 30_000);
});
