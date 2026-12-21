import { describe, it, expect } from 'vitest';
import type { Layout } from '@housevision/design-engine';
import { buildModel, sectionPlane, planCut, uncovered, DIMENSIONS, visibleBoxes } from '../src/entities/design/model3d';

// Two rooms side by side (shared wall at x = 17), a stair, and a smaller upper floor.
const layout = (): Layout => ({
  schemaVersion: 1, plot: { width: 30, depth: 40, northDeg: 0 }, entranceRoomId: 'living',
  floors: [
    { level: 0, rooms: [
      { id: 'living', type: 'living_dining', x: 3, y: 5, w: 14, d: 16 },
      { id: 'bed1', type: 'bedroom', x: 17, y: 5, w: 10, d: 12 },
      { id: 'st0', type: 'stair', x: 17, y: 17, w: 10, d: 4 },
    ], openings: [
      { id: 'e', kind: 'door', room: 'living', side: 'front', offset: 2, width: 3.5 },
      { id: 'w1', kind: 'window', room: 'bed1', side: 'right', offset: 3, width: 4 },
      { id: 'd1', kind: 'door', room: 'bed1', side: 'left', offset: 1, width: 3 },
    ] },
    { level: 1, rooms: [
      { id: 'up', type: 'bedroom', x: 3, y: 5, w: 14, d: 12 },
      { id: 'st1', type: 'stair', x: 17, y: 17, w: 10, d: 4 },
    ], openings: [] },
  ],
});
const H = DIMENSIONS.floorHeight;
/** Bottom edge of a box, rounded (centres and sizes are rounded to 0.001 ft). */
const bottom = (b: { center: number[]; size: number[] }) => Math.round((b.center[1] - b.size[1] / 2) * 1000) / 1000;

describe('3D model from a layout document', () => {
  const m = buildModel(layout());
  const at = (id: string) => m.boxes.filter(b => b.id.startsWith(id));

  it('maps plot axes to three.js: x stays, plot depth becomes -z, floors stack by level', () => {
    const [floor] = at('0:living:floor');
    expect(floor.center).toEqual([10, -DIMENSIONS.slab / 2, -13]);
    expect(floor.size).toEqual([14, DIMENSIONS.slab, 16]);
    expect(at('1:up:floor')[0].center[1]).toBeCloseTo(H - DIMENSIONS.slab / 2);
    expect(m.bounds).toEqual({ min: [0, -DIMENSIONS.slab, -40], max: [30, 2 * H, 0] });
  });

  it('cuts doors (lintel only) and windows (sill and lintel) out of the right walls', () => {
    // Entrance on living's front wall, x 5..8.5: pieces left, lintel over the door, right.
    const front = m.boxes.filter(b => b.kind === 'wall' && b.level === 0 && b.id.includes('living:front'));
    expect(front).toHaveLength(3);
    const lintel = front.find(b => b.center[0] === 6.75)!;
    expect(lintel.size[0]).toBe(3.5);
    expect(bottom(lintel)).toBe(DIMENSIONS.doorHead);
    // Window on bed1's right wall: below-sill piece and above-head piece at the same span.
    const right = m.boxes.filter(b => b.kind === 'wall' && b.id.includes('bed1:right'));
    const atWindow = right.filter(b => b.size[2] === 4);
    expect(atWindow.map(b => bottom(b)).sort((a, b) => a - b)).toEqual([0, DIMENSIONS.windowHead]);
    // The interior door d1 sits on the shared wall, which is listed once.
    const shared = m.boxes.filter(b => b.kind === 'wall' && b.level === 0 && Math.abs(b.center[0] - 17) < 1e-9 && b.center[2] > -21 && b.center[2] < -5);
    expect(shared.some(b => b.size[2] === 3 && bottom(b) === DIMENSIONS.doorHead)).toBe(true);
  });

  it('makes interior walls thinner than exterior ones', () => {
    const shared = m.boxes.find(b => b.kind === 'wall' && b.level === 0 && Math.abs(b.center[0] - 17) < 1e-9)!;
    const outside = m.boxes.find(b => b.kind === 'wall' && b.id.includes('living:left'))!;
    expect(shared.size[0]).toBe(DIMENSIONS.interiorWall);
    expect(outside.size[0]).toBe(DIMENSIONS.exteriorWall);
  });

  it('puts roofs only where nothing stands above, and steps only where the stair continues', () => {
    const groundRoofs = m.boxes.filter(b => b.kind === 'roof' && b.level === 0);
    // living 14x16 under 'up' 14x12 leaves a 14x4 terrace; bed1 is fully uncovered; st0 is covered by st1.
    expect(groundRoofs.map(b => b.size[0] * b.size[2]).sort((a, b) => a - b)).toEqual([56, 120]);
    expect(m.boxes.filter(b => b.kind === 'roof' && b.level === 1)).toHaveLength(2);
    expect(at('0:st0:step')).toHaveLength(16);
    expect(at('1:st1:step')).toHaveLength(0);
    expect(buildModel(layout(), { roof: false }).boxes.some(b => b.kind === 'roof')).toBe(false);
  });

  it('describes the model in text for screen readers', () => {
    expect(m.summary[0].rooms.map(r => r.label)).toEqual(['Living and dining', 'Bedroom', 'Stair']);
    expect(m.summary[1].rooms[0]).toEqual({ id: 'up', label: 'Bedroom', area: 168 });
  });

  it('hides whole floors on request: walls, slabs, steps and roof go together (FR-EDT-04)', () => {
    const noUpper = visibleBoxes(m, new Set([1]));
    expect(noUpper.length).toBeGreaterThan(0);
    expect(noUpper.every(b => b.level === 0)).toBe(true);
    expect(noUpper.filter(b => b.kind === 'roof').length).toBe(m.boxes.filter(b => b.kind === 'roof' && b.level === 0).length);
    expect(visibleBoxes(m, new Set())).toBe(m.boxes);
    expect(visibleBoxes(m, new Set([0, 1]))).toEqual([]);
  });

  it('is a pure function of the layout', () => {
    expect(buildModel(layout())).toEqual(m);
  });
});

