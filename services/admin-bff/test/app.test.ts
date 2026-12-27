import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { generateKeyPair, SignJWT } from 'jose';
import { createEvent, type EventEnvelope } from '@housevision/contracts';
import { createLogger, runMigrations, createTokenVerifier, idempotentHandler, TOKEN_AUDIENCE, TOKEN_ISSUER, type PlatformRole } from '@housevision/shared';
import { buildApp } from '../src/app.js';
import { AuditLog } from '../src/audit.js';
import { readConfig } from '../src/config.js';
import { latestPerRegion, UpstreamError, type CatalogSummary, type RuleSetSummary, type Upstream } from '../src/upstream.js';

const url = process.env.TEST_DATABASE_URL;
const SCHEMA = 'admin_bff_test';
const { publicKey, privateKey } = await generateKeyPair('EdDSA', { crv: 'Ed25519' });
const logger = createLogger({ service: 'admin-bff', level: 'silent' });

async function token(roles: PlatformRole[], id: string = crypto.randomUUID()) {
  return new SignJWT({ sid: crypto.randomUUID(), roles, acct: 'homeowner', ev: true })
    .setProtectedHeader({ alg: 'EdDSA' }).setSubject(id).setIssuer(TOKEN_ISSUER).setAudience(TOKEN_AUDIENCE)
    .setIssuedAt().setExpirationTime('5m').sign(privateKey);
}

class FakeUpstream implements Upstream {
  down = false;
  tokens: string[] = [];
  rules: RuleSetSummary[] = [
    { version: 'IN@1', region: 'IN', revision: 1, placeholder: true, source: 'seed', createdAt: '2026-12-01T00:00:00.000Z', createdBy: null },
    { version: 'IN-PB@2', region: 'IN-PB', revision: 2, placeholder: false, source: 'bye-law', createdAt: '2026-12-20T00:00:00.000Z', createdBy: null },
    { version: 'IN-PB@1', region: 'IN-PB', revision: 1, placeholder: true, source: 'seed', createdAt: '2026-12-01T00:00:00.000Z', createdBy: null },
  ];
  async ruleSets(t: string) { this.tokens.push(t); return this.rules; }
  async catalogs(t: string): Promise<CatalogSummary[]> {
    this.tokens.push(t);
    if (this.down) throw new UpstreamError('down');
    return [{ version: 'IN@1', region: 'IN', priceDate: '2026-12-01', placeholder: true, source: 'seed', createdAt: '2026-12-01T00:00:00.000Z' }];
  }
}

describe('latestPerRegion', () => {
  it('keeps the newest revision of each region, general regions first, and counts the revisions', () => {
    expect(latestPerRegion(new FakeUpstream().rules).map(r => [r.version, r.revisions])).toEqual([['IN@1', 1], ['IN-PB@2', 2]]);
  });
});

describe('admin-bff without a database', () => {
  const app = buildApp({
    config: readConfig({ DATABASE_URL: 'postgres://x@localhost/x' }), logger, verify: createTokenVerifier({ key: publicKey }),
    audit: new AuditLog({ query: async () => { throw new Error('no db'); } } as never), upstream: new FakeUpstream(),
  });
  it('GET /healthz', async () => {
    const r = await app.inject({ method: 'GET', url: '/healthz' });
    expect(r.json()).toMatchObject({ status: 'ok', service: 'admin-bff' });
  });
  it('is closed to anyone without an admin role', async () => {
    expect((await app.inject({ url: '/v1/admin/audit' })).statusCode).toBe(401);
    const plain = await token(['user']);
    for (const path of ['/v1/admin/audit', '/v1/admin/overview'])
      expect((await app.inject({ url: path, headers: { authorization: `Bearer ${plain}` } })).statusCode).toBe(403);
  });
});

