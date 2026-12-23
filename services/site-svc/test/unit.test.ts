import { describe, it, expect, afterAll } from 'vitest';
import Fastify from 'fastify';
import { ProblemError, createLogger, withCorrelation } from '@housevision/shared';
import { resolveSoil, suggestFoundation, ADVISORY_DISCLAIMER } from '../src/foundation.js';
import { createHttpMembershipClient, authorize, type Membership } from '../src/membership.js';
import type { RuleSet } from '../src/rules.js';
import { buildApp } from '../src/app.js';
import { readConfig } from '../src/config.js';
import { requirementDocument } from '../src/requirements.js';

const rules = {
  version: 'IN@1', region: 'IN', placeholder: true, source: 'test', seismicZone: 'III',
  setbacks: { front: 5, rear: 3, left: 3, right: 3 }, maxFar: 1.75, minRoomArea: {}, circulationFactor: 1.2,
  parkingSlotArea: 135, minCostPerSqftPaise: {}, interiorsFactor: 1.3,
  soilDefaults: { soilType: 'unknown', sbcKnPerM2ByType: { sandy: 100, clayey: 75, silty: 75, gravelly: 150, rocky: 250, expansive: 50, unknown: 50 }, groundwaterDepthM: 2 },
} as RuleSet;

describe('resolveSoil (FR-SITE-07, 09)', () => {
  it('labels every missing value as an assumed regional default', () => {
    expect(resolveSoil(undefined, rules)).toEqual({
      soilType: { value: 'unknown', source: 'default', assumed: true },
      sbcKnPerM2: { value: 50, source: 'default', assumed: true },
      groundwaterDepthM: { value: 2, source: 'default', assumed: true },
    });
  });
  it('keeps entered values with their source and derives the SBC default from the soil type', () => {
    const s = resolveSoil({ soilType: 'gravelly', groundwaterDepthM: 6, sources: { groundwaterDepthM: 'report' } }, rules);
    expect(s.soilType).toEqual({ value: 'gravelly', source: 'user', assumed: false });
    expect(s.sbcKnPerM2).toEqual({ value: 150, source: 'default', assumed: true });
    expect(s.groundwaterDepthM).toEqual({ value: 6, source: 'report', assumed: false });
  });
  it('treats a user answer of "unknown" soil as assumed', () => {
    expect(resolveSoil({ soilType: 'unknown' }, rules).soilType.assumed).toBe(true);
  });
});

describe('suggestFoundation (FR-SITE-10..16)', () => {
  const soil = (soilType: string, sbc: number, gw: number) =>
    resolveSoil({ soilType: soilType as never, sbcKnPerM2: sbc, groundwaterDepthM: gw }, rules);

  it.each([
    ['rocky', 300, 10, 2, 'rcc_frame', 'isolated'],
    ['sandy', 120, 10, 2, 'rcc_frame', 'isolated'],
    ['sandy', 120, 10, 3, 'rcc_frame', 'combined'],
    ['clayey', 80, 10, 2, 'rcc_frame', 'combined'],
    ['clayey', 80, 10, 4, 'rcc_frame', 'raft'],
    ['silty', 40, 10, 1, 'rcc_frame', 'pile'],
    ['expansive', 200, 10, 1, 'rcc_frame', 'pile'],
    ['sandy', 160, 1.0, 2, 'rcc_frame', 'raft'],
    ['rocky', 300, 10, 1, 'load_bearing', 'combined'],
  ])('%s soil, SBC %i, groundwater %f m, %i floors, %s -> %s', (t, sbc, gw, floors, ct, expected) => {
    const r = suggestFoundation(soil(t, sbc, gw), floors, ct, rules);
    expect(r.foundation).toBe(expected);
    expect(r.reasons.length).toBeGreaterThanOrEqual(2); // FR-SITE-11
  });

  it('always carries the advisory disclaimer (FR-SITE-15)', () => {
    const r = suggestFoundation(soil('rocky', 300, 10), 1, 'rcc_frame', rules);
    expect(r.advisory).toBe(true);
    expect(r.disclaimer).toBe(ADVISORY_DISCLAIMER);
    expect(r.disclaimer).toMatch(/soil test/);
    expect(r.disclaimer).toMatch(/qualified structural engineer/);
  });

  it('flags risks and the seismic zone (FR-SITE-12, 13)', () => {
    const r = suggestFoundation(soil('expansive', 40, 1.2), 3, 'load_bearing', { ...rules, seismicZone: 'IV' });
    expect(r.risks.map(x => x.code)).toEqual(['LOW_BEARING_CAPACITY', 'EXPANSIVE_SOIL', 'HIGH_GROUNDWATER', 'SEISMIC_ZONE', 'MASONRY_HEIGHT']);
    expect(r.earthquakeResistantRequired).toBe(true);
    expect(r.soilTestRecommended).toBe(false);
    expect(suggestFoundation(soil('rocky', 300, 10), 1, 'rcc_frame', { ...rules, seismicZone: 'II' }).earthquakeResistantRequired).toBe(false);
  });

  it('recommends a soil test when any value is assumed (FR-SITE-16)', () => {
    const r = suggestFoundation(resolveSoil({ soilType: 'sandy' }, rules), 2, 'rcc_frame', rules);
    expect(r.soilTestRecommended).toBe(true);
    expect(r.assumedValues).toEqual(['sbcKnPerM2', 'groundwaterDepthM']);
    expect(r.reasons[0]).toMatch(/\(assumed\)/);
  });
});

