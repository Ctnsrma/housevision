import { describe, it, expect } from 'vitest';
import { validateLayoutDocument } from '@housevision/contracts';
import {
  generate, decode, genomeLength, generationRules, priorityWeights, layoutDistance, validate, createRng, sharedWallLength,
  type CostHook, type GenerationRequest, type RequirementRules, type RequirementInput, type Side,
} from '../src';

const rules: RequirementRules = {
  setbacks: { front: 5, rear: 3, left: 3, right: 3 }, maxFar: 1.75,
  minRoomArea: { bedroom: 100, guest: 100, living: 120, dining: 80, living_dining: 160, kitchen: 50, bathroom: 30, puja: 16, study: 64, store: 25, balcony: 30, utility: 25, stair: 40 },
  circulationFactor: 1.2, parkingSlotArea: 135, interiorsFactor: 1.35, minCostPerSqftPaise: { rcc_frame: 180000, load_bearing: 150000 },
};
const rooms = (o: Partial<RequirementInput['rooms']> = {}): RequirementInput['rooms'] => ({
  bedrooms: 3, bathrooms: 3, kitchens: 1, attachedBathrooms: 2, livingDining: 'separate', parkingSlots: 1, extras: ['puja'], minSizes: {}, floorPlacements: [], ...o,
});
const FAST = { populationSize: 24, generations: 24, islands: 2 };
const request = (o: { req?: Partial<RequirementInput>; roadSides?: Side[]; northDeg?: number; seed?: number; vastu?: boolean; settings?: object } = {}): GenerationRequest => ({
  requirement: { plot: { width: 30, depth: 50 }, builtUpArea: 1800, floors: 2, budgetPaise: 50_00_000_00, budgetIncludesInteriors: false, constructionType: 'rcc_frame', rooms: rooms(), ...o.req },
  rules, site: { northDeg: o.northDeg ?? 0, roadSides: o.roadSides ?? ['front'] },
  preferences: { priorities: ['space', 'light', 'budget', 'vastu'], vastu: o.vastu ?? true }, seed: o.seed ?? 7, settings: o.settings ?? FAST,
});
const optsOf = (r: GenerationRequest) => ({ roadSides: r.site.roadSides, loadBearing: r.requirement.constructionType === 'load_bearing', floorPlacements: r.requirement.rooms.floorPlacements });

const FIXTURES: [string, GenerationRequest][] = [
  ['2BHK single floor', request({ req: { plot: { width: 30, depth: 40 }, builtUpArea: 700, floors: 1, rooms: rooms({ bedrooms: 2, bathrooms: 2, attachedBathrooms: 1, livingDining: 'combined', parkingSlots: 0, extras: [] }) } })],
  ['3BHK two floors', request()],
  ['load-bearing', request({ req: { constructionType: 'load_bearing' } })],
  ['corner plot, rotated north', request({ roadSides: ['left', 'front'], northDeg: 30 })],
  ['rear road', request({ roadSides: ['rear'] })],
  ['4BHK three floors with a ground-floor bedroom', request({ req: { plot: { width: 40, depth: 60 }, builtUpArea: 3600, floors: 3, rooms: rooms({ bedrooms: 4, bathrooms: 4, attachedBathrooms: 3, parkingSlots: 2, extras: ['study', 'puja', 'store'], floorPlacements: [{ room: 'bedroom', floor: 0 }] }) } })],
  ['narrow 18 ft plot', request({ req: { plot: { width: 18, depth: 60 }, builtUpArea: 1200, rooms: rooms({ bedrooms: 2, bathrooms: 2, attachedBathrooms: 1, livingDining: 'combined', extras: [] }) } })],
];

