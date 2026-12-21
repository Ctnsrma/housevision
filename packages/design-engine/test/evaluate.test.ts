import { describe, it, expect } from 'vitest';
import { apply, evaluate, materialsFor, MATERIALS, validate, type EvaluationContext, type Layout } from '../src';
import { good, rules } from './fixtures';

const ctx: EvaluationContext = { rules, options: {}, weights: { space: 0.5, light: 0.5 }, parkingArea: 0 };

describe('evaluate (FR-EDT-38, 41)', () => {
  it('gives the validator\'s verdict with scores that follow the edit', () => {
    const before = evaluate(good(), ctx);
    expect(before.validation).toEqual(validate(good(), rules));
    const noWindow = evaluate(apply(good(), { type: 'removeOpening', openingId: 'w1' }).layout, ctx);
    expect(noWindow.validation.valid).toBe(false);
    expect(noWindow.scores.light).toBeLessThan(before.scores.light);
  });
  it('survives a design with nothing left in it', () => {
    const empty: Layout = { ...good(), floors: [{ level: 0, rooms: [], openings: [] }] };
    const e = evaluate(empty, { ...ctx, weights: { ...ctx.weights, vastu: 0.1 } });
    for (const v of Object.values(e.scores)) expect(Number.isFinite(v)).toBe(true);
  });
  it('is quick enough to run on every edit (NFR-PERF-06: 200 ms)', () => {
    const t = performance.now();
    for (let i = 0; i < 20; i++) evaluate(good(), ctx);
    expect((performance.now() - t) / 20).toBeLessThan(50);
  });
});

it('offers materials for every surface, with unique ids', () => {
  for (const s of ['floor', 'exteriorWall', 'interiorWall', 'roof'] as const) expect(materialsFor(s).length).toBeGreaterThan(2);
  expect(new Set(MATERIALS.map(m => m.id)).size).toBe(MATERIALS.length);
});
