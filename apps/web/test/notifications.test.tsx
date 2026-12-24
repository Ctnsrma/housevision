import { describe, it, expect, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { AppRoutes } from '../src/app/App';
import { LiveClient } from '../src/features/live/client';
import { useSession } from '../src/shared/api';
import { fakeGateway, tokens } from './fake-gateway';

const P = '11111111-1111-4111-8111-111111111111';
const me = { id: 'u', name: 'Asha', email: 'a@example.com', emailVerified: true, accountType: 'homeowner', roles: ['user'], createdAt: '2026-12-01T00:00:00Z' };
const n = (id: string, o: Record<string, unknown> = {}) => ({
  id, type: 'mention', projectId: P, title: 'Ravi mentioned you in a comment', body: 'Can the window be wider?', link: `/designs/d1?thread=t1`,
  count: 1, read: false, createdAt: '2026-12-24T06:00:00Z', updatedAt: '2026-12-24T06:00:00Z', ...o,
});
const prefs = [
  { type: 'mention', label: 'Someone mentions you in a comment', mandatory: false, inApp: true, email: 'instant' },
  { type: 'project_deleted', label: 'A project you are in is moved to the trash', mandatory: true, inApp: true, email: 'instant' },
];

/** A socket the test drives. */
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
}
const tick = () => new Promise(r => setTimeout(r, 0));

function Where() { const l = useLocation(); return <output data-testid="where">{l.pathname + l.search}</output>; }
function renderAt(path: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><MemoryRouter initialEntries={[path]}><AppRoutes /><Where /></MemoryRouter></QueryClientProvider>);
}

describe('live client: staying connected for the user (FR-NOT-07)', () => {
  it('connects without a design, passes notification frames, and closes when nothing needs it', async () => {
    FakeSocket.all = [];
    const c = new LiveClient({ url: 'ws://x/realtime', token: async () => 'tok', WebSocketImpl: FakeSocket as unknown as typeof WebSocket, setTimer: (() => 0) as unknown as typeof setTimeout });
    const got: number[] = [];
    c.on(f => { if (f.type === 'notification') got.push(f.unread); });
    const release = c.hold();
    const ws = FakeSocket.all[0];
    ws.open(); await tick();
    ws.deliver({ type: 'ready', connId: 'c1' });
    expect(ws.sent).toEqual([{ type: 'hello', token: 'tok' }]);
    ws.deliver({ type: 'notification', unread: 4 });
    expect(got).toEqual([4]);
    const unwatch = c.watch('d1'); // a design on the same socket
    expect(ws.sent.at(-1)).toEqual({ type: 'join', designId: 'd1' });
    unwatch();
    expect(ws.readyState).toBe(1); // still held
    release(); release(); // twice is harmless
    expect(ws.readyState).toBe(3);
    expect(c.status).toBe('offline');
  });
});

