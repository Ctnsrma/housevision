import { describe, it, expect } from 'vitest';
import { apply, generate, openingTarget, validate, type Floor, type Layout, type Room } from '@housevision/design-engine';
import { feetInches, moveWall, newOpening, newRoom, parseFeet, resizeTo, sharedWall, slideOpening, snapMove, asOne } from '../src/features/edit-design/geometry';

// Two rooms side by side in front of a hall that spans both.
const floor = (): Floor => ({
  level: 0,
  rooms: [
    { id: 'a', type: 'living', x: 3, y: 5, w: 10, d: 12 }, { id: 'b', type: 'bedroom', x: 13, y: 5, w: 14, d: 12 },
    { id: 'hall', type: 'corridor', x: 3, y: 17, w: 24, d: 4 },
  ],
  openings: [
    { id: 'wa', kind: 'window', room: 'a', side: 'left', offset: 4, width: 4 }, { id: 'db', kind: 'door', room: 'b', side: 'rear', offset: 1, width: 3 },
    { id: 'wb', kind: 'window', room: 'b', side: 'front', offset: 9, width: 4 },
  ],
});
const layout = (f = floor()): Layout => ({ schemaVersion: 1, plot: { width: 30, depth: 40, northDeg: 0 }, entranceRoomId: 'a', floors: [f] });
const room = (l: Layout, id: string) => l.floors[0].rooms.find(r => r.id === id)!;
const F = floor(), byId = (id: string) => F.rooms.find(r => r.id === id) as Room;
const off = { grid: null, walls: false };

describe('moving a wall (FR-EDT-14)', () => {
  it('takes along every room that shares it, so nothing overlaps or comes apart', () => {
    expect(sharedWall(F, byId('a'), 'rear').map(m => m.room.id).sort()).toEqual(['a', 'b', 'hall']);
    const l = apply(layout(), moveWall(F, byId('a'), 'rear', 15, true)!).layout;
    expect([room(l, 'a').d, room(l, 'b').d, room(l, 'hall').y, room(l, 'hall').d]).toEqual([10, 10, 15, 6]);
    const alone = apply(layout(), moveWall(F, byId('a'), 'rear', 15, false)!).layout;
    expect([room(alone, 'a').d, room(alone, 'b').d]).toEqual([10, 12]);
  });
  it('keeps doors and windows where they stand, and inside the wall', () => {
    const l = apply(layout(), moveWall(F, byId('b'), 'left', 11, true)!).layout; // wall between a and b moves 2 ft left
    const o = Object.fromEntries(l.floors[0].openings.map(x => [x.id, x.offset]));
    expect(o).toEqual({ wa: 4, db: 3, wb: 11 }); // same place on the plot, measured from the new corner
    const squeezed = apply(layout(), moveWall(F, byId('b'), 'right', 20, true)!).layout;
    expect(squeezed.floors[0].openings.find(x => x.id === 'wb')!.offset).toBe(3); // 7 ft wall, 4 ft window
  });
  it('never makes a room vanish, and reports no change as null', () => {
    const l = apply(layout(), moveWall(F, byId('a'), 'right', -50, true)!).layout;
    expect(room(l, 'a').w).toBe(2);
    expect(moveWall(F, byId('a'), 'right', 13, true)).toBeNull();
  });
  it('keeps generated designs free of gaps and overlaps, whichever wall moves', () => {
    const [best] = generate({
      requirement: { plot: { width: 30, depth: 50 }, builtUpArea: 1600, floors: 2, budgetPaise: 50_00_000_00, budgetIncludesInteriors: false, constructionType: 'rcc_frame',
        rooms: { bedrooms: 3, bathrooms: 2, kitchens: 1, attachedBathrooms: 1, livingDining: 'combined', parkingSlots: 0, extras: [], minSizes: {}, floorPlacements: [] } },
      rules: { setbacks: { front: 5, rear: 3, left: 3, right: 3 }, maxFar: 1.75, minRoomArea: { bedroom: 100 }, circulationFactor: 1.2, parkingSlotArea: 135, interiorsFactor: 1.35, minCostPerSqftPaise: {} },
      site: { northDeg: 0, roadSides: ['front'] }, preferences: { priorities: ['space', 'light', 'budget', 'vastu'], vastu: false }, seed: 5, settings: { generations: 12, populationSize: 24, islands: 1 },
    }).candidates;
    const area = (l: Layout) => l.floors[0].rooms.reduce((s, r) => s + r.w * r.d, 0);
    let checked = 0;
    for (const r of best.layout.floors[0].rooms) for (const [side, at] of [['front', r.y + 1], ['rear', r.y + r.d - 1], ['left', r.x + 1], ['right', r.x + r.w - 1]] as const) {
      if (sharedWall(best.layout.floors[0], r, side).length < 2) continue; // an outside wall changes the outline on purpose
      const cmd = moveWall(best.layout.floors[0], r, side, at, true);
      if (!cmd) continue;
      const l = apply(best.layout, cmd).layout;
      expect(validate(l, { setbacks: { front: 0, rear: 0, left: 0, right: 0 }, maxFar: 9, minRoomArea: {} }).violations.filter(v => v.code === 'OVERLAP')).toEqual([]);
      const outline = sharedWall(best.layout.floors[0], r, side);
      if (outline.length > 1 && Math.abs(area(l) - area(best.layout)) < 1e-3) checked++;
    }
    expect(checked).toBeGreaterThan(4);
  });
});

