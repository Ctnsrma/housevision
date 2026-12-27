import { randomUUID } from 'node:crypto';
import { validateCommand } from '@housevision/contracts';
import {
  apply, area, designChecks, evaluate, metrics, priorityWeights, rebase, rewind, CommandError, type Command, type EvaluationContext, type Layout, type Priority,
} from '@housevision/design-engine';
import {
  inTransaction, authorize, notFound, validationFailed, ProblemError, type AuthUser, type Queryable,
} from '@housevision/shared';
import { emit, lockProject, encodeCursor, decodeCursor, idempotent, remember, type Deps } from './core.js';
import { CAN_SAVE_VERSION, CAN_SELECT, authorizeChange, authorizeCommand } from './permissions.js';
import type { GenerationInput } from './requests.js';

interface DesignRow {
  id: string; project_id: string; design_request_id: string | null; req_version_id: string; rank: number | null;
  focus: string | null; best_match: boolean; scores: Record<string, number> | null; total_area: string; valid: boolean;
  head_revision: number; created_at: Date; outdated: boolean; selected: boolean;
}

const summary = (r: DesignRow) => ({
  id: r.id, projectId: r.project_id, designRequestId: r.design_request_id, reqVersionId: r.req_version_id,
  rank: r.rank, focus: r.focus, bestMatch: r.best_match, scores: r.scores, totalArea: Number(r.total_area),
  valid: r.valid, outdated: r.outdated, selected: r.selected, createdAt: r.created_at.toISOString(),
});
export type DesignSummary = ReturnType<typeof summary>;

const SELECT_DESIGNS = `
  SELECT d.*, (lr.req_version_id IS NOT NULL AND lr.req_version_id <> d.req_version_id) AS outdated,
         (sd.design_id IS NOT DISTINCT FROM d.id) AS selected
  FROM designs d
  LEFT JOIN latest_requirements lr ON lr.project_id = d.project_id
  LEFT JOIN selected_designs sd ON sd.project_id = d.project_id`;

export async function listDesigns(db: Queryable, by: { requestId?: string; projectId?: string; designId?: string }): Promise<DesignSummary[]> {
  const [where, arg] = by.requestId ? ['d.design_request_id = $1', by.requestId] : by.designId ? ['d.id = $1', by.designId] : ['d.project_id = $1', by.projectId];
  const { rows } = await db.query<DesignRow>(`${SELECT_DESIGNS} WHERE ${where} ORDER BY d.created_at DESC, d.rank ASC NULLS LAST, d.id`, [arg]);
  return rows.map(summary);
}

interface VersionRow {
  id: string; design_id: string; number: number; label: string | null; source: 'generated' | 'saved'; revision: number;
  valid: boolean; hard_violations: number; created_by: string | null; created_at: Date; approved_at: Date | null;
}
const versionSummary = (v: VersionRow) => ({
  id: v.id, designId: v.design_id, number: v.number, label: v.label, valid: v.valid, hardViolations: v.hard_violations,
  source: v.source, revision: v.revision, createdBy: v.created_by, createdAt: v.created_at.toISOString(),
  approvedAt: v.approved_at?.toISOString() ?? null,
});

/** The label of the version design-svc saves on the first edit to a design under review (FR-COL-31). */
export const EDITED_IN_REVIEW = 'Edited during review';

/** The PG row and design.version_saved for a snapshot already in MongoDB. */
async function insertVersion(tx: Queryable, v: { id: string; projectId: string; designId: string; label: string | null; revision: number; validation: { valid: boolean; violations: { severity: string }[] }; userId: string }) {
  await tx.query('SELECT id FROM designs WHERE id = $1 FOR UPDATE', [v.designId]);
  const hard = v.validation.violations.filter(x => x.severity === 'hard').length;
  const { rows } = await tx.query<VersionRow>(
    `INSERT INTO design_versions (id, design_id, number, label, source, revision, valid, hard_violations, created_by)
     SELECT $1, $2, coalesce(max(number), 0) + 1, $3, 'saved', $4, $5, $6, $7 FROM design_versions WHERE design_id = $2
     RETURNING *`, [v.id, v.designId, v.label, v.revision, v.validation.valid, hard, v.userId]);
  await emit(tx, 'design.version_saved', { projectId: v.projectId, designId: v.designId, versionId: v.id }, v.userId);
  return versionSummary(rows[0]);
}
export type VersionSummary = ReturnType<typeof versionSummary>;

