import type { Floor, Item, Layout, Note, Opening, Room, Rotation, Side } from './types';
import { SIDES } from './geometry';
import { material, type Surface } from './materials';
import { itemType, style } from './components';

/**
 * The one edit path (CLAUDE.md, FR-EDT-18). Every change, from the mouse, the command line, the AI assistant or a
 * collaborator, is one of these JSON commands (schema: packages/contracts/schemas/command.v1.json).
 *
 * apply() checks only that the command makes sense for the document: ids exist and are unique, numbers are finite,
 * sizes are positive. Design rules (overlap, setbacks, windows...) are validate()'s job: drafts may be invalid
 * while someone is editing (FR-EDT-40).
 */
export type Command =
  | { type: 'addRoom'; floor: number; room: Room; index?: number }
  | { type: 'removeRoom'; roomId: string }
  | { type: 'moveRoom'; roomId: string; x: number; y: number }
  | { type: 'resizeRoom'; roomId: string; x: number; y: number; w: number; d: number }
  /** null clears the name or style. */
  | { type: 'updateRoom'; roomId: string; roomType?: string; name?: string | null; style?: string | null }
  | { type: 'addOpening'; floor: number; opening: Opening; index?: number }
  | { type: 'updateOpening'; openingId: string; room?: string; side?: Side; offset?: number; width?: number; style?: string | null }
  | { type: 'removeOpening'; openingId: string }
  | { type: 'addFloor'; level: number }
  | { type: 'removeFloor'; level: number }
  | { type: 'setEntrance'; roomId: string }
  /** null clears the choice. */
  | { type: 'setFinish'; surface: 'floor'; roomId: string; material: string | null }
  | { type: 'setFinish'; surface: Exclude<Surface, 'floor'>; material: string | null }
  | { type: 'addItem'; floor: number; item: Item; index?: number }
  | { type: 'updateItem'; itemId: string; x?: number; y?: number; rotation?: Rotation }
  | { type: 'removeItem'; itemId: string }
  | { type: 'addNote'; floor: number; note: Note; index?: number }
  | { type: 'updateNote'; noteId: string; x?: number; y?: number; text?: string }
  | { type: 'removeNote'; noteId: string }
  | { type: 'batch'; commands: Command[]; label?: string };

export type CommandType = Command['type'];

export class CommandError extends Error {
  constructor(public readonly code: 'NOT_FOUND' | 'DUPLICATE_ID' | 'INVALID', message: string) {
    super(message);
    this.name = 'CommandError';
  }
}

export interface Applied { layout: Layout; inverse: Command }

const MAX_FLOORS = 4; // FR-REQ-05 (TBD-4 pending)
const MAX_SIZE = 10_000; // ft; anything larger is a typo, not a house

const fail = (code: CommandError['code'], msg: string): never => { throw new CommandError(code, msg); };
const finite = (n: unknown, what: string) => (typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= MAX_SIZE ? n : fail('INVALID', `${what} must be a finite number`));
const positive = (n: unknown, what: string) => (finite(n, what) > 0 ? (n as number) : fail('INVALID', `${what} must be greater than 0`));
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const checkId = (id: unknown, what: string) => (typeof id === 'string' && ID.test(id) ? id : fail('INVALID', `${what} must be 1-64 letters, digits, _ or -`));

function ids(layout: Layout): Set<string> {
  const s = new Set<string>();
  for (const f of layout.floors) {
    for (const r of f.rooms) s.add(r.id);
    for (const o of f.openings) s.add(o.id);
    for (const i of f.items ?? []) s.add(i.id);
    for (const n of f.notes ?? []) s.add(n.id);
  }
  return s;
}
function findRoom(layout: Layout, id: string) {
  for (let fi = 0; fi < layout.floors.length; fi++) {
    const ri = layout.floors[fi].rooms.findIndex(r => r.id === id);
    if (ri >= 0) return { fi, ri, room: layout.floors[fi].rooms[ri] };
  }
  return fail('NOT_FOUND', `room ${id} not found`);
}
function findOpening(layout: Layout, id: string) {
  for (let fi = 0; fi < layout.floors.length; fi++) {
    const oi = layout.floors[fi].openings.findIndex(o => o.id === id);
    if (oi >= 0) return { fi, oi, opening: layout.floors[fi].openings[oi] };
  }
  return fail('NOT_FOUND', `opening ${id} not found`);
}
function findItem(layout: Layout, id: string) {
  for (let fi = 0; fi < layout.floors.length; fi++) {
    const ii = (layout.floors[fi].items ?? []).findIndex(i => i.id === id);
    if (ii >= 0) return { fi, ii, item: layout.floors[fi].items![ii] };
  }
  return fail('NOT_FOUND', `item ${id} not found`);
}
function findNote(layout: Layout, id: string) {
  for (let fi = 0; fi < layout.floors.length; fi++) {
    const ni = (layout.floors[fi].notes ?? []).findIndex(n => n.id === id);
    if (ni >= 0) return { fi, ni, note: layout.floors[fi].notes![ni] };
  }
  return fail('NOT_FOUND', `note ${id} not found`);
}
function floorIndex(layout: Layout, level: number) {
  const fi = layout.floors.findIndex(f => f.level === level);
  return fi >= 0 ? fi : fail('NOT_FOUND', `floor ${level} not found`);
}
const withFloor = (layout: Layout, fi: number, f: (fl: Floor) => Floor): Layout =>
  ({ ...layout, floors: layout.floors.map((fl, i) => (i === fi ? f(fl) : fl)) });
