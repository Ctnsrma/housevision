import { ProblemError, notFound, z, type AuthUser } from '@housevision/shared';
import type { Deps } from './core.js';
import { authorize, CAN_EDIT_SITE } from './membership.js';
import { SOIL_TYPES } from './rules.js';
import { ADVISORY_DISCLAIMER, resolveSoil, suggestFoundation, type SiteData } from './foundation.js';
import { CONSTRUCTION_TYPES, type RequirementsService } from './requirements.js';

// Mirrors packages/contracts/openapi/site-svc.yaml#SiteInput.
export const siteInput = z.object({
  northDeg: z.number().finite().min(0).lt(360),
  roadSides: z.array(z.enum(['front', 'rear', 'left', 'right'])).min(1).max(4)
    .refine(a => new Set(a).size === a.length, 'list each road side once'),
  soilType: z.enum(SOIL_TYPES).optional(),
  sbcKnPerM2: z.number().finite().positive().max(5000).optional(),
  groundwaterDepthM: z.number().finite().min(0).max(500).optional(),
  sources: z.object({
    soilType: z.enum(['user', 'report']), sbcKnPerM2: z.enum(['user', 'report']), groundwaterDepthM: z.enum(['user', 'report']),
  }).partial().strict().optional(),
}).strict();
export type SiteInput = z.infer<typeof siteInput>;

export const foundationQuery = z.object({
  floors: z.coerce.number().int().min(1).max(4).optional(),
  constructionType: z.enum(CONSTRUCTION_TYPES).optional(),
});

interface Row { project_id: string; data: SiteData; updated_by: string; updated_at: Date }

export class SiteService {
  constructor(private readonly d: Deps, private readonly requirements: RequirementsService) {}

  private async row(projectId: string) {
    const { rows } = await this.d.pool.query<Row>('SELECT * FROM site_profiles WHERE project_id = $1', [projectId]);
    return rows[0];
  }

  private async view(r: Row, region: string) {
    const rules = await this.d.rules.forRegion(region);
    return {
      projectId: r.project_id, northDeg: r.data.northDeg, roadSides: r.data.roadSides,
      ...resolveSoil(r.data, rules),
      advisory: ADVISORY_DISCLAIMER, ruleSetVersion: rules.version,
      updatedBy: r.updated_by, updatedAt: r.updated_at.toISOString(),
    };
  }

  async get(projectId: string, token: string) {
    const m = await this.d.membership.read(projectId, token);
    const r = await this.row(projectId);
    if (!r) throw notFound('site profile not set yet');
    return this.view(r, m.region);
  }

  /** FR-SITE-01, 02, 04..09. Replaces the profile; values left out fall back to labelled defaults. */
  async put(user: AuthUser, token: string, projectId: string, input: SiteInput) {
    const m = authorize(await this.d.membership.get(projectId, token), { roles: CAN_EDIT_SITE, writable: true });
    // Only keep sources for values that were given.
    const sources = Object.fromEntries(Object.entries(input.sources ?? {}).filter(([k]) => input[k as keyof SiteInput] !== undefined));
    const data: SiteData = { ...input, sources };
    const { rows } = await this.d.pool.query<Row>(
      `INSERT INTO site_profiles (project_id, data, updated_by) VALUES ($1, $2, $3)
       ON CONFLICT (project_id) DO UPDATE SET data = EXCLUDED.data, updated_by = EXCLUDED.updated_by, updated_at = now()
       RETURNING *`, [projectId, JSON.stringify(data), user.userId]);
    return this.view(rows[0], m.region);
  }

  /** FR-SITE-10..16, ADVISORY. Floors and construction type come from the query or the latest requirement version. */
  async foundation(projectId: string, token: string, q: z.infer<typeof foundationQuery>) {
    const m = await this.d.membership.read(projectId, token);
    const rules = await this.d.rules.forRegion(m.region);
    const [profile, latest] = await Promise.all([this.row(projectId), q.floors && q.constructionType ? undefined : this.requirements.latestDocument(projectId)]);
    const floors = q.floors ?? latest?.floors;
    const constructionType = q.constructionType ?? latest?.constructionType;
    if (!floors || !constructionType)
      throw new ProblemError(422, 'validation', 'Validation failed', 'save requirements first, or pass floors and constructionType');
    return suggestFoundation(resolveSoil(profile?.data, rules), floors, constructionType, rules);
  }
}
