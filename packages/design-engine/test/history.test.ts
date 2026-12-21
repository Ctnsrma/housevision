import { describe, it, expect } from 'vitest';
import { History } from '../src';
import { good } from './fixtures';

describe('History (FR-EDT-18, 19)', () => {
  it('undoes and redoes in order', () => {
    const h = new History();
    let l = good();
    l = h.execute(l, { type: 'moveRoom', roomId: 'bed1', x: 17, y: 6 }, 'ana').layout;
    l = h.execute(l, { type: 'moveRoom', roomId: 'bed1', x: 17, y: 7 }, 'ana').layout;
    let u = h.undo(l, 'ana'); if (u.status !== 'done') throw new Error(u.status); l = u.layout;
    expect(l.floors[0].rooms[1].y).toBe(6);
    u = h.undo(l, 'ana'); if (u.status !== 'done') throw new Error(u.status); l = u.layout;
    expect(l).toEqual(good());
    expect(h.undo(l, 'ana')).toEqual({ status: 'empty' });
    const r = h.redo(l, 'ana'); if (r.status !== 'done') throw new Error(r.status);
    expect(r.layout.floors[0].rooms[1].y).toBe(6);
    expect(h.canRedo('ana')).toBe(true);
  });

  it('a new action clears the redo chain', () => {
    const h = new History();
    let l = h.execute(good(), { type: 'moveRoom', roomId: 'bed1', x: 17, y: 6 }, 'ana').layout;
    const u = h.undo(l, 'ana'); if (u.status !== 'done') throw new Error(); l = u.layout;
    h.execute(l, { type: 'updateRoom', roomId: 'bed1', name: 'Mine' }, 'ana');
    expect(h.canRedo('ana')).toBe(false);
  });

  it('undo reverses only the caller\'s own actions, keeping collaborators\' later edits', () => {
    const h = new History();
    let l = h.execute(good(), { type: 'moveRoom', roomId: 'bed1', x: 17, y: 6 }, 'ana').layout;
    l = h.execute(l, { type: 'updateRoom', roomId: 'living', name: 'Hall' }, 'ben').layout;
    const u = h.undo(l, 'ana'); if (u.status !== 'done') throw new Error();
    expect(u.layout.floors[0].rooms[1].y).toBe(5);
    expect(u.layout.floors[0].rooms[0].name).toBe('Hall');
    expect(h.canUndo('ana')).toBe(false);
    expect(h.canUndo('ben')).toBe(true);
  });

  it('reports a conflict when a collaborator removed what the action touched', () => {
    const h = new History();
    let l = h.execute(good(), { type: 'moveRoom', roomId: 'bed1', x: 17, y: 6 }, 'ana').layout;
    l = h.execute(l, { type: 'removeRoom', roomId: 'bed1' }, 'ben').layout;
    const u = h.undo(l, 'ana');
    expect(u).toMatchObject({ status: 'conflict', error: { code: 'NOT_FOUND' } });
    expect(h.canUndo('ana')).toBe(false);
  });

  it('keeps at least the last 100 actions per actor', () => {
    const h = new History(100);
    let l = good();
    for (let i = 1; i <= 130; i++) l = h.execute(l, { type: 'moveRoom', roomId: 'bed1', x: 17, y: 5 + i / 100 }, 'ana').layout;
    h.execute(l, { type: 'updateRoom', roomId: 'living', name: 'B' }, 'ben');
    expect(h.entries('ana')).toHaveLength(100);
    expect(h.entries('ben')).toHaveLength(1);
    let undone = 0;
    while (true) { const u = h.undo(l, 'ana'); if (u.status !== 'done') break; l = u.layout; undone++; }
    expect(undone).toBe(100);
    expect(l.floors[0].rooms[1].y).toBeCloseTo(5.3);
  });

  it('records nothing when a command cannot apply', () => {
    const h = new History();
    expect(() => h.execute(good(), { type: 'removeRoom', roomId: 'ghost' }, 'ana')).toThrow(/not found/);
    expect(h.canUndo('ana')).toBe(false);
  });
});
