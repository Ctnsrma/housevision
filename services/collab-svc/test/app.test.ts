import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { generateKeyPair, SignJWT } from 'jose';
import { createEvent, validateEvent, type EventEnvelope } from '@housevision/contracts';
import {
  createLogger, runMigrations, createTokenVerifier, notFound, TOKEN_AUDIENCE, TOKEN_ISSUER,
  type Membership, type MembershipClient, type Role,
} from '@housevision/shared';
import { buildApp } from '../src/app.js';
import { readConfig } from '../src/config.js';
import type { Deps } from '../src/core.js';
import { eventHandler } from '../src/consumers.js';
import { ReviewService } from '../src/reviews.js';
import { ThreadService } from '../src/threads.js';
import type { DesignVersion, Member, Upstream } from '../src/upstream.js';

const url = process.env.TEST_DATABASE_URL;
const SCHEMA = 'collab_svc_test';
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

/** design-svc and project-svc: designs belong to projects and have a head revision; versions record theirs. */
class FakeUpstream implements Upstream {
  designs = new Map<string, { projectId: string; revision: number; versions: Map<string, DesignVersion> }>();
  members_ = new Map<string, Member[]>();
  async design(id: string) {
    const d = this.designs.get(id); if (!d) throw notFound('design not found');
    return { id, projectId: d.projectId, head: { revision: d.revision } };
  }
  async version(id: string, v: string) {
    const x = this.designs.get(id)?.versions.get(v); if (!x) throw notFound('design version not found');
    return x;
  }
  async members(projectId: string) { return this.members_.get(projectId) ?? []; }
}

