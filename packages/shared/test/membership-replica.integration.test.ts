import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import pg from 'pg';
import { randomUUID } from 'node:crypto';
import { createEvent } from '@housevision/contracts';
import {
  MEMBERSHIP_REPLICA_DDL, applyMembershipEvent, createMembershipAccess, tokenSubject, notFound, ProblemError,
  type Membership, type MembershipClient,
} from '../src';

const url = process.env.TEST_DATABASE_URL;
const SCHEMA = 'shared_replica_test';
/** An unsigned token: read() only takes the subject of a token the auth hook already verified. */
const tokenFor = (userId: string) => `x.${Buffer.from(JSON.stringify({ sub: userId })).toString('base64url')}.y`;

/** project-svc: answers from a map, and counts calls. */
class FakeProjectSvc implements MembershipClient {
  members = new Map<string, Membership>();
  calls = 0;
  down = false;
  async get(projectId: string, token: string) {
    this.calls++;
    if (this.down) throw new ProblemError(503, 'unavailable', 'Service unavailable', 'project service unavailable');
    const m = this.members.get(`${projectId}:${tokenSubject(token)}`);
    if (!m) throw notFound('project not found');
    return m;
  }
}

describe.skipIf(!url)('membership copy (ADR-030)', () => {
  let pool: pg.Pool;
  const http = new FakeProjectSvc();
  beforeAll(async () => {
    const admin = new pg.Pool({ connectionString: url });
    await admin.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE; CREATE SCHEMA ${SCHEMA}`);
    await admin.end();
    pool = new pg.Pool({ connectionString: url, options: `-c search_path=${SCHEMA}` });
    await pool.query(MEMBERSHIP_REPLICA_DDL);
  });
  afterAll(async () => { await pool?.end(); });
  beforeEach(async () => { await pool.query('TRUNCATE replica_members, replica_projects'); http.members.clear(); http.calls = 0; http.down = false; });

  const at = (s: number) => new Date(Date.UTC(2026, 11, 27, 10, 0, s)).toISOString();
  const apply = (type: string, data: Record<string, unknown>, occurredAt: string) =>
    applyMembershipEvent(pool, { ...createEvent({ type, producer: 'project-svc', correlationId: 'c', data }), occurredAt });

  it('answers views from the copy, without asking project-svc', async () => {
    const access = createMembershipAccess(pool, http);
    const P = randomUUID(), U = randomUUID();
    await apply('project.created', { projectId: P, ownerId: U, region: 'IN-PB-LDH' }, at(1));
    await apply('member.added', { projectId: P, userId: U, role: 'owner' }, at(1));
    expect(await access.read(P, tokenFor(U))).toEqual({ projectId: P, userId: U, role: 'owner', state: 'active', region: 'IN-PB-LDH' });
    http.down = true; // viewing keeps working without project-svc
    await apply('project.archived', { projectId: P }, at(2));
    expect((await access.read(P, tokenFor(U))).state).toBe('archived');
    expect(http.calls).toBe(0);
  });

  it('applies only newer events, so order does not matter', async () => {
    const access = createMembershipAccess(pool, http);
    const P = randomUUID(), U = randomUUID();
    await apply('project.created', { projectId: P, ownerId: randomUUID(), region: 'IN' }, at(0));
    await apply('member.removed', { projectId: P, userId: U, role: 'architect' }, at(5));
    await apply('member.added', { projectId: P, userId: U, role: 'architect' }, at(3)); // older, arrives late
    await expect(access.read(P, tokenFor(U))).rejects.toMatchObject({ status: 404 });
    await apply('member.added', { projectId: P, userId: U, role: 'viewer' }, at(9)); // invited again
    await apply('member.role_changed', { projectId: P, userId: U, role: 'designer' }, at(7)); // stale
    expect((await access.read(P, tokenFor(U))).role).toBe('viewer');
    await apply('project.restored', { projectId: P, from: 'trash' }, at(4));
    await apply('project.deleted', { projectId: P, purgeAt: at(0) }, at(2)); // older than the restore
    expect((await access.read(P, tokenFor(U))).state).toBe('active');
    expect(http.calls).toBe(0);
  });

  it('hides a trashed project from everyone but the Owner, as project-svc does', async () => {
    const access = createMembershipAccess(pool, http);
    const P = randomUUID(), O = randomUUID(), V = randomUUID();
    await apply('project.created', { projectId: P, ownerId: O, region: 'IN' }, at(0));
    await apply('member.added', { projectId: P, userId: O, role: 'owner' }, at(0));
    await apply('member.added', { projectId: P, userId: V, role: 'viewer' }, at(1));
    await apply('project.deleted', { projectId: P, purgeAt: at(0) }, at(2));
    expect((await access.read(P, tokenFor(O))).state).toBe('trashed');
    await expect(access.read(P, tokenFor(V))).rejects.toMatchObject({ status: 404 });
  });

  it('asks project-svc about members it has not heard of, and keeps the answer until an event replaces it', async () => {
    const access = createMembershipAccess(pool, http);
    const P = randomUUID(), U = randomUUID(), S = randomUUID();
    http.members.set(`${P}:${U}`, { projectId: P, userId: U, role: 'architect', state: 'active', status: 'draft', region: 'IN-DL' });
    expect(await access.read(P, tokenFor(U))).toEqual({ projectId: P, userId: U, role: 'architect', state: 'active', region: 'IN-DL' });
    expect(await access.read(P, tokenFor(U))).toMatchObject({ role: 'architect' });
    expect(http.calls).toBe(1);
    // A stranger is asked about every time and refused: nothing is stored for them.
    await expect(access.read(P, tokenFor(S))).rejects.toMatchObject({ status: 404 });
    await expect(access.read(P, tokenFor(S))).rejects.toMatchObject({ status: 404 });
    expect(http.calls).toBe(3);
    // Any real event is newer than the stored answer.
    await apply('member.removed', { projectId: P, userId: U, role: 'architect' }, at(1));
    await expect(access.read(P, tokenFor(U))).rejects.toMatchObject({ status: 404 });
    expect(http.calls).toBe(3);
    // project-svc down and nothing known: the same 503 as before.
    http.down = true;
    await expect(access.read(randomUUID(), tokenFor(U))).rejects.toMatchObject({ status: 503 });
  });

  it('changes always ask project-svc, and a deleted user is forgotten', async () => {
    const access = createMembershipAccess(pool, http);
    const P = randomUUID(), U = randomUUID();
    await apply('project.created', { projectId: P, ownerId: U, region: 'IN' }, at(0));
    await apply('member.added', { projectId: P, userId: U, role: 'owner' }, at(0));
    await expect(access.get(P, tokenFor(U))).rejects.toMatchObject({ status: 404 }); // project-svc says no
    expect(http.calls).toBe(1);
    await apply('user.deletion.requested', { userId: U }, at(1));
    expect((await pool.query('SELECT 1 FROM replica_members WHERE user_id = $1', [U])).rowCount).toBe(0);
    expect(await apply('design.version_saved', { projectId: P, designId: randomUUID(), versionId: randomUUID() }, at(2))).toBe(false);
    expect(() => tokenSubject('not-a-token')).toThrow(/invalid token/);
  });
});
