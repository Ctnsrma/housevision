import { randomUUID } from 'node:crypto';
import {
  authorize, conflict, forbidden, inTransaction, notFound, validationFailed, type AuthUser, type Queryable,
} from '@housevision/shared';
import { emit, idempotent, lockProject, remember, type Deps } from './core.js';

type Status = 'open' | 'approved' | 'changes_requested' | 'superseded' | 'cancelled';
type Decision = 'approve' | 'request_changes';
interface ReviewRow {
  id: string; project_id: string; design_id: string; version_id: string; status: Status; submitted_by: string; submitted_at: Date;
  closed_at: Date | null; closed_reason: string | null;
  reviewers: { user_id: string; removed: boolean }[];
  decisions: { id: string; reviewer_id: string; version_id: string; decision: Decision; comment: string | null; created_at: string }[];
}

/** The latest decision of each reviewer still in the project. */
function current(r: ReviewRow) {
  const last = new Map<string, Decision>();
  for (const d of r.decisions) last.set(d.reviewer_id, d.decision); // decisions are ordered by time
  return r.reviewers.filter(x => !x.removed).map(x => ({ userId: x.user_id, decision: last.get(x.user_id) ?? ('pending' as const) }));
}

const view = (r: ReviewRow) => ({
  id: r.id, projectId: r.project_id, designId: r.design_id, versionId: r.version_id, status: r.status,
  reviewers: current(r),
  decisions: r.decisions.map(d => ({ id: d.id, reviewerId: d.reviewer_id, versionId: d.version_id, decision: d.decision, comment: d.comment, createdAt: new Date(d.created_at).toISOString() })),
  submittedBy: r.submitted_by, submittedAt: r.submitted_at.toISOString(), closedAt: r.closed_at?.toISOString() ?? null, closedReason: r.closed_reason,
});
export type ReviewView = ReturnType<typeof view>;

const SELECT = `
  SELECT r.*,
    coalesce((SELECT json_agg(json_build_object('user_id', x.user_id, 'removed', x.removed) ORDER BY x.user_id = r.submitted_by DESC, x.user_id)
              FROM review_reviewers x WHERE x.review_id = r.id), '[]') AS reviewers,
    coalesce((SELECT json_agg(json_build_object('id', d.id, 'reviewer_id', d.reviewer_id, 'version_id', d.version_id, 'decision', d.decision, 'comment', d.comment, 'created_at', d.created_at) ORDER BY d.created_at, d.id)
              FROM review_decisions d WHERE d.review_id = r.id), '[]') AS decisions
  FROM reviews r`;

export const EDITED = 'the design was edited after this version was submitted';

export class ReviewService {
  constructor(private readonly d: Deps) {}

  private async row(db: Queryable, id: string, lock = false) {
    if (lock) await db.query('SELECT id FROM reviews WHERE id = $1 FOR UPDATE', [id]);
    const { rows } = await db.query<ReviewRow>(`${SELECT} WHERE r.id = $1`, [id]);
    if (!rows[0]) throw notFound('review not found');
    return rows[0];
  }

  async list(projectId: string, token: string, designId?: string) {
    await this.d.membership.read(projectId, token);
    const { rows } = await this.d.pool.query<ReviewRow>(
      `${SELECT} WHERE r.project_id = $1 ${designId ? 'AND r.design_id = $2' : ''} ORDER BY r.submitted_at DESC, r.id DESC LIMIT 100`,
      designId ? [projectId, designId] : [projectId]);
    return { items: rows.map(view) };
  }

  async get(id: string, token: string) {
    const r = await this.row(this.d.pool, id);
    await this.d.membership.read(r.project_id, token);
    return view(r);
  }

