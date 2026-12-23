import { describe, it, expect } from 'vitest';
import { validateCommand, validateLayoutDocument } from '@housevision/contracts';
import {
  apply, CommandError, describeCommand, footprint, ITEM_TYPES, itemTypesFor, STYLES, stylesFor, validate, type Command, type Layout,
} from '../src';
import { good, rules } from './fixtures';

const code = (f: () => unknown) => { try { f(); return 'ok'; } catch (e) { return (e as CommandError).code; } };
const roundTrip = (l: Layout, c: Command) => {
  expect(validateCommand(c)).toEqual({ ok: true });
  const before = structuredClone(l);
  const r = apply(l, c);
  expect(l).toEqual(before);
  expect(apply(r.layout, r.inverse).layout).toStrictEqual(before); // strict: no empty lists or undefined keys left behind
  expect(validateCommand(r.inverse)).toEqual({ ok: true });
  expect(validateLayoutDocument(r.layout)).toEqual({ ok: true });
  return r;
};
const bed = { id: 'bed-a', kind: 'bed-double', x: 22, y: 10, rotation: 0 as const };

describe('component library (FR-EDT-31, 32, 36)', () => {
  it('has unique ids, a layer for every item and sensible sizes', () => {
    const ids = [...ITEM_TYPES.map(t => t.id), ...STYLES.map(s => s.id)];
    expect(new Set(ids).size).toBe(ids.length);
    for (const t of ITEM_TYPES) {
      expect(['furniture', 'electrical', 'plumbing']).toContain(t.layer);
      expect(t.w).toBeGreaterThan(0); expect(t.d).toBeGreaterThan(0);
      expect(t.id).toMatch(/^[a-z0-9-]{1,64}$/);
    }
    expect(stylesFor('door').every(s => (s.width ?? 0) > 0)).toBe(true);
  });

  it('offers the usual items for a room type first, and turns footprints', () => {
    expect(itemTypesFor('furniture', 'bedroom')[0].rooms).toContain('bedroom');
    expect(itemTypesFor('plumbing', 'bathroom').slice(0, 2).map(t => t.id)).toEqual(['wc', 'wash-basin']);
    expect(itemTypesFor('electrical').every(t => t.layer === 'electrical')).toBe(true);
    expect(footprint('bed-double', 0)).toEqual({ w: 5, d: 6.5 });
    expect(footprint('bed-double', 90)).toEqual({ w: 6.5, d: 5 });
  });
});

describe('items, notes and types (FR-EDT-28, 31..33, 36)', () => {
  it('places, moves, turns and removes items, leaving no empty list behind', () => {
    const add = roundTrip(good(), { type: 'addItem', floor: 0, item: bed });
    expect(add.layout.floors[0].items).toEqual([bed]);
    const mv = roundTrip(add.layout, { type: 'updateItem', itemId: 'bed-a', x: 21, rotation: 90 });
    expect(mv.layout.floors[0].items![0]).toEqual({ ...bed, x: 21, rotation: 90 });
    expect(mv.inverse).toEqual({ type: 'updateItem', itemId: 'bed-a', x: 22, y: 10, rotation: 0 });
    const rm = roundTrip(add.layout, { type: 'removeItem', itemId: 'bed-a' });
    expect('items' in rm.layout.floors[0]).toBe(false);
    expect(describeCommand({ type: 'addItem', floor: 0, item: bed })).toBe('Place double bed');
  });

  it('refuses unknown kinds, bad turns, and ids already used by any element', () => {
    expect(code(() => apply(good(), { type: 'addItem', floor: 0, item: { ...bed, kind: 'jacuzzi' } }))).toBe('INVALID');
    expect(code(() => apply(good(), { type: 'addItem', floor: 0, item: { ...bed, rotation: 45 as never } }))).toBe('INVALID');
    expect(code(() => apply(good(), { type: 'addItem', floor: 0, item: { ...bed, id: 'living' } }))).toBe('DUPLICATE_ID');
    expect(code(() => apply(good(), { type: 'addNote', floor: 0, note: { id: 'd0', x: 1, y: 1, text: 'x' } }))).toBe('DUPLICATE_ID');
    expect(code(() => apply(good(), { type: 'updateItem', itemId: 'nope', x: 1 }))).toBe('NOT_FOUND');
  });

  it('adds, edits and removes notes; text is trimmed and must not be empty', () => {
    const add = roundTrip(good(), { type: 'addNote', floor: 0, note: { id: 'n1', x: 10, y: 10, text: '  Skylight here  ' } });
    expect(add.layout.floors[0].notes).toEqual([{ id: 'n1', x: 10, y: 10, text: 'Skylight here' }]);
    roundTrip(add.layout, { type: 'updateNote', noteId: 'n1', text: 'Skylight, 4 ft' });
    roundTrip(add.layout, { type: 'updateNote', noteId: 'n1', x: 12, y: 11 });
    roundTrip(add.layout, { type: 'removeNote', noteId: 'n1' });
    expect(code(() => apply(add.layout, { type: 'updateNote', noteId: 'n1', text: '   ' }))).toBe('INVALID');
  });

  it('removing a floor takes its items and notes, and the inverse brings them back', () => {
    let l = apply(good(), { type: 'addFloor', level: 1 }).layout;
    l = apply(l, { type: 'addItem', floor: 1, item: { ...bed, id: 'b1' } }).layout;
    l = apply(l, { type: 'addNote', floor: 1, note: { id: 'n1', x: 5, y: 5, text: 'Terrace' } }).layout;
    roundTrip(l, { type: 'removeFloor', level: 1 });
  });

  it('gives doors, windows and stairs a type from the library, and checks it fits (FR-EDT-32)', () => {
    roundTrip(good(), { type: 'updateOpening', openingId: 'd0', style: 'main-door' });
    roundTrip(good(), { type: 'addOpening', floor: 0, opening: { id: 'w9', kind: 'window', room: 'bed1', side: 'right', offset: 2, width: 4, style: 'sliding-window' } });
    expect(code(() => apply(good(), { type: 'updateOpening', openingId: 'w0', style: 'main-door' }))).toBe('INVALID');
    expect(code(() => apply(good(), { type: 'updateRoom', roomId: 'bed1', style: 'spiral-stair' }))).toBe('INVALID');
    const stair = roundTrip(good(), { type: 'updateRoom', roomId: 'bed1', roomType: 'stair', style: 'dog-legged-stair' });
    expect(stair.layout.floors[0].rooms[1]).toMatchObject({ type: 'stair', style: 'dog-legged-stair' });
    // A stair that becomes another kind of room drops its staircase type; undo restores both.
    const back = roundTrip(stair.layout, { type: 'updateRoom', roomId: 'bed1', roomType: 'bedroom' });
    expect(back.layout.floors[0].rooms[1].style).toBeUndefined();
  });

  it('leaves design validity alone: items and notes never make a plan invalid', () => {
    const l = apply(good(), { type: 'batch', commands: [
      { type: 'addItem', floor: 0, item: { ...bed, x: -50 } },
      { type: 'addNote', floor: 0, note: { id: 'n', x: 0, y: 0, text: 'outside' } },
    ] }).layout;
    expect(validate(l, rules)).toEqual(validate(good(), rules));
  });
});
