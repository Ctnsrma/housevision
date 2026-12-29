import { randomUUID } from 'node:crypto';
import { createEvent } from '@housevision/contracts';
import {
  authorize, conflict, enqueueEvent, getCorrelationId, inTransaction, notFound, ProblemError, tooManyRequests, validationFailed,
  type AuthUser, type Logger, type MembershipAccess, type Queryable, type Role, type TxPool,
} from '@housevision/shared';
import { chooseScale, render, type Format, type Snapshot } from './render/index.js';
import { ownerPlan } from './plans.js';
import type { BlobStore, LinkSigner } from './store.js';
import type { Upstream } from './upstream.js';

export interface Deps {
  pool: TxPool & Queryable;
  logger: Logger;
  membership: MembershipAccess;
  upstream: Upstream;
  store: BlobStore;
  links: LinkSigner;
  fallbackFormats: string[];
  retainDays: number;
  maxQueuedPerUser: number;
  now?: () => Date;
}

/** ROLES.md 4.3 (FR-EXP-25): PDF, DXF and glTF for every role but viewer; the full design data for the Owner only. */
const MAKERS: readonly Role[] = ['owner', 'architect', 'designer', 'technician'];
export const ROLES_FOR: Record<Format, readonly Role[]> = {
  pdf_plan: MAKERS, svg_plan: MAKERS, pdf_report: MAKERS, xlsx: MAKERS, dxf: MAKERS, gltf: MAKERS, json: ['owner'],
};
/** Plan entitlement names (billing-svc); the SVG plan is the same drawing as the PDF one. */
export const ENTITLEMENT: Record<Format, string> = {
  pdf_plan: 'pdf_plan', svg_plan: 'pdf_plan', pdf_report: 'pdf_report', xlsx: 'xlsx', dxf: 'dxf', gltf: 'gltf', json: 'json',
};
/** FR-EXP-24: PDF and image exports are watermarked on the Free plan. */
const WATERMARKED: ReadonlySet<Format> = new Set(['pdf_plan', 'svg_plan', 'pdf_report']);
const LABEL: Record<Format, string> = {
  pdf_plan: 'PDF plans', svg_plan: 'SVG plans', pdf_report: 'PDF reports', xlsx: 'spreadsheets', dxf: 'DXF drawings', gltf: '3D models (glTF)', json: 'design data (JSON)',
};

export interface RequestInput { designId: string; versionId: string; format: Format; scale?: number; paper?: 'A4' | 'A3' }

interface Row {
  id: string; project_id: string; design_id: string; version_id: string; version_no: number; user_id: string; format: Format;
  options: { scale?: number; paper?: string }; input: Snapshot | null; watermarked: boolean; status: 'queued' | 'ready' | 'failed' | 'deleted';
  error: string | null; file_key: string | null; file_name: string | null; content_type: string | null; size_bytes: number | null;
  created_at: Date; ready_at: Date | null; delete_at: Date | null;
}
const COLUMNS = 'id, project_id, design_id, version_id, version_no, user_id, format, options, watermarked, status, error, file_key, file_name, content_type, size_bytes, created_at, ready_at, delete_at';

export class ExportService {
  constructor(private readonly d: Deps) {}
  private now() { return this.d.now?.() ?? new Date(); }

  private view(r: Row) {
    const link = r.status === 'ready' ? this.d.links.sign(r.id, this.now()) : null;
    return {
      id: r.id, projectId: r.project_id, designId: r.design_id, versionId: r.version_id, versionNumber: r.version_no, format: r.format,
      options: r.options, status: r.status, error: r.error, fileName: r.file_name, sizeBytes: r.size_bytes, watermarked: r.watermarked,
      createdAt: r.created_at.toISOString(), readyAt: r.ready_at?.toISOString() ?? null, deleteAt: r.delete_at?.toISOString() ?? null,
      downloadUrl: link?.url ?? null, linkExpiresAt: link?.expiresAt ?? null,
    };
  }