/** Items and notes are left out of a floor that has none, so documents without them stay as they were. */
const withList = <K extends 'items' | 'notes'>(f: Floor, key: K, list: NonNullable<Floor[K]>): Floor => {
  const next = { ...f, [key]: list };
  if (!list.length) delete next[key];
  return next;
};
const insertAt = <T>(arr: T[], item: T, index?: number) => {
  const i = index === undefined ? arr.length : Math.max(0, Math.min(arr.length, index));
  return [...arr.slice(0, i), item, ...arr.slice(i)];
};
function checkRoom(r: Room): Room {
  checkId(r.id, 'room id');
  if (typeof r.type !== 'string' || !r.type) fail('INVALID', 'room type is required');
  finite(r.x, 'x'); finite(r.y, 'y'); positive(r.w, 'width'); positive(r.d, 'depth');
  if (r.attachedTo !== undefined) checkId(r.attachedTo, 'attachedTo');
  if (r.style !== undefined) checkStyle(r.style, 'stair', r.type);
  return { ...r };
}
const ROTATIONS: readonly number[] = [0, 90, 180, 270];
function checkStyle(id: unknown, kind: 'door' | 'window' | 'stair', roomType?: string) {
  if (kind === 'stair' && roomType !== 'stair') fail('INVALID', 'only a stair room has a staircase type');
  if (typeof id !== 'string' || style(id)?.for !== kind) fail('INVALID', `${String(id)} is not a ${kind === 'stair' ? 'staircase' : kind} type`);
}
function checkItem(i: Item): Item {
  checkId(i.id, 'item id');
  if (typeof i.kind !== 'string' || !itemType(i.kind)) fail('INVALID', `${String(i.kind)} is not in the component library`);
  finite(i.x, 'x'); finite(i.y, 'y');
  if (!ROTATIONS.includes(i.rotation)) fail('INVALID', 'rotation must be 0, 90, 180 or 270');
  return { id: i.id, kind: i.kind, x: i.x, y: i.y, rotation: i.rotation };
}
function checkNote(n: Note): Note {
  checkId(n.id, 'note id'); finite(n.x, 'x'); finite(n.y, 'y');
  const text = typeof n.text === 'string' ? n.text.trim() : '';
  if (!text || text.length > 200) fail('INVALID', 'a note needs 1-200 characters of text');
  return { id: n.id, x: n.x, y: n.y, text };
}
function checkOpening(o: Opening): Opening {
  checkId(o.id, 'opening id'); checkId(o.room, 'opening room');
  if (o.kind !== 'door' && o.kind !== 'window') fail('INVALID', 'opening kind must be door or window');
  if (!SIDES.includes(o.side)) fail('INVALID', 'opening side must be front, rear, left or right');
  if (finite(o.offset, 'offset') < 0) fail('INVALID', 'offset must not be negative');
  positive(o.width, 'opening width');
  if (o.style !== undefined) checkStyle(o.style, o.kind);
  return { ...o };
}

