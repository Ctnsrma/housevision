import type { Layout } from '@housevision/design-engine';
import { ProblemError, notFound, getCorrelationId, CORRELATION_HEADER, type Queryable } from '@housevision/shared';
import type { LayoutStore } from './store.js';

/** project-svc GET /v1/shared/{token}: the link's settings, once it is known to be live (not revoked, not expired). */
export interface ShareLink {
  projectId: string; projectName: string; region: string;
  versionMode: 'latest_approved' | 'fixed'; versionId: string | null;
  shows: { model3d: boolean; plans2d: boolean; estimate: boolean; siteAnalysis: boolean };
}
export interface ShareResolver { resolve(token: string): Promise<ShareLink> }

export function createHttpShareResolver(baseUrl: string, timeoutMs: number, fetchImpl: typeof fetch = fetch): ShareResolver {
  return {
    async resolve(token) {
      let res: Response;
      try {
        const correlationId = getCorrelationId();
        res = await fetchImpl(`${baseUrl.replace(/\/$/, '')}/v1/shared/${encodeURIComponent(token)}`, {
          headers: correlationId ? { [CORRELATION_HEADER]: correlationId } : {}, signal: AbortSignal.timeout(timeoutMs),
        });
      } catch {
        throw new ProblemError(503, 'unavailable', 'Service unavailable', 'project service is not available');
      }
      if (res.status === 200) return (await res.json()) as ShareLink;
      if (res.status === 404 || res.status === 400 || res.status === 422) throw notFound('this link is invalid, expired or revoked');
      throw new ProblemError(503, 'unavailable', 'Service unavailable', `project service answered ${res.status}`);
    },
  };
}

/**
 * The guest view of a share link (FR-EXP-01..09): the version the link points at, and its layout only when the Owner
 * chose to show the 3D model or the plans. Never who made it, and never notes (annotations may name people, FR-EXP-08).
 */
export async function sharedDesign(db: Queryable, store: LayoutStore, shares: ShareResolver, token: string) {
  const link = await shares.resolve(token);
  const { rows } = await db.query<{ id: string; number: number; label: string | null; approved_at: Date | null; created_at: Date }>(
    link.versionMode === 'fixed'
      ? `SELECT v.id, v.number, v.label, v.approved_at, v.created_at FROM design_versions v JOIN designs d ON d.id = v.design_id
         WHERE v.id = $2 AND d.project_id = $1`
      : `SELECT v.id, v.number, v.label, v.approved_at, v.created_at FROM design_versions v JOIN designs d ON d.id = v.design_id
         WHERE d.project_id = $1 AND v.approved_at IS NOT NULL ORDER BY v.approved_at DESC LIMIT 1`,
    link.versionMode === 'fixed' ? [link.projectId, link.versionId] : [link.projectId]);
  const v = rows[0];
  let layout: Layout | null = null;
  if (v && (link.shows.model3d || link.shows.plans2d)) {
    const doc = await store.getVersion(v.id);
    if (doc) layout = { ...doc.layout, floors: doc.layout.floors.map(({ notes: _notes, ...f }) => f) };
  }
  return {
    projectName: link.projectName, region: link.region, shows: link.shows, versionMode: link.versionMode,
    version: v ? { number: v.number, label: v.label, approvedAt: v.approved_at?.toISOString() ?? null, createdAt: v.created_at.toISOString() } : null,
    layout,
  };
}
