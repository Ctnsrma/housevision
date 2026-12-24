import { ITEM_TYPES, type Command, type Floor, type Layout } from '@housevision/design-engine';
import { asOne, feetInches, MIN_SIDE, newRoom, parseFeet, resizeTo } from './geometry';
import { measure, newItem, newNote, nextRotation, placeFor } from './tools';

/**
 * The typed command line (FR-EDT-20). A line becomes an ordinary engine command, so it is checked, saved and undone
 * like a mouse edit (FR-EDT-18). Elements are named as on the plan ("Bedroom 2", "Socket 3") or by id. Lengths take
 * feet or feet and inches (10.5, 10'6"). Coordinates run from the plot's left edge (x) and front edge (y).
 */
export type Outcome =
  | { kind: 'command'; command: Command; message: string; select?: string }
  | { kind: 'undo' } | { kind: 'redo' }
  | { kind: 'info'; message: string }
  | { kind: 'error'; message: string };

export const HELP = [
  'MOVE <name> <right> <back> — move by a distance; negative goes left or to the front',
  'MOVETO <name> <x> <y> — put a room\'s front-left corner, or an item or note, at a point',
  'DIM <room> <width> <depth> — set a room\'s size',
  'ADD <room type> [<width> <depth>] — add a room',
  'PLACE <item> [<x> <y>] — place an item from the library, such as PLACE sofa',
  'ROTATE <item> — turn an item a quarter turn',
  'NOTE <x> <y> <text> — pin a note',
  'RENAME <room> AS <name> — name a room',
  'DEL <name> — remove',
  'DIST <x1> <y1> <x2> <y2> — measure a distance',
  'UNDO, REDO, HELP',
];

const tokenize = (line: string) => line.replace(/,/g, ' ').trim().split(/\s+/).filter(Boolean);
const lower = (s: string) => s.toLowerCase();

interface Target { id: string; kind: 'room' | 'opening' | 'item' | 'note'; rest: string[] }

/** The longest run of leading words that names an element on this floor (or is its id). */
function target(words: string[], floor: Floor, names: ReadonlyMap<string, string>): Target | null {
  const kinds = new Map<string, Target['kind']>([
    ...floor.rooms.map(r => [r.id, 'room'] as const), ...floor.openings.map(o => [o.id, 'opening'] as const),
    ...(floor.items ?? []).map(i => [i.id, 'item'] as const), ...(floor.notes ?? []).map(n => [n.id, 'note'] as const),
  ]);
  for (let n = words.length; n > 0; n--) {
    const phrase = lower(words.slice(0, n).join(' '));
    for (const [id, kind] of kinds) {
      if (lower(id) === phrase || lower(names.get(id) ?? '') === phrase) return { id, kind, rest: words.slice(n) };
    }
  }
  return null;
}

const lengths = (words: string[], count: number): number[] | null => {
  if (words.length !== count) return null;
  const v = words.map(parseFeet);
  return v.every((x): x is number => x !== null) ? v : null;
};

