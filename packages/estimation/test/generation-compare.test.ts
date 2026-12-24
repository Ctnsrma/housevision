import { describe, it, expect } from 'vitest';
import { apply, generate, type GenerationRequest, type Layout } from '@housevision/design-engine';
import {
  budgetScore, compareEstimates, comparableBudget, costScorer, estimate, PLACEHOLDER_CATALOG as C,
  type CostModel, type EstimateInputs, type PriceCatalog,
} from '../src';

const box: Layout = {
  schemaVersion: 1, plot: { width: 30, depth: 40, northDeg: 0 }, entranceRoomId: 'a',
  floors: [{ level: 0, rooms: [{ id: 'a', type: 'living', x: 5, y: 5, w: 10, d: 20 }],
    openings: [{ id: 'd', kind: 'door', room: 'a', side: 'front', offset: 3, width: 3 }, { id: 'w', kind: 'window', room: 'a', side: 'left', offset: 5, width: 4 }] }],
};
const inputs: EstimateInputs = { constructionType: 'rcc_frame', foundation: 'isolated', seismicZone: 'III', soilAssumed: false };
const opts = { asOf: '2026-12-23' };
const model = (budgetPaise: number, extra: Partial<CostModel> = {}): CostModel =>
  ({ catalog: C, userPrices: {}, inputs, budget: { budgetPaise, includesInteriors: false }, contingencyPct: 10, ...extra });

const request = (budgetPaise: number): GenerationRequest => ({
  requirement: { plot: { width: 30, depth: 50 }, builtUpArea: 1600, floors: 2, budgetPaise, budgetIncludesInteriors: false, constructionType: 'rcc_frame',
    rooms: { bedrooms: 3, bathrooms: 2, kitchens: 1, attachedBathrooms: 1, livingDining: 'combined', parkingSlots: 0, extras: [], minSizes: {}, floorPlacements: [] } },
  rules: {
    setbacks: { front: 5, rear: 3, left: 3, right: 3 }, maxFar: 1.75, circulationFactor: 1.2, parkingSlotArea: 135, interiorsFactor: 1.35,
    minRoomArea: { bedroom: 100, living_dining: 160, kitchen: 50, bathroom: 30, stair: 40 }, minCostPerSqftPaise: { rcc_frame: 180000 },
  },
  site: { northDeg: 0, roadSides: ['front'] }, preferences: { priorities: ['budget', 'space', 'light'], vastu: false }, seed: 5,
  settings: { populationSize: 24, generations: 24, islands: 2 },
});

describe('budget score from cost (FR-EST-28)', () => {
  it('is 0.5 at the budget, falls smoothly above it and keeps rising below it', () => {
    expect(budgetScore(100, 100)).toBeCloseTo(0.5);
    expect(budgetScore(70, 100)).toBeCloseTo(0.88, 2);
    expect(budgetScore(130, 100)).toBeCloseTo(0.12, 2);
    expect(budgetScore(40, 100)).toBeGreaterThan(budgetScore(50, 100)); // cheaper still counts when everything fits
    expect(budgetScore(1, 0)).toBe(0);
  });

  it('compares with the part of the budget left after interiors, as the estimate does', () => {
    expect(comparableBudget({ budgetPaise: 135_00, includesInteriors: true }, 1.35)).toBe(100_00);
    expect(comparableBudget({ budgetPaise: 135_00, includesInteriors: false }, 1.35)).toBe(135_00);
  });

  it('prices a layout exactly as a saved estimate would', () => {
    const score = costScorer(model(10_00_000_00, { userPrices: { cement: 50000 } }))!;
    const saved = estimate(box, inputs, C, { ...opts, contingencyPct: 10, userPrices: { cement: 50000 } });
    expect(score(box).likelyPaise).toBe(saved.total.likely);
    expect(score(box).score).toBeCloseTo(budgetScore(saved.total.likely, 10_00_000_00));
  });

  it('has nothing to score against without a budget', () => {
    expect(costScorer({ ...model(0), budget: null })).toBeNull();
    expect(costScorer(model(0))).toBeNull();
  });

  it('ranks generated designs by cost against the budget, fast enough for the search', () => {
    const tight = 40_00_000_00; // ₹40 lakh for 1,600 sq ft: about at the likely cost, so the score spreads
    const cost = costScorer(model(tight))!;
    const run = generate(request(tight), { cost });
    expect(run.candidates.length).toBeGreaterThan(0);
    for (const c of run.candidates) expect(c.scores.budget).toBeCloseTo(budgetScore(cost(c.layout).likelyPaise, tight), 2); // scores keep 3 decimals
    // A higher budget score always means a lower cost, and the designs differ in cost.
    const byScore = [...run.candidates].sort((x, y) => y.scores.budget - x.scores.budget).map(c => cost(c.layout).likelyPaise);
    expect(byScore).toEqual([...byScore].sort((x, y) => x - y));
    expect(new Set(byScore).size).toBeGreaterThan(1);
    // Pricing runs on every evaluation, so it must stay cheap: about 0.1 ms on a laptop. The margin allows for a
    // loaded machine (tools/test-all.sh runs every suite at once).
    const layout = run.candidates[0].layout;
    for (let i = 0; i < 50; i++) cost(layout); // warm up
    const started = performance.now();
    for (let i = 0; i < 200; i++) cost(layout);
    expect((performance.now() - started) / 200).toBeLessThan(1.5);
  });

  it('leaves the search reproducible: the same seed and model give the same designs', () => {
    const cost = costScorer(model(40_00_000_00))!;
    const a = generate(request(40_00_000_00), { cost }), b = generate(request(40_00_000_00), { cost });
    expect(b.candidates.map(c => c.layout)).toEqual(a.candidates.map(c => c.layout));
  });
});

