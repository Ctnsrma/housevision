import { randomUUID } from 'node:crypto';
import {
  inTransaction, conflict, forbidden, validationFailed, ProblemError, badRequest, type AuthUser, type Queryable,
} from '@housevision/shared';
import {
  access, recordActivity, emit, limitsFor, lockOwner, stateOf,
  type Deps, type ProjectRow, type Role, type Status, type State,
} from './core.js';
import { reconcile } from './plan-limits.js';

export interface Location { lat: number; lng: number }
export interface CreateInput { name: string; region: string; description?: string | null; location?: Location | null }
export interface UpdateInput { name?: string; description?: string | null; location?: Location | null }
export interface ListQuery { q?: string; status?: Status; role?: Role; state: State; sort: 'updated' | 'created' | 'name'; cursor?: string; limit: number }

function view(p: ProjectRow, role: Role, retentionDays: number) {
  return {
    id: p.id, name: p.name, region: p.region, status: p.status, state: stateOf(p), myRole: role, previewUrl: null,
    createdAt: p.created_at.toISOString(), updatedAt: p.updated_at.toISOString(),
    ownerId: p.owner_id, description: p.description, limited: p.limited_at !== null,
    location: p.location_lat === null || p.location_lng === null ? null : { lat: p.location_lat, lng: p.location_lng },
    purgeAt: p.deleted_at ? new Date(p.deleted_at.getTime() + retentionDays * 86_400_000).toISOString() : null,
  };
}
export type ProjectView = ReturnType<typeof view>;

const SORTS = {
  updated: { col: 'p.updated_at', dir: 'DESC', cast: 'timestamptz' },
  created: { col: 'p.created_at', dir: 'DESC', cast: 'timestamptz' },
  name: { col: 'lower(p.name)', dir: 'ASC', cast: 'text' },
} as const;

const encodeCursor = (v: unknown, id: string) => Buffer.from(JSON.stringify([v, id])).toString('base64url');
function decodeCursor(c: string): [string, string] {
  try {
    const [v, id] = JSON.parse(Buffer.from(c, 'base64url').toString());
    if (typeof v === 'string' && typeof id === 'string') return [v, id];
  } catch { /* fall through */ }
  throw badRequest('invalid cursor');
}

export class ProjectsService {
  constructor(private readonly d: Deps) {}