export function runLine(line: string, layout: Layout, floor: Floor, names: ReadonlyMap<string, string>): Outcome {
  const words = tokenize(line);
  if (!words.length) return { kind: 'info', message: 'Type a command, or HELP.' };
  const verb = lower(words[0]), args = words.slice(1);
  const missing = (what: string) => ({ kind: 'error' as const, message: `No ${what} called “${args.join(' ')}” on this floor.` });
  const usage = (i: number) => ({ kind: 'error' as const, message: `Write it as: ${HELP[i]}` });

  switch (verb) {
    case 'help': case '?': return { kind: 'info', message: HELP.join('\n') };
    case 'undo': case 'u': return { kind: 'undo' };
    case 'redo': return { kind: 'redo' };
    case 'move': case 'm': case 'moveto': {
      const t = target(args, floor, names);
      if (!t) return missing('room, item or note');
      const v = lengths(t.rest, 2);
      if (!v) return usage(verb === 'moveto' ? 1 : 0);
      const name = names.get(t.id) ?? t.id;
      const by = verb !== 'moveto';
      if (t.kind === 'room') {
        const r = floor.rooms.find(x => x.id === t.id)!;
        const [x, y] = by ? [r.x + v[0], r.y + v[1]] : v;
        return { kind: 'command', command: { type: 'moveRoom', roomId: r.id, x, y }, message: `Moved ${name}.`, select: r.id };
      }
      if (t.kind === 'item') {
        const i = floor.items!.find(x => x.id === t.id)!;
        const [x, y] = by ? [i.x + v[0], i.y + v[1]] : v;
        return { kind: 'command', command: { type: 'updateItem', itemId: i.id, x, y }, message: `Moved ${name}.`, select: i.id };
      }
      if (t.kind === 'note') {
        const n = floor.notes!.find(x => x.id === t.id)!;
        const [x, y] = by ? [n.x + v[0], n.y + v[1]] : v;
        return { kind: 'command', command: { type: 'updateNote', noteId: n.id, x, y }, message: `Moved ${name}.`, select: n.id };
      }
      return { kind: 'error', message: 'A door or window moves along its wall: select it and set its distance from the corner.' };
    }
    case 'dim': case 'size': {
      const t = target(args, floor, names);
      if (!t || t.kind !== 'room') return missing('room');
      const v = lengths(t.rest, 2);
      if (!v) return usage(2);
      if (v[0] < MIN_SIDE || v[1] < MIN_SIDE) return { kind: 'error', message: `A room needs at least ${feetInches(MIN_SIDE)} each way.` };
      const r = floor.rooms.find(x => x.id === t.id)!;
      return { kind: 'command', command: asOne(resizeTo(floor, r, { x: r.x, y: r.y, w: v[0], d: v[1] }), 'Resize room'), message: `${names.get(r.id)} is now ${feetInches(v[0])} × ${feetInches(v[1])}.`, select: r.id };
    }
    case 'add': {
      if (!args.length) return usage(3);
      const size = args.length >= 3 ? lengths(args.slice(-2), 2) : null;
      const type = lower((size ? args.slice(0, -2) : args).join('_'));
      const room = newRoom(layout, floor, type);
      const sized = size ? { ...room, w: size[0], d: size[1] } : room;
      return { kind: 'command', command: { type: 'addRoom', floor: floor.level, room: sized }, message: `Added a ${type.replace(/_/g, ' ')}.`, select: sized.id };
    }
    case 'place': {
      if (!args.length) return usage(4);
      const at = args.length >= 3 ? lengths(args.slice(-2), 2) : null;
      const what = lower((at ? args.slice(0, -2) : args).join(' '));
      const kind = ITEM_TYPES.find(t => !t.retired && (t.id === what || lower(t.name) === what))
        ?? ITEM_TYPES.find(t => !t.retired && lower(t.name).includes(what));
      if (!kind) return { kind: 'error', message: `“${what}” is not in the library. Try sofa, bed, socket, light, tap or WC.` };
      const item = newItem(kind.id, at ? { x: at[0], y: at[1] } : placeFor(layout, floor, null));
      return { kind: 'command', command: { type: 'addItem', floor: floor.level, item }, message: `Placed a ${lower(kind.name)}.`, select: item.id };
    }
    case 'rotate': case 'turn': {
      const t = target(args, floor, names);
      if (!t || t.kind !== 'item') return missing('item');
      const i = floor.items!.find(x => x.id === t.id)!;
      return { kind: 'command', command: { type: 'updateItem', itemId: i.id, rotation: nextRotation(i.rotation) }, message: `Turned ${names.get(i.id)}.`, select: i.id };
    }
    case 'note': {
      const m = /^\s*\S+\s+([^\s,]+)[\s,]+([^\s,]+)\s+(.+)$/.exec(line);
      const v = m && lengths([m[1], m[2]], 2), text = m?.[3].trim().slice(0, 200);
      if (!v || !text) return usage(6);
      const note = newNote({ x: v[0], y: v[1] }, text);
      return { kind: 'command', command: { type: 'addNote', floor: floor.level, note }, message: 'Added a note.', select: note.id };
    }
    case 'rename': {
      const as = args.findIndex(w => lower(w) === 'as');
      if (as < 1) return usage(7);
      const t = target(args.slice(0, as), floor, names);
      if (!t || t.kind !== 'room' || t.rest.length) return missing('room');
      const name = args.slice(as + 1).join(' ').slice(0, 80);
      return { kind: 'command', command: { type: 'updateRoom', roomId: t.id, name: name || null }, message: name ? `Renamed to ${name}.` : 'Name removed.', select: t.id };
    }
    case 'del': case 'delete': case 'remove': case 'erase': {
      const t = target(args, floor, names);
      if (!t || t.rest.length) return missing('room, door, window, item or note');
      const name = names.get(t.id) ?? t.id;
      const command: Command = t.kind === 'room' ? { type: 'removeRoom', roomId: t.id } : t.kind === 'opening' ? { type: 'removeOpening', openingId: t.id }
        : t.kind === 'item' ? { type: 'removeItem', itemId: t.id } : { type: 'removeNote', noteId: t.id };
      return { kind: 'command', command, message: `Removed ${name}.` };
    }
    case 'dist': case 'measure': {
      const v = lengths(args, 4);
      if (!v) return usage(9);
      const m = measure({ x: v[0], y: v[1] }, { x: v[2], y: v[3] });
      return { kind: 'info', message: `Distance ${feetInches(m.distance)} (${feetInches(m.dx)} across, ${feetInches(m.dy)} deep).` };
    }
    default: return { kind: 'error', message: `Unknown command “${words[0]}”. Type HELP for the list.` };
  }
}
