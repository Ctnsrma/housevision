import { randomUUID } from 'node:crypto';
import { validateRealtime } from '@housevision/contracts';
import { ProblemError, type AuthUser, type Logger, type Role } from '@housevision/shared';
import type { AccessClient } from './access.js';
import type { Bus } from './bus.js';
import type { PresenceStore, Viewer } from './presence.js';

/** What the hub needs of a WebSocket. */
export interface Socket { send(text: string): void; close(code: number, reason: string): void; readonly bufferedAmount?: number }

export interface HubDeps {
  verify: (token: string) => Promise<AuthUser>;
  access: AccessClient;
  presence: PresenceStore;
  bus: Bus;
  logger: Logger;
  maxConnectionsPerUser: number;
  now?: () => number;
}

/** Close codes the web app acts on (ADR-028). 4401: sign in again; 4403: access removed; others: reconnect. */
export const CLOSE = {
  unauthorized: 4401, forbidden: 4403, protocol: 4400, tooMany: 4429, slow: 4408, shutdown: 1001,
} as const;

const HELLO_TIMEOUT_MS = 10_000;
const MAX_ROOMS = 4;
const RATE_PER_S = 20, BURST = 40;
const MAX_BUFFERED = 1 << 20;
/** Project events the page refreshes for; member events also change who may watch. */
export const EVENT_BINDINGS = [
  'member.added', 'member.removed', 'member.role_changed', 'design.version_saved', 'design.version_approved',
  'review.requested', 'review.closed', 'comment.added', 'project.archived', 'project.deleted', 'project.restored',
];

interface Room { projectId: string; role: Role; selection: string | null; floor?: number }
interface Conn {
  id: string; socket: Socket;
  user?: { userId: string; exp: number };
  /** The latest access token, forwarded when joining a design (ADR-003: no service credentials). */
  token?: string;
  rooms: Map<string, Room>;
  tokens: number; refilled: number;
  helloTimer?: ReturnType<typeof setTimeout>;
}

/** `exp` of a token the verifier accepted, in ms. */
export function tokenExpiry(token: string): number {
  try {
    const p = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()) as { exp?: number };
    return typeof p.exp === 'number' ? p.exp * 1000 : 0;
  } catch { return 0; }
}

/**
 * Sockets, rooms and presence of one gateway instance (FR-COL-14, 15, 16). Edits never come through here: they are
 * commands to design-svc, which publishes each saved one; the hub only passes them on to the people watching.
 */
export class Hub {
  private conns = new Map<string, Conn>();
  private watchers = new Map<string, Set<Conn>>(); // designId -> local connections
  private readonly now: () => number;

  constructor(private readonly d: HubDeps) {
    this.now = d.now ?? Date.now;
  }

  async start() {
    await this.d.bus.subscribe((designId, msg) => { void this.fromBus(designId, msg); });
    await this.d.bus.subscribeUsers((userId, msg) => this.toUser(userId, msg));
  }

  get size() { return this.conns.size; }

  open(socket: Socket): string {
    const c: Conn = { id: randomUUID(), socket, rooms: new Map(), tokens: BURST, refilled: this.now() };
    c.helloTimer = setTimeout(() => this.drop(c, CLOSE.unauthorized, 'no hello'), HELLO_TIMEOUT_MS);
    this.conns.set(c.id, c);
    return c.id;
  }

