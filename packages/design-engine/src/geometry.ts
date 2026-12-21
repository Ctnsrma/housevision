import type { Floor, Layout, Opening, Room, Side } from './types';

export const EPS = 1e-6;
export const SIDES: readonly Side[] = ['front', 'rear', 'left', 'right'];
export const OPPOSITE: Record<Side, Side> = { front: 'rear', rear: 'front', left: 'right', right: 'left' };

export const area = (r: Room) => r.w * r.d;

/** The wall as a line: along x (front/rear) or along y (left/right), at a fixed coordinate, from..to. */
export function sideLine(r: Room, s: Side) {
  return s === 'front' || s === 'rear'
    ? { along: 'x' as const, at: s === 'front' ? r.y : r.y + r.d, from: r.x, to: r.x + r.w }
    : { along: 'y' as const, at: s === 'left' ? r.x : r.x + r.w, from: r.y, to: r.y + r.d };
}
export const sideLength = (r: Room, s: Side) => (s === 'front' || s === 'rear' ? r.w : r.d);

/** A piece of a room wall, as offsets from the wall start; neighbor = the room on the other side, or null (exterior). */
export interface Segment { from: number; to: number; neighbor: string | null }

/** Split a room wall into pieces shared with rooms on the same floor and exterior pieces. */
export function sideSegments(floor: Floor, room: Room, side: Side): Segment[] {
  const L = sideLine(room, side), opp = OPPOSITE[side];
  const shared: Segment[] = [];
  for (const o of floor.rooms) {
    if (o.id === room.id) continue;
    const M = sideLine(o, opp);
    if (Math.abs(M.at - L.at) > EPS) continue;
    const a = Math.max(L.from, M.from), b = Math.min(L.to, M.to);
    if (b - a > EPS) shared.push({ from: a - L.from, to: b - L.from, neighbor: o.id });
  }
  shared.sort((p, q) => p.from - q.from || (p.neighbor! < q.neighbor! ? -1 : 1));
  const out: Segment[] = [];
  let cur = 0;
  const len = L.to - L.from;
  for (const s of shared) {
    if (s.from - cur > EPS) out.push({ from: cur, to: s.from, neighbor: null });
    out.push(s);
    cur = Math.max(cur, s.to);
  }
  if (len - cur > EPS) out.push({ from: cur, to: len, neighbor: null });
  return out;
}

/** Length of wall two rooms share on one floor (0 if they do not touch). */
export function sharedWallLength(floor: Floor, a: Room, b: Room): number {
  let total = 0;
  for (const s of SIDES) for (const seg of sideSegments(floor, a, s)) if (seg.neighbor === b.id) total += seg.to - seg.from;
  return total;
}

/**
 * What an opening leads to: a room id, 'outside', or null when it is not on one wall piece
 * (it straddles a junction or runs past the wall end).
 */
export function openingTarget(floor: Floor, o: Opening): string | 'outside' | null {
  const room = floor.rooms.find(r => r.id === o.room);
  if (!room || o.offset < -EPS || o.width <= 0 || o.offset + o.width > sideLength(room, o.side) + EPS) return null;
  const seg = sideSegments(floor, room, o.side).find(s => o.offset >= s.from - EPS && o.offset + o.width <= s.to + EPS);
  return seg ? (seg.neighbor ?? 'outside') : null;
}

export interface Wall { id: string; x1: number; y1: number; x2: number; y2: number; kind: 'exterior' | 'interior'; rooms: string[] }

/** Wall segments of a floor, each listed once: exterior pieces per room, interior pieces per pair of rooms. */
export function walls(floor: Floor): Wall[] {
  const out: Wall[] = [];
  for (const r of floor.rooms) for (const s of SIDES) {
    const L = sideLine(r, s);
    sideSegments(floor, r, s).forEach((seg, i) => {
      if (seg.neighbor !== null && seg.neighbor < r.id) return; // the other room lists it
      const [p, q] = [L.from + seg.from, L.from + seg.to];
      const [x1, y1, x2, y2] = L.along === 'x' ? [p, L.at, q, L.at] : [L.at, p, L.at, q];
      out.push({ id: `${r.id}:${s}:${i}`, x1, y1, x2, y2, kind: seg.neighbor ? 'interior' : 'exterior', rooms: seg.neighbor ? [r.id, seg.neighbor] : [r.id] });
    });
  }
  return out;
}

/** Compass bearing (degrees clockwise from true north) that a wall faces outwards. */
export function facingBearing(side: Side, northDeg: number): number {
  const base = { rear: 0, right: 90, front: 180, left: 270 }[side];
  return (((base - northDeg) % 360) + 360) % 360;
}

/** Door graph of one floor: room id -> rooms reachable through one door. */
export function doorGraph(floor: Floor): Map<string, string[]> {
  const adj = new Map<string, string[]>(floor.rooms.map(r => [r.id, []]));
  for (const o of floor.openings) {
    if (o.kind !== 'door') continue;
    const t = openingTarget(floor, o);
    if (t && t !== 'outside' && adj.has(o.room) && adj.has(t)) { adj.get(o.room)!.push(t); adj.get(t)!.push(o.room); }
  }
  return adj;
}

/** BFS depth (doors crossed) from the floor's start room: the entrance on the ground floor, a stair above. */
export function doorDepths(layout: Layout, floor: Floor): Map<string, number> {
  const start = floor.level === 0 ? layout.entranceRoomId : floor.rooms.find(r => r.type === 'stair')?.id;
  const depth = new Map<string, number>();
  if (!start || !floor.rooms.some(r => r.id === start)) return depth;
  const adj = doorGraph(floor);
  depth.set(start, 0);
  const q = [start];
  while (q.length) {
    const n = q.shift()!;
    for (const m of adj.get(n) ?? []) if (!depth.has(m)) { depth.set(m, depth.get(n)! + 1); q.push(m); }
  }
  return depth;
}
