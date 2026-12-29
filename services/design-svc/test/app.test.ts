import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { generateKeyPair, SignJWT } from 'jose';
import { createEvent, validateEvent, validateRealtime, type EventEnvelope } from '@housevision/contracts';
import { evaluate, generate, type Command } from '@housevision/design-engine';
import {
  createLogger, runMigrations, createTokenVerifier, notFound, TOKEN_AUDIENCE, TOKEN_ISSUER,
  type Membership, type MembershipClient, type Role,
} from '@housevision/shared';
import { buildApp } from '../src/app.js';
import { sharedDesign, type ShareLink, type ShareResolver } from '../src/shared-view.js';
import { readConfig } from '../src/config.js';
import { LayoutStore } from '../src/store.js';
import { GenerationService, type CompletedData, type GenerationInput } from '../src/requests.js';
import { DesignService } from '../src/designs.js';
import type { LiveChange } from '../src/core.js';
import { eventHandler } from '../src/consumers.js';
import type { SiteClient, RequirementVersion, SiteProfile, RuleSetData } from '../src/site-client.js';
import type { CostModel, EstimationClient } from '../src/estimation-client.js';
import { costScorer, PLACEHOLDER_CATALOG } from '@housevision/estimation';
import { priceSnapshotId } from '../src/requests.js';

const url = process.env.TEST_DATABASE_URL;
const mongoUrl = process.env.TEST_MONGO_URL;
const SCHEMA = 'design_svc_test';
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

/** PLACEHOLDER values, as seeded in site-svc IN@1. */
const RULES: RuleSetData = {
  version: 'IN@1', placeholder: true, setbacks: { front: 5, rear: 3, left: 3, right: 3 }, maxFar: 1.75,
  minRoomArea: { bedroom: 100, guest: 100, living: 120, dining: 80, living_dining: 160, kitchen: 50, bathroom: 30, puja: 16, study: 64, store: 25, balcony: 30, utility: 25, stair: 40 },
  circulationFactor: 1.2, parkingSlotArea: 135, minCostPerSqftPaise: { rcc_frame: 180000, load_bearing: 150000, steel_frame: 220000, prefab: 160000 }, interiorsFactor: 1.35,
};

class FakeSite implements SiteClient {
  versions = new Map<string, RequirementVersion>();
  sites = new Map<string, SiteProfile>();
  async requirement(projectId: string, versionId: string | undefined) {
    const all = [...this.versions.values()].filter(v => v.projectId === projectId);
    const v = versionId ? all.find(x => x.id === versionId) : all.filter(x => x.complete).sort((a, b) => b.version - a.version)[0];
    if (!v) throw versionId ? notFound('requirement version not found') : Object.assign(new Error('x'), { status: 409 });
    return v;
  }
  async site(projectId: string) { return this.sites.get(projectId) ?? null; }
  async ruleSet() { return RULES; }
}

/** estimation-svc: a cost model per project, or null when it is "down" (the real client answers null on any failure). */
class FakeEstimation implements EstimationClient {
  down = false;
  budget: CostModel['budget'] = { budgetPaise: 14_00_000_00, includesInteriors: false };
  calls: string[] = [];
  async costModel(projectId: string, reqVersionId: string, floors: number) {
    this.calls.push(`${reqVersionId} ${floors}`);
    if (this.down) return null;
    return { catalog: PLACEHOLDER_CATALOG as unknown as CostModel['catalog'], userPrices: {}, reqVersionId, contingencyPct: 10, budget: this.budget,
      inputs: { constructionType: 'rcc_frame', foundation: 'isolated', seismicZone: 'III', soilAssumed: true } };
  }
}

const doc = () => ({
  unit: 'ft' as const, plot: { width: 30, depth: 40 }, builtUpArea: 700, floors: 1, budgetPaise: 50_00_000_00,
  budgetIncludesInteriors: false, constructionType: 'rcc_frame',
  rooms: { bedrooms: 2, bathrooms: 1, kitchens: 1, attachedBathrooms: 0, livingDining: 'combined' as const, parkingSlots: 0, extras: [], minSizes: {}, floorPlacements: [] },
  style: 'modern', priorities: ['space', 'light', 'budget', 'vastu'] as ('budget' | 'space' | 'light' | 'vastu')[], vastu: true,
});

