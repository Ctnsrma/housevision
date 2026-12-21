import {
  OPPOSITE, SIDES, sideLength, sideLine, sideSegments, type Command, type Floor, type Layout, type Opening, type Room, type Side,
} from '@housevision/design-engine';

/** Pointer gestures -> engine commands. Pure; validity is the engine's decision (ADR-012, ADR-021). */

const EPS = 1e-6;
/** A room narrower than this cannot be drawn or grabbed. Real minimum sizes are design rules, which validate() checks. */
export const MIN_SIDE = 2;
/** How close (ft) an edge must come to another before it snaps. */
export const SNAP_DISTANCE = 0.75;
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

export interface SnapSettings { /** Grid step in ft, or null when grid snap is off. */ grid: number | null; walls: boolean }

const toGrid = (v: number, grid: number | null) => (grid ? Math.round(v / grid) * grid : v);

/**
 * Snap a moving range [v, v + size]: its ends to other ends and its middle to other middles (FR-EDT-24); otherwise
 * its start to the grid (FR-EDT-23). Returns the new start and the coordinate it lined up with, for a guide line.
 */
function snapRange(v: number, size: number, others: { from: number; to: number }[], s: SnapSettings): { v: number; guide?: number } {
  let best: { v: number; guide: number; gap: number } | undefined;
  const consider = (own: number, target: number) => {
    const gap = Math.abs(target - (v + own));
    if (gap <= SNAP_DISTANCE && (!best || gap < best.gap - EPS)) best = { v: target - own, guide: target, gap };
  };
  if (s.walls) for (const o of others) {
    for (const t of [o.from, o.to]) { consider(0, t); consider(size, t); }
    consider(size / 2, (o.from + o.to) / 2);
  }
  return best ? { v: r3(best.v), guide: best.guide } : { v: r3(toGrid(v, s.grid)) };
}

export function snapMove(floor: Floor, room: Room, x: number, y: number, s: SnapSettings) {
  const others = floor.rooms.filter(r => r.id !== room.id);
  const h = snapRange(x, room.w, others.map(o => ({ from: o.x, to: o.x + o.w })), s);
  const v = snapRange(y, room.d, others.map(o => ({ from: o.y, to: o.y + o.d })), s);
  return { x: h.v, y: v.v, guideX: h.guide, guideY: v.guide };
}

/** Snap a dragged wall to the walls of rooms that do not move with it. */
export function snapWall(floor: Floor, moving: ReadonlySet<string>, side: Side, at: number, s: SnapSettings) {
  const across = side === 'left' || side === 'right';
  const others = floor.rooms.filter(r => !moving.has(r.id)).map(r => (across ? { from: r.x, to: r.x + r.w } : { from: r.y, to: r.y + r.d }));
  return snapRange(at, 0, others, s);
}

/** The rooms whose walls make up one straight shared wall: moving it as a whole leaves no gap and no overlap. */
export function sharedWall(floor: Floor, room: Room, side: Side): { room: Room; side: Side }[] {
  const found = [{ room, side }];
  for (let i = 0; i < found.length; i++) {
    const L = sideLine(found[i].room, found[i].side), opp = OPPOSITE[found[i].side];
    for (const o of floor.rooms) {
      if (found.some(f => f.room.id === o.id)) continue;
      const M = sideLine(o, opp);
      if (Math.abs(M.at - L.at) < EPS && Math.min(L.to, M.to) - Math.max(L.from, M.from) > EPS) found.push({ room: o, side: opp });
    }
  }
  return found;
}

/** One room with a wall moved to `at`, and its doors and windows kept where they stand (or as near as they fit). */
function resizeOne(floor: Floor, room: Room, side: Side, at: number): Command[] {
  const next = { x: room.x, y: room.y, w: room.w, d: room.d };
  if (side === 'left') { next.w = r3(room.x + room.w - at); next.x = r3(at); }
  if (side === 'right') next.w = r3(at - room.x);
  if (side === 'front') { next.d = r3(room.y + room.d - at); next.y = r3(at); }
  if (side === 'rear') next.d = r3(at - room.y);
  return resizeTo(floor, room, next);
}

/** Resize to an exact rectangle (typed sizes use this too), carrying the openings of the walls that changed. */
export function resizeTo(floor: Floor, room: Room, next: { x: number; y: number; w: number; d: number }): Command[] {
  const out: Command[] = [{ type: 'resizeRoom', roomId: room.id, ...next }];
  const after = { ...room, ...next };
  for (const o of floor.openings.filter(p => p.room === room.id)) {
    const was = sideLine(room, o.side).from + o.offset;
    const offset = r3(clamp(was - sideLine(after, o.side).from, 0, Math.max(0, sideLength(after, o.side) - o.width)));
    if (Math.abs(offset - o.offset) > EPS) out.push({ type: 'updateOpening', openingId: o.id, offset });
  }
  return out;
}

export const asOne = (commands: Command[], label: string): Command => (commands.length === 1 ? commands[0] : { type: 'batch', label, commands });

