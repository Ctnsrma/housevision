import { describe, it, expect } from 'vitest';
import { validate } from '../src';
import type { Layout, RuleSet } from '../src';

const rules: RuleSet = { setbacks: { front: 5, rear: 3, left: 3, right: 3 }, maxFar: 1.5, minRoomArea: { bedroom: 90 } };
const good = (): Layout => ({
  plot: { width: 30, depth: 40, northDeg: 0 }, entranceRoomId: 'living',
  floors: [{ level: 0,
    rooms: [{ id: 'living', type: 'living', x: 3, y: 5, w: 14, d: 12 }, { id: 'bed1', type: 'bedroom', x: 17, y: 5, w: 10, d: 12 }],
    openings: [{ id: 'd1', fromRoom: 'living', toRoom: 'bed1', kind: 'door' }, { id: 'd0', fromRoom: 'living', toRoom: 'outside', kind: 'door' }] }] });

describe('validate', () => {
  it('accepts a valid layout', () => { expect(validate(good(), rules)).toEqual({ valid: true, violations: [] }); });
  it('flags setback violation', () => {
    const l = good(); l.floors[0].rooms[0].x = 1;
    expect(validate(l, rules).violations.map(v => v.code)).toContain('SETBACK');
  });
  it('flags FAR violation', () => {
    const r = { ...rules, maxFar: 0.2 };
    expect(validate(good(), r).violations.map(v => v.code)).toContain('FAR');
  });
  it('flags overlap', () => {
    const l = good(); l.floors[0].rooms[1].x = 10;
    expect(validate(l, rules).violations.map(v => v.code)).toContain('OVERLAP');
  });
  it('flags unreachable room (BFS over doors)', () => {
    const l = good(); l.floors[0].openings = [{ id: 'd0', fromRoom: 'living', toRoom: 'outside', kind: 'door' }];
    const v = validate(l, rules);
    expect(v.valid).toBe(false);
    expect(v.violations).toContainEqual(expect.objectContaining({ code: 'UNREACHABLE', refs: ['bed1'] }));
  });
  it('windows do not provide reachability', () => {
    const l = good(); l.floors[0].openings[0].kind = 'window';
    expect(validate(l, rules).violations.map(v => v.code)).toContain('UNREACHABLE');
  });
  it('flags minimum area', () => {
    const l = good(); l.floors[0].rooms[1].w = 5;
    expect(validate(l, rules).violations.map(v => v.code)).toContain('MIN_AREA');
  });
  it('flags unsupported upper floor room', () => {
    const l = good();
    l.floors.push({ level: 1, rooms: [{ id: 'up', type: 'stair', x: 20, y: 25, w: 5, d: 5 }], openings: [] });
    expect(validate(l, rules).violations.map(v => v.code)).toContain('STACKING');
  });
  it('is deterministic', () => { expect(validate(good(), rules)).toEqual(validate(good(), rules)); });
});
