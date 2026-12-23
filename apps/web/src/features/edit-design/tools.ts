import { apply, changedLayers, footprint, type Command, type EditLayer, type Floor, type Item, type Layout, type Note, type Rotation } from '@housevision/design-engine';
import { openingLine } from '../../entities/design';
import { SNAP_DISTANCE, type SnapSettings } from './geometry';

/** Editor tools beyond moving rooms (FR-EDT-11, 25, 26, 28, 31, 36). Pure, so they are tested without a browser. */

export interface Point { x: number; y: number }
const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** Ortho mode (FR-EDT-25): keep only the larger of the two components of a move. */
export const ortho = (dx: number, dy: number): Point => (Math.abs(dx) >= Math.abs(dy) ? { x: dx, y: 0 } : { x: 0, y: dy });

/** Points worth snapping to on a floor: room corners and wall midpoints (FR-EDT-24). */
export function keyPoints(floor: Floor): Point[] {
  return floor.rooms.flatMap(r => [
    { x: r.x, y: r.y }, { x: r.x + r.w, y: r.y }, { x: r.x, y: r.y + r.d }, { x: r.x + r.w, y: r.y + r.d },
    { x: r.x + r.w / 2, y: r.y }, { x: r.x + r.w / 2, y: r.y + r.d }, { x: r.x, y: r.y + r.d / 2 }, { x: r.x + r.w, y: r.y + r.d / 2 },
  ]);
}

/** Snap a free point: to the nearest corner or wall midpoint when walls snap is on and one is close, else to the grid. */
export function snapPoint(floor: Floor, p: Point, s: SnapSettings): Point & { snapped: boolean } {
  if (s.walls) {
    let best: { p: Point; d: number } | undefined;
    for (const k of keyPoints(floor)) {
      const d = Math.hypot(k.x - p.x, k.y - p.y);
      if (d <= SNAP_DISTANCE && (!best || d < best.d)) best = { p: k, d };
    }
    if (best) return { x: r3(best.p.x), y: r3(best.p.y), snapped: true };
  }
  const g = s.grid;
  return g ? { x: r3(Math.round(p.x / g) * g), y: r3(Math.round(p.y / g) * g), snapped: false } : { x: r3(p.x), y: r3(p.y), snapped: false };
}

/** The distance between two points (FR-EDT-26), with its parts along the plot width and depth. */
export function measure(a: Point, b: Point) {
  return { distance: Math.hypot(b.x - a.x, b.y - a.y), dx: Math.abs(b.x - a.x), dy: Math.abs(b.y - a.y) };
}

export interface Box { x0: number; y0: number; x1: number; y1: number }
export const boxOf = (a: Point, b: Point): Box => ({ x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y), x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y) });

/**
 * What a selection box picks (FR-EDT-11): rooms, doors and windows lying wholly inside, and items and notes whose
 * centre is inside. Only from the layers given, so hidden layers are never picked.
 */
export function inBox(floor: Floor, b: Box, layers: ReadonlySet<'rooms' | 'openings' | 'items' | 'notes'>): string[] {
  const inside = (x: number, y: number) => x >= b.x0 - 1e-6 && x <= b.x1 + 1e-6 && y >= b.y0 - 1e-6 && y <= b.y1 + 1e-6;
  const out: string[] = [];
  const rooms = new Map(floor.rooms.map(r => [r.id, r]));
  if (layers.has('rooms')) for (const r of floor.rooms) if (inside(r.x, r.y) && inside(r.x + r.w, r.y + r.d)) out.push(r.id);
  if (layers.has('openings')) for (const o of floor.openings) {
    const r = rooms.get(o.room);
    if (!r) continue;
    const [x1, y1, x2, y2] = openingLine(o, r);
    if (inside(x1, y1) && inside(x2, y2)) out.push(o.id);
  }
  if (layers.has('items')) for (const i of floor.items ?? []) if (inside(i.x, i.y)) out.push(i.id);
  if (layers.has('notes')) for (const n of floor.notes ?? []) if (inside(n.x, n.y)) out.push(n.id);
  return out;
}

/**
 * Move a set of elements by one offset, as one command (one undo step). Doors and windows travel with their rooms;
 * one picked on its own is left where it is, since it can only slide along its wall.
 */
