import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { generateKeyPair, SignJWT } from 'jose';
import { createEvent, validateEvent, type EventEnvelope } from '@housevision/contracts';
import {
  createLogger, runMigrations, createTokenVerifier, notFound, TOKEN_AUDIENCE, TOKEN_ISSUER,
  type Membership, type MembershipAccess, type Role,
} from '@housevision/shared';
import { buildApp } from '../src/app.js';
import { readConfig } from '../src/config.js';
import { eventHandler } from '../src/consumers.js';
import { ExportService } from '../src/exports.js';
import { LinkSigner, MemoryStore } from '../src/store.js';
import type { Upstream, VersionInfo } from '../src/upstream.js';
import { estimate, layout, snapshot } from './fixtures.js';

const url = process.env.TEST_DATABASE_URL;
const SCHEMA = 'export_worker_test';
const { publicKey, privateKey } = await generateKeyPair('EdDSA', { crv: 'Ed25519' });
interface TestUser { id: string; token: string }

class FakeMembership implements MembershipAccess {
  projects = new Map<string, Map<string, Membership>>();
  tokens = new Map<string, string>();
  async get(projectId: string, token: string) {
    const m = this.projects.get(projectId)?.get(this.tokens.get(token) ?? '');
    if (!m) throw notFound('project not found');
    return m;
  }
  read = (projectId: string, token: string) => this.get(projectId, token);
}

class FakeUpstream implements Upstream {
  designs = new Map<string, { projectId: string; versions: Map<string, VersionInfo> }>();
  estimates = new Map<string, typeof estimate>(); // by version id
  calls: string[] = [];
  async design(id: string) {
    const d = this.designs.get(id); if (!d) throw notFound('design not found');
    return { id, projectId: d.projectId, reqVersionId: '99999999-9999-4999-8999-999999999999' };
  }
  async version(id: string, v: string) {
    const x = this.designs.get(id)?.versions.get(v); if (!x) throw notFound('design version not found');
    return x;
  }
  async project(id: string) { return { id, name: 'Sharma House', region: 'IN-PB-LDH' }; }
  async requirement(_p: string, v: string) { this.calls.push(`requirement ${v}`); return snapshot().requirement!; }
  async site() { this.calls.push('site'); return null; }
  async estimate(_p: string, _d: string, v: string) { this.calls.push(`estimate ${v}`); return this.estimates.get(v) ?? null; }
}

