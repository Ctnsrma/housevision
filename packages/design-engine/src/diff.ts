import type { Floor, Item, Layout, Note, Opening, Room } from './types';
import { apply, CommandError, type Command } from './commands';
import { itemType, type EditLayer } from './components';

/**
 * Differences between two layouts of the same plot, element by element. One function serves three uses:
 * comparing versions (FR-EDT-45), restoring one as an undoable edit (FR-EDT-44), and telling which permission
 * layers an edit touched (ROLES.md Matrix 2).
 */
export type ElementKind = 'room' | 'opening' | 'item' | 'note' | 'floor' | 'finish' | 'entrance';
export interface Change {
  element: ElementKind;
  /** Element id; the surface for a finish; the new entrance room for the entrance. */
  id: string;
  /** Floor the element is on (its new floor when it moved); null for whole-house values. */
  level: number | null;
  change: 'added' | 'removed' | 'changed';
  /** Fields that differ, for 'changed'. */
  fields: string[];
  layers: EditLayer[];
}

type Keyed<T> = Map<string, { level: number; value: T }>;
function collect<T extends { id: string }>(l: Layout, pick: (f: Floor) => T[] | undefined): Keyed<T> {
  const m: Keyed<T> = new Map();
  for (const f of l.floors) for (const v of pick(f) ?? []) m.set(v.id, { level: f.level, value: v });
  return m;
}
const same = (a: unknown, b: unknown) => a === b || (a === undefined && b === undefined);
function changedFields<T extends object>(a: T, b: T, keys: readonly (keyof T)[]): string[] {
  return keys.filter(k => !same(a[k], b[k])).map(String);
}

const ROOM_FIELDS = ['x', 'y', 'w', 'd', 'type', 'name', 'attachedTo', 'style', 'floorFinish'] as const satisfies readonly (keyof Room)[];
const OPENING_FIELDS = ['kind', 'room', 'side', 'offset', 'width', 'style'] as const satisfies readonly (keyof Opening)[];
const ITEM_FIELDS = ['kind', 'x', 'y', 'rotation'] as const satisfies readonly (keyof Item)[];
const NOTE_FIELDS = ['x', 'y', 'text'] as const satisfies readonly (keyof Note)[];

const itemLayers = (...kinds: string[]): EditLayer[] => [...new Set(kinds.map(k => itemType(k)?.layer ?? 'furniture'))];
const roomLayers = (fields: string[]): EditLayer[] => {
  const out = new Set<EditLayer>();
  for (const f of fields) out.add(f === 'floorFinish' ? 'materials' : 'structure');
  return [...out];
};

export function diffLayouts(a: Layout, b: Layout): Change[] {
  const out: Change[] = [];
  const aLevels = new Set(a.floors.map(f => f.level)), bLevels = new Set(b.floors.map(f => f.level));
  for (const l of bLevels) if (!aLevels.has(l)) out.push({ element: 'floor', id: String(l), level: l, change: 'added', fields: [], layers: ['structure'] });
  for (const l of aLevels) if (!bLevels.has(l)) out.push({ element: 'floor', id: String(l), level: l, change: 'removed', fields: [], layers: ['structure'] });

  const compare = <T extends { id: string }>(element: ElementKind, pick: (f: Floor) => T[] | undefined, keys: readonly (keyof T)[], layers: (fields: string[], before?: T, after?: T) => EditLayer[]) => {
    const A = collect(a, pick), B = collect(b, pick);
    for (const [id, x] of B) {
      const y = A.get(id);
      if (!y) { out.push({ element, id, level: x.level, change: 'added', fields: [], layers: layers([], undefined, x.value) }); continue; }
      const fields = changedFields(y.value, x.value, keys);
      if (y.level !== x.level) fields.unshift('level');
      if (fields.length) out.push({ element, id, level: x.level, change: 'changed', fields, layers: layers(fields, y.value, x.value) });
    }
    for (const [id, y] of A) if (!B.has(id)) out.push({ element, id, level: y.level, change: 'removed', fields: [], layers: layers([], y.value) });
  };
  compare<Room>('room', f => f.rooms, ROOM_FIELDS, fields => (fields.length ? roomLayers(fields) : ['structure']));
  compare<Opening>('opening', f => f.openings, OPENING_FIELDS, () => ['openings']);
  compare<Item>('item', f => f.items, ITEM_FIELDS, (_, before, after) => itemLayers(...[before?.kind, after?.kind].filter((k): k is string => !!k)));
  compare<Note>('note', f => f.notes, NOTE_FIELDS, () => ['annotations']);

  for (const s of ['exteriorWall', 'interiorWall', 'roof'] as const) {
    const x = a.finishes?.[s], y = b.finishes?.[s];
    if (x !== y) out.push({ element: 'finish', id: s, level: null, change: x === undefined ? 'added' : y === undefined ? 'removed' : 'changed', fields: [], layers: ['materials'] });
  }
  if (a.entranceRoomId !== b.entranceRoomId) out.push({ element: 'entrance', id: b.entranceRoomId, level: null, change: 'changed', fields: ['entranceRoomId'], layers: ['openings'] });
  return out;
}

