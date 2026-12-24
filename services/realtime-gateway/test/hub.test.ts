import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { generateKeyPair, SignJWT } from 'jose';
import { validateRealtime } from '@housevision/contracts';
import { createLogger, createTokenVerifier, ProblemError, TOKEN_AUDIENCE, TOKEN_ISSUER, type Role } from '@housevision/shared';
import { CLOSE, Hub, tokenExpiry, type Socket } from '../src/hub.js';
import { MemoryBus } from '../src/bus.js';
import { MemoryPresence } from '../src/presence.js';
import { createHttpAccessClient, type AccessClient } from '../src/access.js';
import { readConfig } from '../src/config.js';

const { publicKey, privateKey } = await generateKeyPair('EdDSA', { crv: 'Ed25519' });
const D = '22222222-2222-4222-8222-222222222222', D2 = '33333333-3333-4333-8333-333333333333', P = '11111111-1111-4111-8111-111111111111';
const logger = createLogger({ service: 'test', level: 'silent' });

async function token(sub: string, o: { exp?: string; scope?: string } = {}) {
  return new SignJWT({ sid: crypto.randomUUID(), roles: ['user'], acct: 'homeowner', ev: true, ...(o.scope ? { scope: o.scope } : {}) })
    .setProtectedHeader({ alg: 'EdDSA' }).setSubject(sub).setIssuer(TOKEN_ISSUER).setAudience(TOKEN_AUDIENCE)
    .setIssuedAt().setExpirationTime(o.exp ?? '5m').sign(privateKey);
}

class FakeSocket implements Socket {
  sent: any[] = [];
  closedWith?: { code: number; reason: string };
  bufferedAmount = 0;
  send(text: string) {
    const m = JSON.parse(text);
    expect(validateRealtime('server', m), text).toEqual({ ok: true }); // every frame matches the contract
    this.sent.push(m);
  }
  close(code: number, reason: string) { this.closedWith ??= { code, reason }; }
  last(type: string) { return [...this.sent].reverse().find(m => m.type === type); }
}

/** Members by user id; anyone else gets 404, as design-svc answers. */
class FakeAccess implements AccessClient {
  roles = new Map<string, Role>();
  constructor(private readonly users: Map<string, string>) {}
  async design(designId: string, tok: string) {
    const userId = this.users.get(tok);
    const role = userId && this.roles.get(userId);
    if (!role || ![D, D2].includes(designId)) throw new ProblemError(404, 'not-found', 'Not found', 'design not found');
    return { projectId: P, role };
  }
}

const flush = () => new Promise(r => setTimeout(r, 5));