describe('compare two estimates (FR-EST-26)', () => {
  const dearer: PriceCatalog = { ...C, version: 'IN@2', priceDate: '2027-03-01', items: C.items.map(i => i.id === 'cement' ? { ...i, price: { low: i.price.low * 2, likely: i.price.likely * 2, high: i.price.high * 2 } } : i) };
  const bigger = apply(box, { type: 'resizeRoom', roomId: 'a', x: 5, y: 5, w: 12, d: 20 }).layout;
  const e = (l: Layout, c: PriceCatalog = C, contingencyPct = 10) => estimate(l, inputs, c, { ...opts, contingencyPct });

  it('splits the change into design, price and contingency, which add up exactly', () => {
    const cmp = compareEstimates({ result: e(box) }, { result: e(bigger, dearer, 15) });
    expect(cmp.change).toBe(e(bigger, dearer, 15).total.likely - e(box).total.likely);
    expect(cmp.design + cmp.price + cmp.contingency).toBe(cmp.change);
    expect(cmp.design).toBeGreaterThan(0);
    expect(cmp.price).toBeGreaterThan(0);
    expect(cmp.contingency).toBeGreaterThan(0);
    for (const l of cmp.lines) expect(l.design + l.price).toBe(l.to - l.from);
    expect(cmp.notes).toEqual(expect.arrayContaining([
      'Prices: catalog IN@1 of 2026-12-01, then IN@2 of 2027-03-01.', expect.stringMatching(/^Built-up area: 200 sq ft, then 240 sq ft/), expect.stringMatching(/^Contingency: 10%, then 15% \(\+₹/),
    ]));
  });

  it('puts a new price on prices only and a resized room on the design only', () => {
    const price = compareEstimates({ result: e(box) }, { result: e(box, dearer) });
    expect(price.design).toBe(0);
    expect(price.price).toBe(price.change);
    expect(price.lines.every(l => l.item === 'cement' && l.design === 0)).toBe(true);
    const design = compareEstimates({ result: e(box) }, { result: e(bigger) });
    expect(Math.abs(design.price)).toBeLessThanOrEqual(2); // rounding only
    const labour = design.lines.filter(l => l.item === 'labour');
    expect(labour.length).toBeGreaterThan(0); // one line per stage
    for (const l of labour) expect(l.quantity.to / l.quantity.from).toBeCloseTo(1.2);
  });

  it('counts another finish as design, and names changed site inputs', () => {
    const marble = apply(box, { type: 'setFinish', surface: 'floor', roomId: 'a', material: 'marble' }).layout;
    const raft = { ...inputs, foundation: 'raft' as const };
    const cmp = compareEstimates({ result: e(box), inputs }, { result: estimate(marble, raft, C, opts), inputs: raft });
    const m = cmp.lines.find(l => l.item === 'marble')!;
    expect([m.from, m.design, m.price]).toEqual([0, m.to, 0]);
    expect(cmp.lines.find(l => l.item === 'vitrified-tile')!.to).toBe(0);
    expect(cmp.notes).toContain('Foundation (advisory): isolated, then raft. Its effect counts as design.');
    expect(cmp.byStage.map(s => s.stage)).toEqual(expect.arrayContaining(['foundation', 'flooring']));
  });

  it('finds nothing to explain between an estimate and itself', () => {
    const cmp = compareEstimates({ result: e(box) }, { result: e(box) });
    expect([cmp.change, cmp.design, cmp.price, cmp.contingency, cmp.lines.length]).toEqual([0, 0, 0, 0, 0]);
  });
});