/** Apply one command. Pure: the input layout is never changed. Returns the new layout and the command that undoes it. */
export function apply(layout: Layout, cmd: Command): Applied {
  switch (cmd.type) {
    case 'addRoom': {
      const room = checkRoom(cmd.room);
      if (ids(layout).has(room.id)) fail('DUPLICATE_ID', `id ${room.id} is already used`);
      const fi = floorIndex(layout, cmd.floor);
      return {
        layout: withFloor(layout, fi, f => ({ ...f, rooms: insertAt(f.rooms, room, cmd.index) })),
        inverse: { type: 'removeRoom', roomId: room.id },
      };
    }
    case 'removeRoom': {
      const { fi, ri, room } = findRoom(layout, cmd.roomId);
      const floor = layout.floors[fi];
      // The room's openings go with it; the inverse puts them back at their old positions.
      const restore: Command[] = [{ type: 'addRoom', floor: floor.level, room, index: ri }];
      floor.openings.forEach((o, oi) => { if (o.room === room.id) restore.push({ type: 'addOpening', floor: floor.level, opening: o, index: oi }); });
      return {
        layout: withFloor(layout, fi, f => ({ ...f, rooms: f.rooms.filter(r => r.id !== room.id), openings: f.openings.filter(o => o.room !== room.id) })),
        inverse: restore.length === 1 ? restore[0] : { type: 'batch', commands: restore },
      };
    }
    case 'moveRoom': {
      const { fi, room } = findRoom(layout, cmd.roomId);
      const x = finite(cmd.x, 'x'), y = finite(cmd.y, 'y');
      return {
        layout: withFloor(layout, fi, f => ({ ...f, rooms: f.rooms.map(r => (r.id === room.id ? { ...r, x, y } : r)) })),
        inverse: { type: 'moveRoom', roomId: room.id, x: room.x, y: room.y },
      };
    }
    case 'resizeRoom': {
      const { fi, room } = findRoom(layout, cmd.roomId);
      const next = { x: finite(cmd.x, 'x'), y: finite(cmd.y, 'y'), w: positive(cmd.w, 'width'), d: positive(cmd.d, 'depth') };
      return {
        layout: withFloor(layout, fi, f => ({ ...f, rooms: f.rooms.map(r => (r.id === room.id ? { ...r, ...next } : r)) })),
        inverse: { type: 'resizeRoom', roomId: room.id, x: room.x, y: room.y, w: room.w, d: room.d },
      };
    }
    case 'updateRoom': {
      const { fi, room } = findRoom(layout, cmd.roomId);
      if (cmd.roomType !== undefined && (typeof cmd.roomType !== 'string' || !cmd.roomType)) fail('INVALID', 'room type must not be empty');
      if (cmd.name != null && (typeof cmd.name !== 'string' || cmd.name.length > 80)) fail('INVALID', 'room name must be at most 80 characters');
      const next: Room = { ...room, ...(cmd.roomType !== undefined ? { type: cmd.roomType } : {}) };
      if (cmd.name === null) delete next.name; else if (cmd.name !== undefined) next.name = cmd.name;
      if (cmd.style === null) delete next.style; else if (cmd.style !== undefined) next.style = cmd.style;
      if (next.type !== 'stair' && cmd.style === undefined) delete next.style; // a stair that becomes another room loses its staircase type
      if (next.style !== undefined) checkStyle(next.style, 'stair', next.type);
      return {
        layout: withFloor(layout, fi, f => ({ ...f, rooms: f.rooms.map(r => (r.id === room.id ? next : r)) })),
        inverse: { type: 'updateRoom', roomId: room.id, roomType: room.type, name: room.name ?? null, style: room.style ?? null },
      };
    }
    case 'addOpening': {
      const opening = checkOpening(cmd.opening);
      if (ids(layout).has(opening.id)) fail('DUPLICATE_ID', `id ${opening.id} is already used`);
      const fi = floorIndex(layout, cmd.floor);
      if (!layout.floors[fi].rooms.some(r => r.id === opening.room)) fail('NOT_FOUND', `room ${opening.room} is not on floor ${cmd.floor}`);
      return {
        layout: withFloor(layout, fi, f => ({ ...f, openings: insertAt(f.openings, opening, cmd.index) })),
        inverse: { type: 'removeOpening', openingId: opening.id },
      };
    }
    case 'updateOpening': {
      const { fi, opening } = findOpening(layout, cmd.openingId);
      const merged: Opening = {
        ...opening, ...(cmd.room !== undefined ? { room: cmd.room } : {}), ...(cmd.side !== undefined ? { side: cmd.side } : {}),
        ...(cmd.offset !== undefined ? { offset: cmd.offset } : {}), ...(cmd.width !== undefined ? { width: cmd.width } : {}),
      };
      if (cmd.style === null) delete merged.style; else if (cmd.style !== undefined) merged.style = cmd.style;
      const next = checkOpening(merged);
      if (!layout.floors[fi].rooms.some(r => r.id === next.room)) fail('NOT_FOUND', `room ${next.room} is not on floor ${layout.floors[fi].level}`);
      return {
        layout: withFloor(layout, fi, f => ({ ...f, openings: f.openings.map(o => (o.id === opening.id ? next : o)) })),
        inverse: { type: 'updateOpening', openingId: opening.id, room: opening.room, side: opening.side, offset: opening.offset, width: opening.width, style: opening.style ?? null },
      };
    }
    case 'removeOpening': {
      const { fi, oi, opening } = findOpening(layout, cmd.openingId);
      return {
        layout: withFloor(layout, fi, f => ({ ...f, openings: f.openings.filter(o => o.id !== opening.id) })),
        inverse: { type: 'addOpening', floor: layout.floors[fi].level, opening, index: oi },
      };
    }
    case 'addFloor': {
      if (!Number.isInteger(cmd.level) || cmd.level < 0 || cmd.level >= MAX_FLOORS) fail('INVALID', `floor level must be 0-${MAX_FLOORS - 1}`);
      if (layout.floors.some(f => f.level === cmd.level)) fail('DUPLICATE_ID', `floor ${cmd.level} already exists`);
      const floors = [...layout.floors, { level: cmd.level, rooms: [], openings: [] }].sort((a, b) => a.level - b.level);
      return { layout: { ...layout, floors }, inverse: { type: 'removeFloor', level: cmd.level } };
    }
    case 'removeFloor': {
      const fi = floorIndex(layout, cmd.level);
      const f = layout.floors[fi];
      const restore: Command[] = [{ type: 'addFloor', level: f.level },
        ...f.rooms.map((room): Command => ({ type: 'addRoom', floor: f.level, room })),
        ...f.openings.map((opening): Command => ({ type: 'addOpening', floor: f.level, opening })),
        ...(f.items ?? []).map((item): Command => ({ type: 'addItem', floor: f.level, item })),
        ...(f.notes ?? []).map((note): Command => ({ type: 'addNote', floor: f.level, note }))];
      return {
        layout: { ...layout, floors: layout.floors.filter((_, i) => i !== fi) },
        inverse: restore.length === 1 ? restore[0] : { type: 'batch', commands: restore },
      };
    }
    case 'setEntrance': {
      const { room } = findRoom(layout, cmd.roomId);
      return { layout: { ...layout, entranceRoomId: room.id }, inverse: { type: 'setEntrance', roomId: layout.entranceRoomId } };
    }
    case 'setFinish': {
      const id = cmd.material;
      if (id !== null && !material(id)?.surfaces.includes(cmd.surface)) fail('INVALID', `${id} is not a ${cmd.surface} material`);
      if (cmd.surface === 'floor') {
        const { fi, room } = findRoom(layout, cmd.roomId);
        const next: Room = { ...room };
        if (id === null) delete next.floorFinish; else next.floorFinish = id;
        return {
          layout: withFloor(layout, fi, f => ({ ...f, rooms: f.rooms.map(r => (r.id === room.id ? next : r)) })),
          inverse: { type: 'setFinish', surface: 'floor', roomId: room.id, material: room.floorFinish ?? null },
        };
      }
      const finishes = { ...layout.finishes };
      if (id === null) delete finishes[cmd.surface]; else finishes[cmd.surface] = id;
      const next: Layout = { ...layout, finishes };
      if (!Object.keys(finishes).length) delete next.finishes; // no choices left: same document as before the first one
      return { layout: next, inverse: { type: 'setFinish', surface: cmd.surface, material: layout.finishes?.[cmd.surface] ?? null } };
    }
    case 'addItem': {
      const item = checkItem(cmd.item);
      if (ids(layout).has(item.id)) fail('DUPLICATE_ID', `id ${item.id} is already used`);
      const fi = floorIndex(layout, cmd.floor);
      return {
        layout: withFloor(layout, fi, f => withList(f, 'items', insertAt(f.items ?? [], item, cmd.index))),
        inverse: { type: 'removeItem', itemId: item.id },
      };
    }
    case 'updateItem': {
      const { fi, item } = findItem(layout, cmd.itemId);
      const next = checkItem({ ...item, ...(cmd.x !== undefined ? { x: cmd.x } : {}), ...(cmd.y !== undefined ? { y: cmd.y } : {}), ...(cmd.rotation !== undefined ? { rotation: cmd.rotation } : {}) });
      return {
        layout: withFloor(layout, fi, f => ({ ...f, items: f.items!.map(i => (i.id === item.id ? next : i)) })),
        inverse: { type: 'updateItem', itemId: item.id, x: item.x, y: item.y, rotation: item.rotation },
      };
    }
    case 'removeItem': {
      const { fi, ii, item } = findItem(layout, cmd.itemId);
      return {
        layout: withFloor(layout, fi, f => withList(f, 'items', f.items!.filter(i => i.id !== item.id))),
        inverse: { type: 'addItem', floor: layout.floors[fi].level, item, index: ii },
      };
    }
    case 'addNote': {
      const note = checkNote(cmd.note);
      if (ids(layout).has(note.id)) fail('DUPLICATE_ID', `id ${note.id} is already used`);
      const fi = floorIndex(layout, cmd.floor);
      return {
        layout: withFloor(layout, fi, f => withList(f, 'notes', insertAt(f.notes ?? [], note, cmd.index))),
        inverse: { type: 'removeNote', noteId: note.id },
      };
    }
    case 'updateNote': {
      const { fi, note } = findNote(layout, cmd.noteId);
      const next = checkNote({ ...note, ...(cmd.x !== undefined ? { x: cmd.x } : {}), ...(cmd.y !== undefined ? { y: cmd.y } : {}), ...(cmd.text !== undefined ? { text: cmd.text } : {}) });
      return {
        layout: withFloor(layout, fi, f => ({ ...f, notes: f.notes!.map(n => (n.id === note.id ? next : n)) })),
        inverse: { type: 'updateNote', noteId: note.id, x: note.x, y: note.y, text: note.text },
      };
    }
    case 'removeNote': {
      const { fi, ni, note } = findNote(layout, cmd.noteId);
      return {
        layout: withFloor(layout, fi, f => withList(f, 'notes', f.notes!.filter(n => n.id !== note.id))),
        inverse: { type: 'addNote', floor: layout.floors[fi].level, note, index: ni },
      };
    }
    case 'batch': {
      if (!Array.isArray(cmd.commands) || cmd.commands.length === 0) fail('INVALID', 'batch needs at least one command');
      if (cmd.commands.length > 500) fail('INVALID', 'batch is limited to 500 commands');
      // All or nothing: a failing step throws and the caller keeps the original layout.
      let cur = layout;
      const inverses: Command[] = [];
      for (const c of cmd.commands) { const r = apply(cur, c); cur = r.layout; inverses.unshift(r.inverse); }
      return { layout: cur, inverse: { type: 'batch', commands: inverses, ...(cmd.label ? { label: cmd.label } : {}) } };
    }
    default:
      return fail('INVALID', `unknown command type ${(cmd as { type?: unknown }).type}`);
  }
}