describe('snapping (FR-EDT-23, 24)', () => {
  it('prefers a nearby wall to the grid, and reports the guide', () => {
    expect(snapMove(F, byId('a'), 3.4, 21.3, { grid: 1, walls: true })).toEqual({ x: 3, y: 21, guideX: 13, guideY: 21 });
    expect(snapMove(F, byId('a'), 7.6, 28.4, { grid: 1, walls: false })).toMatchObject({ x: 8, y: 28, guideX: undefined });
    expect(snapMove(F, byId('a'), 7.61, 28.4, off)).toMatchObject({ x: 7.61, y: 28.4 });
  });
  it('slides openings inside their wall and centres them', () => {
    const wa = F.openings[0];
    expect(slideOpening(byId('a'), wa, 99, off)).toEqual({ type: 'updateOpening', openingId: 'wa', offset: 8 });
    expect(slideOpening(byId('b'), F.openings[2], 5.2, { grid: 1, walls: true })).toMatchObject({ offset: 5 });
    expect(slideOpening(byId('a'), wa, 4.1, { grid: 1, walls: true })).toBeNull();
  });
});

describe('adding', () => {
  it('puts a window only on an outside wall and clear of what is there', () => {
    expect(newOpening(F, byId('a'), 'window', 'right')).toBeNull(); // shared with b
    const w = newOpening(F, byId('b'), 'window', 'front')!;
    expect(w).toMatchObject({ room: 'b', side: 'front', width: 4 });
    expect(w.offset + w.width).toBeLessThanOrEqual(9);
    const d = newOpening(F, byId('hall'), 'door', 'front')!; // the b door already sits on that line
    const f = { ...F, openings: [...F.openings, d] };
    expect(openingTarget(f, d)).not.toBeNull();
    expect(d.offset >= 14 || d.offset + d.width <= 11).toBe(true);
  });
  it('places a room on free ground', () => {
    const r = newRoom(layout(), F, 'store');
    expect(validate(apply(layout(), { type: 'addRoom', floor: 0, room: r }).layout, { setbacks: { front: 0, rear: 0, left: 0, right: 0 }, maxFar: 9, minRoomArea: {} }).violations.some(v => v.code === 'OVERLAP')).toBe(false);
  });
});

it('resizes to typed numbers in one undoable step', () => {
  const c = asOne(resizeTo(F, byId('b'), { x: 15, y: 5, w: 12, d: 12 }), 'Resize');
  const r = apply(layout(), c);
  expect(room(r.layout, 'b')).toMatchObject({ x: 15, w: 12 });
  expect(apply(r.layout, r.inverse).layout).toEqual(layout());
});

it('reads and writes feet and inches', () => {
  expect([10, 10.5, 9.999, 0.25, -1.5].map(feetInches)).toEqual(['10′', '10′ 6″', '10′', '0′ 3″', '−1′ 6″']);
  expect(['10', '10.5', "10'6\"", '10′ 6″', '10 ft', "10' 6"].map(parseFeet)).toEqual([10, 10.5, 10.5, 10.5, 10, 10.5]);
  expect(['', 'ten', "10' 14", '1e9x'].map(parseFeet)).toEqual([null, null, null, null]);
});