const totalArea = (l: Layout) => Math.round(l.floors.reduce((s, f) => s + f.rooms.reduce((a, r) => a + area(r), 0), 0) * 100) / 100;

export class DesignService {
  constructor(private readonly d: Deps) {}

  private async design(designId: string) {
    const [s] = await listDesigns(this.d.pool, { designId });
    if (!s) throw notFound('design not found');
    return s;
  }

  /** What this design is judged by: the rules, options and weights of the run that produced it (ADR-013, ADR-021). */
  private async context(s: DesignSummary): Promise<EvaluationContext> {
    if (!s.designRequestId) throw new ProblemError(500, 'internal', 'Internal error', 'design has no generation context');
    const { rows } = await this.d.pool.query<{ input: GenerationInput; weights: Partial<Record<Priority, number>> | null }>('SELECT input, weights FROM design_requests WHERE id = $1', [s.designRequestId]);
    const { input, weights } = rows[0];
    return {
      ...designChecks(input), parkingArea: input.requirement.rooms.parkingSlots * input.rules.parkingSlotArea,
      weights: weights ?? priorityWeights(input.preferences.priorities, input.preferences.vastu),
    };
  }

  private async head(designId: string) {
    const h = await this.d.store.getHead(designId);
    if (!h) throw new ProblemError(500, 'internal', 'Internal error', 'design layout is missing');
    return h;
  }

  async listForProject(projectId: string, token: string) {
    await this.d.membership.read(projectId, token);
    const items = await listDesigns(this.d.pool, { projectId });
    return { items, selectedDesignId: items.find(i => i.selected)?.id ?? null };
  }

  async get(designId: string, token: string) {
    const s = await this.design(designId);
    await this.d.membership.read(s.projectId, token);
    const h = await this.head(designId);
    return {
      ...s,
      head: { revision: h.revision, layout: h.layout, validation: h.validation, updatedAt: h.updatedAt.toISOString() },
      metrics: metrics(h.layout), // indicative
      context: await this.context(s), // the editor evaluates with the same engine and inputs
    };
  }

  /**
   * The one edit path (FR-EDT-13..18): shape check, layer permission, engine apply, engine validate, then a
   * compare-and-set on the revision. The inverse goes back to the client, which undoes by sending it (FR-EDT-19).
   */
  async command(user: AuthUser, token: string, designId: string, baseRevision: number, raw: unknown, clientId?: string) {
    const s = await this.design(designId);
    const m = authorize(await this.d.membership.get(s.projectId, token), { writable: true });
    const shape = validateCommand(raw);
    if (!shape.ok) throw validationFailed(shape.errors.map(e => ({ path: '/command', message: e })), 'the command does not match command.v1');
    const cmd = raw as Command;
    authorizeCommand(m.role, cmd);

    // Compare-and-set; when someone saves in between, the command is rebased again on what they saved (ADR-028).
    for (let attempt = 0; attempt < 3; attempt++) {
      const { head: h, next } = await this.onHead(designId, baseRevision, cmd);
      authorizeChange(m.role, h.layout, next.layout);
      const { validation, scores } = evaluate(next.layout, await this.context(s));
      if (!await this.d.store.updateHead(designId, h.revision, next.layout, validation, { command: cmd, inverse: next.inverse, actorId: user.userId })) continue;
      const revision = h.revision + 1, total = totalArea(next.layout);
      // Index only; a late writer never overwrites a newer revision's flag.
      await this.d.pool.query(
        'UPDATE designs SET valid = $2, total_area = $3, head_revision = $4, scores = $5 WHERE id = $1 AND head_revision < $4',
        [designId, validation.valid, total, revision, JSON.stringify(scores)]);
      this.publishLive({ type: 'change', projectId: s.projectId, designId, revision, command: cmd, actorId: user.userId, ...(clientId ? { clientId } : {}), at: new Date().toISOString() });
      const versionSaved = await this.versionOnReviewEdit(user.userId, s.projectId, designId, next.layout, validation, revision);
      return {
        revision, inverse: next.inverse, validation, scores, totalArea: total,
        ...(h.revision !== baseRevision ? { rebased: true } : {}), ...(versionSaved ? { versionSaved } : {}),
      };
    }
    throw new ProblemError(409, 'conflict', 'Conflict', 'the layout is changing too quickly; reload and try again');
  }

