import { describe, it, expect } from 'vitest';
import { apply, generate, MATERIALS, type Layout, type RequirementRules } from '@housevision/design-engine';
import {
  catalogProblems, estimate, measure, PLACEHOLDER_CATALOG as C, STAGES, suggestMaterials, takeoff, type EstimateInputs, type PriceCatalog,
} from '../src';

const FT = 0.3048;
// One 10 x 20 ft room: 2 exterior walls of 10 ft and 2 of 20 ft; a 3 ft door to the outside and a 4 ft window.
const box: Layout = {
  schemaVersion: 1, plot: { width: 30, depth: 40, northDeg: 0 }, entranceRoomId: 'a',
  floors: [{ level: 0, rooms: [{ id: 'a', type: 'living', x: 5, y: 5, w: 10, d: 20 }],
    openings: [{ id: 'd', kind: 'door', room: 'a', side: 'front', offset: 3, width: 3 }, { id: 'w', kind: 'window', room: 'a', side: 'left', offset: 5, width: 4 }] }],
};
const inputs: EstimateInputs = { constructionType: 'rcc_frame', foundation: 'isolated', seismicZone: 'III', soilAssumed: false };
const opts = { asOf: '2026-12-23' };
const line = (l: Layout, stage: string, item: string, i = inputs) => takeoff(l, i, C.factors).find(q => q.stage === stage && q.item === item)!;

describe('takeoff (FR-EST-01..05)', () => {
  it('measures walls, openings and areas from the plan', () => {
    const g = measure(box, C.factors);
    expect(g.builtUpSqft).toBeCloseTo(200);
    expect(g.exteriorWallM).toBeCloseTo(60 * FT);
    expect(g.interiorWallM).toBe(0);
    expect(g.openings.exterior).toBeCloseTo(3 * FT * 2.1 + 4 * FT * 1.2);
    expect([g.doors, g.wetRooms, g.roofM2]).toEqual([1, 0, g.plinthM2]);
  });

  it('works out brickwork the way the basis says', () => {
    const h = 3.05 - 0.125, ext = 60 * FT * h - (3 * FT * 2.1 + 4 * FT * 1.2), volume = ext * 0.23;
    const bricks = line(box, 'masonry', 'bricks');
    expect(bricks.quantity).toBe(Math.ceil(volume * 500));
    expect(bricks.basis).toMatch(/m³ brickwork .* × 500 bricks\/m³/);
  });

  it('counts a shared wall once, as an inside wall', () => {
    const two = apply(box, { type: 'addRoom', floor: 0, room: { id: 'b', type: 'bathroom', x: 15, y: 5, w: 6, d: 8 } }).layout;
    const g = measure(two, C.factors);
    expect(g.interiorWallM).toBeCloseTo(8 * FT);
    expect(g.exteriorWallM).toBeCloseTo((60 - 8 + 6 + 6 + 8) * FT);
    expect(g.wetRooms).toBe(1);
  });

  it('adds steel for seismic zones and sizes foundations by type (FR-EST-02, 03)', () => {
    const steel = (z: EstimateInputs['seismicZone']) => line(box, 'structure', 'steel', { ...inputs, seismicZone: z }).quantity;
    expect(steel('V') / steel('II')).toBeCloseTo(1.15, 2);
    expect(line(box, 'structure', 'steel', { ...inputs, seismicZone: 'V' }).basis).toMatch(/× 1.15 for seismic zone V/);
    const footing = (f: EstimateInputs['foundation']) => line(box, 'foundation', 'aggregate', { ...inputs, foundation: f }).quantity;
    expect(footing('raft')).toBeGreaterThan(footing('isolated') * 2);
  });

  it('prices the finishes chosen in the layout, and defaults otherwise', () => {
    expect(line(box, 'flooring', 'vitrified-tile').quantity).toBeCloseTo(200 * FT * FT, 1);
    const marble = apply(box, { type: 'setFinish', surface: 'floor', roomId: 'a', material: 'marble' }).layout;
    expect(line(marble, 'flooring', 'marble')).toBeDefined();
    const brick = apply(box, { type: 'setFinish', surface: 'exteriorWall', material: 'exposed-brick' }).layout;
    expect(line(brick, 'finishing', 'exposed-brick')).toBeDefined();
  });
});

