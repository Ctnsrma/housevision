import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { apply, evaluate, type Command, type EvaluationContext, type Layout } from '@housevision/design-engine';
import { EditSession, type Head, type SessionIO } from '../src/features/edit-design/session';
import { editRights } from '../src/features/edit-design/permissions';
import { ApiError } from '../src/shared/api';

const layout: Layout = {
  schemaVersion: 1, plot: { width: 30, depth: 40, northDeg: 0 }, entranceRoomId: 'a',
  floors: [{ level: 0, rooms: [{ id: 'a', type: 'store', x: 5, y: 5, w: 10, d: 10 }], openings: [] }],
};
const context: EvaluationContext = { rules: { setbacks: { front: 5, rear: 3, left: 3, right: 3 }, maxFar: 1.75, minRoomArea: {} }, options: {}, weights: { space: 1 }, parkingArea: 0 };
const move = (x: number): Command => ({ type: 'moveRoom', roomId: 'a', x, y: 5 });

/** A server that applies commands for real, so the test proves both sides end with the same document. */
function server() {
  const s = { head: { revision: 0, layout } as Head, sent: [] as Command[], fail: [] as number[] };
  const io = {
    send: async (base: number, command: Command) => {
      await new Promise(r => setTimeout(r, 20));
      const status = s.fail.shift();
      if (status !== undefined) throw new ApiError({ title: 'no', status, detail: 'refused' });
      if (base !== s.head.revision) throw new ApiError({ title: 'Conflict', status: 409 });
      s.sent.push(command);
      s.head = { revision: base + 1, layout: apply(s.head.layout, command).layout };
      return { revision: s.head.revision, ...evaluate(s.head.layout, context) };
    },
    reload: async () => s.head, onSaved: vi.fn<NonNullable<SessionIO['onSaved']>>(),
  } satisfies SessionIO;
  return Object.assign(s, { io });
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('edit session (FR-EDT-18, 19, 38, 42)', () => {
  it('applies at once, saves the first edit straight away and a burst as one batch', async () => {
    const s = server(), e = new EditSession(s.head, context, s.io);
    e.execute(move(6));
    expect(e.getState()).toMatchObject({ status: 'saving', canUndo: true });
    expect(e.getState().layout.floors[0].rooms[0].x).toBe(6);
    await vi.advanceTimersByTimeAsync(1);
    for (const x of [7, 8, 9]) e.execute(move(x));
    await vi.advanceTimersByTimeAsync(2000);
    expect(s.sent).toEqual([move(6), { type: 'batch', commands: [move(7), move(8), move(9)] }]);
    expect(e.getState()).toMatchObject({ status: 'saved', revision: 2 });
    expect(s.head.layout).toEqual(e.getState().layout);
    expect(s.io.onSaved).toHaveBeenCalledTimes(1); // only when nothing is waiting
  });

  it('undoes and redoes at least 100 actions, and the server follows', async () => {
    const s = server(), e = new EditSession(s.head, context, s.io);
    for (let i = 1; i <= 120; i++) e.execute(move(i / 10));
    for (let i = 0; i < 120; i++) e.undo();
    expect(e.getState()).toMatchObject({ layout, canUndo: false, canRedo: true });
    e.undo(); // nothing left: harmless
    for (let i = 0; i < 3; i++) e.redo();
    await vi.advanceTimersByTimeAsync(3000);
    expect(s.head.layout).toEqual(e.getState().layout);
    expect(s.head.layout.floors[0].rooms[0].x).toBe(0.3);
  });

  it('judges each edit before the server answers', () => {
    const s = server(), e = new EditSession(s.head, context, s.io);
    e.execute(move(-4));
    expect(e.getState().evaluation.validation.violations.map(v => v.code)).toContain('SETBACK');
  });

  it('keeps edits through an outage and sends them in order when it ends', async () => {
    const s = server(), e = new EditSession(s.head, context, s.io);
    s.fail = [0, 503, 429];
    e.execute(move(6));
    await vi.advanceTimersByTimeAsync(100);
    expect(e.getState().status).toBe('retrying');
    e.execute(move(7));
    await expect(e.settled()).rejects.toThrow(/not saved/);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(e.getState().status).toBe('saved');
    expect(s.head.layout.floors[0].rooms[0].x).toBe(7);
  });

  it('goes back to the server\'s layout when it refuses or someone else edited, and says so', async () => {
    const s = server(), e = new EditSession(s.head, context, s.io);
    s.fail = [403];
    e.execute(move(6));
    await vi.advanceTimersByTimeAsync(100);
    expect(e.getState()).toMatchObject({ layout, status: 'saved', canUndo: false, notice: expect.stringMatching(/not saved: refused/) });
    s.head = { revision: 5, layout: apply(layout, move(12)).layout };
    e.execute(move(7));
    await vi.advanceTimersByTimeAsync(2000);
    expect(e.getState()).toMatchObject({ revision: 5, notice: expect.stringMatching(/changed the same thing/) });
    expect(e.getState().layout.floors[0].rooms[0].x).toBe(12);
  });

  it('takes a newer layout only when it has nothing waiting', () => {
    const s = server(), e = new EditSession(s.head, context, s.io);
    const newer = { revision: 3, layout: apply(layout, move(9)).layout };
    e.execute(move(6)); e.adopt(newer);
    expect(e.getState().layout.floors[0].rooms[0].x).toBe(6);
    const idle = new EditSession(s.head, context, s.io); idle.adopt(newer);
    expect(idle.getState().revision).toBe(3);
  });

  it('explains a command that makes no sense instead of throwing', () => {
    const s = server(), e = new EditSession(s.head, context, s.io);
    expect(e.execute({ type: 'removeRoom', roomId: 'ghost' })).toBe(false);
    expect(e.getState()).toMatchObject({ notice: 'room ghost not found', status: 'saved' });
  });
});

it('shows controls by role and project state (ROLES.md Matrix 2, 3; FR-EDT-46)', () => {
  const p = (myRole: string, status = 'draft', state = 'active') => ({ myRole, status, state }) as Parameters<typeof editRights>[0];
  expect(editRights(p('owner'))).toEqual({
    structure: true, openings: true, materials: true, furniture: true, electrical: true, plumbing: true, annotations: true,
    any: true, saveVersion: true, estimate: true, prices: true,
  });
  expect(editRights(p('owner', 'approved'))).toMatchObject({ any: false, estimate: true, prices: false });
  expect(editRights(p('technician'))).toMatchObject({ prices: true, estimate: true });
  expect(editRights(p('designer'))).toMatchObject({ structure: false, openings: false, materials: true, furniture: true, electrical: false, annotations: true, any: true, prices: false });
  // A Technician draws services and notes (Matrix 2), so the editor opens for them too.
  expect(editRights(p('technician'))).toMatchObject({ structure: false, materials: false, furniture: false, electrical: true, plumbing: true, annotations: true, any: true, saveVersion: true });
  expect(editRights(p('architect'))).toMatchObject({ structure: true, furniture: false, electrical: false, annotations: true });
  for (const x of [p('viewer'), p('owner', 'approved'), p('owner', 'draft', 'archived'), undefined]) expect(editRights(x)).toMatchObject({ any: false, saveVersion: false });
  for (const x of [p('viewer'), p('owner', 'draft', 'archived'), undefined]) expect(editRights(x)).toMatchObject({ estimate: false, prices: false });
});