  /**
   * FR-COL-28 (Owner). The version must pass every hard rule and be the design's current state: approval refers to
   * exactly what the reviewers see, and an approved version must be valid (CLAUDE.md). The Owner is always a reviewer.
   */
  async submit(user: AuthUser, token: string, projectId: string, b: { designId: string; versionId: string; reviewers: string[] }, key: string): Promise<ReviewView> {
    authorize(await this.d.membership.get(projectId, token), { roles: ['owner'], writable: true });
    const prior = await idempotent<ReviewView>(this.d.pool, user.userId, key);
    if (prior) return prior;
    const [design, version, members] = await Promise.all([
      this.d.upstream.design(b.designId, token), this.d.upstream.version(b.designId, b.versionId, token), this.d.upstream.members(projectId, token),
    ]);
    if (design.projectId !== projectId) throw notFound('design not found in this project');
    if (!version.valid) throw conflict(`version ${version.number} breaks ${version.hardViolations} hard rule(s); fix them before submitting it for review`);
    if (version.revision !== design.head.revision) throw conflict('the design has changed since this version; save a new version and submit that');
    const byId = new Map(members.map(m => [m.userId, m.role]));
    const bad = b.reviewers.filter(id => !byId.has(id) || id === user.userId);
    if (bad.length) throw validationFailed(bad.map(id => ({ path: '/reviewers', message: id === user.userId ? 'the Owner always reviews; do not list yourself' : `${id} is not a member of this project` })), 'reviewers must be other members of the project');
    const reviewers = [user.userId, ...new Set(b.reviewers)];

    return inTransaction(this.d.pool, async tx => {
      const again = await idempotent<ReviewView>(tx, user.userId, key);
      if (again) return again;
      await lockProject(tx, projectId);
      // A new submission replaces the open review. project-svc stays "in review", so only review.requested is sent.
      await tx.query(`UPDATE reviews SET status = 'superseded', closed_at = now(), closed_reason = 'another version was submitted for review' WHERE project_id = $1 AND status = 'open'`, [projectId]);
      const id = randomUUID();
      await tx.query('INSERT INTO reviews (id, project_id, design_id, version_id, submitted_by) VALUES ($1, $2, $3, $4, $5)', [id, projectId, b.designId, b.versionId, user.userId]);
      await tx.query('INSERT INTO review_reviewers (review_id, user_id) SELECT $1, unnest($2::uuid[])', [id, reviewers]);
      await emit(tx, 'review.requested', { projectId, designId: b.designId, reviewId: id, versionId: b.versionId, reviewers }, user.userId);
      const out = view(await this.row(tx, id));
      await remember(tx, user.userId, key, out);
      return out;
    });
  }

  /**
   * FR-COL-29, 30, 32. Approval is checked against design-svc when it is written (HLD 6): the version must still pass
   * every hard rule, and the design must not have changed since. An edit found here supersedes the review (FR-COL-31).
   */
  async decide(user: AuthUser, token: string, reviewId: string, b: { decision: Decision; comment?: string }): Promise<ReviewView> {
    const r = await this.row(this.d.pool, reviewId);
    authorize(await this.d.membership.get(r.project_id, token), { writable: true });
    if (r.status !== 'open') throw conflict(`this review is ${r.status.replace('_', ' ')}`);
    if (!r.reviewers.some(x => x.user_id === user.userId && !x.removed)) throw forbidden('only the reviewers chosen for this version, and the Owner, can decide');
    const comment = b.comment?.trim() || null;
    if (b.decision === 'request_changes' && !comment) throw validationFailed([{ path: '/comment', message: 'say what should change' }], 'a request for changes needs a comment');
    if (b.decision === 'approve') {
      const [version, design] = await Promise.all([this.d.upstream.version(r.design_id, r.version_id, token), this.d.upstream.design(r.design_id, token)]);
      if (!version.valid) throw conflict(`version ${version.number} breaks ${version.hardViolations} hard rule(s), so it cannot be approved`);
      if (design.head.revision !== version.revision) {
        await inTransaction(this.d.pool, tx => this.close(tx, reviewId, 'superseded', EDITED));
        throw conflict(`${EDITED}; the Owner can submit the new version`);
      }
    }
    return inTransaction(this.d.pool, async tx => {
      const locked = await this.row(tx, reviewId, true);
      if (locked.status !== 'open') throw conflict(`this review is ${locked.status.replace('_', ' ')}`);
      await tx.query('INSERT INTO review_decisions (id, review_id, version_id, reviewer_id, decision, comment) VALUES ($1, $2, $3, $4, $5, $6)',
        [randomUUID(), reviewId, locked.version_id, user.userId, b.decision, comment]);
      if (b.decision === 'request_changes') await this.close(tx, reviewId, 'changes_requested', 'a reviewer asked for changes', user.userId);
      else await this.completeIfApproved(tx, reviewId, user.userId);
      return view(await this.row(tx, reviewId));
    });
  }