describe.skipIf(!url || !mongoUrl)('design-svc (PostgreSQL + MongoDB)', () => {
  let pool: pg.Pool;
  let store: LayoutStore;
  let app: ReturnType<typeof buildApp>;
  let generation: GenerationService;
  let handle: ReturnType<typeof eventHandler>;
  const membership = new FakeMembership();
  /** project-svc's answer for live share links, by token. */
  const links = new Map<string, ShareLink>();
  const shares: ShareResolver = { async resolve(t) { const l = links.get(t); if (!l) throw notFound('this link is invalid, expired or revoked'); return l; } };
  const site = new FakeSite();
  const estimation = new FakeEstimation();
  const live = { sent: [] as LiveChange[], async publish(c: LiveChange) { this.sent.push(c); } };

  beforeAll(async () => {
    const admin = new pg.Pool({ connectionString: url });
    await admin.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE; CREATE SCHEMA ${SCHEMA}`);
    await admin.end();
    pool = new pg.Pool({ connectionString: url, options: `-c search_path=${SCHEMA}` });
    await runMigrations(pool, fileURLToPath(new URL('../migrations/', import.meta.url)));
    store = await LayoutStore.connect(mongoUrl!, 'design_svc_test');
    const logger = createLogger({ service: 'design-svc', level: 'silent' });
    const config = readConfig({ DATABASE_URL: url, MONGO_URL: mongoUrl, GENERATION_DAILY_LIMIT: '3' });
    const deps = { pool, logger, store, membership, site, estimation, config, live };
    generation = new GenerationService(deps);
    handle = eventHandler(pool, generation);
    app = buildApp({
      config, logger, generation, designs: new DesignService(deps), verify: createTokenVerifier({ key: publicKey }),
      shared: token => sharedDesign(pool, store, shares, token),
    });
  });
  afterAll(async () => { await pool?.end(); await store?.close(); });
  beforeEach(async () => {
    await pool.query('TRUNCATE design_requests, plan_limits, owner_plans, designs, design_versions, selected_designs, latest_requirements, idempotency_keys, outbox, processed_events, review_watch');
    await store.clear();
    site.versions.clear(); site.sites.clear();
    live.sent = [];
    estimation.down = false; estimation.calls = []; estimation.budget = { budgetPaise: 14_00_000_00, includesInteriors: false };
  });

  // ---------- helpers
  async function user(): Promise<TestUser> {
    const id = crypto.randomUUID();
    const token = await new SignJWT({ sid: crypto.randomUUID(), roles: ['user'], acct: 'homeowner', ev: true })
      .setProtectedHeader({ alg: 'EdDSA' }).setSubject(id).setIssuer(TOKEN_ISSUER).setAudience(TOKEN_AUDIENCE)
      .setIssuedAt().setExpirationTime('5m').sign(privateKey);
    membership.tokens.set(token, id);
    return { id, token };
  }
  function project(members: [TestUser, Role][], extra: Partial<Membership> = {}) {
    const projectId = crypto.randomUUID();
    membership.projects.set(projectId, new Map(members.map(([u, role]) =>
      [u.id, { projectId, userId: u.id, role, state: 'active', status: 'draft', region: 'IN', ...extra }])));
    return projectId;
  }
  function requirement(projectId: string, complete = true, version = 1) {
    const v: RequirementVersion = { id: crypto.randomUUID(), projectId, version, complete, valid: true, document: doc(), check: { ruleSetVersion: 'IN@1', rulesArePlaceholder: true } };
    site.versions.set(v.id, v);
    return v;
  }
  const call = (method: 'GET' | 'POST' | 'PUT', path: string, u?: TestUser, payload?: unknown, headers: Record<string, string> = {}) =>
    app.inject({ method, url: path, payload: payload as never, headers: { ...(u ? { authorization: `Bearer ${u.token}` } : {}), ...headers } });
  const start = (projectId: string, u: TestUser, body: unknown = {}, key: string = crypto.randomUUID()) =>
    call('POST', `/v1/projects/${projectId}/design-requests`, u, body, { 'idempotency-key': key });
  const outbox = async (type: string) =>
    (await pool.query<{ envelope: EventEnvelope }>('SELECT envelope FROM outbox WHERE type = $1 ORDER BY seq', [type])).rows.map(r => r.envelope);

  /** Stands in for generation-worker: runs the engine on the job's input and publishes generation.completed. */
  async function work(job: EventEnvelope, tamper?: (d: CompletedData) => void) {
    const data = job.data as { designRequestId: string; seed: number; input: GenerationInput };
    const result = generate({ ...data.input, seed: data.seed, settings: { populationSize: 24, generations: 24, islands: 2 } });
    const completed: CompletedData = {
      designRequestId: data.designRequestId, generatorVersion: result.generatorVersion, seed: result.seed,
      settings: result.settings as never, weights: result.weights as never, stats: result.stats,
      candidates: result.candidates.map(c => ({ candidateId: crypto.randomUUID(), layout: c.layout, focus: c.focus, bestMatch: c.bestMatch, scores: { ...c.scores } })),
    };
    tamper?.(completed);
    const evt = createEvent({ type: 'generation.completed', producer: 'generation-worker', correlationId: job.correlationId, data: completed as never });
    expect(validateEvent(evt)).toEqual({ ok: true });
    return { evt, outcome: await handle(evt) };
  }
  async function generated(owner: TestUser) {
    const projectId = project([[owner, 'owner']]);
    requirement(projectId);
    const r = await start(projectId, owner);
    expect(r.statusCode).toBe(202);
    const [job] = await outbox('generation.requested');
    await work(job);
    const designs = (await call('GET', `/v1/projects/${projectId}/designs`, owner)).json().items as { id: string; valid: boolean; scores: Record<string, number> }[];
    return { projectId, requestId: r.json().id as string, designs };
  }

  // ---------- generation
  it('queues a run with the whole engine input and a valid generation.requested job (FR-GEN-01, 02, 31)', async () => {
    const owner = await user();
    const projectId = project([[owner, 'owner']]);
    const v = requirement(projectId);
    site.sites.set(projectId, { northDeg: 30, roadSides: ['left'] });
    const r = await start(projectId, owner, { seed: 42 });
    expect(r.statusCode).toBe(202);
    expect(r.json()).toMatchObject({ projectId, reqVersionId: v.id, ruleSetVersion: 'IN@1', seed: 42, status: 'queued', designs: [] });
    expect(r.json().assumptions).toEqual([expect.stringMatching(/^Rule set IN@1 holds placeholder/), expect.stringMatching(/^Budget scores use price catalog IN@1, which holds placeholder prices/)]);
    const [job] = await outbox('generation.requested');
    expect(validateEvent(job)).toEqual({ ok: true });
    expect(job.actor).toEqual({ userId: owner.id });
    expect(job.data).toMatchObject({ designRequestId: r.json().id, seed: 42, input: { site: { northDeg: 30, roadSides: ['left'] }, preferences: { vastu: true } } });
    expect((job.data as { input: GenerationInput }).input.rules).not.toHaveProperty('version');
  });

  it('puts the cost model in the job, so budget is scored by cost (FR-EST-28)', async () => {
    const owner = await user();
    const projectId = project([[owner, 'owner']]);
    const v = requirement(projectId);
    await start(projectId, owner, { seed: 9 });
    expect(estimation.calls).toEqual([`${v.id} 1`]);
    const [job] = await outbox('generation.requested');
    expect(validateEvent(job)).toEqual({ ok: true });
    const data = job.data as { priceSnapshotId: string; cost: CostModel & { catalogVersion: string } };
    expect(data.priceSnapshotId).toBe(priceSnapshotId('IN@1'));
    expect(data.cost).toMatchObject({ catalogVersion: 'IN@1', contingencyPct: 10, budget: { budgetPaise: 14_00_000_00 } });
    expect(data.cost).not.toHaveProperty('reqVersionId');
    // What the worker will do with it: the same estimate as estimation-svc.
    expect(costScorer(data.cost as never)).not.toBeNull();
  });

  it('still generates when prices are unavailable or there is no budget, and says how budget is scored', async () => {
    const owner = await user();
    estimation.down = true;
    const a = project([[owner, 'owner']]);
    requirement(a);
    const r = await start(a, owner);
    expect(r.statusCode).toBe(202);
    expect(r.json().assumptions).toContain('Prices were not available, so the budget score compares wall length instead of cost.');
    const [job] = await outbox('generation.requested');
    expect(validateEvent(job)).toEqual({ ok: true });
    expect(job.data).toMatchObject({ priceSnapshotId: '00000000-0000-0000-0000-000000000000' });
    expect(job.data).not.toHaveProperty('cost');

    estimation.down = false; estimation.budget = null;
    const b = project([[owner, 'owner']]);
    requirement(b);
    expect((await start(b, owner)).json().assumptions).toContain('No budget was given, so the budget score compares wall length instead of cost.');
  });

  it('assumes a front road when no site profile exists, and says so', async () => {
    const owner = await user();
    const projectId = project([[owner, 'owner']]);
    requirement(projectId);
    const r = await start(projectId, owner);
    expect(r.json().assumptions[0]).toMatch(/No site profile/);
    expect((await outbox('generation.requested'))[0].data).toMatchObject({ input: { site: { northDeg: 0, roadSides: ['front'] } } });
  });

  it('refuses incomplete requirements, wrong roles and read-only projects', async () => {
    const [owner, designer, viewer] = [await user(), await user(), await user()];
    const projectId = project([[owner, 'owner'], [designer, 'designer'], [viewer, 'viewer']]);
    const draft = requirement(projectId, false);
    expect((await start(projectId, owner, { reqVersionId: draft.id })).statusCode).toBe(409);
    requirement(projectId, true, 2);
    expect((await start(projectId, designer)).statusCode).toBe(403);
    expect((await start(projectId, viewer)).statusCode).toBe(403);
    expect((await start(projectId, await user())).statusCode).toBe(404);
    const archived = project([[owner, 'owner']], { state: 'archived' });
    requirement(archived);
    expect((await start(archived, owner)).statusCode).toBe(409);
  });

  it('allows one queued run per project, replays an Idempotency-Key and caps runs per day (FR-GEN-06)', async () => {
    const owner = await user();
    const projectId = project([[owner, 'owner']]);
    requirement(projectId);
    const first = await start(projectId, owner, {}, 'k1');
    expect((await start(projectId, owner, {}, 'k1')).json()).toEqual(first.json());
    expect((await start(projectId, owner)).statusCode).toBe(409);
    // a lost job stops blocking after the timeout
    await pool.query(`UPDATE design_requests SET created_at = now() - interval '1 hour'`);
    expect((await call('GET', `/v1/design-requests/${first.json().id}`, owner)).json()).toMatchObject({ status: 'failed', failureReason: 'generation timed out' });
    await call('GET', `/v1/projects/${projectId}/design-requests`, owner); // already expired: announced once
    const timedOut = await outbox('design.generation_failed');
    expect(timedOut.map(e => e.data)).toEqual([{ projectId, designRequestId: first.json().id, requestedBy: owner.id, reason: 'generation timed out' }]);
    expect(validateEvent(timedOut[0])).toEqual({ ok: true });
    const second = await start(projectId, owner);
    expect(second.statusCode).toBe(202);
    await call('POST', `/v1/design-requests/${second.json().id}/cancel`, owner);
    await pool.query(`UPDATE design_requests SET created_at = now() WHERE status <> 'queued'`);
    const third = await start(projectId, owner);
    expect(third.statusCode).toBe(202);
    await call('POST', `/v1/design-requests/${third.json().id}/cancel`, owner);
    expect((await start(projectId, owner)).statusCode).toBe(429);
  });

  it("counts a day's runs across the Owner's projects against the Owner's plan (FR-GEN-06, FR-BIL-03)", async () => {
    const [owner, architect] = [await user(), await user()];
    const ent = (n: number) => ({ maxActiveProjects: 3, maxCollaborators: 5, generationsPerDay: n, aiMessagesPerMonth: 50, exportFormats: ['png'] });
    const billing = (type: string, data: object) => handle(createEvent({ type, producer: 'billing-svc', correlationId: 'c', data: data as never }));
    await billing('plan.updated', { planId: 'free', version: 1, entitlements: ent(1) });
    await billing('subscription.changed', { userId: owner.id, planId: 'pro', entitlements: ent(2), source: 'paid' });
    const [a, b] = [project([[owner, 'owner'], [architect, 'architect']], { ownerId: owner.id }), project([[owner, 'owner']], { ownerId: owner.id })];
    const run = async (projectId: string, u: TestUser) => {
      requirement(projectId);
      const r = await start(projectId, u);
      if (r.statusCode === 202) await call('POST', `/v1/design-requests/${r.json().id}/cancel`, u);
      return r;
    };
    expect((await run(a, architect)).statusCode).toBe(202); // an architect's run counts against the Owner's plan
    expect((await run(b, owner)).statusCode).toBe(202);
    const over = await run(a, owner);
    expect(over.statusCode).toBe(429);
    expect(over.json().detail).toMatch(/allows 2 design generations a day/);
    await billing('plan.updated', { planId: 'pro', version: 2, entitlements: ent(3) });
    expect((await run(b, owner)).statusCode).toBe(202);
    // Another Owner never mentioned by billing is on Free as announced.
    const other = await user();
    const c = project([[other, 'owner']], { ownerId: other.id });
    expect((await run(c, other)).statusCode).toBe(202);
    expect((await run(c, other)).statusCode).toBe(429);
  });

  it('stores valid candidates from generation.completed and announces them, once (FR-GEN-20..24)', async () => {
    const owner = await user();
    const projectId = project([[owner, 'owner']]);
    requirement(projectId);
    const r = await start(projectId, owner);
    const [job] = await outbox('generation.requested');
    const { evt, outcome } = await work(job);
    expect(outcome).toBe('processed');
    expect(await handle(evt)).toBe('duplicate');

    const req = (await call('GET', `/v1/design-requests/${r.json().id}`, owner)).json();
    expect(req.status).toBe('completed');
    expect(req.generatorVersion).toBe('1.0.0');
    expect(req.designs.length).toBeGreaterThanOrEqual(3);
    expect(req.designs.length).toBeLessThanOrEqual(5);
    expect(req.designs[0]).toMatchObject({ rank: 1, focus: 'best-match', bestMatch: true, valid: true, outdated: false, selected: false });
    expect(req.designs[0].scores).toHaveProperty('composite');

    const ready = await outbox('design.options_ready');
    expect(ready).toHaveLength(1);
    expect(validateEvent(ready[0])).toEqual({ ok: true });
    expect(ready[0].data).toEqual({ projectId, designRequestId: r.json().id, designIds: req.designs.map((d: { id: string }) => d.id), requestedBy: owner.id });
    expect(await outbox('design.version_saved')).toHaveLength(req.designs.length);

    const design = (await call('GET', `/v1/designs/${req.designs[0].id}`, owner)).json();
    expect(design.head).toMatchObject({ revision: 0, validation: { valid: true } });
    expect(design.metrics).toHaveProperty('daylight');
    const versions = (await call('GET', `/v1/designs/${design.id}/versions`, owner)).json().items;
    expect(versions).toEqual([expect.objectContaining({ number: 1, source: 'generated', valid: true, createdBy: null })]);
  });

  it('re-checks candidates and drops any the engine rejects (constraint-first)', async () => {
    const owner = await user();
    const projectId = project([[owner, 'owner']]);
    requirement(projectId);
    const r = await start(projectId, owner);
    const [job] = await outbox('generation.requested');
    let sent = 0;
    await work(job, d => {
      sent = d.candidates.length;
      const room = d.candidates[0].layout.floors[0].rooms[0];
      room.x = -50; // outside the plot
    });
    const req = (await call('GET', `/v1/design-requests/${r.json().id}`, owner)).json();
    expect(req.designs).toHaveLength(sent - 1);
    expect(req.designs.every((d: { valid: boolean }) => d.valid)).toBe(true);
  });

  it('fails the run and tells the requester when every candidate is rejected', async () => {
    const owner = await user();
    const projectId = project([[owner, 'owner']]);
    requirement(projectId);
    const r = await start(projectId, owner);
    const [job] = await outbox('generation.requested');
    await work(job, d => { for (const c of d.candidates) c.layout.floors[0].rooms[0].x = -50; });
    expect((await call('GET', `/v1/design-requests/${r.json().id}`, owner)).json()).toMatchObject({ status: 'failed', failureReason: 'no valid design was produced' });
    expect((await outbox('design.generation_failed')).map(e => e.data)).toEqual([
      { projectId, designRequestId: r.json().id, requestedBy: owner.id, reason: 'no valid design was produced' }]);
    expect(await outbox('design.options_ready')).toHaveLength(0);
  });

  it('discards results after a cancel and records failures (FR-GEN-04, 33)', async () => {
    const owner = await user();
    const projectId = project([[owner, 'owner']]);
    requirement(projectId);
    const r = await start(projectId, owner);
    const id = r.json().id;
    expect((await call('POST', `/v1/design-requests/${id}/cancel`, owner)).json().status).toBe('cancelled');
    const [cancelEvt] = await outbox('generation.cancelled');
    expect(validateEvent(cancelEvt)).toEqual({ ok: true });
    expect(cancelEvt.data).toEqual({ designRequestId: id, projectId });
    expect((await call('POST', `/v1/design-requests/${id}/cancel`, owner)).statusCode).toBe(409);
    const [job] = await outbox('generation.requested');
    await work(job);
    expect((await call('GET', `/v1/design-requests/${id}`, owner)).json()).toMatchObject({ status: 'cancelled', designs: [] });

    const again = await start(projectId, owner);
    const failed = createEvent({ type: 'generation.failed', producer: 'generation-worker', correlationId: crypto.randomUUID(), data: {
      designRequestId: again.json().id, reason: 'no valid design was found',
      explanation: { message: 'No valid design.', reasons: [{ code: 'MIN_AREA', count: 12, explanation: 'Rooms are too small.' }] },
    } });
    expect(await handle(failed)).toBe('processed');
    expect((await call('GET', `/v1/design-requests/${again.json().id}`, owner)).json()).toMatchObject({
      status: 'failed', failureReason: 'no valid design was found', explanation: { reasons: [{ code: 'MIN_AREA' }] },
    });
    // The cancelled run's failure is not announced; the real one is, once.
    expect((await outbox('design.generation_failed')).map(e => e.data)).toEqual([
      { projectId, designRequestId: again.json().id, requestedBy: owner.id, reason: 'no valid design was found' }]);
    const list = (await call('GET', `/v1/projects/${projectId}/design-requests?limit=1`, owner)).json();
    expect(list.items).toHaveLength(1);
    expect((await call('GET', `/v1/projects/${projectId}/design-requests?cursor=${list.nextCursor}`, owner)).json().items).toHaveLength(1);
  });

  it('shows the furthest progress of a running generation (FR-GEN-03)', async () => {
    const owner = await user();
    const projectId = project([[owner, 'owner']]);
    requirement(projectId);
    const id = (await start(projectId, owner)).json().id;
    const progress = (generation: number) => createEvent({ type: 'generation.progress', producer: 'generation-worker', correlationId: 'c',
      data: { designRequestId: id, generation, generations: 60, feasible: 3 } });
    expect(await handle(progress(30))).toBe('processed');
    await handle(progress(12)); // late, older update
    expect((await call('GET', `/v1/design-requests/${id}`, owner)).json().progress).toMatchObject({ generation: 30, generations: 60, percent: 50, feasible: 3 });
    await expect(handle({ ...progress(40), data: { designRequestId: id } })).rejects.toThrow(/invalid event/);
    const [job] = await outbox('generation.requested');
    await work(job);
    await handle(progress(59)); // after completion: ignored
    expect((await call('GET', `/v1/design-requests/${id}`, owner)).json()).toMatchObject({ status: 'completed', progress: { generation: 30 } });
  });

  // ---------- editing
  it('applies commands with optimistic revisions, layer permissions and exact inverses (FR-EDT-13..19)', async () => {
    const [owner, architect, designer] = [await user(), await user(), await user()];
    const { projectId, designs } = await generated(owner);
    membership.projects.get(projectId)!.set(architect.id, { projectId, userId: architect.id, role: 'architect', state: 'active', status: 'draft', region: 'IN' });
    membership.projects.get(projectId)!.set(designer.id, { projectId, userId: designer.id, role: 'designer', state: 'active', status: 'draft', region: 'IN' });
    const id = designs[0].id;
    const before = (await call('GET', `/v1/designs/${id}`, owner)).json().head.layout;
    const room = before.floors[0].rooms.find((r: { type: string }) => r.type === 'bedroom');
    const cmd = (baseRevision: number, command: unknown) => ({ baseRevision, command });

    const move: Command = { type: 'moveRoom', roomId: room.id, x: -40, y: room.y };
    expect((await call('POST', `/v1/designs/${id}/commands`, designer, cmd(0, move))).statusCode).toBe(403);
    const r = await call('POST', `/v1/designs/${id}/commands`, architect, cmd(0, move));
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ revision: 1, inverse: { type: 'moveRoom', roomId: room.id, x: room.x }, validation: { valid: false } });
    expect((await call('GET', `/v1/projects/${projectId}/designs`, owner)).json().items.find((d: { id: string }) => d.id === id).valid).toBe(false);

    expect((await call('POST', `/v1/designs/${id}/commands`, owner, cmd(0, move))).statusCode).toBe(409);
    expect((await call('POST', `/v1/designs/${id}/commands`, owner, cmd(1, { type: 'moveRoom', roomId: 'nope', x: 1, y: 1 }))).statusCode).toBe(422);
    expect((await call('POST', `/v1/designs/${id}/commands`, owner, cmd(1, { type: 'teleport' }))).statusCode).toBe(422);

    // Checks and scores: the client can run the same engine on the same context and get the same answer (FR-EDT-41).
    const edited = (await call('GET', `/v1/designs/${id}`, owner)).json();
    const own = evaluate(edited.head.layout, edited.context);
    expect(r.json()).toMatchObject({ scores: own.scores, validation: JSON.parse(JSON.stringify(own.validation)) });
    expect(edited.scores).toEqual(own.scores);
    expect(edited.scores).not.toEqual(designs[0].scores);

    const undo = await call('POST', `/v1/designs/${id}/commands`, owner, cmd(1, r.json().inverse));
    expect(undo.json()).toMatchObject({ revision: 2, validation: { valid: true } });
    expect((await call('GET', `/v1/designs/${id}`, owner)).json().head.layout).toEqual(before);
    expect((await call('GET', `/v1/projects/${projectId}/designs`, owner)).json().items.find((d: { id: string }) => d.id === id).valid).toBe(true);

    expect((await call('GET', `/v1/designs/${id}`, owner)).json().scores).toEqual(designs[0].scores); // back to the generated ones
    expect((await call('POST', `/v1/designs/${id}/commands`, designer, cmd(2, { type: 'setFinish', surface: 'floor', roomId: room.id, material: 'marble' }))).statusCode).toBe(200);

    membership.projects.get(projectId)!.get(owner.id)!.status = 'approved';
    expect((await call('POST', `/v1/designs/${id}/commands`, owner, cmd(3, move))).statusCode).toBe(409);
  });

  it('rebases an edit made on an older revision when it touches other elements, and publishes each change live (FR-COL-14, 17)', async () => {
    const [owner, architect] = [await user(), await user()];
    const { projectId, designs } = await generated(owner);
    membership.projects.get(projectId)!.set(architect.id, { projectId, userId: architect.id, role: 'architect', state: 'active', status: 'draft', region: 'IN' });
    const id = designs[0].id;
    const before = (await call('GET', `/v1/designs/${id}`, owner)).json().head.layout;
    const [a, b] = before.floors[0].rooms;
    // Both start from revision 0: the architect renames one room, the owner (later) another.
    const first = await call('POST', `/v1/designs/${id}/commands`, architect, { baseRevision: 0, command: { type: 'updateRoom', roomId: a.id, name: 'Hall' }, clientId: 'tab-architect' });
    expect(first.json()).toMatchObject({ revision: 1 });
    expect(first.json().rebased).toBeUndefined();
    const second = await call('POST', `/v1/designs/${id}/commands`, owner, { baseRevision: 0, command: { type: 'updateRoom', roomId: b.id, name: 'Den' } });
    expect(second.statusCode).toBe(200);
    expect(second.json()).toMatchObject({ revision: 2, rebased: true, inverse: { type: 'updateRoom', roomId: b.id } });
    const head = (await call('GET', `/v1/designs/${id}`, owner)).json().head;
    expect(head.revision).toBe(2);
    expect(head.layout.floors[0].rooms.slice(0, 2).map((r: { name?: string }) => r.name)).toEqual(['Hall', 'Den']);
    // The same element changed by both: refused, nothing lost on the server.
    const clash = await call('POST', `/v1/designs/${id}/commands`, owner, { baseRevision: 0, command: { type: 'updateRoom', roomId: a.id, name: 'Lounge' } });
    expect(clash.statusCode).toBe(409);
    expect(clash.json().detail).toMatch(/someone else changed the same room/);
    expect((await call('POST', `/v1/designs/${id}/commands`, owner, { baseRevision: 5, command: { type: 'updateRoom', roomId: a.id, name: 'x' } })).statusCode).toBe(409);
    // The owner's undo, sent on the head, reverses only the owner's change.
    await call('POST', `/v1/designs/${id}/commands`, owner, { baseRevision: 2, command: second.json().inverse });
    const after = (await call('GET', `/v1/designs/${id}`, owner)).json().head.layout;
    expect(after.floors[0].rooms[0].name).toBe('Hall');
    expect(after.floors[0].rooms[1].name).toBe(b.name);

    expect(live.sent.map(c => [c.revision, c.actorId, c.clientId])).toEqual([[1, architect.id, 'tab-architect'], [2, owner.id, undefined], [3, owner.id, undefined]]);
    expect(live.sent[0]).toMatchObject({ type: 'change', projectId, designId: id, command: { type: 'updateRoom', roomId: a.id, name: 'Hall' } });
    for (const c of live.sent) expect(validateRealtime('liveChange', JSON.parse(JSON.stringify(c)))).toEqual({ ok: true });
    // A publisher that fails never fails the edit.
    const publish = live.publish;
    live.publish = async () => { throw new Error('redis down'); };
    try { expect((await call('POST', `/v1/designs/${id}/commands`, owner, { baseRevision: 3, command: { type: 'updateRoom', roomId: a.id, name: 'Hall 2' } })).statusCode).toBe(200); }
    finally { live.publish = publish; }
  });

  it('saves a new version on the first edit to a design under review, and marks approved versions (FR-COL-30, 31)', async () => {
    const owner = await user();
    const { projectId, designs } = await generated(owner);
    const id = designs[0].id;
    const reviewed = (await call('GET', `/v1/designs/${id}/versions`, owner)).json().items[0];
    const reviewId = crypto.randomUUID();
    const review = createEvent({ type: 'review.requested', producer: 'collab-svc', correlationId: 'c', data: { projectId, designId: id, reviewId, versionId: reviewed.id, reviewers: [owner.id] } });
    expect(await handle(review)).toBe('processed');
    const room = (await call('GET', `/v1/designs/${id}`, owner)).json().head.layout.floors[0].rooms[0];
    const move = { type: 'resizeRoom', roomId: room.id } as const;
    const first = await call('POST', `/v1/designs/${id}/commands`, owner, { baseRevision: 0, command: { ...move, x: room.x, y: room.y, w: room.w, d: room.d + 0.5 } });
    expect(first.statusCode, first.body).toBe(200);
    expect(first.json().versionSaved).toMatchObject({ number: reviewed.number + 1 });
    const versions = (await call('GET', `/v1/designs/${id}/versions`, owner)).json().items;
    expect(versions[0]).toMatchObject({ id: first.json().versionSaved.id, label: 'Edited during review', revision: 1, createdBy: owner.id, approvedAt: null });
    const saved = (await outbox('design.version_saved')).at(-1)!;
    expect(saved.data).toEqual({ projectId, designId: id, versionId: first.json().versionSaved.id });
    // Only the first edit: the review is reset, and further edits are ordinary.
    const second = await call('POST', `/v1/designs/${id}/commands`, owner, { baseRevision: 1, command: { ...move, x: room.x, y: room.y, w: room.w, d: room.d } });
    expect(second.json()).not.toHaveProperty('versionSaved');

    // A closed review stops the watch; an approval marks the version.
    const again = createEvent({ type: 'review.requested', producer: 'collab-svc', correlationId: 'c', data: { projectId, designId: id, reviewId: crypto.randomUUID(), versionId: versions[0].id, reviewers: [owner.id] } });
    await handle(again);
    await handle(createEvent({ type: 'review.closed', producer: 'collab-svc', correlationId: 'c', data: { projectId, reviewId: (again.data as { reviewId: string }).reviewId, designId: id, versionId: versions[0].id, outcome: 'cancelled' } }));
    expect((await call('POST', `/v1/designs/${id}/commands`, owner, { baseRevision: 2, command: { ...move, x: room.x, y: room.y, w: room.w, d: room.d + 1 } })).json()).not.toHaveProperty('versionSaved');
    await handle(createEvent({ type: 'design.version_approved', producer: 'collab-svc', correlationId: 'c', data: { projectId, designId: id, versionId: reviewed.id, reviewerId: owner.id, reviewId, approvers: [owner.id] } }));
    const approved = (await call('GET', `/v1/designs/${id}/versions/${reviewed.id}`, owner)).json();
    expect(approved.approvedAt).toEqual(expect.any(String));
  });

  it('shows a share link guest the version it points at, without notes, names or the layout when not chosen (FR-EXP-01..09)', async () => {
    const owner = await user();
    const { projectId, designs } = await generated(owner);
    const id = designs[0].id;
    const room = (await call('GET', `/v1/designs/${id}`, owner)).json().head.layout.floors[0].rooms[0];
    expect((await call('POST', `/v1/designs/${id}/commands`, owner, { baseRevision: 0, command: { type: 'addNote', floor: 0, note: { id: 'n1', x: room.x + 1, y: room.y + 1, text: 'Asha wants this wider' } } })).statusCode).toBe(200);
    const saved = (await call('POST', `/v1/designs/${id}/versions`, owner, { label: 'With note' }, { 'idempotency-key': crypto.randomUUID() })).json();
    const shows = { model3d: true, plans2d: false, estimate: false, siteAnalysis: false };
    const token = 'a'.repeat(43);
    links.set(token, { projectId, projectName: 'Sunrise', region: 'IN-PB-LDH', versionMode: 'latest_approved', versionId: null, shows });
    const guest = (t: string) => call('GET', `/v1/shared/${t}/design`);

    const before = await guest(token);
    expect(before.statusCode).toBe(200);
    expect(before.headers['x-robots-tag']).toContain('noindex');
    expect(before.json()).toEqual({ projectName: 'Sunrise', region: 'IN-PB-LDH', shows, versionMode: 'latest_approved', version: null, layout: null });

    await handle(createEvent({ type: 'design.version_approved', producer: 'collab-svc', correlationId: 'c', data: { projectId, designId: id, versionId: saved.id, reviewerId: owner.id, reviewId: crypto.randomUUID(), approvers: [owner.id] } }));
    const after = (await guest(token)).json();
    expect(after.version).toMatchObject({ number: saved.number, label: 'With note', approvedAt: expect.any(String) });
    expect(after.layout.floors[0].rooms.length).toBeGreaterThan(0);
    expect(after.layout.floors.every((f: { notes?: unknown }) => f.notes === undefined)).toBe(true);
    expect(JSON.stringify(after)).not.toContain(owner.id);
    expect(JSON.stringify(after)).not.toContain('Asha');

    // Nothing to draw chosen: no layout. A fixed version: that one; one not in this project: nothing.
    links.set(token, { ...links.get(token)!, shows: { ...shows, model3d: false } });
    expect((await guest(token)).json().layout).toBeNull();
    const first = (await call('GET', `/v1/designs/${id}/versions`, owner)).json().items.at(-1);
    links.set(token, { ...links.get(token)!, versionMode: 'fixed', versionId: first.id, shows });
    expect((await guest(token)).json().version).toMatchObject({ number: first.number, approvedAt: null });
    links.set(token, { ...links.get(token)!, versionId: crypto.randomUUID() });
    expect((await guest(token)).json()).toMatchObject({ version: null, layout: null });
    expect((await guest('b'.repeat(43))).statusCode).toBe(404);
    expect((await guest('short')).statusCode).toBe(404);
  });

  it('checks furniture, services and notes by what each edit changes (ROLES.md Matrix 2, FR-EDT-28..31, 36)', async () => {
    const [owner, architect, designer, technician] = [await user(), await user(), await user(), await user()];
    const { projectId, designs } = await generated(owner);
    for (const [u, role] of [[architect, 'architect'], [designer, 'designer'], [technician, 'technician']] as const)
      membership.projects.get(projectId)!.set(u.id, { projectId, userId: u.id, role, state: 'active', status: 'draft', region: 'IN' });
    const id = designs[0].id;
    let rev = 0;
    const send = async (u: TestUser, command: Command) => {
      const r = await call('POST', `/v1/designs/${id}/commands`, u, { baseRevision: rev, command });
      if (r.statusCode === 200) rev = r.json().revision;
      return r.statusCode;
    };
    const socket: Command = { type: 'addItem', floor: 0, item: { id: 'sock1', kind: 'socket', x: 10, y: 10, rotation: 0 } };
    expect(await send(designer, socket)).toBe(403);
    expect(await send(technician, socket)).toBe(200);
    // Moving or removing an existing item names only its id: the service judges it by the item's layer.
    expect(await send(designer, { type: 'updateItem', itemId: 'sock1', x: 11 })).toBe(403);
    expect(await send(technician, { type: 'updateItem', itemId: 'sock1', x: 11 })).toBe(200);
    expect(await send(designer, { type: 'addItem', floor: 0, item: { id: 'sofa1', kind: 'sofa-3', x: 15, y: 15, rotation: 90 } })).toBe(200);
    expect(await send(architect, { type: 'removeItem', itemId: 'sofa1' })).toBe(403);
    expect(await send(technician, { type: 'addNote', floor: 0, note: { id: 'n1', x: 4, y: 4, text: 'Meter board here' } })).toBe(200);
    expect(await send(owner, { type: 'addItem', floor: 0, item: { id: 'x1', kind: 'jacuzzi', x: 1, y: 1, rotation: 0 } })).toBe(422);
    const layout = (await call('GET', `/v1/designs/${id}`, owner)).json().head.layout;
    expect(layout.floors[0].items.map((i: { id: string }) => i.id)).toEqual(['sock1', 'sofa1']);
    expect(layout.floors[0].notes).toEqual([{ id: 'n1', x: 4, y: 4, text: 'Meter board here' }]);
    // Removing a floor would take the Designer's sofa with it, so the Architect may not.
    expect(await send(owner, { type: 'addFloor', level: 1 })).toBe(200);
    expect(await send(designer, { type: 'addItem', floor: 1, item: { id: 'bed9', kind: 'bed-single', x: 10, y: 20, rotation: 0 } })).toBe(200);
    expect(await send(architect, { type: 'removeFloor', level: 1 })).toBe(403);
    expect(await send(owner, { type: 'removeFloor', level: 1 })).toBe(200);
  });

  it('saves immutable versions of the working layout (FR-EDT, design.version_saved)', async () => {
    const [owner, viewer] = [await user(), await user()];
    const { projectId, designs } = await generated(owner);
    membership.projects.get(projectId)!.set(viewer.id, { projectId, userId: viewer.id, role: 'viewer', state: 'active', status: 'draft', region: 'IN' });
    const id = designs[0].id;
    const head = (await call('GET', `/v1/designs/${id}`, owner)).json().head;
    const room = head.layout.floors[0].rooms[0];
    await call('POST', `/v1/designs/${id}/commands`, owner, { baseRevision: 0, command: { type: 'updateRoom', roomId: room.id, name: 'Main hall' } });

    const save = (u: TestUser, key: string = crypto.randomUUID()) => call('POST', `/v1/designs/${id}/versions`, u, { label: 'with names' }, { 'idempotency-key': key });
    expect((await save(viewer)).statusCode).toBe(403);
    const v = await save(owner, 'v-key');
    expect(v.statusCode).toBe(201);
    expect(v.json()).toMatchObject({ number: 2, label: 'with names', source: 'saved', revision: 1, valid: true, createdBy: owner.id });
    expect((await save(owner, 'v-key')).json()).toEqual(v.json());

    const got = (await call('GET', `/v1/designs/${id}/versions/${v.json().id}`, viewer)).json();
    expect(got.layout.floors[0].rooms[0].name).toBe('Main hall');
    // later edits never change a saved version
    await call('POST', `/v1/designs/${id}/commands`, owner, { baseRevision: 1, command: { type: 'updateRoom', roomId: room.id, name: 'Hall' } });
    expect((await call('GET', `/v1/designs/${id}/versions/${v.json().id}`, owner)).json().layout.floors[0].rooms[0].name).toBe('Main hall');
    expect((await call('GET', `/v1/designs/${id}/versions/${crypto.randomUUID()}`, owner)).statusCode).toBe(404);
    const saved = (await outbox('design.version_saved')).filter(e => e.actor?.userId === owner.id);
    expect(saved.map(e => e.data)).toEqual([{ projectId, designId: id, versionId: v.json().id }]);
  });

  it('lets only the Owner select the project design, and marks outdated designs (FR-GEN-27, 28)', async () => {
    const [owner, architect] = [await user(), await user()];
    const { projectId, designs } = await generated(owner);
    membership.projects.get(projectId)!.set(architect.id, { projectId, userId: architect.id, role: 'architect', state: 'active', status: 'draft', region: 'IN' });
    const pick = (u: TestUser, designId: string) => call('PUT', `/v1/projects/${projectId}/selected-design`, u, { designId });
    expect((await pick(architect, designs[1].id)).statusCode).toBe(403);
    expect((await pick(owner, crypto.randomUUID())).statusCode).toBe(404);
    expect((await pick(owner, designs[1].id)).json()).toMatchObject({ designId: designs[1].id, selectedBy: owner.id });
    const list = (await call('GET', `/v1/projects/${projectId}/designs`, owner)).json();
    expect(list.selectedDesignId).toBe(designs[1].id);

    const newer = createEvent({ type: 'requirement.version_saved', producer: 'site-svc', correlationId: crypto.randomUUID(),
      data: { projectId, reqVersionId: crypto.randomUUID(), version: 2, complete: true, supersedes: null } });
    await handle(newer);
    const older = createEvent({ type: 'requirement.version_saved', producer: 'site-svc', correlationId: crypto.randomUUID(),
      data: { projectId, reqVersionId: crypto.randomUUID(), version: 1, complete: true, supersedes: null } });
    await handle(older); // out of order: ignored
    const after = (await call('GET', `/v1/projects/${projectId}/designs`, owner)).json().items;
    expect(after.every((d: { outdated: boolean }) => d.outdated)).toBe(true);
  });

  it('hides designs from non-members', async () => {
    const owner = await user();
    const { designs } = await generated(owner);
    const stranger = await user();
    expect((await call('GET', `/v1/designs/${designs[0].id}`, stranger)).statusCode).toBe(404);
    expect((await call('GET', `/v1/designs/${crypto.randomUUID()}`, owner)).statusCode).toBe(404);
    expect((await call('GET', `/v1/designs/${designs[0].id}`)).statusCode).toBe(401);
  });
});
