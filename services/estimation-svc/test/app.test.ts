import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { generateKeyPair, SignJWT } from 'jose';
import { validateEvent } from '@housevision/contracts';
import { apply, type Layout } from '@housevision/design-engine';
import { costScorer, PLACEHOLDER_CATALOG } from '@housevision/estimation';
import {
  createLogger, runMigrations, createTokenVerifier, notFound, ProblemError, TOKEN_AUDIENCE, TOKEN_ISSUER,
  type Membership, type MembershipClient, type PlatformRole, type Role,
} from '@housevision/shared';
import { buildApp } from '../src/app.js';
import { Catalogs } from '../src/catalogs.js';
import { readConfig } from '../src/config.js';
import type { Deps } from '../src/core.js';
import { EstimateService } from '../src/estimates.js';
import { PriceService } from '../src/prices.js';
import type { FoundationSuggestion, Upstream } from '../src/upstream.js';

const url = process.env.TEST_DATABASE_URL;
const SCHEMA = 'estimation_svc_test';
const { publicKey, privateKey } = await generateKeyPair('EdDSA', { crv: 'Ed25519' });
interface TestUser { id: string; token: string }

class FakeMembership implements MembershipClient {
  /** The service's own copy (ADR-030) is tested in packages/shared; here views ask the same fake. */
  read = (projectId: string, token: string) => this.get(projectId, token);
  projects = new Map<string, Map<string, Membership>>();
  tokens = new Map<string, string>();
  async get(projectId: string, token: string) {
    const m = this.projects.get(projectId)?.get(this.tokens.get(token) ?? '');
    if (!m) throw notFound('project not found');
    return m;
  }
}

const layout: Layout = {
  schemaVersion: 1, plot: { width: 30, depth: 40, northDeg: 0 }, entranceRoomId: 'hall',
  floors: [{ level: 0, rooms: [{ id: 'hall', type: 'living', x: 5, y: 5, w: 12, d: 16 }, { id: 'bath', type: 'bathroom', x: 17, y: 5, w: 6, d: 8 }],
    openings: [{ id: 'd1', kind: 'door', room: 'hall', side: 'front', offset: 4, width: 3 }, { id: 'd2', kind: 'door', room: 'hall', side: 'right', offset: 2, width: 3 }] }],
};

/** design-svc and site-svc: designs belong to projects; a version holds a layout. */
class FakeUpstream implements Upstream {
  designs = new Map<string, { projectId: string; layout: Layout; versions: Map<string, Layout> }>();
  foundationAnswer: Omit<FoundationSuggestion, 'disclaimer'> = {
    foundation: 'raft', seismicZone: 'IV',
    inputs: { soil: { soilType: { value: 'clayey', assumed: true }, sbcKnPerM2: { value: 100, assumed: true }, groundwaterDepthM: { value: 2, assumed: false } } },
  };
  down = false;
  calls: string[] = [];
  private check() { if (this.down) throw new ProblemError(503, 'unavailable', 'Service unavailable', 'design service is not available'); }
  async design(id: string) {
    this.check(); this.calls.push(`design ${id}`);
    const d = this.designs.get(id); if (!d) throw notFound('design not found');
    return { id, projectId: d.projectId, reqVersionId: '99999999-9999-4999-8999-999999999999', head: { revision: 3, layout: d.layout } };
  }
  async version(id: string, versionId: string) {
    this.check();
    const v = this.designs.get(id)?.versions.get(versionId); if (!v) throw notFound('design version not found');
    return { id: versionId, designId: id, number: 1, layout: v };
  }
  async requirement(projectId: string, id: string) {
    return { id, projectId, document: { floors: 1, constructionType: 'rcc_frame', budgetPaise: 30_00_000_00, budgetIncludesInteriors: true } };
  }
  async foundation(_p: string, floors: number, ct: string) { this.calls.push(`foundation ${floors} ${ct}`); return { ...this.foundationAnswer, disclaimer: 'advisory' }; }
}