  /** Owner withdraws an open review. */
  async cancel(user: AuthUser, token: string, reviewId: string): Promise<ReviewView> {
    const r = await this.row(this.d.pool, reviewId);
    authorize(await this.d.membership.get(r.project_id, token), { roles: ['owner'] });
    return inTransaction(this.d.pool, async tx => {
      const locked = await this.row(tx, reviewId, true);
      if (locked.status !== 'open') throw conflict(`this review is ${locked.status.replace('_', ' ')}`);
      await this.close(tx, reviewId, 'cancelled', 'withdrawn by the Owner', user.userId);
      return view(await this.row(tx, reviewId));
    });
  }

  /** Closes an open review without approval and tells design-svc and project-svc. No-op if it is no longer open. */
  async close(tx: Queryable, reviewId: string, outcome: 'changes_requested' | 'superseded' | 'cancelled', reason: string, actorId?: string) {
    const { rows } = await tx.query<{ project_id: string; design_id: string; version_id: string }>(
      `UPDATE reviews SET status = $2, closed_at = now(), closed_reason = $3 WHERE id = $1 AND status = 'open' RETURNING project_id, design_id, version_id`,
      [reviewId, outcome, reason]);
    if (!rows[0]) return false;
    await emit(tx, 'review.closed', { projectId: rows[0].project_id, reviewId, designId: rows[0].design_id, versionId: rows[0].version_id, outcome }, actorId);
    return true;
  }

  /** FR-COL-30: approved when everyone still in the project has approved this version. Emits design.version_approved once. */
  async completeIfApproved(tx: Queryable, reviewId: string, lastApprover: string) {
    const r = await this.row(tx, reviewId);
    const people = current(r);
    if (r.status !== 'open' || !people.length || people.some(p => p.decision !== 'approve')) return false;
    await tx.query(`UPDATE reviews SET status = 'approved', closed_at = now(), closed_reason = NULL WHERE id = $1`, [reviewId]);
    await emit(tx, 'design.version_approved', {
      projectId: r.project_id, designId: r.design_id, versionId: r.version_id, reviewerId: lastApprover, reviewId, approvers: people.map(p => p.userId),
    }, lastApprover);
    return true;
  }

  // ---------------------------------------------------------------- events (idempotent consumers)

  /** FR-COL-31: a new version of a design under review means it was edited (design-svc saves one on the first edit). */
  async onVersionSaved(tx: Queryable, data: { designId: string; versionId: string }) {
    const { rows } = await tx.query<{ id: string }>(`SELECT id FROM reviews WHERE design_id = $1 AND status = 'open' AND version_id <> $2`, [data.designId, data.versionId]);
    for (const r of rows) await this.close(tx, r.id, 'superseded', EDITED);
  }

  /** A reviewer who leaves no longer blocks approval; if they were the last one pending, the version is approved. */
  async onMemberRemoved(tx: Queryable, data: { projectId: string; userId: string }) {
    const { rows } = await tx.query<{ review_id: string }>(
      `UPDATE review_reviewers x SET removed = true FROM reviews r
       WHERE x.review_id = r.id AND r.project_id = $1 AND r.status = 'open' AND x.user_id = $2 AND r.submitted_by <> $2 RETURNING x.review_id`,
      [data.projectId, data.userId]);
    for (const { review_id } of rows) {
      const { rows: last } = await tx.query<{ reviewer_id: string }>(
        `SELECT d.reviewer_id FROM review_decisions d JOIN review_reviewers x ON x.review_id = d.review_id AND x.user_id = d.reviewer_id AND NOT x.removed
         WHERE d.review_id = $1 AND d.decision = 'approve' ORDER BY d.created_at DESC LIMIT 1`, [review_id]);
      if (last[0]) await this.completeIfApproved(tx, review_id, last[0].reviewer_id);
    }
  }
}