  /**
   * FR-EXP-13..25. Checks role and plan, then gathers what the file is made from with the caller's token, so every
   * owning service applies its own rules; the file itself is made in the background (FR-EXP-20).
   */
  async request(user: AuthUser, token: string, input: RequestInput) {
    const design = await this.d.upstream.design(input.designId, token);
    const m = authorize(await this.d.membership.get(design.projectId, token), { roles: ROLES_FOR[input.format] });
    const plan = await ownerPlan(this.d.pool, m.ownerId, this.d.fallbackFormats);
    if (!plan.formats.includes(ENTITLEMENT[input.format]))
      throw new ProblemError(409, 'plan-limit', 'Plan limit reached', `the project Owner's plan does not include ${LABEL[input.format]}`);

    const version = await this.d.upstream.version(input.designId, input.versionId, token);
    const options: Snapshot['options'] = {};
    if (input.format === 'pdf_plan' || input.format === 'svg_plan') {
      const paper = input.paper ?? 'A3';
      const scale = chooseScale(version.layout, paper, input.scale);
      if (!scale) {
        throw validationFailed([{ path: input.scale ? '/scale' : '/paper', message: 'the plan does not fit' }],
          input.scale ? `the plan does not fit ${paper} at 1:${input.scale}; choose a smaller scale or a larger paper` : `the plan does not fit ${paper} at any standard scale`);
      }
      Object.assign(options, { scale, paper });
    }
    const wantsReport = input.format === 'pdf_report', wantsEstimate = wantsReport || input.format === 'xlsx';
    const [project, requirement, site, estimate] = await Promise.all([
      this.d.upstream.project(design.projectId, token),
      wantsReport && design.reqVersionId ? this.d.upstream.requirement(design.projectId, design.reqVersionId, token) : null,
      wantsReport ? this.d.upstream.site(design.projectId, token) : null,
      wantsEstimate ? this.d.upstream.estimate(design.projectId, design.id, version.id, token) : null,
    ]);
    if (input.format === 'xlsx' && !estimate) throw conflict('no estimate has been saved for this design version yet; save one, then export it');

    const snapshot: Snapshot = {
      project: { id: project.id, name: project.name, region: project.region },
      design: { id: design.id, reqVersionId: design.reqVersionId },
      version: {
        id: version.id, number: version.number, label: version.label, createdAt: version.createdAt, approvedAt: version.approvedAt,
        layout: version.layout, validation: version.validation,
      },
      ...(wantsReport ? { requirement, site } : {}),
      ...(wantsEstimate ? { estimate } : {}),
      exportedAt: this.now().toISOString(),
      watermark: plan.planId === 'free' && WATERMARKED.has(input.format),
      options,
    };

    const id = randomUUID();
    return inTransaction(this.d.pool, async tx => {
      // One user's queue stays short; a lock per user makes the count exact under concurrent requests.
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`exports:${user.userId}`]);
      const { rows: [q] } = await tx.query<{ n: string }>("SELECT count(*) AS n FROM exports WHERE user_id = $1 AND status = 'queued'", [user.userId]);
      if (Number(q.n) >= this.d.maxQueuedPerUser) throw tooManyRequests(`you have ${q.n} exports being made; wait for one to finish`);
      const { rows } = await tx.query<Row>(
        `INSERT INTO exports (id, project_id, design_id, version_id, version_no, user_id, format, options, input, watermarked, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING ${COLUMNS}`,
        [id, design.projectId, design.id, version.id, version.number, user.userId, input.format, JSON.stringify(options), JSON.stringify(snapshot), snapshot.watermark, this.now()]);
      await enqueueEvent(tx, createEvent({
        type: 'export.requested', producer: 'export-worker', correlationId: getCorrelationId() ?? randomUUID(), actor: { userId: user.userId },
        data: { exportId: id, projectId: design.projectId, versionId: version.id, format: input.format },
      }));
      return this.view(rows[0]);
    });
  }

  /** The requester's own export, while they can still see the project. A ready one comes with a fresh link (FR-EXP-21). */
  async get(user: AuthUser, token: string, id: string) {
    const { rows } = await this.d.pool.query<Row>(`SELECT ${COLUMNS} FROM exports WHERE id = $1 AND user_id = $2`, [id, user.userId]);
    if (!rows[0]) throw notFound('export not found');
    await this.d.membership.read(rows[0].project_id, token).catch(() => { throw notFound('export not found'); });
    return this.view(rows[0]);
  }

  async list(user: AuthUser, token: string, projectId: string) {
    await this.d.membership.read(projectId, token);
    const { rows } = await this.d.pool.query<Row>(
      `SELECT ${COLUMNS} FROM exports WHERE project_id = $1 AND user_id = $2 ORDER BY created_at DESC LIMIT 50`, [projectId, user.userId]);
    return { items: rows.map(r => this.view(r)) };
  }

  /** The signed link is the permission (it was issued to someone who could see the export). */
  async download(id: string, expires: number, sig: string) {
    const check = this.d.links.check(id, expires, sig, this.now());
    if (check === 'invalid') throw new ProblemError(403, 'forbidden', 'Not allowed', 'this download link is not valid');
    if (check === 'expired') throw new ProblemError(410, 'gone', 'Gone', 'this download link has expired; open the export in HouseVision for a new one');
    const { rows } = await this.d.pool.query<Row>(`SELECT ${COLUMNS} FROM exports WHERE id = $1`, [id]);
    const r = rows[0];
    if (!r) throw notFound('export not found');
    if (r.status !== 'ready' || !r.file_key) throw new ProblemError(410, 'gone', 'Gone', 'this file has been deleted; export the design again');
    const data = await this.d.store.get(r.file_key);
    if (!data) throw new ProblemError(410, 'gone', 'Gone', 'this file has been deleted; export the design again');
    return { data, fileName: r.file_name!, contentType: r.content_type! };
  }

  /**
   * export.requested: make the file, keep it, and tell the requester (export.ready -> notification-svc). Running twice
   * is harmless: only a queued export is made. A file that cannot be made is marked failed, not retried.
   */
  async make(exportId: string, tx: Queryable) {
    const { rows } = await tx.query<Row>(`SELECT ${COLUMNS}, input FROM exports WHERE id = $1 FOR UPDATE`, [exportId]);
    const r = rows[0];
    if (!r || r.status !== 'queued' || !r.input) return;
    let out;
    try {
      out = render(r.format, r.input);
    } catch (err) {
      this.d.logger.error({ err, exportId, format: r.format }, 'export could not be made');
      await tx.query("UPDATE exports SET status = 'failed', error = $2, input = NULL WHERE id = $1", [exportId, 'the file could not be made; try again, or tell support']);
      return;
    }
    const key = `${exportId}/${out.fileName}`;
    await this.d.store.put(key, out.data); // a storage failure throws, and the event is retried
    const now = this.now();
    const deleteAt = new Date(now.getTime() + this.d.retainDays * 86_400_000);
    await tx.query(
      `UPDATE exports SET status = 'ready', file_key = $2, file_name = $3, content_type = $4, size_bytes = $5, ready_at = $6, delete_at = $7, input = NULL
       WHERE id = $1`, [exportId, key, out.fileName, out.contentType, out.data.length, now, deleteAt]);
    const link = this.d.links.sign(exportId, now);
    await enqueueEvent(tx, createEvent({
      type: 'export.ready', producer: 'export-worker', correlationId: getCorrelationId() ?? randomUUID(),
      data: { exportId, projectId: r.project_id, userId: r.user_id, format: r.format, fileName: out.fileName, url: link.url, expiresAt: link.expiresAt },
    }));
  }

  private async deleteWhere(where: string, params: unknown[]): Promise<number> {
    const { rows } = await this.d.pool.query<{ id: string; file_key: string | null }>(
      `UPDATE exports e SET status = 'deleted', file_key = NULL, input = NULL
       FROM (SELECT id, file_key FROM exports WHERE ${where} AND status <> 'deleted' FOR UPDATE) old
       WHERE e.id = old.id RETURNING e.id, old.file_key`, params);
    for (const r of rows) {
      if (r.file_key) await this.d.store.delete(r.file_key).catch(err => this.d.logger.warn({ err, id: r.id }, 'export file not deleted'));
    }
    return rows.length;
  }

  /** FR-EXP-22: files go 7 days after they are made. */
  async sweep(): Promise<number> {
    const n = await this.deleteWhere("status = 'ready' AND delete_at <= $1", [this.now()]);
    if (n) this.d.logger.info({ deleted: n }, 'old export files deleted');
    return n;
  }

  /** A project moved to the trash takes its exports with it; restoring it does not bring them back. */
  onProjectDeleted = (projectId: string) => this.deleteWhere('project_id = $1', [projectId]);

  /** FR-IDN account deletion: the user's exports and their rows go. */
  async onUserDeleted(userId: string) {
    await this.deleteWhere('user_id = $1', [userId]);
    await this.d.pool.query('DELETE FROM exports WHERE user_id = $1', [userId]);
  }
}