describe.skipIf(!url)('collab-svc (PostgreSQL)', () => {
  let pool: pg.Pool;
  let app: ReturnType<typeof buildApp>;
  let handle: ReturnType<typeof eventHandler>;
  const membership = new FakeMembership();
  const upstream = new FakeUpstream();

  beforeAll(async () => {
    const admin = new pg.Pool({ connectionString: url });
    await admin.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE; CREATE SCHEMA ${SCHEMA}`);
    await admin.end();
    pool = new pg.Pool({ connectionString: url, options: `-c search_path=${SCHEMA}` });
    await runMigrations(pool, fileURLToPath(new URL('../migrations/', import.meta.url)));
    const logger = createLogger({ service: 'collab-svc', level: 'silent' });
    const deps: Deps = { pool, logger, membership, upstream };
    const reviews = new ReviewService(deps);
    handle = eventHandler(pool, reviews);
    app = buildApp({ config: readConfig({ DATABASE_URL: url }), logger, threads: new ThreadService(deps), reviews, verify: createTokenVerifier({ key: publicKey }) });
  });
  afterAll(async () => { await pool?.end(); });
  beforeEach(async () => { await pool.query('TRUNCATE threads, comments, reviews, review_reviewers, review_decisions, idempotency_keys, outbox, processed_events'); });

  async function user(): Promise<TestUser> {
    const id = crypto.randomUUID();
    const token = await new SignJWT({ sid: crypto.randomUUID(), roles: ['user'], acct: 'homeowner', ev: true })
      .setProtectedHeader({ alg: 'EdDSA' }).setSubject(id).setIssuer(TOKEN_ISSUER).setAudience(TOKEN_AUDIENCE)
      .setIssuedAt().setExpirationTime('5m').sign(privateKey);
    membership.tokens.set(token, id);
    return { id, token };
  }
  /** A project with members, one design at revision 5 and a valid version saved at that revision. */
  function project(members: [TestUser, Role][], extra: Partial<Membership> = {}) {
    const projectId = crypto.randomUUID(), designId = crypto.randomUUID(), versionId = crypto.randomUUID();
    membership.projects.set(projectId, new Map(members.map(([u, role]) =>
      [u.id, { projectId, userId: u.id, role, state: 'active', status: 'design_selected', region: 'IN', ...extra }])));
    upstream.members_.set(projectId, members.map(([u, role]) => ({ userId: u.id, role })));
    upstream.designs.set(designId, { projectId, revision: 5, versions: new Map([[versionId, { id: versionId, designId, number: 2, revision: 5, valid: true, hardViolations: 0 }]]) });
    const setStatus = (status: string, state: Membership['state'] = 'active') => {
      for (const m of membership.projects.get(projectId)!.values()) Object.assign(m, { status, state });
    };
    return { projectId, designId, versionId, setStatus };
  }
  const call = (method: string, path: string, u?: TestUser, payload?: object, headers: Record<string, string> = {}) =>
    app.inject({ method: method as never, url: `/v1${path}`, payload, headers: { ...(u ? { authorization: `Bearer ${u.token}` } : {}), ...headers } });
  const withKey = (k = crypto.randomUUID()) => ({ 'idempotency-key': k });
  const outbox = async (type?: string) => (await pool.query<{ envelope: EventEnvelope }>('SELECT envelope FROM outbox ORDER BY seq')).rows
    .map(r => r.envelope).filter(e => !type || e.type === type);
  const event = (type: string, data: Record<string, unknown>) => createEvent({ type, producer: 'test', correlationId: crypto.randomUUID(), data });

  describe('comments (FR-COL-21..25)', () => {
    const anchor = { floor: 0, x: 12.5, y: 20, elementId: 'kitchen-1' };
    const start = (u: TestUser, p: ReturnType<typeof project>, extra: object = {}) =>
      call('POST', `/projects/${p.projectId}/threads`, u, { designId: p.designId, anchor, body: 'Can the window be wider?', ...extra }, withKey());

    it('lets any member start a thread on an element, mention members, and reply; each comment emits comment.added', async () => {
      const owner = await user(), viewer = await user(), architect = await user();
      const p = project([[owner, 'owner'], [viewer, 'viewer'], [architect, 'architect']]);
      const r = await start(viewer, p, { mentions: [architect.id, viewer.id] });
      expect(r.statusCode, r.body).toBe(201);
      const t = r.json();
      expect(t).toMatchObject({ designId: p.designId, anchor: { ...anchor, view: 'plan' }, status: 'open', createdBy: viewer.id });
      expect(t.comments).toEqual([expect.objectContaining({ authorId: viewer.id, body: 'Can the window be wider?', mentions: [architect.id] })]); // not yourself
      const reply = await call('POST', `/threads/${t.id}/comments`, architect, { body: 'Yes, by 1 ft.', mentions: [owner.id] });
      expect(reply.statusCode).toBe(201);
      expect(reply.json().comments.map((c: { authorId: string }) => c.authorId)).toEqual([viewer.id, architect.id]);
      const events = await outbox('comment.added');
      expect(events.map(e => e.data)).toEqual([
        { projectId: p.projectId, designId: p.designId, threadId: t.id, commentId: t.comments[0].id, authorId: viewer.id, mentions: [architect.id], reply: false, participants: [], excerpt: 'Can the window be wider?' },
        { projectId: p.projectId, designId: p.designId, threadId: t.id, commentId: reply.json().comments[1].id, authorId: architect.id, mentions: [owner.id], reply: true, participants: [viewer.id], excerpt: 'Yes, by 1 ft.' },
      ]);
      // A second reply from the starter names the architect as the earlier participant, not the starter.
      await call('POST', `/threads/${t.id}/comments`, viewer, { body: 'x'.repeat(300) });
      const third = (await outbox('comment.added'))[2].data as { participants: string[]; excerpt: string };
      expect(third.participants).toEqual([architect.id]);
      expect(third.excerpt).toHaveLength(200);
      for (const e of events) expect(validateEvent(e)).toEqual({ ok: true });
    });

    it('refuses outsiders as mentions, designs of other projects, strangers and read-only projects', async () => {
      const owner = await user(), stranger = await user();
      const p = project([[owner, 'owner']]), other = project([[owner, 'owner']]);
      expect((await start(owner, p, { mentions: [stranger.id] })).statusCode).toBe(422);
      expect((await call('POST', `/projects/${p.projectId}/threads`, owner, { designId: other.designId, anchor, body: 'x' }, withKey())).statusCode).toBe(404);
      expect((await start(stranger, p)).statusCode).toBe(404);
      expect((await call('POST', `/projects/${p.projectId}/threads`, owner, { designId: p.designId, anchor: { ...anchor, floor: 9 }, body: 'x' }, withKey())).statusCode).toBe(422);
      expect((await call('POST', `/projects/${p.projectId}/threads`, owner, { designId: p.designId, anchor, body: '  ' }, withKey())).statusCode).toBe(422);
      p.setStatus('approved');
      expect((await start(owner, p)).statusCode).toBe(201); // discussion goes on after approval
      p.setStatus('design_selected', 'archived');
      expect((await start(owner, p)).statusCode).toBe(409);
      expect((await call('GET', `/projects/${p.projectId}/threads`, owner)).json().items).toHaveLength(1);
    });

    it('is idempotent on the key', async () => {
      const owner = await user(); const p = project([[owner, 'owner']]);
      const h = withKey();
      const a = await call('POST', `/projects/${p.projectId}/threads`, owner, { designId: p.designId, anchor, body: 'x' }, h);
      const b = await call('POST', `/projects/${p.projectId}/threads`, owner, { designId: p.designId, anchor, body: 'x' }, h);
      expect(b.json().id).toBe(a.json().id);
      expect(await outbox('comment.added')).toHaveLength(1);
    });

    it('lets the author or the Owner resolve and reopen; a reply reopens (FR-COL-24)', async () => {
      const owner = await user(), designer = await user(), tech = await user();
      const p = project([[owner, 'owner'], [designer, 'designer'], [tech, 'technician']]);
      const t = (await start(designer, p)).json();
      expect((await call('POST', `/threads/${t.id}/resolve`, tech)).statusCode).toBe(403);
      const resolved = await call('POST', `/threads/${t.id}/resolve`, designer);
      expect(resolved.json()).toMatchObject({ status: 'resolved', resolvedBy: designer.id });
      expect((await call('POST', `/threads/${t.id}/reopen`, owner)).json()).toMatchObject({ status: 'open', resolvedBy: null, resolvedAt: null });
      await call('POST', `/threads/${t.id}/resolve`, owner);
      expect((await call('POST', `/threads/${t.id}/comments`, tech, { body: 'Not done yet' })).json().status).toBe('open');
    });

    it('filters by design, status, author and floor (FR-COL-25)', async () => {
      const owner = await user(), architect = await user();
      const p = project([[owner, 'owner'], [architect, 'architect']]);
      const a = (await start(owner, p)).json();
      const b = (await call('POST', `/projects/${p.projectId}/threads`, architect, { designId: p.designId, anchor: { floor: 1, x: 1, y: 1 }, body: 'Upstairs' }, withKey())).json();
      await call('POST', `/threads/${a.id}/comments`, architect, { body: 'Agreed' });
      await call('POST', `/threads/${b.id}/resolve`, architect);
      const ids = async (q: string) => (await call('GET', `/projects/${p.projectId}/threads?${q}`, owner)).json().items.map((t: { id: string }) => t.id);
      expect(await ids(`designId=${p.designId}`)).toEqual([b.id, a.id]); // newest activity first
      expect(await ids('status=open')).toEqual([a.id]);
      expect(await ids('floor=1')).toEqual([b.id]);
      expect(await ids(`author=${owner.id}`)).toEqual([a.id]);
      expect(await ids(`author=${architect.id}`)).toEqual([b.id, a.id]); // started one, replied in the other
    });
  });

  describe('reviews (FR-COL-28..32)', () => {
    const submit = (u: TestUser, p: ReturnType<typeof project>, reviewers: string[], extra: object = {}, h = withKey()) =>
      call('POST', `/projects/${p.projectId}/reviews`, u, { designId: p.designId, versionId: p.versionId, reviewers, ...extra }, h);
    const decide = (u: TestUser, id: string, decision: string, comment?: string) =>
      call('POST', `/reviews/${id}/decisions`, u, { decision, ...(comment ? { comment } : {}) });

    it('approves the version only when every chosen reviewer and the Owner approved it (FR-COL-28..30, 32)', async () => {
      const owner = await user(), architect = await user(), tech = await user();
      const p = project([[owner, 'owner'], [architect, 'architect'], [tech, 'technician']]);
      const r = await submit(owner, p, [architect.id, tech.id]);
      expect(r.statusCode, r.body).toBe(201);
      const review = r.json();
      expect(review.reviewers).toEqual([
        { userId: owner.id, decision: 'pending' }, ...[architect.id, tech.id].sort().map(id => ({ userId: id, decision: 'pending' })),
      ]);
      const [requested] = await outbox('review.requested');
      expect(validateEvent(requested)).toEqual({ ok: true });
      expect(requested.data).toEqual({ projectId: p.projectId, designId: p.designId, reviewId: review.id, versionId: p.versionId, reviewers: [owner.id, architect.id, tech.id] });

      expect((await decide(owner, review.id, 'approve')).json().status).toBe('open'); // the Owner can approve first
      expect((await decide(architect, review.id, 'approve')).json().status).toBe('open');
      expect(await outbox('design.version_approved')).toHaveLength(0);
      const done = await decide(tech, review.id, 'approve');
      expect(done.json()).toMatchObject({ status: 'approved', reviewers: expect.arrayContaining([{ userId: tech.id, decision: 'approve' }]) });
      expect(done.json().decisions.map((d: { reviewerId: string; versionId: string }) => [d.reviewerId, d.versionId])).toEqual([[owner.id, p.versionId], [architect.id, p.versionId], [tech.id, p.versionId]]);
      const [approved] = await outbox('design.version_approved');
      expect(validateEvent(approved)).toEqual({ ok: true });
      expect(approved.data).toMatchObject({ projectId: p.projectId, designId: p.designId, versionId: p.versionId, reviewerId: tech.id, reviewId: review.id });
      expect((approved.data as { approvers: string[] }).approvers.sort()).toEqual([owner.id, architect.id, tech.id].sort());
      expect((await decide(owner, review.id, 'approve')).statusCode).toBe(409); // closed
    });

    it('lets a lone Owner approve their own version', async () => {
      const owner = await user(); const p = project([[owner, 'owner']]);
      const r = (await submit(owner, p, [])).json();
      expect((await decide(owner, r.id, 'approve')).json().status).toBe('approved');
    });

    it('only the Owner submits; reviewers must be other members; the version must be valid and current', async () => {
      const owner = await user(), architect = await user(), stranger = await user();
      const p = project([[owner, 'owner'], [architect, 'architect']]);
      expect((await submit(architect, p, [])).statusCode).toBe(403);
      expect((await submit(owner, p, [stranger.id])).statusCode).toBe(422);
      expect((await submit(owner, p, [owner.id])).statusCode).toBe(422);
      upstream.designs.get(p.designId)!.versions.get(p.versionId)!.valid = false;
      expect((await submit(owner, p, [])).json().detail).toMatch(/breaks 0 hard rule/);
      upstream.designs.get(p.designId)!.versions.get(p.versionId)!.valid = true;
      upstream.designs.get(p.designId)!.revision = 6;
      expect((await submit(owner, p, [])).json().detail).toMatch(/changed since this version/);
      upstream.designs.get(p.designId)!.revision = 5;
      p.setStatus('approved');
      expect((await submit(owner, p, [])).statusCode).toBe(409); // reopen first
    });

    it('lets only the chosen reviewers decide, and needs a comment to request changes, which closes the review', async () => {
      const owner = await user(), architect = await user(), designer = await user();
      const p = project([[owner, 'owner'], [architect, 'architect'], [designer, 'designer']]);
      const r = (await submit(owner, p, [architect.id])).json();
      expect((await decide(designer, r.id, 'approve')).statusCode).toBe(403);
      expect((await decide(architect, r.id, 'request_changes')).statusCode).toBe(422);
      const closed = await decide(architect, r.id, 'request_changes', 'Move the stair to the north wall');
      expect(closed.json()).toMatchObject({ status: 'changes_requested', closedReason: 'a reviewer asked for changes' });
      expect(closed.json().decisions[0]).toMatchObject({ reviewerId: architect.id, decision: 'request_changes', comment: 'Move the stair to the north wall' });
      const [evt] = await outbox('review.closed');
      expect(validateEvent(evt)).toEqual({ ok: true });
      expect(evt.data).toEqual({ projectId: p.projectId, reviewId: r.id, designId: p.designId, versionId: p.versionId, outcome: 'changes_requested' });
    });

    it('refuses approval when the version fails a hard rule, and supersedes the review if the design was edited (FR-COL-31)', async () => {
      const owner = await user(), architect = await user();
      const p = project([[owner, 'owner'], [architect, 'architect']]);
      const r = (await submit(owner, p, [architect.id])).json();
      upstream.designs.get(p.designId)!.versions.get(p.versionId)!.valid = false;
      expect((await decide(architect, r.id, 'approve')).statusCode).toBe(409);
      upstream.designs.get(p.designId)!.versions.get(p.versionId)!.valid = true;
      upstream.designs.get(p.designId)!.revision = 7; // edited, and the event has not arrived yet
      const refused = await decide(architect, r.id, 'approve');
      expect(refused.statusCode).toBe(409);
      expect(refused.json().detail).toMatch(/edited after this version was submitted/);
      expect((await call('GET', `/reviews/${r.id}`, owner)).json()).toMatchObject({ status: 'superseded', decisions: [] });
      expect((await outbox('review.closed')).map(e => (e.data as { outcome: string }).outcome)).toEqual(['superseded']);
    });

    it('closes the review when design-svc saves a new version of the design, once per event (FR-COL-31)', async () => {
      const owner = await user(), architect = await user();
      const p = project([[owner, 'owner'], [architect, 'architect']]);
      const r = (await submit(owner, p, [architect.id])).json();
      await decide(architect, r.id, 'approve');
      const same = event('design.version_saved', { projectId: p.projectId, designId: p.designId, versionId: p.versionId });
      expect(await handle(same)).toBe('processed'); // the reviewed version itself changes nothing
      expect((await call('GET', `/reviews/${r.id}`, owner)).json().status).toBe('open');
      const edited = event('design.version_saved', { projectId: p.projectId, designId: p.designId, versionId: crypto.randomUUID() });
      expect(await handle(edited)).toBe('processed');
      expect(await handle(edited)).toBe('duplicate');
      const after = (await call('GET', `/reviews/${r.id}`, owner)).json();
      expect(after).toMatchObject({ status: 'superseded', closedReason: 'the design was edited after this version was submitted' });
      expect(after.decisions).toHaveLength(1); // the history stays (FR-COL-32)
      expect(await outbox('review.closed')).toHaveLength(1);
    });

    it('replaces an open review with a new submission, and the Owner can withdraw one', async () => {
      const owner = await user(), architect = await user();
      const p = project([[owner, 'owner'], [architect, 'architect']]);
      const first = (await submit(owner, p, [architect.id])).json();
      const second = (await submit(owner, p, [])).json();
      const list = (await call('GET', `/projects/${p.projectId}/reviews`, architect)).json().items;
      expect(list.map((x: { id: string; status: string }) => [x.id, x.status])).toEqual([[second.id, 'open'], [first.id, 'superseded']]);
      expect(await outbox('review.closed')).toHaveLength(0); // the project stays in review
      expect((await call('POST', `/reviews/${second.id}/cancel`, architect)).statusCode).toBe(403);
      expect((await call('POST', `/reviews/${second.id}/cancel`, owner)).json().status).toBe('cancelled');
      expect((await outbox('review.closed')).map(e => (e.data as { outcome: string }).outcome)).toEqual(['cancelled']);
      expect((await call('POST', `/reviews/${second.id}/cancel`, owner)).statusCode).toBe(409);
    });

    it('approves when the last pending reviewer leaves the project', async () => {
      const owner = await user(), architect = await user(), tech = await user();
      const p = project([[owner, 'owner'], [architect, 'architect'], [tech, 'technician']]);
      const r = (await submit(owner, p, [architect.id, tech.id])).json();
      await decide(owner, r.id, 'approve');
      await decide(architect, r.id, 'approve');
      await handle(event('member.removed', { projectId: p.projectId, userId: owner.id, role: 'owner' })); // the Owner cannot leave a review
      expect((await call('GET', `/reviews/${r.id}`, owner)).json().status).toBe('open');
      await handle(event('member.removed', { projectId: p.projectId, userId: tech.id, role: 'technician' }));
      const after = (await call('GET', `/reviews/${r.id}`, owner)).json();
      expect(after.status).toBe('approved');
      expect(after.reviewers.map((x: { userId: string }) => x.userId).sort()).toEqual([owner.id, architect.id].sort());
      expect((await outbox('design.version_approved'))[0].data).toMatchObject({ reviewerId: architect.id });
    });
  });
});