  /** FR-PRJ-01..05, 24. Idempotent per Idempotency-Key. */
  async create(user: AuthUser, input: CreateInput, idempotencyKey: string): Promise<ProjectView> {
    if (!user.emailVerified) throw forbidden('verify your email address before creating a project'); // FR-IDN-02
    return inTransaction(this.d.pool, async tx => {
      await lockOwner(tx, user.userId);
      const prior = await tx.query<{ response: ProjectView }>(
        'SELECT response FROM idempotency_keys WHERE user_id = $1 AND key = $2', [user.userId, idempotencyKey]);
      if (prior.rows[0]) return prior.rows[0].response;
      await this.assertProjectQuota(tx, user.userId);
      const id = randomUUID();
      const { rows } = await tx.query<ProjectRow>(
        `INSERT INTO projects (id, owner_id, name, description, region, location_lat, location_lng)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
        [id, user.userId, input.name.trim(), input.description ?? null, input.region, input.location?.lat ?? null, input.location?.lng ?? null]);
      await tx.query(`INSERT INTO members (project_id, user_id, role) VALUES ($1, $2, 'owner')`, [id, user.userId]);
      await recordActivity(tx, id, user.userId, 'project.created', { name: rows[0].name });
      await emit(tx, 'project.created', { projectId: id, ownerId: user.userId, region: input.region }, user.userId);
      await emit(tx, 'member.added', { projectId: id, userId: user.userId, role: 'owner' }, user.userId);
      const out = view(rows[0], 'owner', this.d.trashRetentionDays);
      await tx.query('INSERT INTO idempotency_keys (user_id, key, response) VALUES ($1, $2, $3)', [user.userId, idempotencyKey, JSON.stringify(out)]);
      return out;
    });
  }

  /** FR-PRJ-06..10. Keyset pagination on (sort column, id). */
  async list(user: AuthUser, q: ListQuery) {
    const s = SORTS[q.sort];
    const params: unknown[] = [user.userId];
    const where = [
      q.state === 'active' ? 'p.archived_at IS NULL AND p.deleted_at IS NULL'
        : q.state === 'archived' ? 'p.archived_at IS NOT NULL AND p.deleted_at IS NULL'
          : `p.deleted_at IS NOT NULL AND m.role = 'owner'`,
    ];
    if (q.q) { params.push(`%${q.q.replace(/[\\%_]/g, c => '\\' + c)}%`); where.push(`p.name ILIKE $${params.length}`); }
    if (q.status) { params.push(q.status); where.push(`p.status = $${params.length}`); }
    if (q.role) { params.push(q.role); where.push(`m.role = $${params.length}`); }
    if (q.cursor) {
      const [v, id] = decodeCursor(q.cursor);
      params.push(v, id);
      where.push(`(${s.col}, p.id) ${s.dir === 'DESC' ? '<' : '>'} ($${params.length - 1}::${s.cast}, $${params.length}::uuid)`);
    }
    params.push(q.limit + 1);
    const { rows } = await this.d.pool.query<ProjectRow & { role: Role; sort_value: Date | string }>(
      `SELECT p.*, m.role, ${s.col} AS sort_value FROM projects p
       JOIN members m ON m.project_id = p.id AND m.user_id = $1 AND m.paused_at IS NULL
       WHERE ${where.join(' AND ')}
       ORDER BY ${s.col} ${s.dir}, p.id ${s.dir} LIMIT $${params.length}`, params);
    const page = rows.slice(0, q.limit);
    const last = page[page.length - 1];
    const lastValue = last && (last.sort_value instanceof Date ? last.sort_value.toISOString() : last.sort_value);
    return {
      items: page.map(r => { const { role, sort_value: _s, ...p } = r; const v = view(p, role, this.d.trashRetentionDays); return {
        id: v.id, name: v.name, region: v.region, status: v.status, state: v.state, myRole: v.myRole,
        previewUrl: v.previewUrl, createdAt: v.createdAt, updatedAt: v.updatedAt,
      }; }),
      nextCursor: rows.length > q.limit && last ? encodeCursor(lastValue, last.id) : null,
    };
  }

  async get(user: AuthUser, projectId: string): Promise<ProjectView> {
    const a = await access(this.d.pool, projectId, user.userId);
    return view(a.project, a.role, this.d.trashRetentionDays);
  }

  /** ADR-003: other services ask this for sensitive actions. */
  async membership(user: AuthUser, projectId: string) {
    const a = await access(this.d.pool, projectId, user.userId);
    return {
      projectId, userId: user.userId, role: a.role, state: a.state, status: a.project.status, region: a.project.region,
      ownerId: a.project.owner_id, limited: a.project.limited_at !== null,
    };
  }

  /** FR-PRJ-14, 13. */
  async update(user: AuthUser, projectId: string, patch: UpdateInput): Promise<ProjectView> {
    return inTransaction(this.d.pool, async tx => {
      const a = await access(tx, projectId, user.userId, { roles: ['owner'], writable: true, lock: true });
      if (a.project.status === 'approved') throw conflict('project is approved; reopen it before editing'); // FR-PRJ-13
      const p = a.project;
      const loc = patch.location === undefined ? { lat: p.location_lat, lng: p.location_lng } : { lat: patch.location?.lat ?? null, lng: patch.location?.lng ?? null };
      const { rows } = await tx.query<ProjectRow>(
        `UPDATE projects SET name = $2, description = $3, location_lat = $4, location_lng = $5, updated_at = now() WHERE id = $1 RETURNING *`,
        [projectId, patch.name?.trim() ?? p.name, patch.description === undefined ? p.description : patch.description, loc.lat, loc.lng]);
      await recordActivity(tx, projectId, user.userId, 'project.updated', { fields: Object.keys(patch) });
      return view(rows[0], 'owner', this.d.trashRetentionDays);
    });
  }

  /** FR-PRJ-16. */
  async archive(user: AuthUser, projectId: string) {
    await inTransaction(this.d.pool, async tx => {
      await access(tx, projectId, user.userId, { roles: ['owner'], writable: true, allowLimited: true, lock: true });
      await tx.query('UPDATE projects SET archived_at = now(), updated_at = now(), limited_at = NULL WHERE id = $1', [projectId]);
      await recordActivity(tx, projectId, user.userId, 'project.archived');
      await emit(tx, 'project.archived', { projectId }, user.userId);
      await reconcile(tx, this.d, user.userId); // one fewer active project may lift a read-only one (FR-BIL-18)
    });
  }

  /** FR-PRJ-18, 19: soft delete; purged after the retention period. */
  async trash(user: AuthUser, projectId: string, confirmName: string) {
    await inTransaction(this.d.pool, async tx => {
      const a = await access(tx, projectId, user.userId, { roles: ['owner'], lock: true });
      if (a.state === 'trashed') return;
      if (confirmName.trim() !== a.project.name) throw validationFailed([{ path: '/confirmName', message: 'type the project name exactly to confirm' }]);
      const { rows } = await tx.query<{ deleted_at: Date }>('UPDATE projects SET deleted_at = now(), updated_at = now() WHERE id = $1 RETURNING deleted_at', [projectId]);
      const purgeAt = new Date(rows[0].deleted_at.getTime() + this.d.trashRetentionDays * 86_400_000).toISOString();
      await tx.query('DELETE FROM ownership_offers WHERE project_id = $1', [projectId]);
      await tx.query('UPDATE invitations SET cancelled_at = now() WHERE project_id = $1 AND accepted_at IS NULL AND declined_at IS NULL AND cancelled_at IS NULL', [projectId]);
      await tx.query('UPDATE projects SET limited_at = NULL WHERE id = $1', [projectId]);
      await recordActivity(tx, projectId, user.userId, 'project.deleted', { purgeAt });
      await emit(tx, 'project.deleted', { projectId, purgeAt }, user.userId);
      await reconcile(tx, this.d, user.userId);
    });
  }

  /** FR-PRJ-17, 18. Coming back counts against the plan limit (FR-PRJ-24 rationale). */
  async restore(user: AuthUser, projectId: string) {
    await inTransaction(this.d.pool, async tx => {
      await lockOwner(tx, user.userId);
      const a = await access(tx, projectId, user.userId, { roles: ['owner'], lock: true });
      if (a.state === 'active') throw conflict('project is not archived or in trash');
      await this.assertProjectQuota(tx, user.userId);
      const from = a.state === 'trashed' ? 'trash' : 'archive';
      await tx.query('UPDATE projects SET archived_at = NULL, deleted_at = NULL, updated_at = now() WHERE id = $1', [projectId]);
      await recordActivity(tx, projectId, user.userId, 'project.restored', { from });
      await emit(tx, 'project.restored', { projectId, from }, user.userId);
    });
  }

  /** FR-PRJ-13: only the Owner reopens an Approved project. */
  async reopen(user: AuthUser, projectId: string) {
    await inTransaction(this.d.pool, async tx => {
      const a = await access(tx, projectId, user.userId, { roles: ['owner'], writable: true, lock: true });
      if (a.project.status !== 'approved') throw conflict('only an approved project can be reopened');
      await tx.query(`UPDATE projects SET status = 'design_selected', updated_at = now() WHERE id = $1`, [projectId]);
      await recordActivity(tx, projectId, user.userId, 'project.reopened');
    });
  }

  /** FR-PRJ-12: called by event consumers as other services complete actions. */
  async setStatus(tx: Queryable, projectId: string, status: Status, actorId: string | null, reason: string) {
    const r = await tx.query('UPDATE projects SET status = $2, updated_at = now() WHERE id = $1 AND status <> $2 RETURNING id', [projectId, status]);
    if (r.rowCount) await recordActivity(tx, projectId, actorId, 'status.changed', { status, reason });
  }

  /**
   * FR-PRJ-12, FR-COL-30 (ADR-027): status from collab-svc's review events. Events about any review but the latest
   * one are ignored, so a late event cannot undo a newer submission. An Approved project changes only by reopening.
   */
  async applyReviewEvent(tx: Queryable, type: string, actorId: string | null, data: { projectId?: string; reviewId?: string }) {
    const { projectId, reviewId } = data;
    if (!projectId || !reviewId) return;
    const { rows: [p] } = await tx.query<{ status: Status; review_id: string | null }>('SELECT status, review_id FROM projects WHERE id = $1 FOR UPDATE', [projectId]);
    if (!p || p.status === 'approved') return;
    if (type === 'review.requested') {
      await tx.query('UPDATE projects SET review_id = $2 WHERE id = $1', [projectId, reviewId]);
      await this.setStatus(tx, projectId, 'in_review', actorId, 'submitted for review');
    } else if (p.review_id === reviewId && type === 'review.closed') {
      await tx.query('UPDATE projects SET review_id = NULL WHERE id = $1', [projectId]);
      await this.setStatus(tx, projectId, 'design_selected', actorId, 'review closed');
    } else if (p.review_id === reviewId && type === 'design.version_approved') {
      await tx.query('UPDATE projects SET review_id = NULL WHERE id = $1', [projectId]);
      await this.setStatus(tx, projectId, 'approved', actorId, 'every reviewer and the Owner approved');
    }
  }

  async activity(user: AuthUser, projectId: string, cursor: string | undefined, limit: number) {
    await access(this.d.pool, projectId, user.userId);
    const before = cursor ? Number(Buffer.from(cursor, 'base64url').toString()) : null;
    if (cursor && !Number.isSafeInteger(before)) throw badRequest('invalid cursor');
    const { rows } = await this.d.pool.query<{ id: string; actor_id: string | null; display_name: string | null; action: string; details: object; at: Date }>(
      `SELECT a.id, a.actor_id, d.display_name, a.action, a.details, a.at FROM activity a
       LEFT JOIN user_directory d ON d.user_id = a.actor_id
       WHERE a.project_id = $1 AND ($2::bigint IS NULL OR a.id < $2) ORDER BY a.id DESC LIMIT $3`,
      [projectId, before, limit + 1]);
    const page = rows.slice(0, limit);
    return {
      items: page.map(r => ({ actorId: r.actor_id, actorName: r.display_name, action: r.action, details: r.details, at: r.at.toISOString() })),
      nextCursor: rows.length > limit ? Buffer.from(String(page[page.length - 1].id)).toString('base64url') : null,
    };
  }

  /** FR-PRJ-18: permanently delete projects whose trash period is over. Returns ids purged. */
  async purgeExpired(): Promise<string[]> {
    const { rows } = await this.d.pool.query<{ id: string }>(
      `DELETE FROM projects WHERE deleted_at < now() - ($1 || ' days')::interval RETURNING id`, [String(this.d.trashRetentionDays)]);
    return rows.map(r => r.id);
  }

  private async assertProjectQuota(tx: Queryable, ownerId: string) {
    const limits = await limitsFor(tx, ownerId, this.d.defaultLimits);
    const { rows } = await tx.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM projects WHERE owner_id = $1 AND archived_at IS NULL AND deleted_at IS NULL', [ownerId]);
    if (rows[0].n >= limits.maxActiveProjects) // FR-PRJ-25: the client shows the upgrade offer on this code
      throw new ProblemError(409, 'plan-limit', 'Plan limit reached', `your plan allows ${limits.maxActiveProjects} active projects; archive one or upgrade`);
  }
}
