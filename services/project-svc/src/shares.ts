import { randomUUID } from 'node:crypto';
import { inTransaction, notFound, validationFailed, newOpaqueToken, hashToken, type AuthUser } from '@housevision/shared';
import { access, recordActivity, emit, type Deps } from './core.js';

export interface Shows { model3d: boolean; plans2d: boolean; estimate: boolean; siteAnalysis: boolean }
export interface CreateShareInput {
  versionMode: 'latest_approved' | 'fixed';
  versionId?: string;
  shows: Shows;
  expiresAt?: string | null;
}

interface LinkRow {
  id: string; project_id: string; version_mode: 'latest_approved' | 'fixed'; version_id: string | null; shows: Shows;
  expires_at: Date | null; created_at: Date; view_count: string;
}
const linkView = (l: LinkRow) => ({
  id: l.id, versionMode: l.version_mode, versionId: l.version_id, shows: l.shows,
  expiresAt: l.expires_at?.toISOString() ?? null, createdAt: l.created_at.toISOString(), viewCount: Number(l.view_count),
});

export class ShareLinksService {
  constructor(private readonly d: Deps) {}

  /** FR-EXP-01..04, 07 (Owner). The raw token is returned once and only its hash is stored (FR-EXP-02). */
  async create(user: AuthUser, projectId: string, input: CreateShareInput) {
    if (input.versionMode === 'fixed' && !input.versionId)
      throw validationFailed([{ path: '/versionId', message: 'required when versionMode is fixed' }]);
    if (input.expiresAt && Date.parse(input.expiresAt) <= Date.now())
      throw validationFailed([{ path: '/expiresAt', message: 'must be in the future' }]);
    return inTransaction(this.d.pool, async tx => {
      await access(tx, projectId, user.userId, { roles: ['owner'], writable: true });
      const token = newOpaqueToken();
      const { rows } = await tx.query<LinkRow>(
        `INSERT INTO share_links (id, project_id, token_hash, version_mode, version_id, shows, expires_at, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
        [randomUUID(), projectId, hashToken(token), input.versionMode, input.versionMode === 'fixed' ? input.versionId : null,
          JSON.stringify(input.shows), input.expiresAt ?? null, user.userId]);
      await recordActivity(tx, projectId, user.userId, 'share_link.created', { linkId: rows[0].id, shows: input.shows });
      return { ...linkView(rows[0]), token };
    });
  }

  async list(user: AuthUser, projectId: string) {
    await access(this.d.pool, projectId, user.userId, { roles: ['owner'] });
    const { rows } = await this.d.pool.query<LinkRow>(
      'SELECT * FROM share_links WHERE project_id = $1 AND revoked_at IS NULL ORDER BY created_at DESC', [projectId]);
    return rows.map(linkView);
  }

  /** FR-EXP-05: stops working immediately; other services drop cached copies on share_link.revoked. */
  async revoke(user: AuthUser, linkId: string) {
    await inTransaction(this.d.pool, async tx => {
      const { rows } = await tx.query<{ project_id: string }>('SELECT project_id FROM share_links WHERE id = $1 AND revoked_at IS NULL', [linkId]);
      if (!rows[0]) throw notFound('share link not found');
      await access(tx, rows[0].project_id, user.userId, { roles: ['owner'] }).catch(() => { throw notFound('share link not found'); });
      await tx.query('UPDATE share_links SET revoked_at = now() WHERE id = $1', [linkId]);
      await recordActivity(tx, rows[0].project_id, user.userId, 'share_link.revoked', { linkId });
      await emit(tx, 'share_link.revoked', { projectId: rows[0].project_id, linkId }, user.userId);
    });
  }

  /**
   * Guest view (FR-EXP-08): project name and region only — never members, comments or the exact location. The project
   * id lets design-svc find the version to show (its guest view calls this); it grants nothing by itself.
   */
  async resolve(token: string) {
    const { rows } = await this.d.pool.query<{ project_id: string; name: string; region: string; version_mode: LinkRow['version_mode']; version_id: string | null; shows: Shows }>(
      `UPDATE share_links s SET view_count = view_count + 1
       FROM projects p
       WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND (s.expires_at IS NULL OR s.expires_at > now())
         AND p.id = s.project_id AND p.deleted_at IS NULL
       RETURNING p.id AS project_id, p.name, p.region, s.version_mode, s.version_id, s.shows`, [hashToken(token)]);
    if (!rows[0]) throw notFound('this link is invalid, expired or revoked');
    const r = rows[0];
    return { projectId: r.project_id, projectName: r.name, region: r.region, versionMode: r.version_mode, versionId: r.version_id, shows: r.shows };
  }
}
