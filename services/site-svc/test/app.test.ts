import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { generateKeyPair, SignJWT } from 'jose';
import { validateEvent } from '@housevision/contracts';
import {
  createLogger, runMigrations, createTokenVerifier, notFound, ProblemError, TOKEN_AUDIENCE, TOKEN_ISSUER,
} from '@housevision/shared';
import { buildApp } from '../src/app.js';
import { readConfig } from '../src/config.js';
import { RuleSets } from '../src/rules.js';
import { RequirementsService } from '../src/requirements.js';
import { SiteService } from '../src/site.js';
import type { Membership, MembershipClient, Role } from '../src/membership.js';

const url = process.env.TEST_DATABASE_URL;
const SCHEMA = 'site_svc_test';
const { publicKey, privateKey } = await generateKeyPair('EdDSA', { crv: 'Ed25519' });

interface TestUser { id: string; token: string }

/** Stands in for project-svc: project -> user -> membership. Unknown pairs are 404, as project-svc answers. */
class FakeMembership implements MembershipClient {
  /** The service's own copy (ADR-030) is tested in packages/shared; here views ask the same fake. */
  read = (projectId: string, token: string) => this.get(projectId, token);
  projects = new Map<string, Map<string, Membership>>();
  tokens = new Map<string, string>();
  down = false;
  async get(projectId: string, token: string) {
    if (this.down) throw new ProblemError(503, 'unavailable', 'Service unavailable', 'project service is not available');
    const m = this.projects.get(projectId)?.get(this.tokens.get(token) ?? '');
    if (!m) throw notFound('project not found');
    return m;
  }
}

const doc = (over: Record<string, unknown> = {}) => ({
  unit: 'ft', plot: { width: 30, depth: 50 }, builtUpArea: 1800, floors: 2, budgetPaise: 50_00_000_00,
  budgetIncludesInteriors: false, constructionType: 'rcc_frame',
  rooms: { bedrooms: 3, bathrooms: 2, kitchens: 1, attachedBathrooms: 1, livingDining: 'combined', parkingSlots: 1, extras: ['puja'] },
  style: 'modern', priorities: ['space', 'light', 'budget', 'vastu'], vastu: true, ...over,
});