describe('authorize', () => {
  const m: Membership = { projectId: 'p', userId: 'u', role: 'viewer', state: 'active', status: 'draft', region: 'IN' };
  const code = (f: () => unknown) => { try { f(); return 200; } catch (e) { return (e as ProblemError).status; } };
  it('enforces roles and the project state', () => {
    expect(code(() => authorize(m))).toBe(200);
    expect(code(() => authorize(m, { roles: ['owner'] }))).toBe(403);
    expect(code(() => authorize({ ...m, role: 'owner', state: 'archived' }, { roles: ['owner'], writable: true }))).toBe(409);
    expect(code(() => authorize({ ...m, role: 'owner', status: 'approved' }, { roles: ['owner'], writable: true }))).toBe(409);
  });
});

describe('membership client', () => {
  const upstream = Fastify();
  const seen: Record<string, unknown>[] = [];
  upstream.get('/v1/projects/:id/membership', async (req, reply) => {
    seen.push(req.headers);
    const id = (req.params as { id: string }).id;
    if (id === 'missing') return reply.status(404).send({});
    if (id === 'broken') return reply.status(500).send({});
    if (id === 'slow') await new Promise(r => setTimeout(r, 3000));
    return { projectId: id, userId: 'u', role: 'owner', state: 'active', status: 'draft', region: 'IN-PB' };
  });
  afterAll(() => upstream.close());
  const status = (p: Promise<unknown>) => p.then(() => 200, (e: ProblemError) => e.status);

  it('forwards the token and correlation id and maps answers to problems', async () => {
    const base = await upstream.listen({ port: 0, host: '127.0.0.1' });
    // 1 s: generous for a local answer on a busy machine, still well under the 3 s 'slow' answer.
    const client = createHttpMembershipClient(base, 1000);
    const m = await withCorrelation('corr-1', () => client.get('p1', 'tok'));
    expect(m.region).toBe('IN-PB');
    expect(seen[0]).toMatchObject({ authorization: 'Bearer tok', 'x-correlation-id': 'corr-1' });
    expect(await status(client.get('missing', 'tok'))).toBe(404);
    expect(await status(client.get('broken', 'tok'))).toBe(503);
    expect(await status(client.get('slow', 'tok'))).toBe(503);
    expect(await status(createHttpMembershipClient('http://127.0.0.1:1', 200).get('p', 't'))).toBe(503);
  });
});

describe('http app without a database', () => {
  const app = buildApp({
    config: readConfig({ DATABASE_URL: 'postgres://x@localhost/x' }), logger: createLogger({ service: 'site-svc', level: 'silent' }),
    verify: async () => { throw new ProblemError(401, 'unauthorized', 'Authentication required'); },
    requirements: {} as never, site: {} as never, rules: {} as never,
  });
  it('GET /healthz', async () => {
    const r = await app.inject({ method: 'GET', url: '/healthz' });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ status: 'ok', service: 'site-svc' });
  });
  it('requires a bearer token on API routes', async () => {
    const r = await app.inject({ method: 'GET', url: `/v1/projects/${crypto.randomUUID()}/requirements` });
    expect(r.statusCode).toBe(401);
    expect(r.headers['content-type']).toContain('application/problem+json');
  });
});

describe('requirement document schema', () => {
  const doc = (minSizes: unknown) => ({
    unit: 'ft', plot: { width: 30, depth: 50 }, builtUpArea: 1600, floors: 2, budgetPaise: 1, budgetIncludesInteriors: false, constructionType: 'rcc_frame',
    rooms: { bedrooms: 3, bathrooms: 2, kitchens: 1, attachedBathrooms: 1, livingDining: 'combined', parkingSlots: 0, minSizes },
    style: 'modern', priorities: ['space', 'light', 'budget', 'vastu'], vastu: false,
  });
  it('takes minimum sizes for some room types, and refuses unknown types', () => {
    expect(requirementDocument.parse(doc({ bedroom: 120 })).rooms.minSizes).toEqual({ bedroom: 120 });
    expect(requirementDocument.parse(doc(undefined)).rooms.minSizes).toEqual({});
    expect(requirementDocument.safeParse(doc({ dungeon: 120 })).success).toBe(false);
  });
});
