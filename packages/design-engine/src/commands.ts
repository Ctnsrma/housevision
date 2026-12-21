import type { Floor, Layout, Opening, Room, Side } from './types';
import { SIDES } from './geometry';
import { material, type Surface } from './materials';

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
  | { type: 'updateRoom'; roomId: string; roomType?: string; name?: string | null }
  | { type: 'addOpening'; floor: number; opening: Opening; index?: number }
  | { type: 'updateOpening'; openingId: string; room?: string; side?: Side; offset?: number; width?: number }
  | { type: 'removeOpening'; openingId: string }
  | { type: 'addFloor'; level: number }
  | { type: 'removeFloor'; level: number }
  | { type: 'setEntrance'; roomId: string }
  /** null clears the choice. */
  | { type: 'setFinish'; surface: 'floor'; roomId: string; material: string | null }
  | { type: 'setFinish'; surface: Exclude<Surface, 'floor'>; material: string | null }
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
  for (const f of layout.floors) { for (const r of f.rooms) s.add(r.id); for (const o of f.openings) s.add(o.id); }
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
function floorIndex(layout: Layout, level: number) {
  const fi = layout.floors.findIndex(f => f.level === level);
  return fi >= 0 ? fi : fail('NOT_FOUND', `floor ${level} not found`);
}
const withFloor = (layout: Layout, fi: number, f: (fl: Floor) => Floor): Layout =>
  ({ ...layout, floors: layout.floors.map((fl, i) => (i === fi ? f(fl) : fl)) });
const insertAt = <T>(arr: T[], item: T, index?: number) => {
  const i = index === undefined ? arr.length : Math.max(0, Math.min(arr.length, index));
  return [...arr.slice(0, i), item, ...arr.slice(i)];
};
function checkRoom(r: Room): Room {
  checkId(r.id, 'room id');
  if (typeof r.type !== 'string' || !r.type) fail('INVALID', 'room type is required');
  finite(r.x, 'x'); finite(r.y, 'y'); positive(r.w, 'width'); positive(r.d, 'depth');
  if (r.attachedTo !== undefined) checkId(r.attachedTo, 'attachedTo');
  return { ...r };
}
function checkOpening(o: Opening): Opening {
  checkId(o.id, 'opening id'); checkId(o.room, 'opening room');
  if (o.kind !== 'door' && o.kind !== 'window') fail('INVALID', 'opening kind must be door or window');
  if (!SIDES.includes(o.side)) fail('INVALID', 'opening side must be front, rear, left or right');
  if (finite(o.offset, 'offset') < 0) fail('INVALID', 'offset must not be negative');
  positive(o.width, 'opening width');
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
      return {
        layout: withFloor(layout, fi, f => ({ ...f, rooms: f.rooms.map(r => (r.id === room.id ? next : r)) })),
        inverse: { type: 'updateRoom', roomId: room.id, roomType: room.type, name: room.name ?? null },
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
      const next = checkOpening({
        ...opening, ...(cmd.room !== undefined ? { room: cmd.room } : {}), ...(cmd.side !== undefined ? { side: cmd.side } : {}),
        ...(cmd.offset !== undefined ? { offset: cmd.offset } : {}), ...(cmd.width !== undefined ? { width: cmd.width } : {}),
      });
      if (!layout.floors[fi].rooms.some(r => r.id === next.room)) fail('NOT_FOUND', `room ${next.room} is not on floor ${layout.floors[fi].level}`);
      return {
        layout: withFloor(layout, fi, f => ({ ...f, openings: f.openings.map(o => (o.id === opening.id ? next : o)) })),
        inverse: { type: 'updateOpening', openingId: opening.id, room: opening.room, side: opening.side, offset: opening.offset, width: opening.width },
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
        ...f.openings.map((opening): Command => ({ type: 'addOpening', floor: f.level, opening }))];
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
    case 'batch': return cmd.label ?? `${cmd.commands.length} changes`;
  }
}