describe('generate (FR-GEN)', () => {
  it.each(FIXTURES)('%s: presents 3-5 designs and every one passes all hard checks (FR-GEN-07..17, 20, 34)', (_, req) => {
    const r = generate(req);
    expect(r.candidates.length).toBeGreaterThanOrEqual(3);
    expect(r.candidates.length).toBeLessThanOrEqual(5);
    const vr = generationRules(req.requirement, req.rules);
    for (const c of r.candidates) {
      const v = validate(c.layout, vr, optsOf(req));
      expect(v.violations.filter(x => x.severity === 'hard'), c.id).toEqual([]);
      expect(validateLayoutDocument(c.layout)).toEqual({ ok: true });
      expect(c.layout.floors).toHaveLength(req.requirement.floors);
    }
  });

  it('places what the requirement asks for: rooms, attached bathrooms, parking, placements (FR-GEN-15..17)', () => {
    const req = FIXTURES[5][1];
    const [best] = generate(req).candidates;
    const all = best.layout.floors.flatMap(f => f.rooms.map(r => ({ ...r, level: f.level })));
    const count = (t: string) => all.filter(r => r.type === t).length;
    expect([count('bedroom'), count('bathroom'), count('kitchen'), count('living'), count('dining'), count('parking'), count('study')]).toEqual([4, 4, 1, 1, 1, 1, 1]);
    expect(all.find(r => r.type === 'parking')!.level).toBe(0);
    expect(all.some(r => r.type === 'bedroom' && r.level === 0)).toBe(true);
    for (const bath of all.filter(r => r.attachedTo)) {
      const f = best.layout.floors[bath.level];
      expect(sharedWallLength(f, f.rooms.find(r => r.id === bath.id)!, f.rooms.find(r => r.id === bath.attachedTo)!)).toBeGreaterThan(2.5);
    }
    expect(all.filter(r => r.type === 'stair')).toHaveLength(3); // FR-GEN-12: one per floor, aligned (validity test)
  });

  it('is reproducible from the seed and records what produced it (FR-GEN-31, 32)', () => {
    const a = generate(request({ seed: 11 })), b = generate(request({ seed: 11 }));
    expect(a).toEqual(b);
    expect(a).toMatchObject({ generatorVersion: '1.0.0', seed: 11, settings: { populationSize: 24, generations: 24, islands: 2 } });
    const c = generate(request({ seed: 12 }));
    expect(c.candidates.map(x => x.layout)).not.toEqual(a.candidates.map(x => x.layout));
  });

  it('labels designs, marks one best match and keeps them different (FR-GEN-21..24)', () => {
    const r = generate(request({ settings: { ...FAST, generations: 30 } }));
    expect(r.candidates[0]).toMatchObject({ focus: 'best-match', bestMatch: true });
    expect(r.candidates.slice(1).every(c => !c.bestMatch)).toBe(true);
    const named = r.candidates.map(c => c.focus).filter(f => f !== 'alternative');
    expect(new Set(named).size).toBe(named.length); // one leader per objective at most
    for (const c of r.candidates) {
      expect(Object.keys(c.scores).sort()).toEqual(['budget', 'composite', 'light', 'space', 'vastu']);
      for (const v of Object.values(c.scores)) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1); }
      expect(c.metrics.daylight.rooms.length).toBeGreaterThan(0);
      expect(c.vastu!.checks.length).toBeGreaterThan(0);
    }
    for (let i = 0; i < r.candidates.length; i++) for (let j = i + 1; j < r.candidates.length; j++)
      expect(layoutDistance(r.candidates[i].layout, r.candidates[j].layout)).toBeGreaterThanOrEqual(0.03 - 1e-9);
    expect(r.candidates[0].scores.composite).toBe(Math.max(...r.candidates.map(c => c.scores.composite)));
  });

  it('weights scores by the priority ranking and drops Vastu when it is off (FR-GEN-19)', () => {
    expect(priorityWeights(['light', 'budget', 'space', 'vastu'], true)).toEqual({ light: 0.4, budget: 0.3, space: 0.2, vastu: 0.1 });
    // Vastu ranked first but switched off: the remaining ranks are renormalised.
    expect(priorityWeights(['vastu', 'light', 'budget', 'space'], false)).toEqual({ light: 0.5, budget: 0.333, space: 0.167 });
  });

  it('does not search when the requirement is infeasible, and says why (FR-GEN-33)', () => {
    const r = generate(request({ req: { builtUpArea: 2400, floors: 2 } }));
    expect(r.candidates).toEqual([]);
    expect(r.stats.evaluations).toBe(0);
    expect(r.explanation!.reasons[0]).toMatchObject({ code: 'PER_FLOOR_EXCEEDS_BUILDABLE' });
  });

  it('reports the constraints that blocked every design instead of padding with invalid ones (FR-GEN-33, 34)', () => {
    const r = generate(request({ req: { rooms: rooms({ floorPlacements: [{ room: 'parking', floor: 1 }] }) }, settings: { populationSize: 12, generations: 4, islands: 1 } }));
    expect(r.candidates).toEqual([]);
    expect(r.explanation!.message).toMatch(/No valid design/);
    expect(r.explanation!.reasons.map(x => x.code)).toContain('PARKING_FLOOR');
  });

  it('scores budget with a cost hook when given one, and by wall length otherwise (FR-EST-28)', () => {
    const r = request({ req: { plot: { width: 30, depth: 40 }, builtUpArea: 700, floors: 1, rooms: rooms({ bedrooms: 2, bathrooms: 1, attachedBathrooms: 0, livingDining: 'combined', parkingSlots: 0, extras: [] }) } });
    // A stand-in price: cost grows with floor area.
    let calls = 0;
    const cost: CostHook = l => {
      calls++;
      const area = l.floors.flatMap(f => f.rooms).reduce((a, x) => a + x.w * x.d, 0);
      return { likelyPaise: area * 2000_00, score: Math.max(0, Math.min(1, 1 - area / 2000)) };
    };
    const withCost = generate(r, { cost }), plain = generate(r);
    expect(calls).toBeGreaterThanOrEqual(withCost.stats.evaluations); // every evaluation is priced
    for (const c of withCost.candidates) expect(c.scores.budget).toBeCloseTo(cost(c.layout).score, 2); // scores keep 3 decimals
    expect(withCost.candidates.map(c => c.scores.budget)).not.toEqual(plain.candidates.map(c => c.scores.budget));
  });

  it('reports progress and can be cancelled (FR-GEN-03, 04)', () => {
    const seen: number[] = [];
    let n = 0;
    const r = generate(request(), { onProgress: p => seen.push(p.generation), shouldCancel: () => ++n >= 5 });
    expect(r.cancelled).toBe(true);
    expect(seen).toEqual([1, 2, 3, 4, 5]);
    expect(r.candidates.every(c => validate(c.layout, generationRules(request().requirement, rules), optsOf(request())).valid)).toBe(true);
  });

  it('decodes any genome into a schema-valid layout inside the plot', () => {
    const req = request();
    const rng = createRng(99);
    for (let i = 0; i < 200; i++) {
      const l = decode(Array.from({ length: genomeLength(req.requirement, rules) }, rng), req);
      expect(validateLayoutDocument(l)).toEqual({ ok: true });
      for (const r of l.floors.flatMap(f => f.rooms)) {
        expect(r.x).toBeGreaterThanOrEqual(0); expect(r.y).toBeGreaterThanOrEqual(0);
        expect(r.x + r.w).toBeLessThanOrEqual(30 + 1e-9); expect(r.y + r.d).toBeLessThanOrEqual(50 + 1e-9);
      }
    }
  });

  it('finishes a typical request well inside the 60 s budget at default settings (NFR-PERF-07)', () => {
    const t = Date.now();
    const r = generate(request({ settings: {} }));
    expect(r.candidates.length).toBeGreaterThanOrEqual(3);
    expect(Date.now() - t).toBeLessThan(20_000);
  }, 30_000);
});
