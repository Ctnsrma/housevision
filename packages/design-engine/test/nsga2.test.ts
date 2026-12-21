import { describe, it, expect } from 'vitest';
import { nsga2, createRng, dominates, nonDominatedSort, type Individual } from '../src';

const ind = (objectives: number[], violation = 0): Individual => ({ genes: [], objectives, violation, rank: 0, crowding: 0 });

describe('nsga2', () => {
  it('constraint-domination: feasible beats infeasible, smaller violation beats larger, else Pareto', () => {
    expect(dominates(ind([9, 9]), ind([0, 0], 1))).toBe(true);
    expect(dominates(ind([9, 9], 1), ind([0, 0], 2))).toBe(true);
    expect(dominates(ind([0, 0], 2), ind([9, 9], 1))).toBe(false);
    expect(dominates(ind([1, 1]), ind([1, 2]))).toBe(true);
    expect(dominates(ind([1, 2]), ind([2, 1]))).toBe(false);
    expect(dominates(ind([1, 1]), ind([1, 1]))).toBe(false);
  });

  it('sorts into fronts', () => {
    const pop = [ind([1, 3]), ind([2, 2]), ind([3, 1]), ind([3, 3]), ind([0, 0], 1)];
    expect(nonDominatedSort(pop)).toEqual([[0, 1, 2], [3], [4]]);
  });

  it('approximates the Pareto front of Schaffer N.1 (f1 = x^2, f2 = (x-2)^2)', () => {
    const r = nsga2({
      genes: 1, populationSize: 30, generations: 40, rng: createRng(1),
      evaluate: g => { const x = g[0] * 10 - 5; return { objectives: [x * x, (x - 2) ** 2], violation: 0 }; },
    });
    const xs = r.population.map(p => p.genes[0] * 10 - 5);
    expect(Math.min(...xs)).toBeGreaterThan(-0.05);
    expect(Math.max(...xs)).toBeLessThan(2.05);
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(1.5); // spread along the front, not one point
    expect(r.evaluations).toBe(30 * 41);
  });

  it('honours constraints: only feasible solutions survive when they exist', () => {
    const r = nsga2({
      genes: 2, populationSize: 20, generations: 30, rng: createRng(2),
      evaluate: g => ({ objectives: [g[0], g[1]], violation: Math.max(0, 0.8 - g[0] - g[1]) }), // g0 + g1 >= 0.8
    });
    expect(r.population.every(p => p.violation === 0)).toBe(true);
    expect(Math.min(...r.population.map(p => p.genes[0] + p.genes[1]))).toBeLessThan(0.85);
  });

  it('is deterministic for a seed and stops when asked', () => {
    const run = (seed: number) => nsga2({ genes: 3, populationSize: 10, generations: 5, rng: createRng(seed), evaluate: g => ({ objectives: [g[0], 1 - g[1] * g[2]], violation: 0 }) });
    expect(run(5).population).toEqual(run(5).population);
    expect(run(5).population).not.toEqual(run(6).population);
    const stopped = nsga2({ genes: 1, populationSize: 4, generations: 50, rng: createRng(1), evaluate: g => ({ objectives: [g[0]], violation: 0 }), onGeneration: n => n >= 3 });
    expect(stopped.generations).toBe(3);
  });
});
