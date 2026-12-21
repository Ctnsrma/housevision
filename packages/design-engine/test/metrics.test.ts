import { describe, it, expect } from 'vitest';
import { apply, metrics, walls, sideSegments, openingTarget, facingBearing, orientationFactor, type Layout } from '../src';
import { good } from './fixtures';

describe('geometry', () => {
  it('splits walls into shared and exterior pieces and lists each wall once', () => {
    const f = good().floors[0];
    expect(sideSegments(f, f.rooms[0], 'right')).toEqual([{ from: 0, to: 12, neighbor: 'bed1' }]);
    expect(sideSegments(f, f.rooms[0], 'front')).toEqual([{ from: 0, to: 14, neighbor: null }]);
    const w = walls(f);
    expect(w.filter(x => x.kind === 'interior')).toEqual([{ id: 'bed1:left:0', x1: 17, y1: 5, x2: 17, y2: 17, kind: 'interior', rooms: ['bed1', 'living'] }]);
    expect(w.filter(x => x.kind === 'exterior')).toHaveLength(6);
    expect(openingTarget(f, f.openings[2])).toBe('bed1');
    expect(openingTarget(f, f.openings[0])).toBe('outside');
  });
  it('turns plot sides into compass bearings using northDeg', () => {
    expect(facingBearing('rear', 0)).toBe(0);
    expect(facingBearing('front', 0)).toBe(180);
    expect(facingBearing('right', 90)).toBe(0);
    expect(facingBearing('left', 45)).toBe(225);
  });
});

describe('metrics (FR-GEN-18, FR-EDT-41, FR-SITE-23)', () => {
  it('scores compactness as filled area over the bounding box', () => {
    expect(metrics(good()).compactness.score).toBe(1);
    const ragged = apply(good(), { type: 'resizeRoom', roomId: 'bed1', x: 17, y: 5, w: 10, d: 6 }).layout;
    expect(metrics(ragged).compactness.score).toBeCloseTo((168 + 60) / (24 * 12), 3);
  });

  it('scores circulation from corridor share and door depth', () => {
    const m = metrics(good()).circulation;
    expect(m).toEqual({ score: 1, ratio: 0, meanDepth: 1, maxDepth: 1 });
    const l: Layout = apply(good(), { type: 'batch', commands: [
      { type: 'resizeRoom', roomId: 'bed1', x: 21, y: 5, w: 6, d: 12 },
      { type: 'addRoom', floor: 0, room: { id: 'hall', type: 'corridor', x: 17, y: 5, w: 4, d: 12 } },
      { type: 'addOpening', floor: 0, opening: { id: 'd3', kind: 'door', room: 'hall', side: 'right', offset: 2, width: 3 } },
    ] }).layout;
    const c = metrics(l).circulation;
    expect(c.ratio).toBeCloseTo(48 / 288, 3);
    expect(c.meanDepth).toBe(1.5);
    expect(c.score).toBeLessThan(1);
  });

  it('scores adjacency preferences by weight', () => {
    const l = apply(good(), { type: 'batch', commands: [
      { type: 'addRoom', floor: 0, room: { id: 'kit', type: 'kitchen', x: 3, y: 17, w: 10, d: 8 } },
      { type: 'addRoom', floor: 0, room: { id: 'bath', type: 'bathroom', x: 13, y: 17, w: 6, d: 8 } },
    ] }).layout;
    const a = metrics(l).adjacency;
    // bed1 and the bathroom share only 2 ft of wall (< 3 ft, no room for a door); kitchen and bathroom share a wall.
    expect(a.results.map(r => [r.a, r.b, r.satisfied])).toEqual([['bedroom', 'bathroom', false], ['kitchen', 'bathroom', false]]);
    expect(a.score).toBe(0);
    expect(metrics(good()).adjacency).toEqual({ score: 1, results: [] });
  });

  it('scores daylight by window area and orientation, per season', () => {
    const m = metrics(good()).daylight;
    // northDeg 0: living's front window faces south, bed1's rear window faces north.
    expect(m.rooms).toEqual([
      { roomId: 'living', floor: 0, windowArea: 16, summer: 0.571, winter: 0.952 },
      { roomId: 'bed1', floor: 0, windowArea: 16, summer: 1, winter: 0.4 },
    ]);
    const turned = metrics({ ...good(), plot: { ...good().plot, northDeg: 180 } }).daylight;
    expect(turned.rooms[0].winter).toBeLessThan(m.rooms[0].winter);
    expect(orientationFactor(180)).toEqual({ winter: 1, summer: 0.6 });
  });

  it('is deterministic', () => { expect(metrics(good())).toEqual(metrics(good())); });
});