export function moveGroup(floor: Floor, ids: ReadonlySet<string>, dx: number, dy: number): Command | null {
  if (!dx && !dy) return null;
  const cs: Command[] = [
    ...floor.rooms.filter(r => ids.has(r.id)).map((r): Command => ({ type: 'moveRoom', roomId: r.id, x: r3(r.x + dx), y: r3(r.y + dy) })),
    ...(floor.items ?? []).filter(i => ids.has(i.id)).map((i): Command => ({ type: 'updateItem', itemId: i.id, x: r3(i.x + dx), y: r3(i.y + dy) })),
    ...(floor.notes ?? []).filter(n => ids.has(n.id)).map((n): Command => ({ type: 'updateNote', noteId: n.id, x: r3(n.x + dx), y: r3(n.y + dy) })),
  ];
  return cs.length === 0 ? null : cs.length === 1 ? cs[0] : { type: 'batch', label: `Move ${cs.length} items`, commands: cs };
}

/** Remove a set of elements as one command. A door or window of a room being removed goes with the room. */
export function removeGroup(floor: Floor, ids: ReadonlySet<string>): Command | null {
  const rooms = floor.rooms.filter(r => ids.has(r.id));
  const goingRooms = new Set(rooms.map(r => r.id));
  const cs: Command[] = [
    ...floor.openings.filter(o => ids.has(o.id) && !goingRooms.has(o.room)).map((o): Command => ({ type: 'removeOpening', openingId: o.id })),
    ...(floor.items ?? []).filter(i => ids.has(i.id)).map((i): Command => ({ type: 'removeItem', itemId: i.id })),
    ...(floor.notes ?? []).filter(n => ids.has(n.id)).map((n): Command => ({ type: 'removeNote', noteId: n.id })),
    ...rooms.map((r): Command => ({ type: 'removeRoom', roomId: r.id })),
  ];
  return cs.length === 0 ? null : cs.length === 1 ? cs[0] : { type: 'batch', label: `Remove ${cs.length} items`, commands: cs };
}

/**
 * Layers a command would change that the user may not edit; empty when it is allowed. The service makes the same
 * check on the same diff, so the editor never offers what would be refused.
 */
export function forbiddenLayers(layout: Layout, cmd: Command, rights: Readonly<Record<EditLayer, boolean>>): EditLayer[] {
  try { return [...changedLayers(layout, apply(layout, cmd).layout)].filter(l => !rights[l]); }
  catch { return []; } // the engine refuses it anyway, with its own message
}

const newId = (prefix: string) => `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
export const newItem = (kind: string, at: Point, rotation: Rotation = 0): Item => ({ id: newId('item'), kind, x: r3(at.x), y: r3(at.y), rotation });
export const newNote = (at: Point, text: string): Note => ({ id: newId('note'), x: r3(at.x), y: r3(at.y), text: text.trim() });
export const nextRotation = (r: Rotation): Rotation => ((r + 90) % 360) as Rotation;

/** Where a new item goes: the middle of the selected room, else the middle of the floor's rooms, else of the plot. */
export function placeFor(layout: Layout, floor: Floor, roomId: string | null): Point {
  const r = floor.rooms.find(x => x.id === roomId);
  if (r) return { x: r3(r.x + r.w / 2), y: r3(r.y + r.d / 2) };
  if (floor.rooms.length) {
    const x0 = Math.min(...floor.rooms.map(q => q.x)), x1 = Math.max(...floor.rooms.map(q => q.x + q.w));
    const y0 = Math.min(...floor.rooms.map(q => q.y)), y1 = Math.max(...floor.rooms.map(q => q.y + q.d));
    return { x: r3((x0 + x1) / 2), y: r3((y0 + y1) / 2) };
  }
  return { x: layout.plot.width / 2, y: layout.plot.depth / 2 };
}

/** An item's footprint rectangle on the plan (x, y = its front-left corner). */
export function itemRect(i: Item) {
  const f = footprint(i.kind, i.rotation);
  return { x: i.x - f.w / 2, y: i.y - f.d / 2, w: f.w, d: f.d };
}