describe.skipIf(!url)('site-svc (PostgreSQL)', () => {
  let pool: pg.Pool;
  let app: ReturnType<typeof buildApp>;
  const membership = new FakeMembership();

  beforeAll(async () => {
    const admin = new pg.Pool({ connectionString: url });
    await admin.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE; CREATE SCHEMA ${SCHEMA}`);
    await admin.end();
    pool = new pg.Pool({ connectionString: url, options: `-c search_path=${SCHEMA}` });
    await runMigrations(pool, fileURLToPath(new URL('../migrations/', import.meta.url)));
    const logger = createLogger({ service: 'site-svc', level: 'silent' });
    const rules = new RuleSets(pool);
    const deps = { pool, logger, rules, membership };
    const requirements = new RequirementsService(deps);
    app = buildApp({
      config: readConfig({ DATABASE_URL: url }), logger, rules, requirements, site: new SiteService(deps, requirements),
      verify: createTokenVerifier({ key: publicKey }),
    });
  });
  afterAll(async () => { await pool?.end(); });
  beforeEach(async () => {
    membership.down = false;
    await pool.query('TRUNCATE requirement_versions, requirement_drafts, site_profiles, idempotency_keys, outbox');
  });

  // ---------- helpers
  async function user(roles: string[] = ['user']): Promise<TestUser> {
    const id = crypto.randomUUID();
    const token = await new SignJWT({ sid: crypto.randomUUID(), roles, acct: 'homeowner', ev: true })
      .setProtectedHeader({ alg: 'EdDSA' }).setSubject(id).setIssuer(TOKEN_ISSUER).setAudience(TOKEN_AUDIENCE)
      .setIssuedAt().setExpirationTime('5m').sign(privateKey);
    membership.tokens.set(token, id);
    return { id, token };
  }
  function project(members: [TestUser, Role][], extra: Partial<Membership> = {}) {
    const projectId = crypto.randomUUID();
    membership.projects.set(projectId, new Map(members.map(([u, role]) =>
      [u.id, { projectId, userId: u.id, role, state: 'active', status: 'draft', region: 'IN-PB-LDH', ...extra }])));
    return projectId;
  }
  const call = (method: string, path: string, u?: TestUser, payload?: object, headers: Record<string, string> = {}) =>
    app.inject({ method: method as never, url: `/v1${path}`, payload, headers: { ...(u ? { authorization: `Bearer ${u.token}` } : {}), ...headers } });
  const save = (u: TestUser, projectId: string, document: object, complete = false, key: string = crypto.randomUUID()) =>
    call('POST', `/projects/${projectId}/requirements`, u, { document, complete }, { 'idempotency-key': key });
  const outbox = async () => (await pool.query('SELECT envelope FROM outbox ORDER BY seq')).rows.map(r => r.envelope);

  // ---------- requirements
  describe('requirement versions', () => {
    it('saves a complete version with the regional rules applied and emits requirement.version_saved (FR-REQ-26, 28, 30)', async () => {
      const owner = await user(); const p = project([[owner, 'owner']]);
      const r = await save(owner, p, doc(), true);
      expect(r.statusCode, r.body).toBe(201);
      const v = r.json();
      expect(v).toMatchObject({ projectId: p, version: 1, complete: true, valid: true, createdBy: owner.id });
      expect(v.check).toMatchObject({ valid: true, ruleSetVersion: 'IN-PB@1', rulesArePlaceholder: true });
      expect(v.check.figures).toMatchObject({ plotArea: 1500, buildableArea: 1008, setbacks: { front: 5, rear: 3, left: 3, right: 3 } });
      const [evt] = await outbox();
      expect(validateEvent(evt)).toEqual({ ok: true });
      expect(evt).toMatchObject({ type: 'requirement.version_saved', producer: 'site-svc', actor: { userId: owner.id },
        data: { projectId: p, reqVersionId: v.id, version: 1, complete: true, supersedes: null } });
    });

    it('is idempotent per Idempotency-Key', async () => {
      const owner = await user(); const p = project([[owner, 'owner']]);
      const key = crypto.randomUUID();
      const a = await save(owner, p, doc(), false, key);
      const b = await save(owner, p, doc(), false, key);
      expect(b.json().id).toBe(a.json().id);
      expect((await call('GET', `/projects/${p}/requirements`, owner)).json().items).toHaveLength(1);
      expect((await call('POST', `/projects/${p}/requirements`, owner, { document: doc() })).statusCode).toBe(400);
    });

    it('refuses to mark complete while a hard constraint fails, with field paths and suggestions (FR-REQ-21, 25, 28)', async () => {
      const owner = await user(); const p = project([[owner, 'owner']]);
      const bad = doc({ builtUpArea: 2400 });
      const r = await save(owner, p, bad, true);
      expect(r.statusCode).toBe(422);
      expect(r.json().errors).toEqual(expect.arrayContaining([expect.objectContaining({ path: '/builtUpArea' })]));
      // Saving as incomplete keeps the version, marked invalid, with a suggested fix.
      const ok = await save(owner, p, bad, false);
      expect(ok.statusCode).toBe(201);
      expect(ok.json()).toMatchObject({ valid: false, complete: false });
      expect(ok.json().check.issues[0]).toMatchObject({ code: 'PER_FLOOR_EXCEEDS_BUILDABLE', suggestions: ['Increase floors to 3', expect.any(String)] });
    });

    it('rejects invalid documents with field errors (FR-REQ-05, 19, 20)', async () => {
      const owner = await user(); const p = project([[owner, 'owner']]);
      const r = await save(owner, p, doc({ floors: 5, notes: 'x'.repeat(1001), priorities: ['space', 'space', 'light', 'vastu'] }));
      expect(r.statusCode).toBe(422);
      expect(r.json().errors.map((e: { path: string }) => e.path)).toEqual(expect.arrayContaining(['/document/floors', '/document/notes', '/document/priorities']));
    });

    it('requires AI-prefilled values to be confirmed before completion (FR-REQ-31)', async () => {
      const owner = await user(); const p = project([[owner, 'owner']]);
      const r = await save(owner, p, doc({ aiPrefilled: ['/rooms/bedrooms'] }), true);
      expect(r.statusCode).toBe(422);
      expect(r.json().errors).toEqual([{ path: '/rooms/bedrooms', message: 'confirm this AI-filled value' }]);
      expect((await save(owner, p, doc({ aiPrefilled: [] }), true)).statusCode).toBe(201);
    });

    it('lets only an Architect set or change a setback override; others may keep or drop it (FR-REQ-32)', async () => {
      const owner = await user(); const arch = await user();
      const p = project([[owner, 'owner'], [arch, 'architect']]);
      const override = { front: 3, rear: 2, left: 0, right: 0, justification: 'Approved variance letter ref 12/2026' };
      expect((await save(owner, p, doc({ setbackOverride: override }))).statusCode).toBe(403);
      const a = await save(arch, p, doc({ builtUpArea: 2200, setbackOverride: override }), true);
      expect(a.statusCode, a.body).toBe(201);
      expect(a.json().check.figures).toMatchObject({ setbacksOverridden: true, setbacks: { front: 3, rear: 2, left: 0, right: 0 } });
      expect((await save(owner, p, doc({ notes: 'same override', setbackOverride: override }))).statusCode).toBe(201);
      expect((await save(owner, p, doc({ setbackOverride: { ...override, front: 1 } }))).statusCode).toBe(403);
      expect((await save(owner, p, doc())).statusCode).toBe(201);
      expect((await save(owner, p, doc({ setbackOverride: { ...override, justification: 'short' } }))).statusCode).toBe(422);
    });

    it('lists, pages and fetches versions; latest and latest complete; supersedes chains versions (FR-REQ-29, 30)', async () => {
      const owner = await user(); const p = project([[owner, 'owner']]);
      const ids: string[] = [];
      for (const [i, complete] of [[1, true], [2, false], [3, false]] as const)
        ids.push((await save(owner, p, doc({ notes: `v${i}` }), complete)).json().id);
      const page1 = (await call('GET', `/projects/${p}/requirements?limit=2`, owner)).json();
      expect(page1.items.map((v: { version: number }) => v.version)).toEqual([3, 2]);
      const page2 = (await call('GET', `/projects/${p}/requirements?limit=2&cursor=${page1.nextCursor}`, owner)).json();
      expect(page2).toMatchObject({ items: [{ version: 1 }], nextCursor: null });
      expect((await call('GET', `/projects/${p}/requirements?cursor=!!`, owner)).statusCode).toBe(400);
      expect((await call('GET', `/projects/${p}/requirements/latest`, owner)).json()).toMatchObject({ id: ids[2], document: { notes: 'v3' } });
      expect((await call('GET', `/projects/${p}/requirements/latest?complete=true`, owner)).json()).toMatchObject({ id: ids[0], complete: true });
      expect((await call('GET', `/projects/${p}/requirements/${ids[1]}`, owner)).json()).toMatchObject({ version: 2 });
      expect((await call('GET', `/projects/${p}/requirements/${crypto.randomUUID()}`, owner)).statusCode).toBe(404);
      const events = await outbox();
      expect(events.map(e => e.data.supersedes)).toEqual([null, ids[0], ids[1]]);
    });

    it('accepts metric documents and reports figures in metres (FR-REQ-02)', async () => {
      const owner = await user(); const p = project([[owner, 'owner']]);
      const r = await save(owner, p, doc({ unit: 'm', plot: { width: 9.144, depth: 15.24 }, builtUpArea: 167.2 }), true);
      expect(r.statusCode, r.body).toBe(201);
      expect(r.json().check.figures.unit).toBe('m');
      expect(r.json().check.figures.plotArea).toBeCloseTo(139.35, 1);
    });
  });

  describe('draft autosave (FR-REQ-20, 27)', () => {
    it('stores partial drafts with field errors, then the check once complete', async () => {
      const owner = await user(); const p = project([[owner, 'owner']]);
      expect((await call('GET', `/projects/${p}/requirements/draft`, owner)).statusCode).toBe(404);
      const partial = await call('PUT', `/projects/${p}/requirements/draft`, owner, { document: { unit: 'ft', plot: { width: -1 } } });
      expect(partial.statusCode, partial.body).toBe(200);
      expect(partial.json().check).toBeNull();
      expect(partial.json().fieldErrors.map((e: { path: string }) => e.path)).toEqual(expect.arrayContaining(['/plot/width', '/plot/depth', '/floors']));
      const full = await call('PUT', `/projects/${p}/requirements/draft`, owner, { document: doc({ builtUpArea: 700, floors: 1 }) });
      expect(full.json()).toMatchObject({ fieldErrors: [], check: { valid: false, issues: [{ code: 'ROOMS_DO_NOT_FIT' }] }, updatedBy: owner.id });
      expect((await call('GET', `/projects/${p}/requirements/draft`, owner)).json().document.builtUpArea).toBe(700);
      expect((await call('PUT', `/projects/${p}/requirements/draft`, owner, { document: { notes: 'x'.repeat(40_000) } })).statusCode).toBe(400);
    });
  });

  // ---------- permissions (ROLES.md Matrix 1a 2.2, Matrix 3)
  describe('permissions', () => {
    it('lets all members view, Owner/Architect edit requirements, Owner/Architect/Technician edit the site', async () => {
      const owner = await user(); const viewer = await user(); const tech = await user(); const designer = await user(); const stranger = await user();
      const p = project([[owner, 'owner'], [viewer, 'viewer'], [tech, 'technician'], [designer, 'designer']]);
      await save(owner, p, doc());
      expect((await call('GET', `/projects/${p}/requirements`, viewer)).statusCode).toBe(200);
      expect((await save(viewer, p, doc())).statusCode).toBe(403);
      expect((await save(tech, p, doc())).statusCode).toBe(403);
      expect((await save(designer, p, doc())).statusCode).toBe(403);
      expect((await call('PUT', `/projects/${p}/requirements/draft`, viewer, { document: {} })).statusCode).toBe(403);
      const site = { northDeg: 0, roadSides: ['front'] };
      expect((await call('PUT', `/projects/${p}/site`, tech, site)).statusCode).toBe(200);
      expect((await call('PUT', `/projects/${p}/site`, designer, site)).statusCode).toBe(403);
      expect((await call('GET', `/projects/${p}/site`, viewer)).statusCode).toBe(200);
      expect((await call('GET', `/projects/${p}/requirements`, stranger)).statusCode).toBe(404);
      expect((await call('GET', `/projects/${p}/site`, stranger)).statusCode).toBe(404);
    });

    it('refuses changes to archived or approved projects but still allows reading', async () => {
      const owner = await user();
      const archived = project([[owner, 'owner']], { state: 'archived' });
      const approved = project([[owner, 'owner']], { status: 'approved' });
      for (const p of [archived, approved]) {
        expect((await save(owner, p, doc())).statusCode).toBe(409);
        expect((await call('PUT', `/projects/${p}/site`, owner, { northDeg: 0, roadSides: ['front'] })).statusCode).toBe(409);
        expect((await call('GET', `/projects/${p}/requirements`, owner)).statusCode).toBe(200);
      }
    });

    it('answers 503 when project-svc cannot confirm membership, and 401 without a token', async () => {
      const owner = await user(); const p = project([[owner, 'owner']]);
      membership.down = true;
      expect((await call('GET', `/projects/${p}/requirements`, owner)).statusCode).toBe(503);
      expect((await call('GET', `/projects/${p}/requirements`)).statusCode).toBe(401);
    });
  });

  // ---------- site analysis
  describe('site profile and foundation (FR-SITE)', () => {
    it('stores orientation and soil, labelling defaults and sources (FR-SITE-01, 02, 04..09)', async () => {
      const owner = await user(); const p = project([[owner, 'owner']]);
      expect((await call('GET', `/projects/${p}/site`, owner)).statusCode).toBe(404);
      const r = await call('PUT', `/projects/${p}/site`, owner, {
        northDeg: 15, roadSides: ['front', 'left'], soilType: 'clayey', groundwaterDepthM: 4, sources: { groundwaterDepthM: 'report', sbcKnPerM2: 'report' },
      });
      expect(r.statusCode, r.body).toBe(200);
      expect(r.json()).toMatchObject({
        projectId: p, northDeg: 15, roadSides: ['front', 'left'], ruleSetVersion: 'IN-PB@1', updatedBy: owner.id,
        soilType: { value: 'clayey', source: 'user', assumed: false },
        sbcKnPerM2: { value: 75, source: 'default', assumed: true },
        groundwaterDepthM: { value: 4, source: 'report', assumed: false },
      });
      expect(r.json().advisory).toMatch(/advisory/i);
      for (const bad of [{ northDeg: 360, roadSides: ['front'] }, { northDeg: 0, roadSides: [] }, { northDeg: 0, roadSides: ['front', 'front'] },
        { northDeg: 0, roadSides: ['front'], soilType: 'peat' }])
        expect((await call('PUT', `/projects/${p}/site`, owner, bad)).statusCode).toBe(422);
    });

    it('suggests an advisory foundation from soil and the latest requirements (FR-SITE-10..16)', async () => {
      const owner = await user(); const p = project([[owner, 'owner']]);
      const none = await call('GET', `/projects/${p}/site/foundation-suggestion`, owner);
      expect(none.statusCode).toBe(422);
      // No site profile: everything assumed, soil test recommended, seismic zone from the region's rules.
      const q = await call('GET', `/projects/${p}/site/foundation-suggestion?floors=2&constructionType=rcc_frame`, owner);
      expect(q.statusCode, q.body).toBe(200);
      expect(q.json()).toMatchObject({ advisory: true, foundation: 'combined', soilTestRecommended: true, seismicZone: 'IV',
        earthquakeResistantRequired: true, assumedValues: ['soilType', 'sbcKnPerM2', 'groundwaterDepthM'], ruleSetVersion: 'IN-PB@1' });
      expect(q.json().disclaimer).toMatch(/qualified structural engineer/);

      await save(owner, p, doc({ floors: 3, builtUpArea: 2400 }));
      await call('PUT', `/projects/${p}/site`, owner, { northDeg: 0, roadSides: ['front'], soilType: 'expansive', sbcKnPerM2: 90, groundwaterDepthM: 5 });
      const r = (await call('GET', `/projects/${p}/site/foundation-suggestion`, owner)).json();
      expect(r).toMatchObject({ foundation: 'pile', soilTestRecommended: false, inputs: { floors: 3, constructionType: 'rcc_frame' } });
      expect(r.risks.map((x: { code: string }) => x.code)).toEqual(expect.arrayContaining(['EXPANSIVE_SOIL', 'LOW_BEARING_CAPACITY', 'SEISMIC_ZONE']));
      expect((await call('GET', `/projects/${p}/site/foundation-suggestion?floors=9`, owner)).statusCode).toBe(422);
    });
  });

  describe('rule sets (FR-REQ-26)', () => {
    it('serves rule sets by version and the one a project uses', async () => {
      const owner = await user(); const p = project([[owner, 'owner']]);
      const r = await call('GET', '/rule-sets/IN@1', owner);
      expect(r.statusCode).toBe(200);
      expect(r.headers['cache-control']).toContain('immutable');
      expect(r.json()).toMatchObject({ version: 'IN@1', placeholder: true, setbacks: { front: 5, rear: 3, left: 3, right: 3 }, seismicZone: 'III' });
      expect((await call('GET', '/rule-sets/XX@9', owner)).statusCode).toBe(404);
      expect((await call('GET', '/rule-sets/in@1', owner)).statusCode).toBe(422);
      expect((await call('GET', `/projects/${p}/site/rules`, owner)).json()).toMatchObject({ version: 'IN-PB@1', region: 'IN-PB' });
      const other = project([[owner, 'owner']], { region: 'IN-KA-BLR' });
      expect((await call('GET', `/projects/${other}/site/rules`, owner)).json().version).toBe('IN@1');
    });
  });

  describe('rule-set administration (FR-ADM-04, 09, 10, 12)', () => {
    // A region no other test uses, so new revisions do not change what the other tests see.
    const base = async (u: TestUser) => {
      const { version: _v, region: _r, ...rest } = (await call('GET', '/rule-sets/IN@1', u)).json();
      return { ...rest, region: 'xt-aa', source: 'Test bye-law 2026', placeholder: false };
    };

    it('lets only a Content Admin or Super Admin publish', async () => {
      const plain = await user(); const support = await user(['user', 'support']);
      expect((await call('POST', '/rule-sets', plain, await base(plain))).statusCode).toBe(403);
      expect((await call('POST', '/rule-sets', support, await base(plain))).statusCode).toBe(403);
      expect((await call('POST', '/rule-sets', undefined, await base(plain))).statusCode).toBe(401);
    });

    it('publishes numbered revisions, uses the newest for new work, keeps the old ones, and logs each with before and after', async () => {
      const admin = await user(['user', 'content_admin']);
      const b = await base(admin);
      const r1 = await call('POST', '/rule-sets', admin, b);
      expect(r1.statusCode).toBe(201);
      expect(r1.json()).toMatchObject({ version: 'XT-AA@1', region: 'XT-AA', placeholder: false, setbacks: { front: 5 } });
      const r2 = await call('POST', '/rule-sets', admin, { ...b, setbacks: { ...b.setbacks, front: 10 }, reason: 'Amended front setback' });
      expect(r2.json().version).toBe('XT-AA@2');
      const p = project([[admin, 'owner']], { region: 'XT-AA-ZZ' });
      expect((await call('GET', `/projects/${p}/site/rules`, admin)).json()).toMatchObject({ version: 'XT-AA@2', setbacks: { front: 10 } });
      expect((await call('GET', '/rule-sets/XT-AA@1', admin)).json().setbacks.front).toBe(5);

      const list = (await call('GET', '/rule-sets?region=xt-aa', admin)).json().items;
      expect(list.map((x: { version: string }) => x.version)).toEqual(['XT-AA@2', 'XT-AA@1']);
      expect(list[0]).toMatchObject({ revision: 2, createdBy: admin.id, source: 'Test bye-law 2026' });
      expect((await call('GET', '/rule-sets', admin)).json().items.map((x: { version: string }) => x.version)).toEqual(expect.arrayContaining(['IN@1', 'IN-PB@1']));

      const audit = (await outbox()).filter(e => e.type === 'admin.action');
      expect(audit).toHaveLength(2);
      expect(audit[0]).toMatchObject({ actor: { userId: admin.id }, data: { action: 'rule_set.published', target: { type: 'rule_set', id: 'XT-AA@1' }, before: null } });
      expect(audit[1].data).toMatchObject({ reason: 'Amended front setback', before: { version: 'XT-AA@1', setbacks: { front: 5 } }, after: { version: 'XT-AA@2', setbacks: { front: 10 } } });
    });

    it('rejects impossible or incomplete rules with every problem listed', async () => {
      const admin = await user(['user', 'super_admin']);
      const b = await base(admin);
      const { kitchen: _k, ...rooms } = b.minRoomArea;
      const r = await call('POST', '/rule-sets', admin, { ...b, setbacks: { ...b.setbacks, rear: -1 }, maxFar: 0, minRoomArea: { ...rooms, attic: 50 } });
      expect(r.statusCode).toBe(422);
      const paths = r.json().errors.map((e: { path: string }) => e.path).join(' ');
      for (const p of ['/setbacks/rear', '/maxFar', '/minRoomArea/kitchen', '/minRoomArea']) expect(paths).toContain(p);
      expect((await call('POST', '/rule-sets', admin, { ...b, region: 'India!' })).statusCode).toBe(422);
    });
  });
});