  async message(connId: string, text: string) {
    const c = this.conns.get(connId);
    if (!c) return;
    if (!this.allow(c)) return this.drop(c, CLOSE.tooMany, 'too many messages');
    let msg: unknown;
    try { msg = JSON.parse(text); } catch { return this.drop(c, CLOSE.protocol, 'not JSON'); }
    if (!validateRealtime('client', msg).ok) return this.drop(c, CLOSE.protocol, 'unknown message');
    const m = msg as { type: string; token?: string; designId?: string; selection?: string | null; floor?: number };
    try {
      if (m.type === 'ping') return this.send(c, { type: 'pong' });
      if (m.type === 'hello' || m.type === 'auth') return await this.auth(c, m.type, m.token!);
      if (!c.user) return this.drop(c, CLOSE.unauthorized, 'say hello first');
      if (this.now() >= c.user.exp) return this.drop(c, CLOSE.unauthorized, 'token expired');
      if (m.type === 'join') return await this.join(c, m.designId!);
      if (m.type === 'leave') return await this.leave(c, m.designId!);
      if (m.type === 'select') return await this.select(c, m.designId!, m.selection ?? null, m.floor);
    } catch (err) {
      this.d.logger.warn({ err, connId }, 'realtime message failed');
      this.send(c, { type: 'error', message: err instanceof ProblemError ? err.message : 'something went wrong', ...(m.designId ? { designId: m.designId } : {}) });
    }
  }

  async closed(connId: string) {
    const c = this.conns.get(connId);
    if (!c) return;
    clearTimeout(c.helloTimer);
    this.conns.delete(connId);
    for (const designId of [...c.rooms.keys()]) await this.leave(c, designId);
  }

  /**
   * Every few seconds: refresh this instance's viewers in the shared presence, and close sockets whose token ran out
   * without a renewal (the web app renews before expiry).
   */
  async tick() {
    const now = this.now();
    for (const c of [...this.conns.values()]) {
      if (c.user && now >= c.user.exp) { this.drop(c, CLOSE.unauthorized, 'token expired'); continue; }
      for (const [designId, r] of c.rooms) await this.d.presence.put(designId, this.viewer(c, r), now);
    }
  }

  /** A project event from the broker; every instance gets every event (broadcast queue). */
  async onEvent(evt: { type: string; data: Record<string, unknown> }) {
    const projectId = evt.data.projectId as string | undefined;
    if (!projectId) return;
    const designId = typeof evt.data.designId === 'string' ? evt.data.designId : undefined;
    const userId = evt.data.userId as string | undefined;
    const touched = new Set<string>();
    for (const c of this.conns.values()) {
      const rooms = [...c.rooms].filter(([, r]) => r.projectId === projectId);
      if (!rooms.length) continue;
      if (evt.type === 'member.removed' && c.user?.userId === userId) {
        // ADR-003: a removed member stops seeing the design at once.
        for (const [id] of rooms) { this.send(c, { type: 'error', message: 'you are no longer a member of this project', designId: id }); await this.leave(c, id); }
        if (!c.rooms.size) this.drop(c, CLOSE.forbidden, 'removed from the project');
        continue;
      }
      if (evt.type === 'project.deleted') {
        for (const [id] of rooms) await this.leave(c, id);
      }
      if (evt.type === 'member.role_changed' && c.user?.userId === userId && typeof evt.data.role === 'string') {
        for (const [id, r] of rooms) { r.role = evt.data.role as Role; await this.d.presence.put(id, this.viewer(c, r), this.now()); touched.add(id); }
      }
      this.send(c, { type: 'event', name: evt.type, projectId, ...(designId ? { designId } : {}) });
    }
    for (const id of touched) await this.presenceChanged(id);
  }

  async shutdown() {
    for (const c of [...this.conns.values()]) { this.drop(c, CLOSE.shutdown, 'restarting'); await this.closed(c.id); }
  }

  // ---------------------------------------------------------------------------------------------------------------

  private async auth(c: Conn, type: 'hello' | 'auth', token: string) {
    if (type === 'hello' && c.user) return this.drop(c, CLOSE.protocol, 'hello twice');
    let user: AuthUser;
    try { user = await this.d.verify(token); } catch { return this.drop(c, CLOSE.unauthorized, 'invalid or expired access token'); }
    // A scoped token (an AI agent's) is not a person in the room.
    if (user.scope) return this.drop(c, CLOSE.forbidden, 'scoped tokens cannot watch designs');
    if (c.user && c.user.userId !== user.userId) return this.drop(c, CLOSE.protocol, 'a different user');
    if (!c.user) {
      const mine = [...this.conns.values()].filter(x => x.user?.userId === user.userId).length;
      if (mine >= this.d.maxConnectionsPerUser) return this.drop(c, CLOSE.tooMany, 'too many connections');
    }
    clearTimeout(c.helloTimer);
    c.user = { userId: user.userId, exp: tokenExpiry(token) };
    c.token = token;
    if (type === 'hello') this.send(c, { type: 'ready', connId: c.id });
  }