/** Drag a wall to `at` (FR-EDT-14), alone or with every room that shares it. Null when nothing changes. */
export function moveWall(floor: Floor, room: Room, side: Side, at: number, together: boolean): Command | null {
  const members = together ? sharedWall(floor, room, side) : [{ room, side }];
  // Every affected room keeps at least MIN_SIDE.
  let lo = -Infinity, hi = Infinity;
  for (const m of members) {
    const far = sideLine(m.room, OPPOSITE[m.side]).at;
    if (m.side === 'right' || m.side === 'rear') lo = Math.max(lo, far + MIN_SIDE); else hi = Math.min(hi, far - MIN_SIDE);
  }
  const to = clamp(at, lo, Math.max(lo, hi));
  if (Math.abs(to - sideLine(room, side).at) < EPS) return null;
  return asOne(members.flatMap(m => resizeOne(floor, m.room, m.side, to)), 'Move wall');
}

/** Slide a door or window along its wall. */
export function slideOpening(room: Room, o: Opening, offset: number, s: SnapSettings): Command | null {
  const max = Math.max(0, sideLength(room, o.side) - o.width);
  const middle = max / 2;
  const next = r3(clamp(s.walls && Math.abs(offset - middle) <= SNAP_DISTANCE / 2 ? middle : toGrid(offset, s.grid), 0, max));
  return Math.abs(next - o.offset) < EPS ? null : { type: 'updateOpening', openingId: o.id, offset: next };
}

const newId = (prefix: string) => `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
const OPENING_WIDTH = { door: 3, window: 4 } as const;
const MIN_OPENING = 2;

/** A new door or window in the middle of the longest free stretch of a wall; windows only go on outside walls. */
export function newOpening(floor: Floor, room: Room, kind: Opening['kind'], side: Side): Opening | null {
  const L = sideLine(room, side);
  // Doors and windows already on this wall line, whichever room they belong to.
  const taken = floor.openings.flatMap(o => {
    const r = floor.rooms.find(q => q.id === o.room);
    if (!r) return [];
    const M = sideLine(r, o.side);
    return M.along === L.along && Math.abs(M.at - L.at) < EPS ? [{ from: M.from + o.offset - L.from, to: M.from + o.offset + o.width - L.from }] : [];
  }).sort((a, b) => a.from - b.from);
  let best = { from: 0, to: 0 };
  for (const seg of sideSegments(floor, room, side)) {
    if (kind === 'window' && seg.neighbor !== null) continue;
    let cur = seg.from;
    for (const t of [...taken.filter(q => q.to > seg.from && q.from < seg.to), { from: seg.to, to: seg.to }]) {
      if (t.from - cur > best.to - best.from) best = { from: cur, to: t.from };
      cur = Math.max(cur, t.to);
    }
  }
  const free = best.to - best.from;
  if (free < MIN_OPENING) return null;
  const width = Math.min(OPENING_WIDTH[kind], free);
  return { id: newId(kind), kind, room: room.id, side, offset: r3(best.from + (free - width) / 2), width: r3(width) };
}

/** The wall to suggest: for a window the first side with free outside wall; for a door the first with any. */
export const sidesFor = (floor: Floor, room: Room, kind: Opening['kind']) => SIDES.filter(s => newOpening(floor, room, kind, s) !== null);

/** A new 10 x 10 ft room at the first free spot on the plot, or in its middle when there is none. */
export function newRoom(layout: Layout, floor: Floor, type: string): Room {
  const w = Math.min(10, layout.plot.width), d = Math.min(10, layout.plot.depth);
  const free = (x: number, y: number) => floor.rooms.every(r => x + w <= r.x + EPS || r.x + r.w <= x + EPS || y + d <= r.y + EPS || r.y + r.d <= y + EPS);
  for (let y = 0; y + d <= layout.plot.depth; y++) for (let x = 0; x + w <= layout.plot.width; x++) if (free(x, y)) return { id: newId(type), type, x, y, w, d };
  return { id: newId(type), type, x: Math.floor((layout.plot.width - w) / 2), y: Math.floor((layout.plot.depth - d) / 2), w, d };
}

/** 10.5 -> 10′ 6″, to the nearest inch. */
export function feetInches(ft: number): string {
  const inches = Math.round(Math.abs(ft) * 12), sign = ft < 0 && inches ? '−' : '';
  return inches % 12 ? `${sign}${Math.floor(inches / 12)}′ ${inches % 12}″` : `${sign}${inches / 12}′`;
}

/** "10.5", "10' 6", 10'6", 10′ 6″ or "10 ft" -> feet; null when it is not a length. */
export function parseFeet(text: string): number | null {
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*(?:(?:ft|['′])\s*(?:(\d+(?:\.\d+)?)\s*(?:in|["″]|'')?)?)?\s*$/i.exec(text);
  if (!m) return null;
  const ft = Number(m[1]), inches = Number(m[2] ?? 0);
  return inches >= 12 ? null : r3(ft + (m[1].startsWith('-') ? -1 : 1) * (inches / 12));
}
