import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { AddressInfo } from 'node:net';
import { Redis } from 'ioredis';
import WebSocket from 'ws';
import { generateKeyPair, SignJWT } from 'jose';
import { createLogger, createTokenVerifier, TOKEN_AUDIENCE, TOKEN_ISSUER } from '@housevision/shared';
import { Hub } from '../src/hub.js';
import { RedisBus, designChannel, userChannel } from '../src/bus.js';
import { RedisPresence } from '../src/presence.js';
import { buildServer, PATH } from '../src/server.js';
import type { AccessClient } from '../src/access.js';

const url = process.env.TEST_REDIS_URL;
const { publicKey, privateKey } = await generateKeyPair('EdDSA', { crv: 'Ed25519' });
const D = crypto.randomUUID(), P = '11111111-1111-4111-8111-111111111111';
const ANA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', RAVI = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const token = (sub: string) => new SignJWT({ sid: crypto.randomUUID(), roles: ['user'], acct: 'homeowner', ev: true })
  .setProtectedHeader({ alg: 'EdDSA' }).setSubject(sub).setIssuer(TOKEN_ISSUER).setAudience(TOKEN_AUDIENCE).setIssuedAt().setExpirationTime('5m').sign(privateKey);
const access: AccessClient = { design: async () => ({ projectId: P, role: 'owner' }) };

/** A WebSocket client that collects frames and can wait for one. */
async function client(port: number) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}${PATH}`);
  const frames: any[] = [];
  const waiters: { test: (m: any) => boolean; resolve: (m: any) => void }[] = [];
  ws.on('message', d => {
    const m = JSON.parse(d.toString());
    frames.push(m);
    for (const w of [...waiters]) if (w.test(m)) { waiters.splice(waiters.indexOf(w), 1); w.resolve(m); }
  });
  await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
  const next = (test: (m: any) => boolean, ms = 3000) => {
    const hit = frames.find(test);
    if (hit) { frames.splice(frames.indexOf(hit), 1); return Promise.resolve(hit); }
    return new Promise<any>((resolve, reject) => {
      const w = { test, resolve: (m: any) => { clearTimeout(t); frames.splice(frames.indexOf(m), 1); resolve(m); } };
      const t = setTimeout(() => { waiters.splice(waiters.indexOf(w), 1); reject(new Error(`timed out; got ${JSON.stringify(frames)}`)); }, ms);
      waiters.push(w);
    });
  };
  return { ws, next, send: (m: object) => ws.send(JSON.stringify(m)) };
}

describe.skipIf(!url)('realtime-gateway over WebSocket and Redis (ADR-028)', () => {
  const redis: Redis[] = [];
  const servers: ReturnType<typeof buildServer>['app'][] = [];
  const ports: number[] = [];
  const conn = () => { const r = new Redis(url!); redis.push(r); return r; };

  beforeAll(async () => {
    const logger = createLogger({ service: 'test', level: 'silent' });
    for (let i = 0; i < 2; i++) {
      const pub = conn();
      const hub = new Hub({ verify: createTokenVerifier({ key: publicKey }), access, presence: new RedisPresence(pub, 30_000), bus: new RedisBus(pub, conn()), logger, maxConnectionsPerUser: 5 });
      await hub.start();
      const { app } = buildServer({ logger, hub });
      await app.listen({ port: 0, host: '127.0.0.1' });
      servers.push(app);
      ports.push((app.server.address() as AddressInfo).port);
    }
  });
  afterAll(async () => {
    for (const s of servers) await s.close();
    for (const r of redis) r.disconnect();
  });

  it('shows viewers on two instances to each other and delivers changes design-svc publishes, fast', async () => {
    const ana = await client(ports[0]), ravi = await client(ports[1]);
    ana.send({ type: 'hello', token: await token(ANA) });
    ravi.send({ type: 'hello', token: await token(RAVI) });
    await ana.next(m => m.type === 'ready'); await ravi.next(m => m.type === 'ready');
    ana.send({ type: 'join', designId: D });
    await ana.next(m => m.type === 'joined');
    ravi.send({ type: 'join', designId: D });
    const both = await ana.next(m => m.type === 'presence' && m.viewers.length === 2);
    expect(both.viewers.map((v: any) => v.userId).sort()).toEqual([ANA, RAVI]);

    ravi.send({ type: 'select', designId: D, selection: 'kitchen', floor: 1 });
    expect((await ana.next(m => m.type === 'presence' && m.viewers.some((v: any) => v.selection === 'kitchen'))).viewers.find((v: any) => v.userId === RAVI).floor).toBe(1);

    // design-svc publishes on the same channel (services/design-svc/src/live.ts).
    const change = { type: 'change', projectId: P, designId: D, revision: 7, command: { type: 'updateRoom', roomId: 'k', name: 'Hall' }, actorId: ANA };
    const start = performance.now();
    await redis[0].publish(designChannel(D), JSON.stringify(change));
    const got = await Promise.all([ana.next(m => m.type === 'change'), ravi.next(m => m.type === 'change')]);
    expect(performance.now() - start).toBeLessThan(500); // NFR-PERF-08, on one machine
    expect(got).toEqual([change, change]);

    // notification-svc publishes a user's unread count (services/notification-svc/src/main.ts).
    await redis[0].publish(userChannel(RAVI), JSON.stringify({ type: 'notification', userId: RAVI, unread: 2 }));
    expect(await ravi.next(m => m.type === 'notification')).toEqual({ type: 'notification', unread: 2 });

    ravi.ws.close();
    expect((await ana.next(m => m.type === 'presence' && m.viewers.length === 1)).viewers[0].userId).toBe(ANA);
    ana.ws.close();
  });

  it('only upgrades /realtime, and closes a socket that never says hello', async () => {
    const wrong = new WebSocket(`ws://127.0.0.1:${ports[0]}/elsewhere`);
    await expect(new Promise((res, rej) => { wrong.once('open', res); wrong.once('error', rej); })).rejects.toBeTruthy();
    const c = await client(ports[0]);
    c.send({ type: 'join', designId: D });
    const code = await new Promise(r => c.ws.once('close', r));
    expect(code).toBe(4401);
    const health = await fetch(`http://127.0.0.1:${ports[0]}/healthz`);
    expect(health.status).toBe(200);
  });
});