describe.skipIf(!url)('admin-bff (PostgreSQL)', () => {
  let pool: pg.Pool;
  let app: ReturnType<typeof buildApp>;
  let deliver: (evt: EventEnvelope) => Promise<unknown>;
  const upstream = new FakeUpstream();

  beforeAll(async () => {
    const admin = new pg.Pool({ connectionString: url });
    await admin.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE; CREATE SCHEMA ${SCHEMA}`);
    await admin.end();
    pool = new pg.Pool({ connectionString: url, options: `-c search_path=${SCHEMA}` });
    await runMigrations(pool, fileURLToPath(new URL('../migrations/', import.meta.url)));
    const audit = new AuditLog(pool);
    deliver = idempotentHandler({ pool, consumer: 'admin-bff.audit', handle: (evt, tx) => audit.apply(tx, evt) });
    app = buildApp({ config: readConfig({ DATABASE_URL: url }), logger, verify: createTokenVerifier({ key: publicKey }), audit, upstream });
  });
  afterAll(async () => { await pool?.end(); });

  const get = (path: string, t: string) => app.inject({ url: `/v1${path}`, headers: { authorization: `Bearer ${t}` } });
  const action = (actorId: string, data: Record<string, unknown>) =>
    createEvent({ type: 'admin.action', producer: 'test', correlationId: 'c', actor: { userId: actorId }, data: { before: null, after: null, ...data } });

  it('keeps every admin action with who did it, shows each admin their own area, and never changes an entry (FR-ADM-03)', async () => {
    const rootId = crypto.randomUUID(), editorId = crypto.randomUUID();
    await deliver(createEvent({ type: 'user.registered', producer: 'identity-svc', correlationId: 'c', data: { userId: editorId, email: 'content@example.test', displayName: 'Meera' } }));
    const published = action(editorId, {
      action: 'price_catalog.published', target: { type: 'price_catalog', id: 'IN@2', label: 'IN' }, summary: 'Published prices IN@2',
      reason: 'Cement up', before: { version: 'IN@1' }, after: { version: 'IN@2' },
    });
    expect(await deliver(published)).toBe('processed');
    expect(await deliver(published)).toBe('duplicate');
    await deliver(action(rootId, { action: 'user.deactivated', target: { type: 'user', id: crypto.randomUUID(), label: 'x@example.test' }, summary: 'Deactivated x@example.test', before: { active: true }, after: { active: false } }));
    await deliver(createEvent({ type: 'user.updated', producer: 'identity-svc', correlationId: 'c', data: { userId: editorId, displayName: 'Meera K' } }));

    const root = await token(['user', 'super_admin'], rootId);
    const all = (await get('/admin/audit', root)).json();
    expect(all.items.map((e: { action: string }) => e.action)).toEqual(['user.deactivated', 'price_catalog.published']); // before the refund below
    expect(all.items[1]).toMatchObject({
      actor: { id: editorId, name: 'Meera K', email: 'content@example.test' }, area: 'content', reason: 'Cement up',
      target: { type: 'price_catalog', id: 'IN@2', label: 'IN' }, before: { version: 'IN@1' }, after: { version: 'IN@2' },
    });
    expect(all.items[0].actor).toEqual({ id: rootId, name: null, email: null });

    const editor = await token(['user', 'content_admin'], editorId);
    expect((await get('/admin/audit', editor)).json().items.map((e: { action: string }) => e.action)).toEqual(['price_catalog.published']);
    expect((await get('/admin/audit?area=users', editor)).statusCode).toBe(403);
    const support = await token(['user', 'support']);
    expect((await get('/admin/audit', support)).json().items.map((e: { action: string }) => e.action)).toEqual(['user.deactivated']);
    // Billing actions go to the billing area, for Finance (ADR-031).
    await deliver(action(rootId, { action: 'payment.refunded', target: { type: 'invoice', id: 'HV-2027-000001' }, summary: 'Refunded ₹200.00 of ₹499.00', reason: 'outage' }));
    const finance = await token(['user', 'finance']);
    expect((await get('/admin/audit', finance)).json().items.map((e: { action: string; area: string }) => [e.action, e.area])).toEqual([['payment.refunded', 'billing']]);
    expect((await get('/admin/audit?area=users', finance)).statusCode).toBe(403);
    expect((await get('/admin/audit', support)).json().items).toHaveLength(1);
    expect((await get('/admin/audit?targetId=IN@2', root)).json().items).toHaveLength(1);

    await expect(pool.query('UPDATE audit_log SET summary = $1', ['edited'])).rejects.toThrow(/append-only/);
    await expect(pool.query('DELETE FROM audit_log')).rejects.toThrow(/append-only/);
    await expect(pool.query('TRUNCATE audit_log')).rejects.toThrow(/append-only/);
  });

  it('pages the log newest first, keeping the recorded order for actions in the same millisecond', async () => {
    const actor = crypto.randomUUID(), at = new Date().toISOString();
    for (let i = 0; i < 5; i++)
      await deliver({ ...action(actor, { action: 'rule_set.published', target: { type: 'rule_set', id: `XP@${i + 1}` }, summary: `r${i + 1}` }), occurredAt: at });
    const root = await token(['super_admin']);
    const p1 = (await get('/admin/audit?targetId=XP@1&limit=1', root)).json();
    expect(p1.items).toHaveLength(1);
    const page = (await get('/admin/audit?area=content&limit=3', root)).json();
    expect(page.items.map((e: { summary: string }) => e.summary)).toEqual(['r5', 'r4', 'r3']);
    const next = (await get(`/admin/audit?area=content&limit=3&cursor=${page.nextCursor}`, root)).json();
    expect(next.items.map((e: { summary: string }) => e.summary).slice(0, 2)).toEqual(['r2', 'r1']);
    expect((await get('/admin/audit?cursor=nonsense', root)).statusCode).toBe(400);
  });

  it('gives each admin an overview of what they can act on, with the admin token passed on, and survives a service being down', async () => {
    const editor = await token(['user', 'content_admin']);
    upstream.tokens = [];
    const r = (await get('/admin/overview', editor)).json();
    expect(r.areas).toEqual(['content']);
    expect(r.ruleSets.items.map((x: { version: string }) => x.version)).toEqual(['IN@1', 'IN-PB@2']);
    expect(r.catalogs.items[0]).toMatchObject({ version: 'IN@1', revisions: 1 });
    expect(r.recent.items.every((e: { area: string }) => e.area === 'content')).toBe(true);
    expect(upstream.tokens).toEqual([editor, editor]);

    upstream.down = true;
    expect((await get('/admin/overview', editor)).json()).toMatchObject({ catalogs: { unavailable: true }, ruleSets: { items: expect.any(Array) } });
    upstream.down = false;

    const support = (await get('/admin/overview', await token(['support']))).json();
    expect(support).toMatchObject({ areas: ['users'] });
    expect(support.ruleSets).toBeUndefined();
    const finance = (await get('/admin/overview', await token(['finance']))).json();
    expect(finance).toMatchObject({ areas: ['billing'] });
    expect(finance.ruleSets).toBeUndefined();
  });
});