  private async join(c: Conn, designId: string) {
    if (c.rooms.has(designId)) return;
    if (c.rooms.size >= MAX_ROOMS) throw new ProblemError(429, 'too-many', 'Too many', 'watching too many designs at once');
    const { projectId, role } = await this.d.access.design(designId, c.token!);
    if (!this.conns.has(c.id)) return; // closed while checking
    const room: Room = { projectId, role, selection: null };
    c.rooms.set(designId, room);
    let set = this.watchers.get(designId);
    if (!set) this.watchers.set(designId, set = new Set());
    set.add(c);
    await this.d.presence.put(designId, this.viewer(c, room), this.now());
    this.send(c, { type: 'joined', designId, projectId });
    await this.presenceChanged(designId);
  }

  private async leave(c: Conn, designId: string) {
    if (!c.rooms.delete(designId)) return;
    const set = this.watchers.get(designId);
    set?.delete(c);
    if (set && !set.size) this.watchers.delete(designId);
    await this.d.presence.remove(designId, c.id);
    await this.presenceChanged(designId);
  }

  private async select(c: Conn, designId: string, selection: string | null, floor?: number) {
    const r = c.rooms.get(designId);
    if (!r) return;
    if (r.selection === selection && r.floor === floor) return;
    r.selection = selection;
    r.floor = floor;
    await this.d.presence.put(designId, this.viewer(c, r), this.now());
    await this.presenceChanged(designId);
  }

  private viewer(c: Conn, r: Room): Viewer {
    return { connId: c.id, userId: c.user!.userId, role: r.role, selection: r.selection, ...(r.floor !== undefined ? { floor: r.floor } : {}) };
  }

  /** Tell every instance; each sends the list to its own watchers. */
  private presenceChanged(designId: string) { return this.d.bus.publish(designId, { type: 'presence' }); }

  private async fromBus(designId: string, msg: unknown) {
    const set = this.watchers.get(designId);
    if (!set?.size) return;
    const type = (msg as { type?: unknown })?.type;
    if (type === 'presence') {
      const viewers = await this.d.presence.list(designId, this.now());
      for (const c of set) this.send(c, { type: 'presence', designId, viewers });
    } else if (type === 'change' && validateRealtime('liveChange', msg).ok) {
      for (const c of set) this.send(c, msg as object);
    }
  }

  /** The unread count from notification-svc goes to every signed-in socket of that user, in a room or not (FR-NOT-07). */
  private toUser(userId: string, msg: unknown) {
    if (!validateRealtime('userNotice', msg).ok || (msg as { userId: string }).userId !== userId) return;
    const unread = (msg as { unread: number }).unread;
    for (const c of this.conns.values()) if (c.user?.userId === userId) this.send(c, { type: 'notification', unread });
  }

  private send(c: Conn, msg: object) {
    if ((c.socket.bufferedAmount ?? 0) > MAX_BUFFERED) return this.drop(c, CLOSE.slow, 'not keeping up');
    try { c.socket.send(JSON.stringify(msg)); } catch { /* closing */ }
  }

  private drop(c: Conn, code: number, reason: string) {
    clearTimeout(c.helloTimer);
    try { c.socket.close(code, reason); } catch { /* already closed */ }
  }

  private allow(c: Conn) {
    const now = this.now();
    c.tokens = Math.min(BURST, c.tokens + ((now - c.refilled) / 1000) * RATE_PER_S);
    c.refilled = now;
    if (c.tokens < 1) return false;
    c.tokens--;
    return true;
  }
}
