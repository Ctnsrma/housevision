import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { generateKeyPair, SignJWT } from 'jose';
import { validateEvent } from '@housevision/contracts';
import {
  createLogger, runMigrations, createTokenVerifier, MemoryMailer, idempotentHandler, createEvent,
  TOKEN_AUDIENCE, TOKEN_ISSUER, type AccountType,
} from './helpers.js';
import { buildApp } from '../src/app.js';
import { readConfig } from '../src/config.js';
import { ProjectsService } from '../src/projects.js';
import { MembersService } from '../src/members.js';
import { ShareLinksService } from '../src/shares.js';
import type { Deps as CoreDeps } from '../src/core.js';
import { applyPlanEvent } from '../src/plan-limits.js';

const url = process.env.TEST_DATABASE_URL;
const SCHEMA = 'project_svc_test';
const { publicKey, privateKey } = await generateKeyPair('EdDSA', { crv: 'Ed25519' });

interface TestUser { id: string; email: string; name: string; acct: AccountType; token: string }

describe.skipIf(!url)('project-svc (PostgreSQL)', () => {
  let pool: pg.Pool;
  let mailer: MemoryMailer;
  let app: ReturnType<typeof buildApp>;
  let projects: ProjectsService;
  let members: MembersService;
  let core: CoreDeps;

  beforeAll(async () => {
    const admin = new pg.Pool({ connectionString: url });
    await admin.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE; CREATE SCHEMA ${SCHEMA}`);
    await admin.end();
    pool = new pg.Pool({ connectionString: url, options: `-c search_path=${SCHEMA}` });
    await runMigrations(pool, fileURLToPath(new URL('../migrations/', import.meta.url)));
    mailer = new MemoryMailer();
    const logger = createLogger({ service: 'project-svc', level: 'silent' });
    core = {
      pool, mailer, logger, appBaseUrl: 'http://app.test', defaultLimits: { maxActiveProjects: 3, maxCollaborators: 5 },
      trashRetentionDays: 30, invitationTtlDays: 7,
    };
    projects = new ProjectsService(core);
    members = new MembersService(core);
    app = buildApp({
      config: readConfig({ DATABASE_URL: url }), logger, projects, members, shares: new ShareLinksService(core),
      verify: createTokenVerifier({ key: publicKey }),
    });
  });
  afterAll(async () => { await pool?.end(); });
  beforeEach(async () => {
    mailer.sent = [];
    await pool.query('TRUNCATE projects, user_directory, entitlements, plan_limits, idempotency_keys, outbox, processed_events CASCADE');
  });

  // ---------- helpers
  let n = 0;
  async function user(acct: AccountType = 'homeowner', opts: { verified?: boolean; name?: string } = {}): Promise<TestUser> {
    const id = crypto.randomUUID();
    const name = opts.name ?? `User ${++n}`;
    const email = `u${n}-${id.slice(0, 6)}@example.com`;
    // Fed through the real consumer path, as the user.registered event would be.
    const handle = idempotentHandler({ pool, consumer: 'project-svc.user-directory', handle: (e, tx) => members.applyUserEvent(tx, e.type, e.data as never) });
    await handle(createEvent({ type: 'user.registered', producer: 'identity-svc', correlationId: 'c', data: { userId: id, email, displayName: name, accountType: acct } }));
    const token = await new SignJWT({ sid: crypto.randomUUID(), roles: ['user'], acct, ev: opts.verified ?? true })
      .setProtectedHeader({ alg: 'EdDSA' }).setSubject(id).setIssuer(TOKEN_ISSUER).setAudience(TOKEN_AUDIENCE)
      .setIssuedAt().setExpirationTime('5m').sign(privateKey);
    return { id, email, name, acct, token };
  }
  const call = (method: string, path: string, u?: TestUser, payload?: object, headers: Record<string, string> = {}) =>
    app.inject({ method: method as never, url: `/v1${path}`, payload, headers: { ...(u ? { authorization: `Bearer ${u.token}` } : {}), ...headers } });
  const createProject = async (u: TestUser, name = 'My House', extra: object = {}) => {
    const r = await call('POST', '/projects', u, { name, region: 'IN-PB-LDH', ...extra }, { 'idempotency-key': crypto.randomUUID() });
    expect(r.statusCode, r.body).toBe(201);
    return r.json();
  };
  const outboxTypes = async () => (await pool.query('SELECT type FROM outbox ORDER BY seq')).rows.map(r => r.type);
  const inviteAndAccept = async (owner: TestUser, projectId: string, invitee: TestUser, role = 'viewer') => {
    expect((await call('POST', `/projects/${projectId}/invitations`, owner, { email: invitee.email, role })).statusCode).toBe(201);
    const r = await call('POST', `/invitations/${mailer.tokenFrom(invitee.email)}/accept`, invitee);
    expect(r.statusCode, r.body).toBe(200);
  };

  // ---------- projects
  describe('create (FR-PRJ-01..05, 24)', () => {
    it('creates a project with the creator as Owner and emits validated events', async () => {
      const u = await user();
      const p = await createProject(u, 'Green Villa', { description: 'G+1', location: { lat: 30.9, lng: 75.85 } });
      expect(p).toMatchObject({ name: 'Green Villa', region: 'IN-PB-LDH', status: 'draft', state: 'active', myRole: 'owner', ownerId: u.id, location: { lat: 30.9, lng: 75.85 } });
      expect(await outboxTypes()).toEqual(['project.created', 'member.added']);
      for (const { envelope } of (await pool.query('SELECT envelope FROM outbox')).rows) expect(validateEvent(envelope)).toEqual({ ok: true });
    });
    it('requires a verified email and an Idempotency-Key', async () => {
      const unverified = await user('homeowner', { verified: false });
      expect((await call('POST', '/projects', unverified, { name: 'x', region: 'IN-PB' }, { 'idempotency-key': 'k' })).statusCode).toBe(403);
      const u = await user();
      expect((await call('POST', '/projects', u, { name: 'x', region: 'IN-PB' })).statusCode).toBe(400);
      expect((await call('POST', '/projects', u, { name: 'x' }, { 'idempotency-key': 'k' })).statusCode).toBe(422);
    });
    it('replays the same response for a repeated Idempotency-Key', async () => {
      const u = await user();
      const send = () => call('POST', '/projects', u, { name: 'Once', region: 'IN-PB' }, { 'idempotency-key': 'same-key' });
      const [a, b] = [await send(), await send()];
      expect(b.json().id).toBe(a.json().id);
      expect((await pool.query('SELECT count(*)::int AS n FROM projects')).rows[0].n).toBe(1);
    });
    it('enforces the active-project limit; archived projects do not count', async () => {
      const u = await user();
      const first = await createProject(u, 'A');
      await createProject(u, 'B'); await createProject(u, 'C');
      const over = await call('POST', '/projects', u, { name: 'D', region: 'IN-PB' }, { 'idempotency-key': crypto.randomUUID() });
      expect(over.statusCode).toBe(409);
      expect(over.json().type).toMatch(/plan-limit$/);
      expect((await call('POST', `/projects/${first.id}/archive`, u)).statusCode).toBe(204);
      await createProject(u, 'D');
      expect((await call('POST', `/projects/${first.id}/restore`, u)).statusCode).toBe(409); // would exceed again
      await pool.query('INSERT INTO entitlements (user_id, max_active_projects, max_collaborators) VALUES ($1, 10, 5)', [u.id]);
      expect((await call('POST', `/projects/${first.id}/restore`, u)).statusCode).toBe(204);
    });
  });

  describe('list (FR-PRJ-06..10)', () => {
    it('lists own and member projects with role, search, filters and keyset pages', async () => {
      const a = await user(), b = await user();
      await pool.query('INSERT INTO entitlements (user_id, max_active_projects, max_collaborators) VALUES ($1, 50, 5)', [a.id]);
      for (const name of ['Alpha', 'beta', 'Gamma', '50% done', 'Delta']) await createProject(a, name);
      const shared = await createProject(b, 'Bob House');
      await inviteAndAccept(b, shared.id, a);
      const list = async (qs: string) => (await call('GET', `/projects?${qs}`, a)).json();
      expect((await list('')).items).toHaveLength(6);
      expect((await list('role=viewer')).items.map((p: any) => p.name)).toEqual(['Bob House']);
      expect((await list('q=ALPH')).items.map((p: any) => p.name)).toEqual(['Alpha']);
      expect((await list('q=%25')).items.map((p: any) => p.name)).toEqual(['50% done']); // % is literal
      const names: string[] = [];
      let cursor: string | null = null;
      do {
        const page: any = await list(`sort=name&limit=2${cursor ? `&cursor=${cursor}` : ''}`);
        names.push(...page.items.map((p: any) => p.name));
        cursor = page.nextCursor;
      } while (cursor);
      expect(names).toEqual(['50% done', 'Alpha', 'beta', 'Bob House', 'Delta', 'Gamma']);
      expect((await call('GET', '/projects?cursor=garbage', a)).statusCode).toBe(400);
      expect((await call('GET', '/projects?status=nope', a)).statusCode).toBe(422);
    });
  });

  describe('access and editing (ROLES Matrix 1a, FR-PRJ-13, 14)', () => {
    it('hides projects from non-members (404) and limits edits to the Owner (403)', async () => {
      const owner = await user(), viewer = await user(), stranger = await user();
      const p = await createProject(owner);
      await inviteAndAccept(owner, p.id, viewer);
      expect((await call('GET', `/projects/${p.id}`, stranger)).statusCode).toBe(404);
      expect((await call('GET', `/projects/${crypto.randomUUID()}`, owner)).statusCode).toBe(404);
      expect((await call('GET', `/projects/${p.id}`, viewer)).json().myRole).toBe('viewer');
      expect((await call('PATCH', `/projects/${p.id}`, viewer, { name: 'Hacked' })).statusCode).toBe(403);
      expect((await call('PATCH', `/projects/${p.id}`, stranger, { name: 'Hacked' })).statusCode).toBe(404);
      const r = await call('PATCH', `/projects/${p.id}`, owner, { name: 'Renamed', location: null });
      expect(r.json()).toMatchObject({ name: 'Renamed', location: null });
      expect((await call('PATCH', `/projects/${p.id}`, owner, { region: 'IN-DL' })).statusCode).toBe(422); // region not editable
    });
    it('blocks edits on Approved until the Owner reopens; archived is read-only', async () => {
      const owner = await user();
      const p = await createProject(owner);
      await pool.query(`UPDATE projects SET status = 'approved' WHERE id = $1`, [p.id]);
      expect((await call('PATCH', `/projects/${p.id}`, owner, { name: 'x' })).statusCode).toBe(409);
      expect((await call('POST', `/projects/${p.id}/reopen`, owner)).statusCode).toBe(204);
      expect((await call('GET', `/projects/${p.id}`, owner)).json().status).toBe('design_selected');
      expect((await call('POST', `/projects/${p.id}/reopen`, owner)).statusCode).toBe(409);
      await call('POST', `/projects/${p.id}/archive`, owner);
      expect((await call('PATCH', `/projects/${p.id}`, owner, { name: 'x' })).statusCode).toBe(409);
      expect((await call('GET', '/projects', owner)).json().items).toHaveLength(0);
      expect((await call('GET', '/projects?state=archived', owner)).json().items).toHaveLength(1);
      expect(await outboxTypes()).toContain('project.archived');
    });
    it('membership endpoint reports role and state for other services', async () => {
      const owner = await user();
      const p = await createProject(owner);
      expect((await call('GET', `/projects/${p.id}/membership`, owner)).json()).toEqual({ projectId: p.id, userId: owner.id, role: 'owner', state: 'active', status: 'draft', region: 'IN-PB-LDH', ownerId: owner.id, limited: false });
    });
  });

  describe('trash (FR-PRJ-18, 19)', () => {
    it('needs the exact name, hides from members, restores, and purges after 30 days', async () => {
      const owner = await user(), member = await user();
      const p = await createProject(owner, 'Lake House');
      await inviteAndAccept(owner, p.id, member);
      expect((await call('DELETE', `/projects/${p.id}`, owner, { confirmName: 'lake house' })).statusCode).toBe(422);
      expect((await call('DELETE', `/projects/${p.id}`, member, { confirmName: 'Lake House' })).statusCode).toBe(403);
      expect((await call('DELETE', `/projects/${p.id}`, owner, { confirmName: 'Lake House' })).statusCode).toBe(204);
      expect((await call('GET', `/projects/${p.id}`, member)).statusCode).toBe(404);
      const seen = (await call('GET', `/projects/${p.id}`, owner)).json();
      expect(seen.state).toBe('trashed');
      expect(Date.parse(seen.purgeAt) - Date.now()).toBeGreaterThan(29 * 86_400_000);
      expect((await call('GET', '/projects?state=trashed', owner)).json().items).toHaveLength(1);
      expect((await call('GET', '/projects?state=trashed', member)).json().items).toHaveLength(0);
      expect((await call('POST', `/projects/${p.id}/restore`, owner)).statusCode).toBe(204);
      expect((await call('GET', `/projects/${p.id}`, member)).statusCode).toBe(200);
      await call('DELETE', `/projects/${p.id}`, owner, { confirmName: 'Lake House' });
      expect(await projects.purgeExpired()).toEqual([]);
      await pool.query(`UPDATE projects SET deleted_at = now() - interval '31 days'`);
      expect(await projects.purgeExpired()).toEqual([p.id]);
      expect((await call('GET', `/projects/${p.id}`, owner)).statusCode).toBe(404);
      const types = await outboxTypes();
      expect(types).toContain('project.deleted');
      expect(types).toContain('project.restored');
    });
  });

  // ---------- members
  describe('invitations (FR-COL-01..06, 10, 11)', () => {
    it('invites by email, previews publicly, enforces account type, accepts once', async () => {
      const owner = await user('homeowner', { name: 'Asha' }), arch = await user('architect'), home = await user('homeowner');
      const p = await createProject(owner, 'Villa');
      const inv = await call('POST', `/projects/${p.id}/invitations`, owner, { email: arch.email.toUpperCase(), role: 'architect' });
      expect(inv.statusCode).toBe(201);
      expect(inv.json()).toMatchObject({ email: arch.email, role: 'architect' });
      expect(mailer.last()?.subject).toBe('Asha invited you to "Villa" on HouseVision');
      const token = mailer.tokenFrom(arch.email)!;
      expect((await call('GET', `/invitations/${token}`)).json()).toMatchObject({ projectName: 'Villa', invitedBy: 'Asha', role: 'architect' });
      const wrong = await call('POST', `/invitations/${token}/accept`, home);
      expect(wrong.statusCode).toBe(409);
      expect(wrong.json().type).toMatch(/account-type$/);
      expect((await call('POST', `/invitations/${token}/accept`, arch)).json()).toMatchObject({ projectId: p.id, userId: arch.id, role: 'architect' });
      expect((await call('POST', `/invitations/${token}/accept`, arch)).statusCode).toBe(404);
      expect((await call('GET', `/projects/${p.id}/members`, arch)).json().items.map((m: any) => [m.displayName, m.role])).toEqual([['Asha', 'owner'], [arch.name, 'architect']]);
      expect(await outboxTypes()).toEqual(['project.created', 'member.added', 'member.added']);
      expect((await call('POST', `/projects/${p.id}/invitations`, owner, { email: arch.email, role: 'viewer' })).statusCode).toBe(409); // already a member
    });
    it('only the Owner invites; decline, cancel and expiry end an invitation', async () => {
      const owner = await user(), viewer = await user(), x = await user(), y = await user();
      const p = await createProject(owner);
      await inviteAndAccept(owner, p.id, viewer);
      expect((await call('POST', `/projects/${p.id}/invitations`, viewer, { email: 'z@example.com', role: 'viewer' })).statusCode).toBe(403);
      await call('POST', `/projects/${p.id}/invitations`, owner, { email: x.email, role: 'viewer' });
      const tx = mailer.tokenFrom(x.email)!;
      expect((await call('POST', `/invitations/${tx}/decline`)).statusCode).toBe(204);
      expect((await call('POST', `/invitations/${tx}/accept`, x)).statusCode).toBe(404);
      const invY = (await call('POST', `/projects/${p.id}/invitations`, owner, { email: y.email, role: 'viewer' })).json();
      expect((await call('GET', `/projects/${p.id}/invitations`, owner)).json().items.map((i: any) => i.email)).toEqual([y.email]);
      expect((await call('DELETE', `/projects/${p.id}/invitations/${invY.id}`, owner)).statusCode).toBe(204);
      expect((await call('POST', `/invitations/${mailer.tokenFrom(y.email)}/accept`, y)).statusCode).toBe(404);
      await call('POST', `/projects/${p.id}/invitations`, owner, { email: y.email, role: 'viewer' });
      await pool.query(`UPDATE invitations SET expires_at = now() - interval '1 second'`);
      expect((await call('POST', `/invitations/${mailer.tokenFrom(y.email)}/accept`, y)).statusCode).toBe(404);
      expect((await call('POST', '/invitations/not-a-token/decline')).statusCode).toBe(204); // no oracle
    });
    it('counts members and pending invitations against the Owner plan', async () => {
      const owner = await user(), a = await user();
      const p = await createProject(owner);
      await pool.query('INSERT INTO entitlements (user_id, max_active_projects, max_collaborators) VALUES ($1, 3, 1)', [owner.id]);
      await inviteAndAccept(owner, p.id, a);
      const r = await call('POST', `/projects/${p.id}/invitations`, owner, { email: 'b@example.com', role: 'viewer' });
      expect(r.statusCode).toBe(409);
      expect(r.json().detail).toMatch(/1 collaborators/);
      await pool.query('UPDATE entitlements SET max_collaborators = 0');
      expect((await call('POST', `/projects/${p.id}/invitations`, owner, { email: 'b@example.com', role: 'viewer' })).json().detail).toMatch(/does not include collaborators/);
    });
  });

  describe('roles, removal and leaving (FR-COL-07..10, FR-PRJ-22)', () => {
    it('changes roles within account type, removes, and lets members leave but not the Owner', async () => {
      const owner = await user(), designer = await user('designer'), v = await user();
      const p = await createProject(owner);
      await inviteAndAccept(owner, p.id, designer, 'viewer');
      await inviteAndAccept(owner, p.id, v);
      expect((await call('PATCH', `/projects/${p.id}/members/${designer.id}`, owner, { role: 'designer' })).json().role).toBe('designer');
      expect((await call('PATCH', `/projects/${p.id}/members/${designer.id}`, owner, { role: 'architect' })).statusCode).toBe(409);
      expect((await call('PATCH', `/projects/${p.id}/members/${owner.id}`, owner, { role: 'viewer' })).statusCode).toBe(409);
      expect((await call('PATCH', `/projects/${p.id}/members/${v.id}`, owner, { role: 'owner' })).statusCode).toBe(422);
      expect((await call('PATCH', `/projects/${p.id}/members/${v.id}`, designer, { role: 'viewer' })).statusCode).toBe(403);
      expect((await call('DELETE', `/projects/${p.id}/members/${owner.id}`, owner)).statusCode).toBe(409);
      expect((await call('DELETE', `/projects/${p.id}/members/${v.id}`, v)).statusCode).toBe(204); // leave
      expect((await call('DELETE', `/projects/${p.id}/members/${designer.id}`, owner)).statusCode).toBe(204); // remove
      expect((await call('GET', `/projects/${p.id}`, designer)).statusCode).toBe(404);
      const types = await outboxTypes();
      expect(types.filter(t => t === 'member.removed')).toHaveLength(2);
      expect(types).toContain('member.role_changed');
    });
    it('transfers ownership only after the member accepts, atomically', async () => {
      const owner = await user(), arch = await user('architect'), other = await user();
      const p = await createProject(owner);
      await inviteAndAccept(owner, p.id, arch, 'architect');
      await inviteAndAccept(owner, p.id, other);
      expect((await call('POST', `/projects/${p.id}/ownership-transfer`, arch, { userId: arch.id })).statusCode).toBe(403);
      expect((await call('POST', `/projects/${p.id}/ownership-transfer`, owner, { userId: arch.id })).statusCode).toBe(202);
      expect((await call('POST', `/projects/${p.id}/ownership-transfer/accept`, other)).statusCode).toBe(403);
      expect((await call('GET', `/projects/${p.id}`, owner)).json().myRole).toBe('owner');
      expect((await call('POST', `/projects/${p.id}/ownership-transfer/accept`, arch)).statusCode).toBe(204);
      expect((await call('GET', `/projects/${p.id}`, arch)).json()).toMatchObject({ myRole: 'owner', ownerId: arch.id });
      expect((await call('GET', `/projects/${p.id}`, owner)).json().myRole).toBe('viewer');
      expect((await pool.query(`SELECT count(*)::int AS n FROM members WHERE project_id = $1 AND role = 'owner'`, [p.id])).rows[0].n).toBe(1);
      await expect(pool.query(`UPDATE members SET role = 'owner' WHERE project_id = $1 AND user_id = $2`, [p.id, other.id])).rejects.toThrow(/members_one_owner_idx/);
      expect((await call('POST', `/projects/${p.id}/ownership-transfer/accept`, arch)).statusCode).toBe(403); // offer consumed
    });
  });

  // ---------- share links
  describe('share links (FR-EXP-01..09)', () => {
    it('creates an unguessable link shown once, serves a guest view without private data, and revokes', async () => {
      const owner = await user(), arch = await user('architect');
      const p = await createProject(owner, 'Sunrise', { location: { lat: 12.97, lng: 77.59 } });
      await inviteAndAccept(owner, p.id, arch, 'architect');
      expect((await call('POST', `/projects/${p.id}/share-links`, arch, {})).statusCode).toBe(403);
      const created = await call('POST', `/projects/${p.id}/share-links`, owner, { shows: { estimate: true } });
      expect(created.statusCode).toBe(201);
      const link = created.json();
      expect(link.token).toMatch(/^[\w-]{43}$/);
      expect(link.shows).toEqual({ model3d: true, plans2d: true, estimate: true, siteAnalysis: false });
      const listed = (await call('GET', `/projects/${p.id}/share-links`, owner)).json().items;
      expect(listed[0].token).toBeUndefined();
      const g = await call('GET', `/shared/${link.token}`);
      expect(g.headers['x-robots-tag']).toContain('noindex');
      expect(g.json()).toEqual({ projectId: p.id, projectName: 'Sunrise', region: 'IN-PB-LDH', versionMode: 'latest_approved', versionId: null, shows: link.shows });
      expect(g.body).not.toMatch(/12\.97|77\.59|User \d|@example/);
      await call('GET', `/shared/${link.token}`);
      expect((await call('GET', `/projects/${p.id}/share-links`, owner)).json().items[0].viewCount).toBe(2);
      expect((await call('DELETE', `/share-links/${link.id}`, arch)).statusCode).toBe(404);
      expect((await call('DELETE', `/share-links/${link.id}`, owner)).statusCode).toBe(204);
      expect((await call('GET', `/shared/${link.token}`)).statusCode).toBe(404);
      const ev = (await pool.query(`SELECT envelope FROM outbox WHERE type = 'share_link.revoked'`)).rows[0].envelope;
      expect(ev.data).toEqual({ projectId: p.id, linkId: link.id });
    });
    it('validates version mode and expiry; expired and trashed links stop working', async () => {
      const owner = await user();
      const p = await createProject(owner, 'Expiring');
      expect((await call('POST', `/projects/${p.id}/share-links`, owner, { versionMode: 'fixed' })).statusCode).toBe(422);
      expect((await call('POST', `/projects/${p.id}/share-links`, owner, { expiresAt: '2000-01-01T00:00:00Z' })).statusCode).toBe(422);
      const fixed = (await call('POST', `/projects/${p.id}/share-links`, owner, { versionMode: 'fixed', versionId: crypto.randomUUID(), expiresAt: new Date(Date.now() + 60_000).toISOString() })).json();
      expect((await call('GET', `/shared/${fixed.token}`)).statusCode).toBe(200);
      await pool.query(`UPDATE share_links SET expires_at = now() - interval '1 second'`);
      expect((await call('GET', `/shared/${fixed.token}`)).statusCode).toBe(404);
      const live = (await call('POST', `/projects/${p.id}/share-links`, owner, {})).json();
      await call('DELETE', `/projects/${p.id}`, owner, { confirmName: 'Expiring' });
      expect((await call('GET', `/shared/${live.token}`)).statusCode).toBe(404);
    });
  });

  describe('plan limits from billing-svc (FR-BIL-03, 18)', () => {
    const FREE = { maxActiveProjects: 3, maxCollaborators: 5, generationsPerDay: 10, aiMessagesPerMonth: 50, exportFormats: ['png', 'json'] };
    const PRO = { ...FREE, maxActiveProjects: 15, maxCollaborators: 10 };
    let at = Date.parse('2027-01-01T00:00:00Z');
    const billing = (type: string, data: object, occurredAt = new Date(at += 1000).toISOString()) => {
      const evt = { ...createEvent({ type, producer: 'billing-svc', correlationId: 'c', data: data as never }), occurredAt };
      return idempotentHandler({ pool, consumer: 'project-svc.plans', handle: (e, tx) => applyPlanEvent(tx, core, e) })(evt);
    };
    const plan = (u: TestUser, planId: string, entitlements: object, occurredAt?: string) =>
      billing('subscription.changed', { userId: u.id, planId, entitlements, source: planId === 'free' ? 'free' : 'paid' }, occurredAt);
    const touch = (id: string, iso: string) => pool.query('UPDATE projects SET updated_at = $2 WHERE id = $1', [id, iso]);

    it('the Owner\'s plan sets the limits; an older event changes nothing', async () => {
      const u = await user();
      for (const name of ['A', 'B', 'C']) await createProject(u, name);
      expect((await call('POST', '/projects', u, { name: 'D', region: 'IN-PB' }, { 'idempotency-key': crypto.randomUUID() })).statusCode).toBe(409);
      await plan(u, 'pro', PRO);
      await createProject(u, 'D');
      await plan(u, 'free', { ...FREE, maxActiveProjects: 1 }, '2020-01-01T00:00:00Z'); // stale
      await createProject(u, 'E');
      // Free's limits as billing announces them apply to users it has never mentioned.
      const other = await user();
      await billing('plan.updated', { planId: 'free', version: 2, entitlements: { ...FREE, maxActiveProjects: 1 } });
      await createProject(other, 'Only');
      expect((await call('POST', '/projects', other, { name: 'Two', region: 'IN-PB' }, { 'idempotency-key': crypto.randomUUID() })).statusCode).toBe(409);
      await billing('plan.updated', { planId: 'free', version: 1, entitlements: FREE }); // older version: ignored
      expect((await call('POST', '/projects', other, { name: 'Two', region: 'IN-PB' }, { 'idempotency-key': crypto.randomUUID() })).statusCode).toBe(409);
    });

    it('after a downgrade, excess projects are read-only, not deleted; archiving lifts them', async () => {
      const u = await user();
      await plan(u, 'pro', PRO);
      const ps = [];
      for (const [i, name] of ['A', 'B', 'C', 'D'].entries()) { const p = await createProject(u, name); await touch(p.id, `2020-01-0${i + 1}T00:00:00Z`); ps.push(p); }
      await plan(u, 'free', { ...FREE, maxActiveProjects: 2 });
      // The two most recently updated (C, D) stay writable.
      const limited = async () => (await pool.query('SELECT name FROM projects WHERE limited_at IS NOT NULL ORDER BY name')).rows.map(r => r.name);
      expect(await limited()).toEqual(['A', 'B']);
      const a = (await call('GET', `/projects/${ps[0].id}`, u)).json();
      expect(a).toMatchObject({ name: 'A', limited: true });
      const patch = await call('PATCH', `/projects/${ps[0].id}`, u, { name: 'A2' });
      expect(patch.statusCode).toBe(409);
      expect(patch.json().detail).toMatch(/read-only/);
      expect((await call('GET', `/projects/${ps[0].id}/membership`, u)).json()).toMatchObject({ ownerId: u.id, limited: true });
      expect((await call('GET', `/projects/${ps[3].id}/membership`, u)).json()).toMatchObject({ limited: false });
      expect((await call('PATCH', `/projects/${ps[3].id}`, u, { name: 'D2' })).statusCode).toBe(200);

      expect((await call('POST', `/projects/${ps[2].id}/archive`, u)).statusCode).toBe(204);
      expect(await limited()).toEqual(['A']); // B is the most recent of the rest
      await plan(u, 'pro', PRO);
      expect(await limited()).toEqual([]);
    });

    it('excess collaborators are paused (no access) and resumed when the plan allows', async () => {
      const owner = await user();
      await plan(owner, 'pro', PRO);
      const p = await createProject(owner);
      const [v1, v2, v3] = [await user(), await user(), await user()];
      for (const v of [v1, v2, v3]) await inviteAndAccept(owner, p.id, v);
      await pool.query('DELETE FROM outbox');
      await plan(owner, 'free', { ...FREE, maxCollaborators: 1 });

      expect((await call('GET', `/projects/${p.id}`, v1)).statusCode).toBe(200); // the earliest keeps access
      expect((await call('GET', `/projects/${p.id}`, v2)).statusCode).toBe(404);
      expect((await call('GET', `/projects/${p.id}/membership`, v3)).statusCode).toBe(404);
      expect((await call('GET', '/projects', v2)).json().items).toEqual([]);
      const list = (await call('GET', `/projects/${p.id}/members`, owner)).json().items;
      expect(list.map((m: any) => m.paused)).toEqual([false, false, true, true]);
      const evts = (await pool.query('SELECT envelope FROM outbox ORDER BY seq')).rows.map(r => r.envelope);
      expect(evts.map(e => [e.type, e.data.userId, e.data.reason])).toEqual([['member.removed', v2.id, 'paused'], ['member.removed', v3.id, 'paused']]);
      for (const e of evts) expect(validateEvent(e)).toEqual({ ok: true });

      // A pending invitation cannot fill a place the plan no longer has.
      await pool.query(`UPDATE entitlements SET max_collaborators = 10 WHERE user_id = $1`, [owner.id]);
      const v4 = await user();
      expect((await call('POST', `/projects/${p.id}/invitations`, owner, { email: v4.email, role: 'viewer' })).statusCode).toBe(201);
      await pool.query(`UPDATE entitlements SET max_collaborators = 1 WHERE user_id = $1`, [owner.id]);
      const acc = await call('POST', `/invitations/${mailer.tokenFrom(v4.email)}/accept`, v4);
      expect(acc.statusCode).toBe(409);

      // Removing the one active collaborator frees the place for the earliest paused one.
      await call('DELETE', `/projects/${p.id}/members/${v1.id}`, owner);
      expect((await call('GET', `/projects/${p.id}`, v2)).statusCode).toBe(200);
      expect((await call('GET', `/projects/${p.id}`, v3)).statusCode).toBe(404);
      await plan(owner, 'pro', PRO);
      expect((await call('GET', `/projects/${p.id}`, v3)).statusCode).toBe(200);
      const resumed = (await pool.query(`SELECT envelope FROM outbox WHERE type = 'member.added' ORDER BY seq`)).rows.map(r => r.envelope.data);
      expect(resumed.map(d => [d.userId, d.reason])).toEqual([[v2.id, 'resumed'], [v3.id, 'resumed']]);
    });
  });

  describe('activity and user directory (FR-PRJ-23, HLD 3)', () => {
    it('records who did what, with names from the directory, newest first with paging', async () => {
      const owner = await user('homeowner', { name: 'Ravi' });
      const p = await createProject(owner, 'Log');
      await call('PATCH', `/projects/${p.id}`, owner, { name: 'Log 2' });
      await call('POST', `/projects/${p.id}/share-links`, owner, {});
      const first = (await call('GET', `/projects/${p.id}/activity?limit=2`, owner)).json();
      expect(first.items.map((a: any) => a.action)).toEqual(['share_link.created', 'project.updated']);
      expect(first.items[0].actorName).toBe('Ravi');
      const second = (await call('GET', `/projects/${p.id}/activity?limit=2&cursor=${first.nextCursor}`, owner)).json();
      expect(second.items.map((a: any) => a.action)).toEqual(['project.created']);
      expect(second.nextCursor).toBeNull();
    });
    it('applies user.updated and ignores redelivered events', async () => {
      const u = await user('homeowner', { name: 'Old' });
      const handle = idempotentHandler({ pool, consumer: 'project-svc.user-directory', handle: (e, tx) => members.applyUserEvent(tx, e.type, e.data as never) });
      const evt = createEvent({ type: 'user.updated', producer: 'identity-svc', correlationId: 'c', data: { userId: u.id, displayName: 'New' } });
      expect(await handle(evt)).toBe('processed');
      expect(await handle(evt)).toBe('duplicate');
      expect((await pool.query('SELECT display_name, account_type FROM user_directory WHERE user_id = $1', [u.id])).rows[0]).toEqual({ display_name: 'New', account_type: 'homeowner' });
    });
    it('follows review events from collab-svc and ignores stale ones (ADR-027)', async () => {
      const owner = await user();
      const p = await createProject(owner);
      const handle = idempotentHandler({ pool, consumer: 'project-svc.status', handle: (e, tx) => projects.applyReviewEvent(tx, e.type, e.actor?.userId ?? null, e.data as never) });
      const status = async () => (await pool.query('SELECT status, review_id FROM projects WHERE id = $1', [p.id])).rows[0];
      const designId = crypto.randomUUID(), versionId = crypto.randomUUID();
      const r1 = crypto.randomUUID(), r2 = crypto.randomUUID();
      const ev = (type: string, data: object) => createEvent({ type, producer: 'collab-svc', correlationId: 'c', actor: { userId: owner.id }, data: { projectId: p.id, designId, versionId, ...data } as never });
      const req1 = ev('review.requested', { reviewId: r1, reviewers: [owner.id] });
      expect(await handle(req1)).toBe('processed');
      expect(await handle(req1)).toBe('duplicate');
      expect(await status()).toEqual({ status: 'in_review', review_id: r1 });
      // r2 replaces r1; a late close of r1 must not take the project out of review
      await handle(ev('review.requested', { reviewId: r2, reviewers: [owner.id] }));
      await handle(ev('review.closed', { reviewId: r1, outcome: 'superseded' }));
      expect(await status()).toEqual({ status: 'in_review', review_id: r2 });
      await handle(ev('review.closed', { reviewId: r2, outcome: 'changes_requested' }));
      expect(await status()).toEqual({ status: 'design_selected', review_id: null });
      const r3 = crypto.randomUUID();
      await handle(ev('review.requested', { reviewId: r3, reviewers: [owner.id] }));
      await handle(ev('design.version_approved', { reviewId: r3, reviewerId: owner.id, approvers: [owner.id] }));
      expect(await status()).toEqual({ status: 'approved', review_id: null });
      await handle(ev('review.requested', { reviewId: crypto.randomUUID(), reviewers: [owner.id] }));
      expect((await status()).status).toBe('approved');
      const actions = (await call('GET', `/projects/${p.id}/activity?limit=10`, owner)).json().items.map((a: any) => a.action);
      expect(actions.filter((a: string) => a === 'status.changed').length).toBe(4);
    });
  });
});