describe('notifications in the web app (FR-NOT-10, 11, 13, 16)', () => {
  it('shows the unread count in the header and updates it from the socket', async () => {
    useSession.getState().setTokens(tokens(1));
    FakeSocket.all = [];
    vi.stubGlobal('WebSocket', FakeSocket);
    fakeGateway({
      'GET /v1/users/me': () => ({ body: me }),
      'GET /v1/projects': () => ({ body: { items: [], nextCursor: null } }),
      'GET /v1/notifications/unread-count': () => ({ body: { unread: 3 } }),
    });
    renderAt('/projects');
    expect(await screen.findByRole('link', { name: 'Notifications, 3 unread' })).toBeInTheDocument();
    await waitFor(() => expect(FakeSocket.all.length).toBe(1));
    const ws = FakeSocket.all[0];
    ws.open(); await act(tick);
    act(() => { ws.deliver({ type: 'ready', connId: 'c1' }); ws.deliver({ type: 'notification', unread: 5 }); });
    expect(await screen.findByRole('link', { name: 'Notifications, 5 unread' })).toBeInTheDocument();
    act(() => ws.deliver({ type: 'notification', unread: 0 }));
    expect(await screen.findByRole('link', { name: 'Notifications' })).toBeInTheDocument();
  });

  it('lists notifications, opens one as read, marks all read and changes channels', async () => {
    useSession.getState().setTokens(tokens(1));
    let items = [n('n1'), n('n2', { type: 'reply', title: '3 new replies in a thread you wrote in', count: 3, read: true, body: '' })];
    let saved: unknown;
    const { calls } = fakeGateway({
      'GET /v1/users/me': () => ({ body: me }),
      'GET /v1/notifications/unread-count': () => ({ body: { unread: items.filter(i => !i.read).length } }),
      'GET /v1/notifications?limit=20': () => ({ body: { items, nextCursor: null, unread: items.filter(i => !i.read).length } }),
      'POST /v1/notifications/n1/read': () => { items = items.map(i => (i.id === 'n1' ? { ...i, read: true } : i)); return { body: items[0] }; },
      'POST /v1/notifications/read-all': () => { items = items.map(i => ({ ...i, read: true })); return { body: { unread: 0 } }; },
      'GET /v1/notifications/preferences': () => ({ body: { types: prefs } }),
      'PUT /v1/notifications/preferences': ({ body }) => { saved = body; return { body: { types: [{ ...prefs[0], email: 'digest' }, prefs[1]] } }; },
      'GET /v1/designs/d1': () => ({ status: 404, body: { title: 'Not found', status: 404 } }),
    });
    renderAt('/notifications');
    const user = userEvent.setup();
    expect(await screen.findByText('1 unread')).toBeInTheDocument();
    expect(screen.getByText('3 new replies in a thread you wrote in')).toBeInTheDocument();
    expect(screen.getByText('Can the window be wider?')).toBeInTheDocument();

    // Preferences: a mandatory type cannot be turned off.
    const mandatoryEmail = await screen.findByRole('combobox', { name: /moved to the trash: email/ });
    expect(within(mandatoryEmail).queryByRole('option', { name: 'Off' })).toBeNull();
    expect(screen.getByRole('checkbox', { name: /moved to the trash: in the app/ })).toBeDisabled();
    await user.selectOptions(screen.getByRole('combobox', { name: /mentions you in a comment: email/ }), 'digest');
    await waitFor(() => expect(saved).toEqual({ types: { mention: { email: 'digest' } } }));

    await user.click(screen.getByRole('button', { name: 'Mark all as read' }));
    expect(await screen.findByText('Nothing unread.')).toBeInTheDocument();
    expect(calls.some(c => c.method === 'POST' && c.path === '/v1/notifications/read-all')).toBe(true);

    items = [n('n1')];
    await user.click(screen.getByRole('checkbox', { name: 'Unread only' }));
    // (the fake ignores the unread filter; the page still asks for it)
    await waitFor(() => expect(calls.some(c => c.path === '/v1/notifications?limit=20&unread=true')).toBe(true));
  });

  it('opening a notification marks it read and goes to its link', async () => {
    useSession.getState().setTokens(tokens(1));
    const { calls } = fakeGateway({
      'GET /v1/users/me': () => ({ body: me }),
      'GET /v1/notifications/unread-count': () => ({ body: { unread: 1 } }),
      'GET /v1/notifications?limit=20': () => ({ body: { items: [n('n1')], nextCursor: null, unread: 1 } }),
      'POST /v1/notifications/n1/read': () => ({ body: n('n1', { read: true }) }),
      'GET /v1/notifications/preferences': () => ({ body: { types: prefs } }),
      'GET /v1/designs/d1': () => ({ status: 404, body: { title: 'Not found', status: 404 } }),
    });
    renderAt('/notifications');
    await userEvent.setup().click(await screen.findByRole('link', { name: /Ravi mentioned you in a comment/ }));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/designs/d1?thread=t1'));
    expect(calls.some(c => c.method === 'POST' && c.path === '/v1/notifications/n1/read')).toBe(true);
  });

  it('unsubscribes from an email link without signing in', async () => {
    useSession.getState().clear();
    const { calls } = fakeGateway({
      'POST /v1/notifications/unsubscribe?token=good': () => ({ body: { type: 'mention', label: 'Someone mentions you in a comment', email: 'off' } }),
      'POST /v1/notifications/unsubscribe?token=bad': () => ({ status: 401, body: { title: 'Authentication required', status: 401, detail: 'this unsubscribe link is not valid' } }),
    });
    renderAt('/unsubscribe?token=good');
    expect(await screen.findByText(/no longer get emails for “Someone mentions you in a comment”/)).toBeInTheDocument();
    expect(calls[0].headers.authorization).toBeUndefined();
  });

  it('says so when the unsubscribe link is not valid', async () => {
    useSession.getState().clear();
    fakeGateway({
      'POST /v1/notifications/unsubscribe?token=bad': () => ({ status: 401, body: { title: 'Authentication required', status: 401, detail: 'this unsubscribe link is not valid' } }),
    });
    renderAt('/unsubscribe?token=bad');
    expect(await screen.findByRole('alert')).toBeInTheDocument();
  });
});
