import { describe, it, expect } from 'vitest';
import { validate } from '../src';
import { good, rules } from './fixtures';

const codes = (l = good(), r = rules) => validate(l, r).violations.map(v => v.code);

describe('validate', () => {
  it('accepts a valid layout', () => { expect(validate(good(), rules)).toEqual({ valid: true, violations: [] }); });
  it('flags setback violation', () => {
    const l = good(); l.floors[0].rooms[0].x = 1;
    expect(codes(l)).toContain('SETBACK');
  });
  it('flags FAR violation', () => { expect(codes(good(), { ...rules, maxFar: 0.2 })).toContain('FAR'); });
  it('flags overlap', () => {
    const l = good(); l.floors[0].rooms[1].x = 10;
    expect(codes(l)).toContain('OVERLAP');
  });
  it('flags unreachable room (BFS over doors)', () => {
    const l = good(); l.floors[0].openings = l.floors[0].openings.filter(o => o.id !== 'd1');
    const v = validate(l, rules);
    expect(v.valid).toBe(false);
    expect(v.violations).toContainEqual(expect.objectContaining({ code: 'UNREACHABLE', refs: ['bed1'] }));
  });
  it('windows do not provide reachability', () => {
    const l = good(); l.floors[0].openings[2].kind = 'window';
    expect(codes(l)).toContain('UNREACHABLE');
  });
  it('derives door connections from geometry: moving a room apart breaks the connection', () => {
    const l = good(); l.floors[0].rooms[1].x = 17.5; // a 0.5 ft gap: the door now opens to the outside
    expect(codes(l)).toContain('UNREACHABLE');
  });
  it('flags minimum area', () => {
    const l = good(); l.floors[0].rooms[1].w = 5;
    expect(codes(l)).toContain('MIN_AREA');
  });
  it('flags unsupported upper floor room and a floor without a stair', () => {
    const l = good();
    l.floors.push({ level: 1, rooms: [{ id: 'up', type: 'stair', x: 20, y: 25, w: 5, d: 5 }], openings: [] });
    expect(codes(l)).toContain('STACKING');
    l.floors[1].rooms[0].type = 'store';
    expect(codes(l)).toContain('NO_STAIR');
  });
  it('requires an exterior door into the entrance room', () => {
    const l = good(); l.floors[0].openings.shift();
    expect(codes(l)).toEqual(['NO_ENTRANCE_DOOR']);
    expect(codes({ ...good(), entranceRoomId: 'nope' })).toContain('NO_ENTRANCE');
  });
  it('requires an exterior window in habitable rooms (FR-GEN-14, FR-SITE-24)', () => {
    const l = good(); l.floors[0].openings.pop();
    expect(validate(l, rules).violations).toEqual([expect.objectContaining({ code: 'NO_EXTERIOR_WINDOW', refs: ['bed1'] })]);
  });
  it('checks opening geometry', () => {
    const past = good(); past.floors[0].openings[3].offset = 8; // 8 + 4 > 10 ft wall
    expect(codes(past)).toContain('OPENING_BOUNDS');
    const overlap = good(); overlap.floors[0].openings[1].offset = 4;
    expect(codes(overlap)).toContain('OPENING_OVERLAP');
    const straddle = good(); straddle.floors[0].rooms[1].d = 6; // the bed1 wall now covers only part of living's right wall
    straddle.floors[0].openings[2].offset = 4.5;
    expect(codes(straddle)).toContain('OPENING_STRADDLES');
    const inner = good(); inner.floors[0].openings.push({ id: 'w9', kind: 'window', room: 'living', side: 'right', offset: 8, width: 2 });
    expect(validate(inner, rules)).toMatchObject({ valid: true, violations: [{ code: 'WINDOW_INTERIOR', severity: 'soft' }] });
    const orphan = good(); orphan.floors[0].openings.push({ id: 'x', kind: 'window', room: 'ghost', side: 'front', offset: 0, width: 1 });
    expect(codes(orphan)).toContain('OPENING_ROOM');
  });
  it('is deterministic', () => { expect(validate(good(), rules)).toEqual(validate(good(), rules)); });
});
