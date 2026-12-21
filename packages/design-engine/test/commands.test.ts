import { describe, it, expect } from 'vitest';
import { apply, CommandError, describeCommand, validate, type Command, type Layout } from '../src';
import { validateCommand, validateLayoutDocument } from '@housevision/contracts';
import { good, rules } from './fixtures';

const code = (f: () => unknown) => { try { f(); return 'ok'; } catch (e) { return (e as CommandError).code; } };
const roundTrip = (l: Layout, c: Command) => {
  const before = structuredClone(l);
  const r = apply(l, c);
  expect(l).toEqual(before); // pure: the input is untouched
  expect(apply(r.layout, r.inverse).layout).toEqual(before);
  return r;
};

describe('commands (FR-EDT-13..18)', () => {
  it('moves and resizes rooms, with exact inverses', () => {
    const m = roundTrip(good(), { type: 'moveRoom', roomId: 'bed1', x: 17, y: 20 });
    expect(m.layout.floors[0].rooms[1]).toMatchObject({ x: 17, y: 20 });
    expect(m.inverse).toEqual({ type: 'moveRoom', roomId: 'bed1', x: 17, y: 5 });
    const r = roundTrip(good(), { type: 'resizeRoom', roomId: 'living', x: 3, y: 5, w: 13, d: 14 });
    expect(r.layout.floors[0].rooms[0]).toMatchObject({ w: 13, d: 14 });
  });

  it('adds, edits and removes rooms; removing a room takes its openings and the inverse restores them in place', () => {
    const add = roundTrip(good(), { type: 'addRoom', floor: 0, room: { id: 'kit', type: 'kitchen', x: 3, y: 17, w: 10, d: 8 } });
    expect(add.layout.floors[0].rooms.map(r => r.id)).toEqual(['living', 'bed1', 'kit']);
    const upd = roundTrip(good(), { type: 'updateRoom', roomId: 'bed1', roomType: 'guest', name: 'Guest room' });
    expect(upd.layout.floors[0].rooms[1]).toMatchObject({ type: 'guest', name: 'Guest room' });
    expect(roundTrip(upd.layout, { type: 'updateRoom', roomId: 'bed1', name: null }).layout.floors[0].rooms[1].name).toBeUndefined();
    const rm = roundTrip(good(), { type: 'removeRoom', roomId: 'living' });
    expect(rm.layout.floors[0].rooms.map(r => r.id)).toEqual(['bed1']);
    expect(rm.layout.floors[0].openings.map(o => o.id)).toEqual(['w1']);
  });

  it('adds, moves, resizes and removes doors and windows (FR-EDT-15)', () => {
    const add = roundTrip(good(), { type: 'addOpening', floor: 0, opening: { id: 'w2', kind: 'window', room: 'bed1', side: 'right', offset: 2, width: 4 } });
    expect(validate(add.layout, rules).valid).toBe(true);
    const mv = roundTrip(good(), { type: 'updateOpening', openingId: 'w1', side: 'front', offset: 5, width: 3 });
    expect(mv.layout.floors[0].openings[3]).toMatchObject({ side: 'front', offset: 5, width: 3 });
    const rm = roundTrip(good(), { type: 'removeOpening', openingId: 'd1' });
    expect(validate(rm.layout, rules).violations.map(v => v.code)).toEqual(['UNREACHABLE']);
  });

  it('adds and removes floors and sets the entrance', () => {
    const f = roundTrip(good(), { type: 'addFloor', level: 1 });
    expect(f.layout.floors.map(x => x.level)).toEqual([0, 1]);
    roundTrip(good(), { type: 'removeFloor', level: 0 });
    const e = roundTrip(good(), { type: 'setEntrance', roomId: 'bed1' });
    expect(e.layout.entranceRoomId).toBe('bed1');
  });

  it('sets and clears finishes, and leaves no trace when cleared (FR-EDT-34)', () => {
    const f = roundTrip(good(), { type: 'setFinish', surface: 'floor', roomId: 'bed1', material: 'wood-laminate' });
    expect(f.layout.floors[0].rooms[1].floorFinish).toBe('wood-laminate');
    const r = roundTrip(f.layout, { type: 'setFinish', surface: 'roof', material: 'clay-roof-tile' });
    expect(r.layout.finishes).toEqual({ roof: 'clay-roof-tile' });
    roundTrip(r.layout, { type: 'setFinish', surface: 'roof', material: 'cement-roof' });
    roundTrip(r.layout, { type: 'removeRoom', roomId: 'bed1' }); // the finish comes back with the room
    expect(validateLayoutDocument(r.layout)).toEqual({ ok: true });
    for (const c of [f.inverse, r.inverse]) expect(validateCommand(c)).toEqual({ ok: true });
    expect(code(() => apply(good(), { type: 'setFinish', surface: 'roof', material: 'marble' }))).toBe('INVALID');
    expect(code(() => apply(good(), { type: 'setFinish', surface: 'floor', roomId: 'ghost', material: 'marble' }))).toBe('NOT_FOUND');
  });

  it('applies a batch atomically with one inverse (AI assistant, multi-step edits)', () => {
    const batch: Command = { type: 'batch', label: 'Add kitchen', commands: [
      { type: 'addRoom', floor: 0, room: { id: 'kit', type: 'kitchen', x: 3, y: 17, w: 10, d: 8 } },
      { type: 'addOpening', floor: 0, opening: { id: 'd2', kind: 'door', room: 'kit', side: 'front', offset: 2, width: 3 } },
      { type: 'addOpening', floor: 0, opening: { id: 'w3', kind: 'window', room: 'kit', side: 'left', offset: 2, width: 3 } },
    ] };
    const r = roundTrip(good(), batch);
    expect(validate(r.layout, rules).valid).toBe(true);
    expect(describeCommand(batch)).toBe('Add kitchen');
    const broken: Command = { type: 'batch', commands: [batch.commands[0], { type: 'moveRoom', roomId: 'ghost', x: 0, y: 0 }] };
    const l = good();
    expect(code(() => apply(l, broken))).toBe('NOT_FOUND');
    expect(l).toEqual(good());
  });

  it('rejects malformed commands without changing anything', () => {
    const l = good();
    expect(code(() => apply(l, { type: 'moveRoom', roomId: 'ghost', x: 1, y: 1 }))).toBe('NOT_FOUND');
    expect(code(() => apply(l, { type: 'addRoom', floor: 0, room: { id: 'bed1', type: 'bedroom', x: 0, y: 0, w: 1, d: 1 } }))).toBe('DUPLICATE_ID');
    expect(code(() => apply(l, { type: 'addRoom', floor: 0, room: { id: 'd1', type: 'bedroom', x: 0, y: 0, w: 1, d: 1 } }))).toBe('DUPLICATE_ID');
    expect(code(() => apply(l, { type: 'addRoom', floor: 3, room: { id: 'n', type: 'bedroom', x: 0, y: 0, w: 1, d: 1 } }))).toBe('NOT_FOUND');
    expect(code(() => apply(l, { type: 'resizeRoom', roomId: 'bed1', x: 0, y: 0, w: 0, d: 5 }))).toBe('INVALID');
    expect(code(() => apply(l, { type: 'moveRoom', roomId: 'bed1', x: Number.NaN, y: 0 }))).toBe('INVALID');
    expect(code(() => apply(l, { type: 'updateOpening', openingId: 'w1', offset: -1 }))).toBe('INVALID');
    expect(code(() => apply(l, { type: 'updateOpening', openingId: 'w1', room: 'ghost' }))).toBe('NOT_FOUND');
    expect(code(() => apply(l, { type: 'addOpening', floor: 0, opening: { id: 'x', kind: 'arch' as never, room: 'bed1', side: 'front', offset: 0, width: 1 } }))).toBe('INVALID');
    expect(code(() => apply(l, { type: 'addFloor', level: 4 }))).toBe('INVALID');
    expect(code(() => apply(l, { type: 'addFloor', level: 0 }))).toBe('DUPLICATE_ID');
    expect(code(() => apply(l, { type: 'addRoom', floor: 0, room: { id: 'has space', type: 'x', x: 0, y: 0, w: 1, d: 1 } }))).toBe('INVALID');
    expect(code(() => apply(l, { type: 'batch', commands: [] }))).toBe('INVALID');
    expect(code(() => apply(l, { type: 'explode' } as never))).toBe('INVALID');
    expect(l).toEqual(good());
  });

  it('round-trips every inverse over random command sequences, all matching the contract schemas (seeded)', () => {
    expect(validateLayoutDocument(good())).toEqual({ ok: true });
    let s = 42;
    const rnd = () => { s = (s * 1103515245 + 12345) % 2 ** 31; return s / 2 ** 31; };
    const pick = <T>(a: T[]) => a[Math.floor(rnd() * a.length)];
    let layout = good();
    let n = 0, applied = 0;
    for (let step = 0; step < 400; step++) {
      const rooms = layout.floors.flatMap(f => f.rooms);
      const openings = layout.floors.flatMap(f => f.openings);
      const candidates: Command[] = [
        { type: 'addRoom', floor: pick(layout.floors).level, room: { id: `r${++n}`, type: pick(['bedroom', 'kitchen', 'store']), x: Math.round(rnd() * 20), y: Math.round(rnd() * 30), w: 4 + Math.round(rnd() * 10), d: 4 + Math.round(rnd() * 10) } },
        { type: 'addFloor', level: Math.floor(rnd() * 4) },
      ];
      if (rooms.length) {
        const r = pick(rooms);
        candidates.push(
          { type: 'moveRoom', roomId: r.id, x: Math.round(rnd() * 20), y: Math.round(rnd() * 30) },
          { type: 'resizeRoom', roomId: r.id, x: r.x, y: r.y, w: 3 + Math.round(rnd() * 12), d: 3 + Math.round(rnd() * 12) },
          { type: 'updateRoom', roomId: r.id, name: rnd() < 0.5 ? null : `Room ${n}` },
          { type: 'removeRoom', roomId: r.id },
          { type: 'setEntrance', roomId: r.id },
          { type: 'addOpening', floor: layout.floors.find(f => f.rooms.includes(r))!.level, opening: { id: `o${++n}`, kind: pick(['door', 'window'] as const), room: r.id, side: pick(['front', 'rear', 'left', 'right'] as const), offset: Math.round(rnd() * 3), width: 1 + Math.round(rnd() * 3) } },
        );
      }
      if (openings.length) {
        const o = pick(openings);
        candidates.push({ type: 'updateOpening', openingId: o.id, offset: Math.round(rnd() * 4) }, { type: 'removeOpening', openingId: o.id });
      }
      if (layout.floors.length > 1) candidates.push({ type: 'removeFloor', level: pick(layout.floors).level });
      const c = pick(candidates);
      try {
        const r = roundTrip(layout, c);
        // The contract schemas accept everything the engine produces (packages/contracts/schemas).
        expect(validateCommand(c)).toEqual({ ok: true });
        expect(validateCommand(r.inverse)).toEqual({ ok: true });
        expect(validateLayoutDocument(r.layout)).toEqual({ ok: true });
        layout = r.layout;
        applied++;
      } catch (e) { if (!(e instanceof CommandError)) throw e; }
      validate(layout, rules); // never throws, whatever the edit made of the layout
    }
    expect(applied).toBeGreaterThan(300); // the sequence really edits, it does not just bounce off errors
  });
});
