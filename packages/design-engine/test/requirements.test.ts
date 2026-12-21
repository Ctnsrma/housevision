import { describe, it, expect } from 'vitest';
import { checkRequirement, requestedRooms, type RequirementInput, type RequirementRules } from '../src/requirements';

const rules: RequirementRules = {
  setbacks: { front: 5, rear: 3, left: 3, right: 3 }, maxFar: 1.75,
  minRoomArea: { bedroom: 100, bathroom: 30, kitchen: 50, living: 120, dining: 80, living_dining: 160, stair: 40, puja: 16 },
  circulationFactor: 1.2, parkingSlotArea: 135, interiorsFactor: 1.3,
  minCostPerSqftPaise: { rcc_frame: 1_800_00 },
};
const base: RequirementInput = {
  plot: { width: 30, depth: 50 }, builtUpArea: 1800, floors: 2, budgetPaise: 50_00_000_00,
  budgetIncludesInteriors: false, constructionType: 'rcc_frame',
  rooms: { bedrooms: 3, bathrooms: 2, kitchens: 1, attachedBathrooms: 1, livingDining: 'combined', parkingSlots: 1, extras: ['puja'], minSizes: {}, floorPlacements: [] },
};
const codes = (r: ReturnType<typeof checkRequirement>) => r.issues.map(i => i.code);

describe('checkRequirement', () => {
  it('accepts a feasible requirement and reports the figures', () => {
    const r = checkRequirement(base, rules);
    expect(r.valid).toBe(true);
    expect(r.issues).toEqual([]);
    expect(r.figures).toMatchObject({ plotArea: 1500, buildableArea: 24 * 42, builtUpPerFloor: 900, far: 1.2, maxFar: 1.75 });
  });

  it('rejects built-up per floor above the buildable area and suggests more floors (FR-REQ-21, 25)', () => {
    const r = checkRequirement({ ...base, builtUpArea: 2400, floors: 2 }, rules);
    const i = r.issues.find(x => x.code === 'PER_FLOOR_EXCEEDS_BUILDABLE')!;
    expect(r.valid).toBe(false);
    expect(i.suggestions[0]).toBe('Increase floors to 3');
  });

  it('rejects FAR above the regional maximum (FR-REQ-22)', () => {
    const r = checkRequirement({ ...base, builtUpArea: 2700, floors: 3 }, rules);
    expect(codes(r)).toContain('FAR_EXCEEDED');
    expect(r.issues.find(x => x.code === 'FAR_EXCEEDED')!.suggestions[0]).toMatch(/2625 sq ft/);
  });

  it('rejects rooms that cannot fit at minimum sizes, honouring larger user minimums (FR-REQ-23, 14)', () => {
    expect(codes(checkRequirement({ ...base, builtUpArea: 700, floors: 1 }, rules))).toContain('ROOMS_DO_NOT_FIT');
    const bigBedrooms = { ...base, rooms: { ...base.rooms, minSizes: { bedroom: 400 } } };
    expect(codes(checkRequirement(bigBedrooms, rules))).toContain('ROOMS_DO_NOT_FIT');
  });

  it('reports no buildable area when setbacks swallow the plot', () => {
    expect(codes(checkRequirement({ ...base, plot: { width: 6, depth: 50 } }, rules))).toContain('NO_BUILDABLE_AREA');
  });

  it('uses an architect setback override instead of the regional values (FR-REQ-32)', () => {
    const tight = { ...base, builtUpArea: 2200, floors: 2 };
    expect(codes(checkRequirement(tight, rules))).toContain('PER_FLOOR_EXCEEDS_BUILDABLE');
    const r = checkRequirement({ ...tight, setbackOverride: { front: 3, rear: 2, left: 0, right: 0 } }, rules);
    expect(codes(r)).not.toContain('PER_FLOOR_EXCEEDS_BUILDABLE');
    expect(r.figures.setbacksOverridden).toBe(true);
  });

  it('warns without blocking when the budget is low (FR-REQ-24)', () => {
    const r = checkRequirement({ ...base, budgetPaise: 10_00_000_00, budgetIncludesInteriors: true }, rules);
    expect(r.valid).toBe(true);
    expect(r.issues).toMatchObject([{ code: 'BUDGET_LOW', severity: 'soft' }]);
    expect(r.figures.minCostPaise).toBe(Math.round(1800 * 1_800_00 * 1.3));
  });

  it('flags placements on missing floors or of rooms not requested', () => {
    const r = checkRequirement({ ...base, rooms: { ...base.rooms, floorPlacements: [{ room: 'bedroom', floor: 2 }, { room: 'study', floor: 0 }] } }, rules);
    expect(codes(r)).toEqual(['PLACEMENT_FLOOR', 'PLACEMENT_ROOM']);
    expect(r.issues[0].fields).toEqual(['/rooms/floorPlacements/0/floor']);
  });

  it('rejects more attached bathrooms than bedrooms or bathrooms', () => {
    expect(codes(checkRequirement({ ...base, rooms: { ...base.rooms, attachedBathrooms: 3 } }, rules))).toEqual(['ATTACHED_BATHROOMS']);
  });

  it('lists requested rooms including stairs for multi-storey houses', () => {
    expect(requestedRooms({ ...base, rooms: { ...base.rooms, livingDining: 'separate', extras: ['study', 'study'] } }))
      .toEqual({ bedroom: 3, bathroom: 2, kitchen: 1, living: 1, dining: 1, study: 2, parking: 1, stair: 2 });
  });

  it('reports figures and messages in metres when asked (FR-REQ-02)', () => {
    const r = checkRequirement({ ...base, builtUpArea: 2400, floors: 2 }, rules, { unit: 'm' });
    expect(r.figures.unit).toBe('m');
    expect(r.figures.plotArea).toBeCloseTo(139.35, 1);
    expect(r.figures.setbacks.front).toBeCloseTo(1.52, 2);
    expect(r.issues[0].message).toMatch(/m²/);
    expect(r.issues[0].message).not.toMatch(/sq ft/);
  });
});