  /**
   * The current head and the command applied to it. A command made on an older revision is rebased when it touches
   * other elements than what was saved since (FR-COL-17); otherwise 409, and the client reloads.
   */
  private async onHead(designId: string, baseRevision: number, cmd: Command) {
    const refused = (e: unknown): never => {
      if (e instanceof CommandError) throw new ProblemError(422, 'command-rejected', 'Command rejected', e.message, [{ path: '/command', message: `${e.code}: ${e.message}` }]);
      throw e;
    };
    const h = await this.head(designId);
    if (h.revision === baseRevision) {
      try { return { head: h, next: apply(h.layout, cmd) }; } catch (e) { return refused(e); }
    }
    const conflict = (why: string) => new ProblemError(409, 'conflict', 'Conflict', `${why}; current revision is ${h.revision}`);
    if (baseRevision > h.revision) throw conflict(`revision ${baseRevision} does not exist`);
    const full = await this.d.store.getHeadWithLog(designId);
    if (!full) throw new ProblemError(500, 'internal', 'Internal error', 'design layout is missing');
    const missed = full.log.filter(e => e.revision > baseRevision);
    if (missed.length !== full.revision - baseRevision) throw conflict('the layout changed too much since your revision');
    const base = rewind(full.layout, missed.map(e => e.inverse));
    try { apply(base, cmd); } catch (e) { refused(e); }
    const r = rebase(base, full.layout, cmd);
    if (!r.ok) throw conflict(r.reason === 'overlap' ? `someone else changed the same ${r.elements.map(k => k.split(':')[0]).join(', ')} since revision ${baseRevision}` : `your change no longer applies: ${r.error.message}`);
    return { head: full as typeof h, next: r.result };
  }

  /** Live update for realtime-gateway: fire and forget, never fails or delays the edit (ADR-028). */
  private publishLive(change: Parameters<NonNullable<Deps['live']>['publish']>[0]) {
    this.d.live?.publish(change).catch(err => this.d.logger.warn({ err, designId: change.designId }, 'could not publish the live change'));
  }

  /**
   * FR-COL-31: the first edit to a design under review saves a new version, which tells collab-svc to reset the review
   * (design.version_saved). Claiming the watch row first makes it happen once. If saving fails, collab-svc still
   * refuses approval, because it checks the design's revision when a decision is written.
   */
  private async versionOnReviewEdit(userId: string, projectId: string, designId: string, layout: Layout, validation: ReturnType<typeof evaluate>['validation'], revision: number) {
    const claimed = await this.d.pool.query('DELETE FROM review_watch WHERE design_id = $1 RETURNING review_id', [designId]);
    if (!claimed.rowCount) return undefined;
    try {
      const id = randomUUID();
      await this.d.store.putVersion({ _id: id, designId, projectId, layout, validation, createdAt: new Date() });
      const v = await inTransaction(this.d.pool, tx => insertVersion(tx, { id, projectId, designId, label: EDITED_IN_REVIEW, revision, validation, userId }));
      return { id: v.id, number: v.number };
    } catch (err) {
      this.d.logger.error({ err, designId }, 'could not save the version for an edit during review');
      return undefined;
    }
  }

  /** Snapshot the working layout as an immutable version: MongoDB first, then the PG row and event (ADR-004). */
  async saveVersion(user: AuthUser, token: string, designId: string, label: string | undefined, idempotencyKey: string): Promise<VersionSummary> {
    const s = await this.design(designId);
    authorize(await this.d.membership.get(s.projectId, token), { roles: CAN_SAVE_VERSION, writable: true });
    const prior = await idempotent<VersionSummary>(this.d.pool, user.userId, idempotencyKey);
    if (prior) return prior;
    const h = await this.head(designId);
    const id = randomUUID();
    await this.d.store.putVersion({ _id: id, designId, projectId: s.projectId, layout: h.layout, validation: h.validation, createdAt: new Date() });
    return inTransaction(this.d.pool, async tx => {
      const again = await idempotent<VersionSummary>(tx, user.userId, idempotencyKey);
      if (again) return again; // the snapshot just written is an orphan, cleaned up by the periodic job (HLD 3)
      const out = await insertVersion(tx, { id, projectId: s.projectId, designId, label: label ?? null, revision: h.revision, validation: h.validation, userId: user.userId });
      await remember(tx, user.userId, idempotencyKey, out);
      return out;
    });
  }

