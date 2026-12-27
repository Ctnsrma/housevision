/**
 * A service's own copy of project membership, kept from project-svc events (HLD 3, ADR-003 as accepted in ADR-030).
 * Viewing reads this copy; every change still asks project-svc (`get`), so a removed member can never change anything,
 * and may at most see for the moment the removal event takes to arrive (normally under a second).
 */
import type { EventEnvelope } from '@housevision/contracts';
import type { Queryable } from './db.js';
import { notFound, unauthorized } from './errors.js';
import type { Membership, MembershipClient, Role } from './membership.js';

/** Tables for one service's database; add to a migration. */
export const MEMBERSHIP_REPLICA_DDL = `
CREATE TABLE IF NOT EXISTS replica_members (
  project_id uuid NOT NULL,
  user_id    uuid NOT NULL,
  role       text NOT NULL,
  removed    boolean NOT NULL DEFAULT false,
  at         timestamptz NOT NULL,      -- occurredAt of the event applied last; older events are ignored
  PRIMARY KEY (project_id, user_id)
);
CREATE INDEX IF NOT EXISTS replica_members_user ON replica_members (user_id);
CREATE TABLE IF NOT EXISTS replica_projects (
  project_id uuid PRIMARY KEY,
  region     text,
  state      text NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'archived', 'trashed')),
  state_at   timestamptz NOT NULL
);
`;

/** The events the copy is kept from; bind them on the service's queue. */
export const MEMBERSHIP_EVENTS = [
  'project.created', 'project.archived', 'project.deleted', 'project.restored',
  'member.added', 'member.removed', 'member.role_changed', 'user.deletion.requested',
];

/** What the copy knows: everything in Membership except the project's workflow status, which only changes need. */
export type MemberView = Omit<Membership, 'status'>;

export interface MembershipAccess extends MembershipClient {
  /** project-svc, for any change (and anything sensitive): always current. */
  get(projectId: string, bearerToken: string): Promise<Membership>;
  /** The local copy, for viewing. Asks project-svc when the copy has never heard of this member. */
  read(projectId: string, bearerToken: string): Promise<MemberView>;
}

/** Rows seeded from a project-svc answer get this stamp, so any real event replaces them. */
const SEED_AT = '1970-01-01T00:00:00Z';

/**
 * Apply one event to the copy, inside the service's dedupe transaction. Returns false for other event types.
 * Out-of-order events are harmless: a row changes only for an event newer than the one it holds.
 */
export async function applyMembershipEvent(tx: Queryable, evt: EventEnvelope<Record<string, unknown>>): Promise<boolean> {
  const d = evt.data as { projectId?: string; userId?: string; role?: string; region?: string };
  switch (evt.type) {
    case 'member.added': case 'member.role_changed': case 'member.removed':
      await tx.query(
        `INSERT INTO replica_members (project_id, user_id, role, removed, at) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (project_id, user_id) DO UPDATE SET role = EXCLUDED.role, removed = EXCLUDED.removed, at = EXCLUDED.at
         WHERE replica_members.at < EXCLUDED.at`,
        [d.projectId, d.userId, d.role, evt.type === 'member.removed', evt.occurredAt]);
      return true;
    case 'project.created':
      await tx.query(
        `INSERT INTO replica_projects (project_id, region, state_at) VALUES ($1, $2, $3)
         ON CONFLICT (project_id) DO UPDATE SET region = EXCLUDED.region`, [d.projectId, d.region, SEED_AT]);
      return true;
    case 'project.archived': case 'project.deleted': case 'project.restored': {
      const state = evt.type === 'project.archived' ? 'archived' : evt.type === 'project.deleted' ? 'trashed' : 'active';
      await tx.query(
        `INSERT INTO replica_projects (project_id, state, state_at) VALUES ($1, $2, $3)
         ON CONFLICT (project_id) DO UPDATE SET state = EXCLUDED.state, state_at = EXCLUDED.state_at
         WHERE replica_projects.state_at < EXCLUDED.state_at`, [d.projectId, state, evt.occurredAt]);
      return true;
    }
    case 'user.deletion.requested':
      await tx.query('DELETE FROM replica_members WHERE user_id = $1', [d.userId]);
      return true;
    default:
      return false;
  }
}

/**
 * The user a bearer token was issued to. Only for a token the request's auth hook has already verified: the copy
 * is keyed by user, while callers pass the token as they do to project-svc.
 */
export function tokenSubject(token: string): string {
  try {
    const sub = (JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString()) as { sub?: unknown }).sub;
    if (typeof sub === 'string' && sub) return sub;
  } catch { /* fall through */ }
  throw unauthorized('invalid token');
}

export function createMembershipAccess(pool: Queryable, http: MembershipClient): MembershipAccess {
  return {
    get: (projectId, token) => http.get(projectId, token),
    async read(projectId, token) {
      const userId = tokenSubject(token);
      const { rows: [r] } = await pool.query<{ role: Role; removed: boolean; region: string | null; state: MemberView['state'] | null }>(
        `SELECT m.role, m.removed, p.region, p.state FROM replica_members m LEFT JOIN replica_projects p ON p.project_id = m.project_id
         WHERE m.project_id = $1 AND m.user_id = $2`, [projectId, userId]);
      if (r?.removed) throw notFound('project not found');
      if (r && r.region) {
        const state = r.state ?? 'active';
        if (state === 'trashed' && r.role !== 'owner') throw notFound('project not found'); // as project-svc answers
        return { projectId, userId, role: r.role, state, region: r.region };
      }
      // Never heard of this member, or of the project (just created, or from before the copy existed): ask, and keep
      // the answer with the oldest stamp so the next real event replaces it.
      const m = await http.get(projectId, token);
      await pool.query(
        `INSERT INTO replica_members (project_id, user_id, role, at) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
        [projectId, userId, m.role, SEED_AT]);
      await pool.query(
        `INSERT INTO replica_projects (project_id, region, state, state_at) VALUES ($1, $2, $3, $4)
         ON CONFLICT (project_id) DO UPDATE SET region = coalesce(replica_projects.region, EXCLUDED.region)`,
        [projectId, m.region, m.state, SEED_AT]);
      const { status: _status, ...view } = m;
      return view;
    },
  };
}