/** The permission layers an edit changed. */
export function changedLayers(before: Layout, after: Layout): Set<EditLayer> {
  return new Set(diffLayouts(before, after).flatMap(c => c.layers));
}

/**
 * Commands that turn `from` into `to`, so restoring a version is one more edit on the one edit path, which can be
 * undone (FR-EDT-44). Each step is applied as it is chosen, so every later step is decided against the real state.
 */
export function commandsBetween(from: Layout, to: Layout): Command[] {
  if (from.plot.width !== to.plot.width || from.plot.depth !== to.plot.depth || from.plot.northDeg !== to.plot.northDeg)
    throw new CommandError('INVALID', 'the two layouts are on different plots');
  const out: Command[] = [];
  let cur = from;
  const run = (c: Command) => { cur = apply(cur, c).layout; out.push(c); };
  const T = {
    rooms: collect(to, f => f.rooms), openings: collect(to, f => f.openings),
    items: collect(to, f => f.items), notes: collect(to, f => f.notes),
  };
  const now = () => ({
    rooms: collect(cur, f => f.rooms), openings: collect(cur, f => f.openings),
    items: collect(cur, f => f.items), notes: collect(cur, f => f.notes),
  });

  // 1. Take away placed elements that are gone, moved floor, or cannot change in place.
  let c = now();
  for (const [id, x] of c.openings) {
    const t = T.openings.get(id);
    if (!t || t.level !== x.level || t.value.kind !== x.value.kind) run({ type: 'removeOpening', openingId: id });
  }
  for (const [id, x] of c.items) {
    const t = T.items.get(id);
    if (!t || t.level !== x.level || t.value.kind !== x.value.kind) run({ type: 'removeItem', itemId: id });
  }
  for (const [id, x] of c.notes) {
    const t = T.notes.get(id);
    if (!t || t.level !== x.level) run({ type: 'removeNote', noteId: id });
  }
  // 2. Rooms that stay but must be put back as new (another floor, another parent room).
  for (const [id, x] of now().rooms) {
    const t = T.rooms.get(id);
    if (t && (t.level !== x.level || !same(t.value.attachedTo, x.value.attachedTo))) run({ type: 'removeRoom', roomId: id });
  }
  // 3. Floors and rooms as they should be.
  for (const f of to.floors) if (!cur.floors.some(g => g.level === f.level)) run({ type: 'addFloor', level: f.level });
  for (const f of to.floors) {
    f.rooms.forEach((r, index) => {
      const x = now().rooms.get(r.id)?.value;
      if (!x) { run({ type: 'addRoom', floor: f.level, room: r, index }); return; }
      if (x.x !== r.x || x.y !== r.y || x.w !== r.w || x.d !== r.d) run({ type: 'resizeRoom', roomId: r.id, x: r.x, y: r.y, w: r.w, d: r.d });
      if (x.type !== r.type || !same(x.name, r.name) || !same(x.style, r.style))
        run({ type: 'updateRoom', roomId: r.id, roomType: r.type, name: r.name ?? null, style: r.style ?? null });
      if (!same(x.floorFinish, r.floorFinish)) run({ type: 'setFinish', surface: 'floor', roomId: r.id, material: r.floorFinish ?? null });
    });
  }
  // 4. The entrance moves before its old room goes, so undoing the whole edit puts the room back first.
  if (cur.entranceRoomId !== to.entranceRoomId) run({ type: 'setEntrance', roomId: to.entranceRoomId });
  for (const id of now().rooms.keys()) if (!T.rooms.has(id)) run({ type: 'removeRoom', roomId: id });
  for (const f of cur.floors) if (!to.floors.some(g => g.level === f.level)) run({ type: 'removeFloor', level: f.level });

  // 5. What sits on the rooms.
  c = now();
  for (const f of to.floors) {
    f.openings.forEach((o, index) => {
      const x = c.openings.get(o.id)?.value;
      if (!x) { run({ type: 'addOpening', floor: f.level, opening: o, index }); return; }
      if (changedFields(x, o, OPENING_FIELDS).length) run({ type: 'updateOpening', openingId: o.id, room: o.room, side: o.side, offset: o.offset, width: o.width, style: o.style ?? null });
    });
    (f.items ?? []).forEach((i, index) => {
      const x = c.items.get(i.id)?.value;
      if (!x) { run({ type: 'addItem', floor: f.level, item: i, index }); return; }
      if (x.x !== i.x || x.y !== i.y || x.rotation !== i.rotation) run({ type: 'updateItem', itemId: i.id, x: i.x, y: i.y, rotation: i.rotation });
    });
    (f.notes ?? []).forEach((n, index) => {
      const x = c.notes.get(n.id)?.value;
      if (!x) { run({ type: 'addNote', floor: f.level, note: n, index }); return; }
      if (x.x !== n.x || x.y !== n.y || x.text !== n.text) run({ type: 'updateNote', noteId: n.id, x: n.x, y: n.y, text: n.text });
    });
  }

  // 6. Whole-house finishes.
  for (const s of ['exteriorWall', 'interiorWall', 'roof'] as const) {
    if (!same(cur.finishes?.[s], to.finishes?.[s])) run({ type: 'setFinish', surface: s, material: to.finishes?.[s] ?? null });
  }
  return out;
}
