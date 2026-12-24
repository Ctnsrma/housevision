import { describe, it, expect } from 'vitest';
import { apply, rebase, rewind, touched, type Command } from '../src';
import { good } from './fixtures';

describe('rebase (FR-COL-17, ADR-028)', () => {
  const base = good();
  const theirs: Command = { type: 'updateRoom', roomId: 'bed1', name: 'Guest' };
  const head = apply(base, theirs).layout;

  it('puts a change on unrelated elements on top of the newer head, keeping both', () => {
    const r = rebase(base, head, { type: 'updateOpening', openingId: 'w0', width: 3 });
    if (!r.ok) throw new Error(r.reason);
    expect(r.result.layout.floors[0].rooms.find(x => x.id === 'bed1')!.name).toBe('Guest');
    expect(r.result.layout.floors[0].openings.find(o => o.id === 'w0')!.width).toBe(3);
    // Its inverse undoes only this change, on the head it was applied to.
    expect(apply(r.result.layout, r.result.inverse).layout).toEqual(head);
  });

  it('refuses when both changed the same element, or the change no longer applies', () => {
    expect(rebase(base, head, { type: 'moveRoom', roomId: 'bed1', x: 17, y: 6 })).toEqual({ ok: false, reason: 'overlap', elements: ['room:bed1'] });
    const gone = apply(base, { type: 'removeOpening', openingId: 'w1' }).layout;
    const r = rebase(base, gone, { type: 'updateOpening', openingId: 'w1', width: 3 });
    expect(r).toMatchObject({ ok: false, reason: 'overlap' });
    expect(rebase(base, head, { type: 'moveRoom', roomId: 'nope', x: 1, y: 1 })).toMatchObject({ ok: false, reason: 'refused' });
    // A stale undo: a no-op on the old layout, but it would move their room back on the new one.
    const moved = apply(base, { type: 'moveRoom', roomId: 'bed1', x: 17, y: 6 });
    expect(rebase(base, moved.layout, moved.inverse)).toEqual({ ok: false, reason: 'overlap', elements: ['room:bed1'] });
  });

  it('gives the same result in either order when the changes do not overlap', () => {
    const mine: Command = { type: 'setFinish', surface: 'roof', material: 'clay-roof-tile' };
    const a = rebase(base, head, mine), b = rebase(base, apply(base, mine).layout, theirs);
    if (!a.ok || !b.ok) throw new Error('refused');
    expect(a.result.layout).toEqual(b.result.layout);
  });

  it('rewinds a head to an older revision with the logged inverses', () => {
    const c1: Command = { type: 'moveRoom', roomId: 'bed1', x: 17, y: 6 }, s1 = apply(base, c1);
    const s2 = apply(s1.layout, { type: 'updateRoom', roomId: 'living', name: 'Hall' });
    expect(rewind(s2.layout, [s1.inverse, s2.inverse])).toEqual(base);
    expect(touched(base, s2.layout)).toEqual(new Set(['room:bed1', 'room:living']));
  });
});