describe('realtime hub (FR-COL-14, 15, 16; ADR-028)', () => {
  let now: number;
  let bus: MemoryBus, presence: MemoryPresence, access: FakeAccess, tokens: Map<string, string>;
  const hub = (max = 10) => new Hub({ verify: createTokenVerifier({ key: publicKey }), access, presence, bus, logger, maxConnectionsPerUser: max, now: () => now });
  beforeEach(() => {
    now = Date.now();
    bus = new MemoryBus(); presence = new MemoryPresence(30_000); tokens = new Map(); access = new FakeAccess(tokens);
  });
  afterEach(() => { vi.useRealTimers(); });

  async function connect(h: Hub, userId: string, role: Role = 'owner', o: { exp?: string } = {}) {
    const s = new FakeSocket(), id = h.open(s), t = await token(userId, o);
    tokens.set(t, userId);
    access.roles.set(userId, role);
    await h.message(id, JSON.stringify({ type: 'hello', token: t }));
    return { s, id, t };
  }

  it('needs a valid hello first, then shows who is watching and what they selected', async () => {
    const h = hub(); await h.start();
    const stranger = new FakeSocket(), sid = h.open(stranger);
    await h.message(sid, JSON.stringify({ type: 'join', designId: D }));
    expect(stranger.closedWith?.code).toBe(CLOSE.unauthorized);
    const bad = new FakeSocket(), bid = h.open(bad);
    await h.message(bid, JSON.stringify({ type: 'hello', token: 'x'.repeat(60) }));
    expect(bad.closedWith?.code).toBe(CLOSE.unauthorized);

    const ana = await connect(h, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'owner');
    const ravi = await connect(h, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'architect');
    expect(ana.s.last('ready')).toEqual({ type: 'ready', connId: ana.id });
    await h.message(ana.id, JSON.stringify({ type: 'join', designId: D }));
    await h.message(ravi.id, JSON.stringify({ type: 'join', designId: D }));
    await flush();
    expect(ana.s.last('joined')).toEqual({ type: 'joined', designId: D, projectId: P });
    expect(ana.s.last('presence').viewers.map((v: any) => v.role).sort()).toEqual(['architect', 'owner']);

    await h.message(ravi.id, JSON.stringify({ type: 'select', designId: D, selection: 'kitchen', floor: 0 }));
    await flush();
    expect(ana.s.last('presence').viewers.find((v: any) => v.connId === ravi.id)).toMatchObject({ selection: 'kitchen', floor: 0, userId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' });

    await h.closed(ravi.id);
    await flush();
    expect(ana.s.last('presence').viewers.map((v: any) => v.connId)).toEqual([ana.id]);
  });

  it('refuses designs the caller cannot see, and scoped tokens', async () => {
    const h = hub(); await h.start();
    const ana = await connect(h, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
    access.roles.delete('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
    await h.message(ana.id, JSON.stringify({ type: 'join', designId: D }));
    expect(ana.s.last('error')).toEqual({ type: 'error', message: 'design not found', designId: D });
    expect(ana.s.closedWith).toBeUndefined();
    const agent = new FakeSocket(), aid = h.open(agent);
    await h.message(aid, JSON.stringify({ type: 'hello', token: await token('cccccccc-cccc-4ccc-8ccc-cccccccccccc', { scope: 'designs:read' }) }));
    expect(agent.closedWith?.code).toBe(CLOSE.forbidden);
  });

  it('passes live changes from design-svc only to the people watching that design', async () => {
    const h = hub(); await h.start();
    const ana = await connect(h, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
    const ravi = await connect(h, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
    await h.message(ana.id, JSON.stringify({ type: 'join', designId: D }));
    await h.message(ravi.id, JSON.stringify({ type: 'join', designId: D2 }));
    const change = { type: 'change', projectId: P, designId: D, revision: 3, command: { type: 'moveRoom', roomId: 'k', x: 1, y: 2 }, actorId: P, clientId: 'tab-12345678' };
    await bus.publish(D, change);
    await bus.publish(D, { ...change, revision: 4, command: { type: 'explode' } }); // not a valid change: dropped
    await flush();
    expect(ana.s.sent.filter(m => m.type === 'change')).toEqual([change]);
    expect(ravi.s.sent.some(m => m.type === 'change')).toBe(false);
  });

  it('pushes the unread notification count to every socket of that user, in a room or not (FR-NOT-07)', async () => {
    const h = hub(); await h.start();
    const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const tab1 = await connect(h, A), tab2 = await connect(h, A);
    const ravi = await connect(h, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
    await h.message(tab1.id, JSON.stringify({ type: 'join', designId: D }));
    await bus.publishUser(A, { type: 'notification', userId: A, unread: 3 });
    await bus.publishUser(A, { type: 'notification', userId: A, unread: -1 }); // invalid: dropped
    await bus.publishUser(A, { type: 'notification', userId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', unread: 9 }); // wrong channel: dropped
    await flush();
    for (const t of [tab1, tab2]) expect(t.s.sent.filter(m => m.type === 'notification')).toEqual([{ type: 'notification', unread: 3 }]);
    expect(ravi.s.sent.some(m => m.type === 'notification')).toBe(false);
  });

  it('closes a removed member at once, refreshes roles and forwards project events (ADR-003)', async () => {
    const h = hub(); await h.start();
    const ana = await connect(h, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
    const ravi = await connect(h, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'architect');
    for (const c of [ana, ravi]) await h.message(c.id, JSON.stringify({ type: 'join', designId: D }));
    await h.onEvent({ type: 'member.role_changed', data: { projectId: P, userId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', role: 'viewer' } });
    await flush();
    expect(ana.s.last('presence').viewers.find((v: any) => v.connId === ravi.id).role).toBe('viewer');
    expect(ravi.s.last('event')).toEqual({ type: 'event', name: 'member.role_changed', projectId: P });

    await h.onEvent({ type: 'design.version_saved', data: { projectId: P, designId: D, versionId: P } });
    expect(ana.s.last('event')).toEqual({ type: 'event', name: 'design.version_saved', projectId: P, designId: D });
    await h.onEvent({ type: 'review.requested', data: { projectId: '44444444-4444-4444-8444-444444444444', designId: D } });
    expect(ana.s.last('event').name).toBe('design.version_saved'); // another project: nothing

    await h.onEvent({ type: 'member.removed', data: { projectId: P, userId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', role: 'viewer' } });
    await h.closed(ravi.id);
    await flush();
    expect(ravi.s.last('error')).toMatchObject({ message: 'you are no longer a member of this project' });
    expect(ravi.s.closedWith?.code).toBe(CLOSE.forbidden);
    expect(ana.s.last('presence').viewers.map((v: any) => v.connId)).toEqual([ana.id]);
    expect(ana.s.closedWith).toBeUndefined();
  });

  it('closes sockets whose token ran out unless it was renewed, and refuses a different user', async () => {
    const h = hub(); await h.start();
    const ana = await connect(h, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'owner', { exp: '2m' });
    const ravi = await connect(h, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'owner', { exp: '2m' });
    expect(tokenExpiry(ana.t)).toBeGreaterThan(now);
    await h.message(ana.id, JSON.stringify({ type: 'auth', token: await token('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', { exp: '10m' }) }));
    now += 3 * 60_000;
    await h.tick();
    expect(ravi.s.closedWith?.code).toBe(CLOSE.unauthorized);
    expect(ana.s.closedWith).toBeUndefined();
    await h.message(ana.id, JSON.stringify({ type: 'auth', token: await token('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb') }));
    expect(ana.s.closedWith?.code).toBe(CLOSE.protocol);
  });

  it('drops malformed frames, floods and too many connections', async () => {
    const h = hub(2); await h.start();
    const a = await connect(h, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
    await h.message(a.id, '{nope');
    expect(a.s.closedWith?.code).toBe(CLOSE.protocol);
    const b = await connect(h, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
    await h.message(b.id, JSON.stringify({ type: 'teleport' }));
    expect(b.s.closedWith?.code).toBe(CLOSE.protocol);
    const c = await connect(h, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
    const d = await connect(h, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'); // a, b and c still count until their close event
    expect(d.s.closedWith?.code).toBe(CLOSE.tooMany);
    for (let i = 0; i < 60; i++) await h.message(c.id, JSON.stringify({ type: 'ping' }));
    expect(c.s.closedWith?.code).toBe(CLOSE.tooMany);
  });

  it('shares presence between instances through the bus and the store', async () => {
    const one = hub(), two = hub();
    await one.start(); await two.start();
    const ana = await connect(one, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
    const ravi = await connect(two, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
    await one.message(ana.id, JSON.stringify({ type: 'join', designId: D }));
    await two.message(ravi.id, JSON.stringify({ type: 'join', designId: D }));
    await flush();
    expect(ana.s.last('presence').viewers).toHaveLength(2);
    // An instance that stops refreshing (it crashed) drops out after the TTL.
    now += 31_000;
    await one.tick();
    await bus.publish(D, { type: 'presence' });
    await flush();
    expect(ana.s.last('presence').viewers.map((v: any) => v.connId)).toEqual([ana.id]);
  });

  it('asks design-svc for the project and project-svc for the role, with the caller\'s token', async () => {
    const seen: string[] = [];
    const fetchImpl = (async (u: string, init: RequestInit) => {
      seen.push(`${u} ${(init.headers as Record<string, string>).authorization}`);
      return new Response(JSON.stringify({ projectId: P }), { status: u.includes('9999') ? 404 : 200 });
    }) as unknown as typeof fetch;
    const client = createHttpAccessClient('http://design/', { get: async (p, t) => { seen.push(`member ${p} ${t}`); return { projectId: p, userId: 'u', role: 'designer', state: 'active', status: 'draft', region: 'IN' }; } }, 1000, fetchImpl);
    expect(await client.design(D, 'tok')).toEqual({ projectId: P, role: 'designer' });
    expect(seen).toEqual([`http://design/v1/designs/${D} Bearer tok`, `member ${P} tok`]);
    await expect(client.design('9999', 'tok')).rejects.toMatchObject({ status: 404 });
    expect(readConfig({ REDIS_URL: 'redis://x:6379' })).toMatchObject({ PORT: 4009, PRESENCE_TTL_S: 30 });
  });
});
