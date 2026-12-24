import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { apply, evaluate, rebase, rewind, type Command, type EvaluationContext, type Layout } from '@housevision/design-engine';
import { EditSession, type SessionIO } from '../src/features/edit-design/session';
import { ApiError } from '../src/shared/api';

const layout: Layout = {
  schemaVersion: 1, plot: { width: 40, depth: 40, northDeg: 0 }, entranceRoomId: 'a',
  floors: [{ level: 0, rooms: [{ id: 'a', type: 'store', x: 5, y: 5, w: 8, d: 8 }, { id: 'b', type: 'store', x: 20, y: 5, w: 8, d: 8 }], openings: [] }],
};
const context: EvaluationContext = { rules: { setbacks: { front: 5, rear: 3, left: 3, right: 3 }, maxFar: 1.75, minRoomArea: {} }, options: {}, weights: { space: 1 }, parkingArea: 0 };
const move = (id: string, x: number): Command => ({ type: 'moveRoom', roomId: id, x, y: 5 });
const x = (e: EditSession, id: string) => e.getState().layout.floors[0].rooms.find(r => r.id === id)!.x;

/**
 * design-svc as ADR-028 describes it: one order of commands, rebasing a stale one when it touches other elements,
 * and every saved command pushed to everyone watching (realtime-gateway), a little later.
 */
function server() {
  const s = { revision: 0, layout, log: [] as { revision: number; inverse: Command }[], watchers: [] as EditSession[], offline: false, pushDelay: 30 };
  const io = (): SessionIO => ({
    send: async (base, command, clientId) => {
      await new Promise(r => setTimeout(r, 10));
      if (s.offline) throw new ApiError({ title: 'Network error', status: 0 });
      let next;
      if (base === s.revision) next = apply(s.layout, command);
      else {
        const r = rebase(rewind(s.layout, s.log.filter(e => e.revision > base).map(e => e.inverse)), s.layout, command);
        if (!r.ok) throw new ApiError({ title: 'Conflict', status: 409 });
        next = r.result;
      }
      s.layout = next.layout;
      s.revision++;
      s.log.push({ revision: s.revision, inverse: next.inverse });
      const change = { revision: s.revision, command, clientId };
      setTimeout(() => { for (const w of s.watchers) w.remote(change); }, s.pushDelay);
      return { revision: s.revision, ...evaluate(s.layout, context), ...(base !== s.revision - 1 ? { rebased: true } : {}) };
    },
    reload: async () => ({ revision: s.revision, layout: s.layout }),
  });
  const session = () => { const e = new EditSession({ revision: s.revision, layout: s.layout }, context, io(), 50); s.watchers.push(e); return e; };
  return Object.assign(s, { session });
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('editing together (FR-COL-14, 17, 18, 19; ADR-028)', () => {
  it('shows each person the other\'s saved changes, and both end with the server\'s design', async () => {
    const s = server(), ana = s.session(), ravi = s.session();
    ana.execute(move('a', 6));
    await vi.advanceTimersByTimeAsync(200);
    expect(x(ravi, 'a')).toBe(6); // pushed and applied, no reload
    expect(ravi.getState().revision).toBe(1);
    expect(ana.getState().revision).toBe(1); // its own echo ignored
    // Both edit different rooms at the same moment.
    ana.execute(move('a', 7));
    ravi.execute(move('b', 22));
    await vi.advanceTimersByTimeAsync(1000);
    for (const e of [ana, ravi]) {
      expect(e.getState()).toMatchObject({ revision: s.revision, status: 'saved', notice: null });
      expect(e.getState().layout).toEqual(s.layout);
    }
    expect([x(ana, 'a'), x(ana, 'b')]).toEqual([7, 22]);
  });

  it('undo reverses only your own change, after others have edited', async () => {
    const s = server(), ana = s.session(), ravi = s.session();
    ana.execute(move('a', 9));
    await vi.advanceTimersByTimeAsync(200);
    ravi.execute(move('b', 25));
    await vi.advanceTimersByTimeAsync(200);
    expect(ravi.getState().canUndo).toBe(true);
    ana.undo();
    await vi.advanceTimersByTimeAsync(500);
    expect([x(ana, 'a'), x(ana, 'b')]).toEqual([5, 25]);
    expect(ravi.getState().layout).toEqual(s.layout);
    expect(ana.getState().canUndo).toBe(false);
  });

  it('refuses the later of two changes to the same room and shows the saved one', async () => {
    const s = server(), ana = s.session(), ravi = s.session();
    s.pushDelay = 500; // both send before either hears of the other
    ana.execute(move('a', 10));
    ravi.execute(move('a', 12));
    await vi.advanceTimersByTimeAsync(2000);
    expect(s.revision).toBe(1);
    expect(x(ana, 'a')).toBe(10);
    expect(x(ravi, 'a')).toBe(10);
    expect(ravi.getState().notice).toMatch(/changed the same thing/);
  });

  it('keeps edits made offline and saves them on top of what others did meanwhile', async () => {
    const s = server(), ana = s.session(), ravi = s.session();
    s.offline = true;
    ana.execute(move('a', 11));
    await vi.advanceTimersByTimeAsync(100);
    expect(ana.getState().status).toBe('retrying');
    s.offline = false;
    s.watchers.splice(s.watchers.indexOf(ana), 1); // ana hears nothing while away
    ravi.execute(move('b', 30));
    await vi.advanceTimersByTimeAsync(200);
    s.watchers.push(ana);
    await vi.advanceTimersByTimeAsync(20_000); // ana's retry
    expect(s.layout.floors[0].rooms.map(r => r.x)).toEqual([11, 30]);
    expect(ana.getState()).toMatchObject({ status: 'saved', revision: s.revision });
    expect(ana.getState().layout).toEqual(s.layout);
    expect(ravi.getState().layout).toEqual(s.layout);
  });
});