describe.skipIf(!url)('export-worker (PostgreSQL)', () => {
  let pool: pg.Pool;
  let app: ReturnType<typeof buildApp>;
  let exports: ExportService;
  let handle: ReturnType<typeof eventHandler>;
  const membership = new FakeMembership();
  const upstream = new FakeUpstream();
  const store = new MemoryStore();
  let now = new Date('2026-12-28T10:00:00Z');
  const config = readConfig({ DATABASE_URL: url, LINK_SECRET: 'x'.repeat(40), PUBLIC_BASE_URL: 'https://hv.example/' });

  beforeAll(async () => {
    const admin = new pg.Pool({ connectionString: url });
    await admin.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE; CREATE SCHEMA ${SCHEMA}`);
    await admin.end();
    pool = new pg.Pool({ connectionString: url, options: `-c search_path=${SCHEMA}` });
    await runMigrations(pool, fileURLToPath(new URL('../migrations/', import.meta.url)));
    const logger = createLogger({ service: 'export-worker', level: 'silent' });
    exports = new ExportService({
      pool, logger, membership, upstream, store, links: new LinkSigner(config.LINK_SECRET, config.PUBLIC_BASE_URL, 24),
      fallbackFormats: ['png', 'json'], retainDays: 7, maxQueuedPerUser: 3, now: () => now,
    });
    handle = eventHandler(pool, exports);
    app = buildApp({ config, logger, exports, verify: createTokenVerifier({ key: publicKey }) });
  });
  afterAll(async () => { await pool?.end(); });
  beforeEach(async () => {
    now = new Date('2026-12-28T10:00:00Z');
    upstream.calls = [];
    store.files.clear();
    await pool.query('TRUNCATE exports, owner_plans, plan_formats, outbox, processed_events');
  });

  async function user(): Promise<TestUser> {
    const id = crypto.randomUUID();
    const token = await new SignJWT({ sid: crypto.randomUUID(), roles: ['user'], acct: 'homeowner', ev: true })
      .setProtectedHeader({ alg: 'EdDSA' }).setSubject(id).setIssuer(TOKEN_ISSUER).setAudience(TOKEN_AUDIENCE)
      .setIssuedAt().setExpirationTime('5m').sign(privateKey);
    membership.tokens.set(token, id);
    return { id, token };
  }
  /** A project whose first member is its Owner, with one design and one saved version. */
  function project(members: [TestUser, Role][], over: Partial<VersionInfo> = {}) {
    const projectId = crypto.randomUUID(), designId = crypto.randomUUID(), versionId = crypto.randomUUID();
    const ownerId = members[0][0].id;
    membership.projects.set(projectId, new Map(members.map(([u, role]) =>
      [u.id, { projectId, userId: u.id, role, state: 'active', status: 'designs_generated', region: 'IN-PB-LDH', ownerId }])));
    const s = snapshot();
    upstream.designs.set(designId, { projectId, versions: new Map([[versionId, { ...s.version, id: versionId, designId, ...over }]]) });
    return { projectId, designId, versionId, ownerId };
  }
  const call = (method: string, path: string, u?: TestUser, payload?: object) =>
    app.inject({ method: method as never, url: `/v1${path}`, payload, headers: u ? { authorization: `Bearer ${u.token}` } : {} });
  const ask = (u: TestUser, p: ReturnType<typeof project>, format: string, extra: object = {}) =>
    call('POST', '/exports', u, { designId: p.designId, versionId: p.versionId, format, ...extra });
  const outbox = async (type?: string) =>
    (await pool.query<{ envelope: EventEnvelope }>('SELECT envelope FROM outbox ORDER BY seq')).rows.map(r => r.envelope).filter(e => !type || e.type === type);
  /** Deliver what is in the outbox to the worker, as the broker would. */
  const work = async () => { for (const e of await outbox('export.requested')) await handle(e); };
  const plan = (userId: string, planId: string, exportFormats: string[]) => handle(createEvent({
    type: 'subscription.changed', producer: 'billing-svc', correlationId: crypto.randomUUID(),
    data: { userId, planId, source: 'paid', currentPeriodEnd: null, entitlements: { maxActiveProjects: 15, maxCollaborators: 10, generationsPerDay: 30, aiMessagesPerMonth: 500, exportFormats } },
  }));
  const PRO = ['png', 'json', 'pdf_plan', 'pdf_report', 'xlsx', 'dxf', 'gltf'];

  it('makes a PDF plan in the background, notifies the requester and serves it through a signed link (FR-EXP-13, 20, 21)', async () => {
    const owner = await user();
    const p = project([[owner, 'owner']]);
    await plan(owner.id, 'pro', PRO);
    const r = await ask(owner, p, 'pdf_plan', { paper: 'A4' });
    expect(r.statusCode, r.body).toBe(202);
    expect(r.json()).toMatchObject({ status: 'queued', format: 'pdf_plan', versionNumber: 3, options: { paper: 'A4', scale: 100 }, watermarked: false, downloadUrl: null });
    const [requested] = await outbox('export.requested');
    expect(validateEvent(requested).ok).toBe(true);
    expect(requested.data).toEqual({ exportId: r.json().id, projectId: p.projectId, versionId: p.versionId, format: 'pdf_plan' });

    await work();
    await work(); // a redelivery changes nothing
    const [ready] = await outbox('export.ready');
    expect(validateEvent(ready).ok).toBe(true);
    expect(ready.data).toMatchObject({ exportId: r.json().id, userId: owner.id, projectId: p.projectId, fileName: 'Sharma-House-v3-plans.pdf', expiresAt: '2026-12-29T10:00:00.000Z' });
    expect((ready.data as { url: string }).url).toMatch(/^https:\/\/hv\.example\/v1\/exports\/[\w-]+\/file\?expires=\d+&sig=[\w-]+$/);
    expect(await outbox('export.ready')).toHaveLength(1);

    const got = (await call('GET', `/exports/${r.json().id}`, owner)).json();
    expect(got).toMatchObject({ status: 'ready', fileName: 'Sharma-House-v3-plans.pdf', readyAt: now.toISOString(), deleteAt: '2027-01-04T10:00:00.000Z' });
    expect(got.sizeBytes).toBeGreaterThan(1000);
    const file = await app.inject({ method: 'GET', url: got.downloadUrl.replace('https://hv.example', '') });
    expect(file.statusCode).toBe(200);
    expect(file.headers['content-type']).toBe('application/pdf');
    expect(file.headers['content-disposition']).toBe('attachment; filename="Sharma-House-v3-plans.pdf"');
    expect(file.headers['x-content-type-options']).toBe('nosniff');
    expect(file.rawPayload.subarray(0, 8).toString()).toBe('%PDF-1.4');
    // The snapshot is dropped once the file is made.
    expect((await pool.query('SELECT input FROM exports')).rows[0].input).toBeNull();

    const list = (await call('GET', `/exports?projectId=${p.projectId}`, owner)).json();
    expect(list.items.map((e: { id: string }) => e.id)).toEqual([r.json().id]);
  });

  it("allows only the formats in the Owner's plan, and watermarks PDF on Free (FR-EXP-23, 24)", async () => {
    const owner = await user(), arch = await user();
    const p = project([[owner, 'owner'], [arch, 'architect']]);
    // Before billing has said anything: the configured Free formats.
    const refused = await ask(arch, p, 'pdf_plan');
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toMatchObject({ type: 'https://housevision.dev/problems/plan-limit', detail: "the project Owner's plan does not include PDF plans" });
    expect((await ask(owner, p, 'json')).statusCode).toBe(202);
    // Free as billing announces it, with PDF plans: allowed, watermarked; the architect's own plan does not matter.
    await handle(createEvent({ type: 'plan.updated', producer: 'billing-svc', correlationId: crypto.randomUUID(),
      data: { planId: 'free', version: 2, entitlements: { maxActiveProjects: 3, maxCollaborators: 5, generationsPerDay: 10, aiMessagesPerMonth: 50, exportFormats: ['png', 'json', 'pdf_plan'] } } }));
    await plan(arch.id, 'professional', PRO);
    const svg = await ask(arch, p, 'svg_plan');
    expect(svg.statusCode, svg.body).toBe(202);
    expect(svg.json().watermarked).toBe(true);
    expect((await ask(arch, p, 'dxf')).statusCode).toBe(409);
    await work();
    const id = svg.json().id;
    const key = (await pool.query('SELECT file_key FROM exports WHERE id = $1', [id])).rows[0].file_key;
    expect(store.files.get(key)!.toString()).toContain('HouseVision Free - preliminary');
    // The Owner upgrades: no watermark, DXF allowed.
    await plan(owner.id, 'pro', PRO);
    expect((await ask(arch, p, 'pdf_plan')).json().watermarked).toBe(false);
    expect((await ask(arch, p, 'dxf')).statusCode).toBe(202);
  });

  it('allows only roles that may export the format (FR-EXP-25, ROLES.md 4.3)', async () => {
    const owner = await user(), tech = await user(), viewer = await user(), stranger = await user();
    const p = project([[owner, 'owner'], [tech, 'technician'], [viewer, 'viewer']]);
    await plan(owner.id, 'pro', PRO);
    expect((await ask(viewer, p, 'pdf_plan')).statusCode).toBe(403);
    expect((await ask(viewer, p, 'gltf')).statusCode).toBe(403);
    expect((await ask(tech, p, 'json')).statusCode).toBe(403); // full design data: Owner only
    expect((await ask(tech, p, 'gltf')).statusCode).toBe(202);
    expect((await ask(stranger, p, 'gltf')).statusCode).toBe(404);
    expect((await call('POST', '/exports', undefined, { designId: p.designId, versionId: p.versionId, format: 'gltf' })).statusCode).toBe(401);
    expect((await ask(owner, p, 'png')).statusCode).toBe(422); // PNG is made in the browser
  });

  it('refuses a scale that does not fit the paper, and a spreadsheet without an estimate', async () => {
    const owner = await user();
    const p = project([[owner, 'owner']]);
    await plan(owner.id, 'pro', PRO);
    const r = await ask(owner, p, 'pdf_plan', { paper: 'A4', scale: 50 });
    expect(r.statusCode).toBe(422);
    expect(r.json().detail).toBe('the plan does not fit A4 at 1:50; choose a smaller scale or a larger paper');
    const huge = project([[owner, 'owner']], { layout: { ...layout, plot: { ...layout.plot, width: 400, depth: 500 } } });
    expect((await ask(owner, huge, 'pdf_plan')).json().detail).toBe('the plan does not fit A3 at any standard scale');
    const x = await ask(owner, p, 'xlsx');
    expect(x.statusCode).toBe(409);
    upstream.estimates.set(p.versionId, estimate);
    expect((await ask(owner, p, 'xlsx')).statusCode).toBe(202);
    expect((await ask(owner, p, 'pdf_report')).statusCode).toBe(202);
    expect(upstream.calls).toEqual([`estimate ${p.versionId}`, `estimate ${p.versionId}`, 'requirement 99999999-9999-4999-8999-999999999999', 'site', `estimate ${p.versionId}`]);
    await work();
    const kinds = (await pool.query("SELECT format, content_type, status FROM exports WHERE status = 'ready' ORDER BY format")).rows;
    expect(kinds).toEqual([
      { format: 'pdf_report', content_type: 'application/pdf', status: 'ready' },
      { format: 'xlsx', content_type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', status: 'ready' },
    ]);
  });

  it('keeps each user to a few queued exports', async () => {
    const owner = await user();
    const p = project([[owner, 'owner']]);
    await plan(owner.id, 'pro', PRO);
    for (let i = 0; i < 3; i++) expect((await ask(owner, p, 'gltf')).statusCode).toBe(202);
    expect((await ask(owner, p, 'gltf')).statusCode).toBe(429);
    await work();
    expect((await ask(owner, p, 'gltf')).statusCode).toBe(202);
  });

  it('links expire after 24 hours; asking again gives a fresh one; files go after 7 days (FR-EXP-21, 22)', async () => {
    const owner = await user();
    const p = project([[owner, 'owner']]);
    await plan(owner.id, 'pro', PRO);
    const id = (await ask(owner, p, 'json')).json().id;
    await work();
    const first = (await call('GET', `/exports/${id}`, owner)).json().downloadUrl.replace('https://hv.example', '');
    expect((await app.inject({ method: 'GET', url: first.replace(/sig=[\w-]+/, 'sig=forged') })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: first.replace(/expires=\d+/, 'expires=9999999999') })).statusCode).toBe(403);
    now = new Date('2026-12-29T10:00:01Z');
    const late = await app.inject({ method: 'GET', url: first });
    expect(late.statusCode).toBe(410);
    expect(late.json().detail).toMatch(/expired/);
    const fresh = (await call('GET', `/exports/${id}`, owner)).json();
    expect(fresh.linkExpiresAt).toBe('2026-12-30T10:00:01.000Z');
    const ok = await app.inject({ method: 'GET', url: fresh.downloadUrl.replace('https://hv.example', '') });
    expect(ok.statusCode).toBe(200);
    expect(JSON.parse(ok.body)).toMatchObject({ format: 'housevision.design', version: { number: 3 } });

    now = new Date('2027-01-04T09:59:00Z');
    expect(await exports.sweep()).toBe(0);
    now = new Date('2027-01-04T10:00:00Z');
    const fresher = (await call('GET', `/exports/${id}`, owner)).json().downloadUrl.replace('https://hv.example', '');
    expect(await exports.sweep()).toBe(1);
    expect(store.files.size).toBe(0);
    expect((await call('GET', `/exports/${id}`, owner)).json()).toMatchObject({ status: 'deleted', downloadUrl: null });
    expect((await app.inject({ method: 'GET', url: fresher })).statusCode).toBe(410);
  });

  it("shows an export only to the member who asked for it, while they are a member", async () => {
    const owner = await user(), arch = await user();
    const p = project([[owner, 'owner'], [arch, 'architect']]);
    await plan(owner.id, 'pro', PRO);
    const id = (await ask(arch, p, 'gltf')).json().id;
    expect((await call('GET', `/exports/${id}`, owner)).statusCode).toBe(404);
    expect((await call('GET', `/exports?projectId=${p.projectId}`, owner)).json().items).toEqual([]);
    expect((await call('GET', `/exports/${id}`, arch)).statusCode).toBe(200);
    membership.projects.get(p.projectId)!.delete(arch.id);
    expect((await call('GET', `/exports/${id}`, arch)).statusCode).toBe(404);
  });

  it('deletes the files of a project moved to the trash, and everything of a deleted account', async () => {
    const owner = await user(), arch = await user();
    const p = project([[owner, 'owner'], [arch, 'architect']]);
    await plan(owner.id, 'pro', PRO);
    await ask(owner, p, 'json');
    await ask(arch, p, 'gltf');
    await work();
    expect(store.files.size).toBe(2);
    await handle(createEvent({ type: 'project.deleted', producer: 'project-svc', correlationId: crypto.randomUUID(), data: { projectId: p.projectId, purgeAt: '2027-01-27T10:00:00.000Z' } }));
    expect(store.files.size).toBe(0);
    expect((await pool.query("SELECT DISTINCT status FROM exports")).rows).toEqual([{ status: 'deleted' }]);
    await handle(createEvent({ type: 'user.deletion.requested', producer: 'identity-svc', correlationId: crypto.randomUUID(), data: { userId: arch.id } }));
    expect((await pool.query('SELECT user_id FROM exports')).rows).toEqual([{ user_id: owner.id }]);
  });
});
