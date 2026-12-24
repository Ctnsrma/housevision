import { describe, it, expect } from 'vitest';
import { stableUuid, encodeCursor, decodeCursor } from '../src/core.js';
import { layersOf, authorizeChange, authorizeCommand } from '../src/permissions.js';
import { createHttpSiteClient } from '../src/site-client.js';
import { createHttpEstimationClient } from '../src/estimation-client.js';
import { createLogger } from '@housevision/shared';
import { readConfig } from '../src/config.js';

describe('stableUuid', () => {
  it('is a deterministic RFC 4122 v5-shaped id', () => {
    const a = stableUuid('run', 'cand', 'design');
    expect(a).toBe(stableUuid('run', 'cand', 'design'));
    expect(a).not.toBe(stableUuid('run', 'cand', 'v1'));
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(stableUuid('ab', 'c')).not.toBe(stableUuid('a', 'bc'));
  });
});

describe('cursors', () => {
  it('round-trip and reject junk', () => {
    const at = new Date('2026-12-21T10:00:00.000Z');
    const id = '0b8f0c2e-6a51-4c1f-9b0e-3f1d2a4b5c6d';
    expect(decodeCursor(encodeCursor(at, id))).toEqual({ at, id });
    expect(() => decodeCursor('bm9wZQ')).toThrow(/cursor/);
  });
});

describe('layer permissions (ROLES.md Matrix 2)', () => {
  it('maps commands to layers, through batches', () => {
    expect([...layersOf({ type: 'moveRoom', roomId: 'a', x: 0, y: 0 })]).toEqual(['structure']);
    expect([...layersOf({ type: 'removeOpening', openingId: 'd' })]).toEqual(['openings']);
    expect([...layersOf({ type: 'batch', commands: [{ type: 'setEntrance', roomId: 'a' }, { type: 'addFloor', level: 1 }] })].sort()).toEqual(['openings', 'structure']);
  });
  it('names the layer of placed items and notes; edits to existing items are judged after applying', () => {
    expect([...layersOf({ type: 'addItem', floor: 0, item: { id: 'i', kind: 'wc', x: 0, y: 0, rotation: 0 } })]).toEqual(['plumbing']);
    expect([...layersOf({ type: 'updateItem', itemId: 'i', x: 1 })]).toEqual([]);
    expect([...layersOf({ type: 'addNote', floor: 0, note: { id: 'n', x: 0, y: 0, text: 't' } })]).toEqual(['annotations']);
    const before = { schemaVersion: 1, plot: { width: 30, depth: 40, northDeg: 0 }, entranceRoomId: 'a', floors: [{ level: 0, rooms: [], openings: [], items: [{ id: 'i', kind: 'fan', x: 1, y: 1, rotation: 0 }] }] } as const;
    const after = { ...before, floors: [{ ...before.floors[0], items: [{ id: 'i', kind: 'fan', x: 2, y: 1, rotation: 0 }] }] } as const;
    expect(() => authorizeChange('technician', before as never, after as never)).not.toThrow();
    expect(() => authorizeChange('designer', before as never, after as never)).toThrow(/electrical/);
    expect(() => authorizeChange('viewer', before as never, before as never)).not.toThrow(); // nothing changed
  });
  it('lets a Designer change finishes, alone but not mixed with structure', () => {
    const finish = { type: 'setFinish', surface: 'roof', material: 'clay-roof-tile' } as const;
    expect(() => authorizeCommand('designer', finish)).not.toThrow();
    expect(() => authorizeCommand('technician', finish)).toThrow(/materials/);
    expect(() => authorizeCommand('designer', { type: 'batch', commands: [finish, { type: 'removeRoom', roomId: 'a' }] })).toThrow(/structure/);
  });
  it('lets Owner and Architect edit structure and openings, nobody else', () => {
    const cmd = { type: 'removeRoom', roomId: 'a' } as const;
    expect(() => authorizeCommand('owner', cmd)).not.toThrow();
    expect(() => authorizeCommand('architect', cmd)).not.toThrow();
    for (const r of ['designer', 'technician', 'viewer'] as const) expect(() => authorizeCommand(r, cmd)).toThrow(/structure/);
  });
});

describe('site client', () => {
  const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  it('asks for the latest complete version and turns "none" into 409 (FR-GEN-01)', async () => {
    const urls: string[] = [];
    const c = createHttpSiteClient('http://site/', 500, async u => { urls.push(String(u)); return new Response(null, { status: 404 }); });
    await expect(c.requirement('p', undefined, 't')).rejects.toMatchObject({ status: 409 });
    await expect(c.requirement('p', 'v', 't')).rejects.toMatchObject({ status: 404 });
    expect(urls[0]).toBe('http://site/v1/projects/p/requirements/latest?complete=true');
    expect(await c.site('p', 't')).toBeNull();
  });
  it('caches rule sets by version and fails closed when site-svc is down', async () => {
    let calls = 0;
    const c = createHttpSiteClient('http://site', 500, async () => { calls++; return ok({ version: 'IN@1', maxFar: 1.75 }); });
    await c.ruleSet('IN@1', 't');
    await c.ruleSet('IN@1', 't');
    expect(calls).toBe(1);
    const down = createHttpSiteClient('http://site', 500, async () => { throw new Error('ECONNREFUSED'); });
    await expect(down.site('p', 't')).rejects.toMatchObject({ status: 503 });
  });
});

describe('estimation client (FR-EST-28)', () => {
  const logger = createLogger({ service: 'design-svc', level: 'silent' });
  const model = { catalog: { version: 'IN@1' }, userPrices: {}, inputs: {}, budget: null, reqVersionId: 'r', contingencyPct: 10 };
  it('asks for the cost model of a requirement version with the caller\'s token', async () => {
    const seen: { url: string; auth: string | null }[] = [];
    const c = createHttpEstimationClient('http://est/', 500, logger, async (u, init) => {
      seen.push({ url: String(u), auth: new Headers(init?.headers).get('authorization') });
      return new Response(JSON.stringify(model), { status: 200 });
    });
    expect(await c.costModel('p 1', 'r', 9, 'tok')).toEqual(model);
    expect(seen).toEqual([{ url: 'http://est/v1/projects/p%201/cost-model?reqVersionId=r&floors=4', auth: 'Bearer tok' }]);
  });
  it('answers null instead of failing: down, refused, or malformed', async () => {
    const down = createHttpEstimationClient('http://est', 500, logger, async () => { throw new Error('ECONNREFUSED'); });
    expect(await down.costModel('p', 'r', 1, 't')).toBeNull();
    const refused = createHttpEstimationClient('http://est', 500, logger, async () => new Response('{}', { status: 409 }));
    expect(await refused.costModel('p', 'r', 1, 't')).toBeNull();
    const odd = createHttpEstimationClient('http://est', 500, logger, async () => new Response('{"catalog":{}}', { status: 200 }));
    expect(await odd.costModel('p', 'r', 1, 't')).toBeNull();
  });
});

describe('config', () => {
  it('needs PostgreSQL and MongoDB, defaults the rest', () => {
    const c = readConfig({ DATABASE_URL: 'postgres://x/y', MONGO_URL: 'mongodb://localhost:27017' });
    expect(c).toMatchObject({ PORT: 4004, GENERATION_DAILY_LIMIT: 20, SITE_URL: 'http://localhost:4003', ESTIMATION_URL: 'http://localhost:4006' });
    expect(() => readConfig({ DATABASE_URL: 'postgres://x/y' })).toThrow();
  });
});