  async listVersions(designId: string, token: string, cursor: string | undefined, limit: number) {
    const s = await this.design(designId);
    await this.d.membership.read(s.projectId, token);
    const c = cursor ? decodeCursor(cursor) : undefined;
    const { rows } = await this.d.pool.query<VersionRow>(
      `SELECT * FROM design_versions WHERE design_id = $1 ${c ? 'AND (created_at, id) < ($3, $4)' : ''}
       ORDER BY created_at DESC, id DESC LIMIT $2`, c ? [designId, limit + 1, c.at, c.id] : [designId, limit + 1]);
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    return { items: page.map(versionSummary), nextCursor: rows.length > limit ? encodeCursor(last.created_at, last.id) : null };
  }

  /** Versions never change; `valid` is what approval checks (collab-svc, HLD 7). */
  async getVersion(designId: string, versionId: string, token: string) {
    const s = await this.design(designId);
    await this.d.membership.read(s.projectId, token);
    const { rows } = await this.d.pool.query<VersionRow>('SELECT * FROM design_versions WHERE id = $1 AND design_id = $2', [versionId, designId]);
    if (!rows[0]) throw notFound('version not found');
    const doc = await this.d.store.getVersion(versionId);
    if (!doc) throw new ProblemError(500, 'internal', 'Internal error', 'version layout is missing');
    return { ...versionSummary(rows[0]), layout: doc.layout, validation: doc.validation };
  }

  /** FR-GEN-27: the Owner's choice. */
  async select(user: AuthUser, token: string, projectId: string, designId: string) {
    authorize(await this.d.membership.get(projectId, token), { roles: CAN_SELECT, writable: true });
    return inTransaction(this.d.pool, async tx => {
      await lockProject(tx, projectId);
      const { rows: [d] } = await tx.query<{ project_id: string }>('SELECT project_id FROM designs WHERE id = $1', [designId]);
      if (!d || d.project_id !== projectId) throw notFound('design not found in this project');
      const { rows } = await tx.query<{ design_id: string; selected_by: string; selected_at: Date }>(
        `INSERT INTO selected_designs (project_id, design_id, selected_by) VALUES ($1, $2, $3)
         ON CONFLICT (project_id) DO UPDATE SET design_id = EXCLUDED.design_id, selected_by = EXCLUDED.selected_by, selected_at = now()
         RETURNING *`, [projectId, designId, user.userId]);
      return { designId: rows[0].design_id, selectedBy: rows[0].selected_by, selectedAt: rows[0].selected_at.toISOString() };
    });
  }
}

/** collab-svc's review events (ADR-027): which design is under review, and which version was approved. Idempotent. */
export async function onReviewEvent(tx: Queryable, type: string, data: { projectId?: string; designId?: string; reviewId?: string; versionId: string }) {
  if (type === 'review.requested') {
    if (!data.projectId || !data.designId || !data.reviewId) return;
    // One open review per project; a newer submission replaces the watch.
    await tx.query(
      `INSERT INTO review_watch (project_id, design_id, review_id, version_id) VALUES ($1, $2, $3, $4)
       ON CONFLICT (project_id) DO UPDATE SET design_id = EXCLUDED.design_id, review_id = EXCLUDED.review_id, version_id = EXCLUDED.version_id`,
      [data.projectId, data.designId, data.reviewId, data.versionId]);
  } else if (type === 'review.closed') {
    await tx.query('DELETE FROM review_watch WHERE review_id = $1', [data.reviewId]);
  } else if (type === 'design.version_approved') {
    await tx.query('DELETE FROM review_watch WHERE version_id = $1', [data.versionId]);
    await tx.query('UPDATE design_versions SET approved_at = coalesce(approved_at, now()), approved_review_id = coalesce(approved_review_id, $2) WHERE id = $1', [data.versionId, data.reviewId ?? null]);
  }
}