describe('sections', () => {
  const b = buildModel(layout()).bounds;
  it('builds clipping planes that keep the expected side', () => {
    const keep = (pl: { normal: number[]; constant: number }, p: number[]) => pl.normal.reduce((s, n, i) => s + n * p[i], 0) + pl.constant >= 0;
    expect(sectionPlane({ mode: 'none', position: 0.5 }, b)).toBeNull();
    const h = sectionPlane({ mode: 'horizontal', position: planCut(0, b) }, b)!;
    expect(keep(h, [10, 3, -10])).toBe(true);   // below 4 ft on the ground floor
    expect(keep(h, [10, 5, -10])).toBe(false);
    const across = sectionPlane({ mode: 'across', position: 0.5 }, b)!;
    expect(keep(across, [10, 3, -35])).toBe(true); // rear half kept: seen from the front, the cut faces the camera
    expect(keep(across, [10, 3, -5])).toBe(false);
    const along = sectionPlane({ mode: 'along', position: 0.25 }, b)!;
    expect(keep(along, [5, 3, -5])).toBe(true);
    expect(keep(along, [20, 3, -5])).toBe(false);
  });
  it('plan cuts sit 4 ft above the chosen floor', () => {
    expect(planCut(1, b) * (b.max[1] - b.min[1]) + b.min[1]).toBeCloseTo(H + 4);
  });
});

describe('uncovered', () => {
  it('subtracts covering rectangles', () => {
    expect(uncovered({ x: 0, y: 0, w: 10, d: 10 }, [])).toEqual([{ x: 0, y: 0, w: 10, d: 10 }]);
    expect(uncovered({ x: 0, y: 0, w: 10, d: 10 }, [{ x: 0, y: 0, w: 10, d: 10 }])).toEqual([]);
    const parts = uncovered({ x: 0, y: 0, w: 10, d: 10 }, [{ x: 0, y: 0, w: 5, d: 10 }]);
    expect(parts).toEqual([{ x: 5, y: 0, w: 5, d: 10 }]);
  });
});