/** Short label for history lists and activity logs. */
export function describeCommand(cmd: Command): string {
  switch (cmd.type) {
    case 'addRoom': return `Add ${cmd.room.type} ${cmd.room.id}`;
    case 'removeRoom': return `Remove room ${cmd.roomId}`;
    case 'moveRoom': return `Move room ${cmd.roomId}`;
    case 'resizeRoom': return `Resize room ${cmd.roomId}`;
    case 'updateRoom': return `Edit room ${cmd.roomId}`;
    case 'addOpening': return `Add ${cmd.opening.kind} ${cmd.opening.id}`;
    case 'updateOpening': return `Edit opening ${cmd.openingId}`;
    case 'removeOpening': return `Remove opening ${cmd.openingId}`;
    case 'addFloor': return `Add floor ${cmd.level}`;
    case 'removeFloor': return `Remove floor ${cmd.level}`;
    case 'setEntrance': return `Set entrance to ${cmd.roomId}`;
    case 'setFinish': return `Change ${cmd.surface === 'floor' ? `floor of ${cmd.roomId}` : cmd.surface === 'roof' ? 'roof' : cmd.surface === 'exteriorWall' ? 'outside walls' : 'inside walls'}`;
    case 'addItem': return `Place ${itemType(cmd.item.kind)?.name.toLowerCase() ?? cmd.item.kind}`;
    case 'updateItem': return cmd.rotation !== undefined && cmd.x === undefined && cmd.y === undefined ? `Turn item ${cmd.itemId}` : `Move item ${cmd.itemId}`;
    case 'removeItem': return `Remove item ${cmd.itemId}`;
    case 'addNote': return 'Add note';
    case 'updateNote': return cmd.text !== undefined ? 'Edit note' : 'Move note';
    case 'removeNote': return 'Remove note';
    case 'batch': return cmd.label ?? `${cmd.commands.length} changes`;
  }
}
