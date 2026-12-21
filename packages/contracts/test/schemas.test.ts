import { describe, it, expect } from 'vitest';
import { validateLayoutDocument, validateCommand } from '../src';

const layout = {
  schemaVersion: 1, plot: { width: 30, depth: 40, northDeg: 0 }, entranceRoomId: 'living',
  floors: [{ level: 0, rooms: [{ id: 'living', type: 'living', x: 3, y: 5, w: 14, d: 12 }],
    openings: [{ id: 'd0', kind: 'door', room: 'living', side: 'front', offset: 2, width: 3.5 }] }],
};

describe('document schemas', () => {
  it('accepts a layout and rejects malformed ones', () => {
    expect(validateLayoutDocument(layout)).toEqual({ ok: true });
    expect(validateLayoutDocument({ ...layout, schemaVersion: 2 }).ok).toBe(false);
    expect(validateLayoutDocument({ ...layout, extra: 1 }).ok).toBe(false);
    const bad = structuredClone(layout); bad.floors[0].rooms[0].w = 0;
    expect(validateLayoutDocument(bad).ok).toBe(false);
  });
  it('accepts every command type, nested batches included, and rejects unknown or loose ones', () => {
    const cmds = [
      { type: 'addRoom', floor: 0, room: { id: 'k', type: 'kitchen', x: 0, y: 0, w: 8, d: 8 } },
      { type: 'removeRoom', roomId: 'k' }, { type: 'moveRoom', roomId: 'k', x: 1, y: 2 },
      { type: 'resizeRoom', roomId: 'k', x: 1, y: 2, w: 3, d: 4 }, { type: 'updateRoom', roomId: 'k', name: null },
      { type: 'addOpening', floor: 0, opening: { id: 'w', kind: 'window', room: 'k', side: 'rear', offset: 0, width: 3 } },
      { type: 'updateOpening', openingId: 'w', offset: 1 }, { type: 'removeOpening', openingId: 'w' },
      { type: 'addFloor', level: 1 }, { type: 'removeFloor', level: 1 }, { type: 'setEntrance', roomId: 'k' },
    ];
    for (const c of cmds) expect(validateCommand(c), JSON.stringify(c)).toEqual({ ok: true });
    expect(validateCommand({ type: 'batch', label: 'x', commands: [cmds[0], { type: 'batch', commands: [cmds[1]] }] })).toEqual({ ok: true });
    expect(validateCommand({ type: 'explode' }).ok).toBe(false);
    expect(validateCommand({ type: 'moveRoom', roomId: 'k', x: 1 }).ok).toBe(false);
    expect(validateCommand({ type: 'moveRoom', roomId: 'k', x: 1, y: 1, w: 3 }).ok).toBe(false);
    expect(validateCommand({ type: 'removeRoom', roomId: 'has space' }).ok).toBe(false);
    expect(validateCommand({ type: 'batch', commands: [] }).ok).toBe(false);
  });
});
