import { describe, it, expect, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { evaluate, type EvaluationContext, type Layout } from '@housevision/design-engine';
import { DesignPage } from '../src/pages/DesignPage';
import { LiveClient } from '../src/features/live/client';
import { useSession } from '../src/shared/api';
import { fakeGateway, tokens } from './fake-gateway';

/** A WebSocket the test drives: it records what the page sends and delivers frames on demand. */
class FakeSocket {
  static all: FakeSocket[] = [];
  readyState = 0;
  sent: any[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: ((e: { code: number; reason: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly url: string) { FakeSocket.all.push(this); }
  send(text: string) { this.sent.push(JSON.parse(text)); }
  close(code = 1000) { if (this.readyState === 3) return; this.readyState = 3; this.onclose?.({ code, reason: '' }); }
  open() { this.readyState = 1; this.onopen?.(); }
  deliver(frame: object) { this.onmessage?.({ data: JSON.stringify(frame) }); }
  drop(code: number, reason = '') { this.readyState = 3; this.onclose?.({ code, reason }); }
  types() { return this.sent.map(m => m.type); }
}
const tick = () => new Promise(r => setTimeout(r, 0));

describe('live client (ADR-028)', () => {
  const D = 'd1';
  const make = (token: () => Promise<string | null> = async () => 'tok-1') => {
    FakeSocket.all = [];
    const timers: (() => void)[] = [];
    const c = new LiveClient({ url: 'ws://x/realtime', token, WebSocketImpl: FakeSocket as unknown as typeof WebSocket, setTimer: ((f: () => void) => { timers.push(f); return 0; }) as unknown as typeof setTimeout, random: () => 0 });
    return { c, timers, ws: () => FakeSocket.all[FakeSocket.all.length - 1] };
  };

  it('says hello, joins what is watched, and joins again after reconnecting', async () => {
    const { c, timers, ws } = make();
    const seen: string[] = [];
    c.on(f => seen.push(f.type === 'status' ? `status:${f.status}` : f.type));
    const stop = c.watch(D);
    ws().open(); await tick();
    expect(ws().sent).toEqual([{ type: 'hello', token: 'tok-1' }]);
    ws().deliver({ type: 'ready', connId: 'c1' });
    c.select(D, 'kitchen', 0);
    expect(ws().sent.slice(1)).toEqual([{ type: 'join', designId: D }, { type: 'select', designId: D, selection: 'kitchen', floor: 0 }]);
    expect(c.status).toBe('live');

    ws().drop(1006);
    expect(c.status).toBe('connecting');
    timers.shift()!();
    ws().open(); await tick();
    ws().deliver({ type: 'ready', connId: 'c2' });
    expect(ws().types()).toEqual(['hello', 'join', 'select']); // the selection comes back too
    stop();
    expect(ws().types().at(-1)).toBe('leave');
    expect(c.status).toBe('offline');
    expect(seen).toContain('status:connecting');
  });

  it('stops when removed or signed out, and asks for a fresh token after 4401', async () => {
    let token: string | null = 'tok-1';
    const { c, timers, ws } = make(async () => token);
    c.watch(D);
    ws().open(); await tick(); ws().deliver({ type: 'ready', connId: 'c1' });
    token = 'tok-2';
    ws().drop(4401);
    timers.shift()!();
    ws().open(); await tick();
    expect(ws().sent[0]).toEqual({ type: 'hello', token: 'tok-2' });
    ws().deliver({ type: 'ready', connId: 'c2' });
    ws().drop(4403, 'removed from the project');
    expect(c.status).toBe('offline');
    expect(timers).toHaveLength(0);
    c.watch('d2'); // watching again starts over
    token = null;
    ws().open(); await tick();
    expect(c.status).toBe('offline');
  });
});

describe('design page, live (FR-COL-14, 15, 16)', () => {
  const D = '22222222-2222-4222-8222-222222222222', P = '11111111-1111-4111-8111-111111111111';
  const ME = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', RAVI = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const start: Layout = {
    schemaVersion: 1, plot: { width: 30, depth: 40, northDeg: 0 }, entranceRoomId: 'hall',
    floors: [{ level: 0, rooms: [{ id: 'hall', type: 'living', x: 5, y: 5, w: 12, d: 16 }, { id: 'bath', type: 'bathroom', x: 17, y: 5, w: 6, d: 8 }], openings: [] }],
  };
  const context: EvaluationContext = { rules: { setbacks: { front: 5, rear: 3, left: 3, right: 3 }, maxFar: 1.75, minRoomArea: {} }, options: {}, weights: { space: 1 }, parkingArea: 0 };

  it('shows who is here and what they selected, applies their changes, and refreshes on project events', async () => {
    useSession.getState().setTokens(tokens(1));
    FakeSocket.all = [];
    vi.stubGlobal('WebSocket', FakeSocket);
    const versions = vi.fn(() => ({ body: { items: [], nextCursor: null } }));
    fakeGateway({
      'GET /v1/users/me': () => ({ body: { id: ME, name: 'Me' } }),
      [`GET /v1/projects/${P}`]: () => ({ body: { id: P, name: 'House', myRole: 'owner', ownerId: ME, state: 'active', status: 'design_selected' } }),
      [`GET /v1/projects/${P}/members`]: () => ({ body: { items: [
        { userId: ME, displayName: 'Asha', role: 'owner', joinedAt: '' }, { userId: RAVI, displayName: 'Ravi', role: 'architect', joinedAt: '' }] } }),
      [`GET /v1/designs/${D}`]: () => {
        const e = evaluate(start, context);
        return { body: { id: D, projectId: P, focus: 'best-match', scores: e.scores, metrics: e.metrics, totalArea: 0, valid: e.validation.valid, context, head: { revision: 3, layout: start, validation: e.validation, updatedAt: '' } } };
      },
      [`GET /v1/designs/${D}/versions`]: versions,
    });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={qc}><MemoryRouter initialEntries={[`/designs/${D}`]}><Routes>
      <Route path="/designs/:designId" element={<DesignPage />} />
    </Routes></MemoryRouter></QueryClientProvider>);

    await waitFor(() => expect(FakeSocket.all).toHaveLength(1));
    const ws = FakeSocket.all[0];
    expect(ws.url).toMatch(/^ws:\/\/.+\/realtime$/);
    await act(async () => { ws.open(); await tick(); });
    expect(ws.sent[0]).toEqual({ type: 'hello', token: 'access-1' });
    await act(async () => { ws.deliver({ type: 'ready', connId: 'c-me' }); });
    expect(ws.sent.find(m => m.type === 'join')).toEqual({ type: 'join', designId: D });
    await act(async () => {
      ws.deliver({ type: 'presence', designId: D, viewers: [
        { connId: 'c-me', userId: ME, role: 'owner', selection: null, floor: 0 }, { connId: 'c-r', userId: RAVI, role: 'architect', selection: 'bath', floor: 0 }] });
    });
    const here = await screen.findByRole('list', { name: 'Viewing now' });
    expect(within(here).getAllByRole('listitem').map(li => li.textContent)).toEqual(['You', 'Ravi (Architect)']);
    expect(screen.getByText('Live')).toBeInTheDocument();
    expect(document.querySelector('.remote-selections text')?.textContent).toBe('Ravi');

    // Ravi saves a change: it shows without a reload.
    await act(async () => {
      ws.deliver({ type: 'change', projectId: P, designId: D, revision: 4, command: { type: 'updateRoom', roomId: 'bath', name: 'Guest bath' }, actorId: RAVI, clientId: 'tab-ravi12345' });
    });
    expect((await screen.findAllByText('Guest bath')).length).toBeGreaterThan(0);

    // A version saved elsewhere refreshes the list.
    const before = versions.mock.calls.length;
    await act(async () => { ws.deliver({ type: 'event', name: 'design.version_saved', projectId: P, designId: D }); });
    await waitFor(() => expect(versions.mock.calls.length).toBeGreaterThan(before));

    // Losing the connection says so, and keeps the page.
    await act(async () => { ws.drop(1006); });
    expect(screen.getByText('Reconnecting…')).toBeInTheDocument();
    expect(screen.getByText(/edits are kept/)).toBeInTheDocument();
  });
});
