import { describe, it, expect } from 'vitest';
import { validate, vastu, zoneOfBearing, roomZone, type Layout } from '../src';
import { good, rules } from './fixtures';

const codes = (l: Layout, opts = {}) => validate(l, rules, opts).violations.map(v => v.code);

/** good() plus an attached bathroom behind bed1 and a stair floor above. */
function twoFloors(): Layout {
  const l = good();
  const f0 = l.floors[0];
  f0.openings[3] = { id: 'w1', kind: 'window', room: 'bed1', side: 'right', offset: 3, width: 4 }; // the bathroom now covers bed1's rear wall
  f0.rooms.push({ id: 'bath', type: 'bathroom', x: 17, y: 17, w: 10, d: 6, attachedTo: 'bed1' }, { id: 'st0', type: 'stair', x: 3, y: 17, w: 8, d: 10 });
  f0.openings.push(
    { id: 'db', kind: 'door', room: 'bath', side: 'front', offset: 2, width: 2.5 },
    { id: 'ds0', kind: 'door', room: 'st0', side: 'front', offset: 2, width: 3 },
  );
  l.floors.push({ level: 1, rooms: [
    { id: 'st1', type: 'stair', x: 3, y: 17, w: 8, d: 10 },
    { id: 'up', type: 'study', x: 3, y: 5, w: 14, d: 12 },
  ], openings: [
    { id: 'ds1', kind: 'door', room: 'st1', side: 'front', offset: 2, width: 3 },
    { id: 'wu', kind: 'window', room: 'up', side: 'front', offset: 2, width: 4 },
  ] });
  return l;
}

describe('validate: generation rules (FR-GEN-11..17)', () => {
  it('accepts the two-floor fixture', () => {
    expect(validate(twoFloors(), rules, { roadSides: ['front'], loadBearing: false, floorPlacements: [{ room: 'study', floor: 1 }] }).valid).toBe(true);
  });
  it('requires stairs to line up across floors (FR-GEN-12)', () => {
    const l = twoFloors(); l.floors[1].rooms[0].x = 4;
    expect(codes(l)).toContain('STAIR_ALIGNMENT');
  });
  it('requires an attached bathroom to share a wall and a door with its bedroom (FR-GEN-15)', () => {
    const noDoor = twoFloors(); noDoor.floors[0].openings = noDoor.floors[0].openings.filter(o => o.id !== 'db');
    expect(codes(noDoor)).toContain('ATTACHED_BATHROOM');
    const wrong = twoFloors(); wrong.floors[0].rooms[2].attachedTo = 'living';
    expect(codes(wrong)).toContain('ATTACHED_BATHROOM');
  });
  it('requires the entrance and parking to open onto a road side (FR-GEN-11, 17)', () => {
    expect(codes(good(), { roadSides: ['rear'] })).toContain('ENTRANCE_NOT_ON_ROAD');
    expect(codes(good(), { roadSides: ['front'] })).not.toContain('ENTRANCE_NOT_ON_ROAD');
    const l = twoFloors(); l.floors[1].rooms[1].type = 'parking';
    expect(codes(l, { roadSides: ['front'] })).toContain('PARKING_FLOOR');
    const g = good(); g.floors[0].rooms[1].type = 'parking';
    expect(codes(g, { roadSides: ['front'] })).toContain('PARKING_ACCESS');
  });
  it('checks required floor placements (FR-GEN-16)', () => {
    expect(codes(twoFloors(), { floorPlacements: [{ room: 'study', floor: 0 }] })).toContain('PLACEMENT');
  });
  it('requires upper walls over lower walls for load-bearing construction (FR-GEN-13)', () => {
    const l = twoFloors();
    expect(codes(l, { loadBearing: true })).toEqual([]);
    l.floors[1].rooms[1] = { id: 'up', type: 'study', x: 3, y: 5, w: 7, d: 12 }; // a new wall at x = 10 has nothing below
    l.floors[1].rooms.push({ id: 'up2', type: 'store', x: 10, y: 5, w: 7, d: 12 });
    expect(codes(l, { loadBearing: true })).toContain('WALL_NOT_SUPPORTED');
  });
  it('warns, without failing, about bathrooms and bedrooms used as passages', () => {
    const l = good();
    l.floors[0].rooms.push({ id: 'k', type: 'store', x: 17, y: 17, w: 10, d: 8 });
    l.floors[0].openings.push({ id: 'dk', kind: 'door', room: 'bed1', side: 'rear', offset: 7.5, width: 2.5 }); // living -> bed1 -> store
    expect(validate(l, rules).violations).toContainEqual(expect.objectContaining({ code: 'PASS_THROUGH', severity: 'soft', refs: ['bed1'] }));
    const g = good(); // a second door to the outside is not a passage between rooms
    g.floors[0].openings.push({ id: 'dz', kind: 'door', room: 'bed1', side: 'right', offset: 2, width: 3 });
    expect(codes(g)).not.toContain('PASS_THROUGH');
  });
});

describe('vastu (FR-SITE-17..19)', () => {
  it('maps bearings and rooms to zones', () => {
    expect(['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'].map((_, i) => zoneOfBearing(i * 45))).toEqual(['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']);
    expect(zoneOfBearing(-10)).toBe('N');
    const f = good().floors[0];
    expect(roomZone(f, f.rooms[0], 0)).toBe('W'); // living is the left half: west when north is +y
    expect(roomZone(f, f.rooms[0], 90)).toBe('S'); // turn north to the plot's right: left becomes south
  });
  it('checks each rule, explains it and suggests a fix for failures', () => {
    const r = vastu(good());
    // Entrance in the front wall faces south (northDeg 0): fails; living in the west: fails; bed1 in the east: fails.
    expect(r.checks.map(c => [c.ruleId, c.pass])).toEqual([['entrance-north-east', false], ['bedroom-south-west', false], ['living-north-east', false]]);
    expect(r.checks[0]).toMatchObject({ zone: 'S', suggestion: expect.stringMatching(/north- or east-facing/) });
    expect(r.score).toBe(0);
    const turned = vastu({ ...good(), plot: { ...good().plot, northDeg: 180 } }); // the road side now faces north
    expect(turned.checks.find(c => c.ruleId === 'entrance-north-east')!.pass).toBe(true);
    expect(turned.score).toBe(1); // entrance north, living east, bedroom west
  });
});