describe.skipIf(!url)('estimation-svc (PostgreSQL)', () => {
  let pool: pg.Pool;
  let app: ReturnType<typeof buildApp>;
  const membership = new FakeMembership();
  const upstream = new FakeUpstream();
  let now = new Date('2026-12-23T10:00:00Z');

  beforeAll(async () => {
    const admin = new pg.Pool({ connectionString: url });
    await admin.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE; CREATE SCHEMA ${SCHEMA}`);
    await admin.end();
    pool = new pg.Pool({ connectionString: url, options: `-c search_path=${SCHEMA}` });
    await runMigrations(pool, fileURLToPath(new URL('../migrations/', import.meta.url)));
    const logger = createLogger({ service: 'estimation-svc', level: 'silent' });
    const catalogs = new Catalogs(pool);
    await catalogs.seed();
    await catalogs.seed(); // twice is harmless
    const deps: Deps = { pool, logger, membership, upstream, catalogs, now: () => now };
    const prices = new PriceService(deps);
    app = buildApp({ config: readConfig({ DATABASE_URL: url }), logger, catalogs, prices, estimates: new EstimateService(deps, prices), verify: createTokenVerifier({ key: publicKey }) });
  });
  afterAll(async () => { await pool?.end(); });
  beforeEach(async () => {
    upstream.down = false; upstream.calls = []; now = new Date('2026-12-23T10:00:00Z');
    await pool.query('TRUNCATE estimates, project_prices, idempotency_keys, outbox');
  });

  async function user(roles: PlatformRole[] = ['user']): Promise<TestUser> {
    const id = crypto.randomUUID();
    const token = await new SignJWT({ sid: crypto.randomUUID(), roles, acct: 'homeowner', ev: true })
      .setProtectedHeader({ alg: 'EdDSA' }).setSubject(id).setIssuer(TOKEN_ISSUER).setAudience(TOKEN_AUDIENCE)
      .setIssuedAt().setExpirationTime('5m').sign(privateKey);
    membership.tokens.set(token, id);
    return { id, token };
  }
  /** A project in Ludhiana with one design and one saved version of it. */
  function project(members: [TestUser, Role][], extra: Partial<Membership> = {}) {
    const projectId = crypto.randomUUID(), designId = crypto.randomUUID(), versionId = crypto.randomUUID();
    membership.projects.set(projectId, new Map(members.map(([u, role]) =>
      [u.id, { projectId, userId: u.id, role, state: 'active', status: 'designs_generated', region: 'IN-PB-LDH', ...extra }])));
    upstream.designs.set(designId, { projectId, layout, versions: new Map([[versionId, layout]]) });
    return { projectId, designId, versionId };
  }
  const call = (method: string, path: string, u?: TestUser, payload?: object, headers: Record<string, string> = {}) =>
    app.inject({ method: method as never, url: `/v1${path}`, payload, headers: { ...(u ? { authorization: `Bearer ${u.token}` } : {}), ...headers } });
  const estimate = (u: TestUser, p: ReturnType<typeof project>, body: object = {}, key = crypto.randomUUID()) =>
    call('POST', `/projects/${p.projectId}/estimates`, u, { designId: p.designId, versionId: p.versionId, ...body }, { 'idempotency-key': key });
  const outbox = async () => (await pool.query('SELECT envelope FROM outbox ORDER BY seq')).rows.map(r => r.envelope);
  const { version: _v, region: _r, ...catalogBody } = PLACEHOLDER_CATALOG;

  describe('price catalogs', () => {
    it('serves the seeded placeholder for any region it covers, dated', async () => {
      const u = await user();
      const c = await call('GET', '/price-catalogs/current?region=IN-PB-LDH', u);
      expect(c.json()).toMatchObject({ version: 'IN@1', region: 'IN', priceDate: '2026-12-01', placeholder: true });
      const byVersion = await call('GET', '/price-catalogs/IN@1', u);
      expect(byVersion.headers['cache-control']).toMatch(/immutable/);
      expect((await call('GET', '/price-catalogs/IN@9', u)).statusCode).toBe(404);
      expect((await call('GET', '/price-catalogs/current?region=US', u)).statusCode).toBe(404);
      expect((await call('GET', '/price-catalogs/current?region=IN')).statusCode).toBe(401);
    });

    it('lets only a content admin publish, refuses an unusable catalog, and applies a new revision at once', async () => {
      const plain = await user(), admin = await user(['content_admin']);
      expect((await call('POST', '/price-catalogs', plain, { region: 'IN-PB', ...catalogBody })).statusCode).toBe(403);
      const broken = await call('POST', '/price-catalogs', admin, { region: 'IN-PB', ...catalogBody, items: catalogBody.items.filter(i => i.id !== 'steel') });
      expect(broken.statusCode).toBe(422);
      expect(broken.json().errors).toEqual([{ path: '', message: 'missing item steel' }]);
      expect((await call('POST', '/price-catalogs', admin, { region: 'IN-PB', ...catalogBody, factors: { ...catalogBody.factors, slabM: -1 } })).statusCode).toBe(422);
      const r = await call('POST', '/price-catalogs', admin, { region: 'in-pb', ...catalogBody, placeholder: false, priceDate: '2026-12-20', source: 'Test quotes' });
      expect(r.statusCode, r.body).toBe(201);
      expect(r.json()).toMatchObject({ version: 'IN-PB@1', region: 'IN-PB', placeholder: false });
      expect((await call('GET', '/price-catalogs/current?region=IN-PB-LDH', plain)).json().version).toBe('IN-PB@1');
      expect((await call('GET', '/price-catalogs/current?region=IN-DL', plain)).json().version).toBe('IN@1');
      expect((await call('POST', '/price-catalogs', admin, { region: 'IN-PB', ...catalogBody })).json().version).toBe('IN-PB@2');
      expect((await call('GET', '/price-catalogs?region=IN-PB', plain)).json().items.map((c: { version: string }) => c.version)).toEqual(['IN-PB@2', 'IN-PB@1']);
      const audit = (await outbox()).filter(e => e.type === 'admin.action');
      expect(audit.map(e => [e.data.target.id, e.data.before?.version ?? null])).toEqual([['IN-PB@1', null], ['IN-PB@2', 'IN-PB@1']]);
      expect(audit[1]).toMatchObject({ actor: { userId: admin.id }, data: { action: 'price_catalog.published', after: { version: 'IN-PB@2', source: catalogBody.source } } });
      const withReason = await call('POST', '/price-catalogs', admin, { region: 'IN-PB', ...catalogBody, reason: 'Cement up 5%' });
      expect((await outbox()).at(-1).data.reason).toBe('Cement up 5%');
      expect((await call('GET', '/price-catalogs?region=IN-PB', plain)).json().items[0]).toMatchObject({ version: withReason.json().version, createdBy: admin.id });
    });
  });

  describe('estimates', () => {
    it('gives the editor everything but the layout: catalog, inputs from site analysis, budget and suggestions (FR-EST-27)', async () => {
      const viewer = await user(); const p = project([[viewer, 'viewer']]);
      const r = await call('GET', `/projects/${p.projectId}/estimates/context?designId=${p.designId}`, viewer);
      expect(r.statusCode, r.body).toBe(200);
      const ctx = r.json();
      expect(ctx.inputs).toEqual({ constructionType: 'rcc_frame', foundation: 'raft', seismicZone: 'IV', soilAssumed: true });
      expect(ctx.budget).toEqual({ budgetPaise: 30_00_000_00, includesInteriors: true });
      expect(ctx.catalog.version).toMatch(/^IN(-PB)?@\d+$/);
      expect(ctx.asOf).toBe('2026-12-23');
      expect(ctx.suggestions.site.map((a: { item: string }) => a.item)).toEqual(['waterproofing', 'steel-fe500d']); // 2 m groundwater (tested), zone IV
      expect(upstream.calls).toContain('foundation 1 rcc_frame');
      const other = project([[viewer, 'viewer']]);
      expect((await call('GET', `/projects/${other.projectId}/estimates/context?designId=${p.designId}`, viewer)).statusCode).toBe(404);
      expect((await call('GET', `/projects/${p.projectId}/estimates/context?designId=${p.designId}`, await user())).statusCode).toBe(404);
    });

    it('gives generation a cost model for a requirement version and number of floors (FR-EST-28)', async () => {
      const architect = await user(), owner = await user();
      const p = project([[architect, 'architect'], [owner, 'owner']]);
      const reqVersionId = crypto.randomUUID();
      expect((await call('PUT', `/projects/${p.projectId}/prices/cement`, owner, { pricePaise: 45000 })).statusCode).toBe(200);
      upstream.calls = [];
      const r = await call('GET', `/projects/${p.projectId}/cost-model?reqVersionId=${reqVersionId}&floors=2`, architect);
      expect(r.statusCode, r.body).toBe(200);
      const m = r.json();
      expect(Object.keys(m).sort()).toEqual(['budget', 'catalog', 'contingencyPct', 'inputs', 'reqVersionId', 'userPrices']);
      expect(m).toMatchObject({ reqVersionId, contingencyPct: 10, userPrices: { cement: 45000 }, budget: { budgetPaise: 30_00_000_00, includesInteriors: true },
        inputs: { constructionType: 'rcc_frame', foundation: 'raft', seismicZone: 'IV', soilAssumed: true } });
      expect(upstream.calls).toEqual(['foundation 2 rcc_frame']); // no design is read
      // It prices a layout to the paisa of a saved estimate with the same inputs.
      const saved = (await estimate(architect, p)).json();
      const cost = costScorer(m)!;
      expect(cost(layout).likelyPaise).toBe(saved.total.likely);

      expect((await call('GET', `/projects/${p.projectId}/cost-model?reqVersionId=${reqVersionId}&floors=5`, architect)).statusCode).toBe(422);
      expect((await call('GET', `/projects/${p.projectId}/cost-model?floors=1`, architect)).statusCode).toBe(422);
      expect((await call('GET', `/projects/${p.projectId}/cost-model?reqVersionId=${reqVersionId}&floors=1`, await user())).statusCode).toBe(404);
    });

    it('saves a snapshot of one version, emits estimate.ready, and is idempotent (FR-EST-12, 18, 24)', async () => {
      const designer = await user(); const p = project([[designer, 'designer']]);
      const key = crypto.randomUUID();
      const r = await estimate(designer, p, { contingencyPct: 15 }, key);
      expect(r.statusCode, r.body).toBe(201);
      const e = r.json();
      expect(e).toMatchObject({ projectId: p.projectId, designId: p.designId, versionId: p.versionId, contingencyPct: 15, stale: false, createdBy: designer.id });
      expect(e.result.total.low).toBeLessThan(e.result.total.likely);
      expect(e.total).toEqual(e.result.total);
      expect(e.result.disclaimer).toMatch(/not a professional quotation/);
      expect(e.result.budget).toMatchObject({ includesInteriors: true, comparablePaise: 24_00_000_00 });
      expect(e.result.lines.find((l: { item: string; stage: string }) => l.stage === 'foundation' && l.item === 'excavation').basis).toMatch(/raft/);
      const [evt] = await outbox();
      expect(validateEvent(evt)).toEqual({ ok: true });
      expect(evt).toMatchObject({ type: 'estimate.ready', producer: 'estimation-svc', data: { estimateId: e.id, versionId: p.versionId, likelyPaise: e.total.likely, priceDate: e.priceDate } });
      expect((await estimate(designer, p, { contingencyPct: 15 }, key)).json().id).toBe(e.id);
      expect(await outbox()).toHaveLength(1);
      // Re-estimating keeps the earlier snapshot (FR-EST-25).
      await estimate(designer, p);
      const list = await call('GET', `/projects/${p.projectId}/estimates?designId=${p.designId}&limit=1`, designer);
      expect(list.json().items).toHaveLength(1);
      expect(list.json().nextCursor).toBeTruthy();
      const next = await call('GET', `/projects/${p.projectId}/estimates?designId=${p.designId}&cursor=${list.json().nextCursor}`, designer);
      expect(next.json().items[0].id).toBe(e.id);
      const one = await call('GET', `/estimates/${e.id}`, designer);
      expect(one.json().result.lines.length).toBe(e.result.lines.length);
      expect((await call('GET', `/estimates/${e.id}`, await user())).statusCode).toBe(404);
    });

    it('follows the roles and project state, and the version must belong to the design', async () => {
      const owner = await user(), viewer = await user(); const p = project([[owner, 'owner'], [viewer, 'viewer']]);
      expect((await estimate(viewer, p)).statusCode).toBe(403);
      expect((await estimate(owner, p, { versionId: crypto.randomUUID() })).statusCode).toBe(404);
      expect((await estimate(owner, p, { contingencyPct: 31 })).statusCode).toBe(422);
      expect((await call('POST', `/projects/${p.projectId}/estimates`, owner, { designId: p.designId, versionId: p.versionId })).statusCode).toBe(400);
      const approved = project([[owner, 'owner']], { status: 'approved' });
      expect((await estimate(owner, approved)).statusCode).toBe(201); // pricing an approved design changes nothing in it
      const archived = project([[owner, 'owner']], { state: 'archived' });
      expect((await estimate(owner, archived)).statusCode).toBe(409);
      upstream.down = true;
      expect((await estimate(owner, p)).statusCode).toBe(503);
    });

    it('prices the version asked for, not the working layout', async () => {
      const owner = await user(); const p = project([[owner, 'owner']]);
      const d = upstream.designs.get(p.designId)!;
      const marble = apply(layout, { type: 'setFinish', surface: 'floor', roomId: 'hall', material: 'marble' }).layout;
      const v2 = crypto.randomUUID(); d.versions.set(v2, marble);
      const items = (e: { result: { lines: { item: string }[] } }) => e.result.lines.map(l => l.item);
      expect(items((await estimate(owner, p)).json())).not.toContain('marble');
      expect(items((await estimate(owner, { ...p, versionId: v2 })).json())).toContain('marble');
    });

    it('marks old prices as stale when read (FR-EST-09)', async () => {
      const owner = await user(); const p = project([[owner, 'owner']]);
      const e = (await estimate(owner, p)).json();
      now = new Date('2027-06-01T00:00:00Z');
      expect((await call('GET', `/estimates/${e.id}`, owner)).json().stale).toBe(true);
    });
  });

  describe('own prices (FR-EST-10)', () => {
    it('lets the Owner and a Technician set prices that estimates then use and mark', async () => {
      const owner = await user(), tech = await user(), designer = await user();
      const p = project([[owner, 'owner'], [tech, 'technician'], [designer, 'designer']]);
      const path = `/projects/${p.projectId}/prices`;
      expect((await call('PUT', `${path}/cement`, designer, { pricePaise: 50000 })).statusCode).toBe(403);
      expect((await call('PUT', `${path}/gold-leaf`, owner, { pricePaise: 50000 })).statusCode).toBe(404);
      expect((await call('PUT', `${path}/cement`, owner, { pricePaise: 0 })).statusCode).toBe(422);
      const r = await call('PUT', `${path}/cement`, tech, { pricePaise: 50000, note: 'Quote from local dealer' });
      expect(r.json()).toMatchObject({ itemId: 'cement', pricePaise: 50000, note: 'Quote from local dealer', setBy: tech.id });
      expect((await call('GET', path, designer)).json().items).toHaveLength(1);
      const e = (await estimate(designer, p)).json();
      expect(e.result.userPricedItems).toEqual(['cement']);
      expect(e.result.lines.filter((l: { item: string }) => l.item === 'cement').every((l: { priceSource: string }) => l.priceSource === 'user')).toBe(true);
      expect((await call('DELETE', `${path}/cement`, owner)).statusCode).toBe(204);
      expect((await estimate(designer, p)).json().result.userPricedItems).toEqual([]);
    });
  });
});