describe('estimate (FR-EST-06..18)', () => {
  it('is a dated range in integer paise, with tax, contingency and the disclaimer', () => {
    const e = estimate(box, inputs, C, opts);
    for (const r of [e.subtotal, e.tax, e.contingency, e.total, ...e.lines.map(l => l.amount)]) {
      expect(r.low).toBeLessThanOrEqual(r.likely);
      expect(r.likely).toBeLessThanOrEqual(r.high);
      for (const v of Object.values(r)) expect(Number.isInteger(v)).toBe(true);
    }
    expect(e.total.likely).toBe(e.subtotal.likely + e.tax.likely + e.contingency.likely);
    expect(e.contingency.likely).toBe(Math.round(((e.subtotal.likely + e.tax.likely) * 10) / 100));
    expect(e.byStage.map(s => s.stage)).toEqual([...STAGES]);
    expect(e.byStage.reduce((s, x) => s + x.amount.likely, 0)).toBe(e.subtotal.likely + e.tax.likely);
    expect(e).toMatchObject({ priceDate: '2026-12-01', catalogVersion: 'IN@1', stale: false, placeholderPrices: true, builtUpAreaSqft: 200 });
    expect(e.disclaimer).toMatch(/not a professional quotation/);
    expect(e.lines.find(l => l.item === 'labour')!.name).toMatch(/rcc frame/);
  });

  it('applies wastage and GST per item', () => {
    const cement = estimate(box, inputs, C, opts).lines.find(l => l.item === 'cement' && l.stage === 'masonry')!;
    expect(cement.amount.likely).toBe(Math.round(cement.quantity * 1.02 * 42000));
    expect(cement.tax.likely).toBe(Math.round(cement.amount.likely * 0.28));
  });

  it('uses the project\'s own prices and says so (FR-EST-10)', () => {
    const e = estimate(box, inputs, C, { ...opts, userPrices: { cement: 50000 } });
    expect(e.lines.filter(l => l.item === 'cement').every(l => l.priceSource === 'user' && l.unitPrice.low === 50000)).toBe(true);
    expect(e.userPricedItems).toEqual(['cement']);
    expect(e.notes.join(' ')).toMatch(/Your own prices .*Cement/);
  });

  it('warns about old prices (FR-EST-09) and widens the foundation range for untested soil', () => {
    expect(estimate(box, inputs, C, { asOf: '2027-03-02' }).stale).toBe(true);
    expect(estimate(box, inputs, C, { asOf: '2027-03-01' }).stale).toBe(false);
    const f = (soilAssumed: boolean) => estimate(box, { ...inputs, soilAssumed }, C, opts).byStage[0].amount;
    expect(f(true).high - f(true).low).toBeGreaterThan(f(false).high - f(false).low);
  });

  it('compares with the budget, setting interiors aside when the budget includes them (FR-EST-16)', () => {
    const total = estimate(box, inputs, C, opts).total;
    const cmp = (budgetPaise: number, includesInteriors = false) => estimate(box, inputs, C, { ...opts, budget: { budgetPaise, includesInteriors } }).budget!;
    expect(cmp(total.high).status).toBe('within');
    expect(cmp(total.likely).status).toBe('tight');
    expect(cmp(total.likely - 1).status).toBe('over');
    expect(cmp(total.high, true)).toMatchObject({ status: 'tight', comparablePaise: Math.round(total.high / 1.25) });
  });

  it('gives a plausible cost for a generated two-floor house', () => {
    const rules: RequirementRules = {
      setbacks: { front: 5, rear: 3, left: 3, right: 3 }, maxFar: 1.75, circulationFactor: 1.2, parkingSlotArea: 135, interiorsFactor: 1.35,
      minRoomArea: { bedroom: 100, living_dining: 160, kitchen: 50, bathroom: 30, stair: 40 }, minCostPerSqftPaise: { rcc_frame: 180000 },
    };
    const run = generate({
      requirement: { plot: { width: 30, depth: 50 }, builtUpArea: 1600, floors: 2, budgetPaise: 50_00_000_00, budgetIncludesInteriors: false, constructionType: 'rcc_frame',
        rooms: { bedrooms: 3, bathrooms: 2, kitchens: 1, attachedBathrooms: 1, livingDining: 'combined', parkingSlots: 0, extras: [], minSizes: {}, floorPlacements: [] } },
      rules, site: { northDeg: 0, roadSides: ['front'] }, preferences: { priorities: ['budget', 'space', 'light', 'vastu'], vastu: false }, seed: 3,
      settings: { populationSize: 24, generations: 24, islands: 2 },
    });
    const e = estimate(run.candidates[0].layout, inputs, C, opts);
    // Illustrative band for an Indian RCC house, finishes included: Rs 1,500 to 3,500 a sq ft.
    expect(e.perSqft.likely).toBeGreaterThan(1500_00);
    expect(e.perSqft.likely).toBeLessThan(3500_00);
  });
});

describe('catalog and suggestions', () => {
  it('accepts the placeholder catalog and names what a broken one lacks', () => {
    expect(catalogProblems(C)).toEqual([]);
    expect(C.items.filter(i => MATERIALS.some(m => m.id === i.id)).length).toBe(MATERIALS.length);
    const broken: PriceCatalog = { ...C, items: C.items.filter(i => i.id !== 'steel' && i.id !== 'marble').concat({ ...C.items[0], price: { low: 9, likely: 5, high: 7 } }),
      factors: { ...C.factors, labourShare: { ...C.factors.labourShare, foundation: 0.5 } } };
    expect(catalogProblems(broken)).toEqual(expect.arrayContaining(['missing item steel', 'missing finish marble', 'item ids must be unique', 'cement: prices must be low ≤ likely ≤ high', expect.stringMatching(/labour shares add up to 1.4/)]));
  });

  it('suggests three tiers per surface with reasons, and advice from the site (FR-EST-19, 20, 22)', () => {
    const s = suggestMaterials(C, { groundwaterDepthM: 1.5, soilType: 'expansive', seismicZone: 'IV' });
    const floors = s.finishes.find(f => f.surface === 'floor' && f.scope === 'all')!;
    expect(floors.options.map(o => o.tier)).toEqual(['economy', 'standard', 'premium']);
    expect(floors.options.every(o => o.reasons.length > 0)).toBe(true);
    expect(s.finishes.find(f => f.scope === 'wet')!.options.find(o => o.recommended)!.item).toBe('ceramic-tile');
    expect(s.finishes.find(f => f.surface === 'roof')!.options.find(o => o.recommended)!.item).toBe('white-roof-tile');
    expect(s.site.map(a => a.item)).toEqual(['waterproofing', 'steel-fe500d']);
    expect(s.site[0].reason).toMatch(/1.5 m .* Expansive soil/);
    expect(suggestMaterials(C, {}).site).toEqual([]);
    expect(s.advisory).toMatch(/advisory/);
  });
});
