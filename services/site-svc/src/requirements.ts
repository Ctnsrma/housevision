import { randomUUID } from 'node:crypto';
import { checkRequirement, FT_PER_M, type RequirementInput, type RequirementCheck } from '@housevision/design-engine';
import {
  inTransaction, notFound, forbidden, validationFailed, badRequest, z, type AuthUser, type Queryable,
} from '@housevision/shared';
import { emit, lockProject, encodeCursor, decodeCursor, type Deps } from './core.js';
import { authorize, CAN_EDIT_REQUIREMENTS, type Membership } from './membership.js';
import type { RuleSet } from './rules.js';

export const CONSTRUCTION_TYPES = ['rcc_frame', 'load_bearing', 'steel_frame', 'prefab'] as const;
export const EXTRA_ROOMS = ['puja', 'study', 'store', 'balcony', 'utility', 'guest'] as const;
export const ROOM_TYPES = ['bedroom', 'bathroom', 'kitchen', 'living', 'dining', 'living_dining', 'parking', 'stair', ...EXTRA_ROOMS] as const;
export const STYLES = ['modern', 'contemporary', 'traditional', 'minimalist', 'indo_contemporary', 'colonial'] as const;
export const PRIORITIES = ['budget', 'space', 'light', 'vastu'] as const;

// Mirrors packages/contracts/openapi/site-svc.yaml#RequirementDocument. Lengths in `unit`, areas in unit squared.
const num = z.number().finite();
const setback = num.min(0).max(500);
export const requirementDocument = z.object({
  unit: z.enum(['ft', 'm']),
  plot: z.object({ width: num.positive().max(5000), depth: num.positive().max(5000) }).strict(),
  builtUpArea: num.positive().max(1_000_000),
  floors: z.number().int().min(1).max(4), // FR-REQ-05; TBD-4 (G+2 vs 1-4) pending, 1-4 assumed
  budgetPaise: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  budgetIncludesInteriors: z.boolean(),
  constructionType: z.enum(CONSTRUCTION_TYPES),
  rooms: z.object({
    bedrooms: z.number().int().min(0).max(12),
    bathrooms: z.number().int().min(0).max(12),
    kitchens: z.number().int().min(0).max(4),
    attachedBathrooms: z.number().int().min(0).max(12),
    livingDining: z.enum(['combined', 'separate']),
    parkingSlots: z.number().int().min(0).max(6),
    extras: z.array(z.enum(EXTRA_ROOMS)).max(20).default([]),
    minSizes: z.record(z.enum(ROOM_TYPES), num.positive().max(100_000)).default({}),
    floorPlacements: z.array(z.object({ room: z.enum(ROOM_TYPES), floor: z.number().int().min(0).max(3) }).strict()).max(30).default([]),
  }).strict(),
  style: z.enum(STYLES),
  priorities: z.array(z.enum(PRIORITIES)).length(4).refine(a => new Set(a).size === 4, 'rank each priority exactly once'),
  vastu: z.boolean(),
  notes: z.string().max(1000).optional(), // FR-REQ-19
  aiPrefilled: z.array(z.string().max(100)).max(100).optional(), // FR-REQ-31
  setbackOverride: z.object({
    front: setback, rear: setback, left: setback, right: setback,
    justification: z.string().trim().min(10).max(2000),
  }).strict().optional(), // FR-REQ-32
}).strict();
export type RequirementDocument = z.infer<typeof requirementDocument>;

/** Draft documents are free-form while the user types; only their size is bounded. */
export const draftDocument = z.record(z.unknown()).refine(d => JSON.stringify(d).length <= 32_768, 'draft is too large');

const zodErrors = (e: z.ZodError) => e.issues.map(i => ({ path: '/' + i.path.join('/'), message: i.message }));

/** Convert to the engine's feet. */
export function toEngineInput(d: RequirementDocument): RequirementInput {
  const l = d.unit === 'm' ? FT_PER_M : 1, a = l * l;
  const o = d.setbackOverride;
  return {
    plot: { width: d.plot.width * l, depth: d.plot.depth * l },
    builtUpArea: d.builtUpArea * a, floors: d.floors, budgetPaise: d.budgetPaise,
    budgetIncludesInteriors: d.budgetIncludesInteriors, constructionType: d.constructionType,
    rooms: {
      ...d.rooms,
      minSizes: Object.fromEntries(Object.entries(d.rooms.minSizes).map(([k, v]) => [k, v * a])),
    },
    ...(o ? { setbackOverride: { front: o.front * l, rear: o.rear * l, left: o.left * l, right: o.right * l } } : {}),
  };
}

export type Check = RequirementCheck & { ruleSetVersion: string; rulesArePlaceholder: boolean };
export const runCheck = (d: RequirementDocument, rules: RuleSet): Check => ({
  ...checkRequirement(toEngineInput(d), rules, { unit: d.unit }),
  ruleSetVersion: rules.version, rulesArePlaceholder: rules.placeholder, // FR-REQ-26
});

interface VersionRow {
  id: string; project_id: string; version: number; document: RequirementDocument; check_result: Check;
  valid: boolean; complete: boolean; rule_set_version: string; created_by: string; created_at: Date;
}
const summary = (r: VersionRow) => ({
  id: r.id, version: r.version, complete: r.complete, valid: r.valid, createdBy: r.created_by, createdAt: r.created_at.toISOString(),
});
const view = (r: VersionRow) => ({ ...summary(r), projectId: r.project_id, document: r.document, check: r.check_result });
export type VersionView = ReturnType<typeof view>;

/** Field by field: jsonb does not keep key order, so serialised forms cannot be compared. */
const OVERRIDE_KEYS = ['front', 'rear', 'left', 'right', 'justification'] as const;
const sameOverride = (a: RequirementDocument['setbackOverride'], b: RequirementDocument['setbackOverride']) =>
  !a || !b ? a === b : OVERRIDE_KEYS.every(k => a[k] === b[k]);

export class RequirementsService {
  constructor(private readonly d: Deps) {}

  private membership = (projectId: string, token: string) => this.d.membership.get(projectId, token);

  async list(projectId: string, token: string, cursor: string | undefined, limit: number) {
    await this.membership(projectId, token); // all members may view
    const before = cursor ? decodeCursor(cursor) : 2_147_483_647; // int column
    const { rows } = await this.d.pool.query<VersionRow>(
      `SELECT * FROM requirement_versions WHERE project_id = $1 AND version < $2 ORDER BY version DESC LIMIT $3`,
      [projectId, before, limit + 1]);
    const page = rows.slice(0, limit);
    return { items: page.map(summary), nextCursor: rows.length > limit ? encodeCursor(page[page.length - 1].version) : null };
  }

  async get(projectId: string, token: string, versionId: string) {
    await this.membership(projectId, token);
    const { rows } = await this.d.pool.query<VersionRow>(
      'SELECT * FROM requirement_versions WHERE project_id = $1 AND id = $2', [projectId, versionId]);
    if (!rows[0]) throw notFound('requirement version not found');
    return view(rows[0]);
  }

  async latest(projectId: string, token: string, onlyComplete = false) {
    await this.membership(projectId, token);
    const r = await this.latestRow(this.d.pool, projectId, onlyComplete);
    if (!r) throw notFound(onlyComplete ? 'no complete requirement version yet' : 'no requirement version yet');
    return view(r);
  }

  /** Used by site analysis for floors and construction type. */
  async latestDocument(projectId: string): Promise<RequirementDocument | undefined> {
    return (await this.latestRow(this.d.pool, projectId, false))?.document;
  }

  private async latestRow(db: Queryable, projectId: string, onlyComplete: boolean) {
    const { rows } = await db.query<VersionRow>(
      `SELECT * FROM requirement_versions WHERE project_id = $1 ${onlyComplete ? 'AND complete' : ''} ORDER BY version DESC LIMIT 1`, [projectId]);
    return rows[0];
  }

  /** FR-REQ-28..32. A new immutable version; emits requirement.version_saved. Idempotent per Idempotency-Key. */
  async save(user: AuthUser, token: string, projectId: string, doc: RequirementDocument, complete: boolean, idempotencyKey: string): Promise<VersionView> {
    const m = authorize(await this.membership(projectId, token), { roles: CAN_EDIT_REQUIREMENTS, writable: true });
    const rules = await this.d.rules.forRegion(m.region);
    const check = runCheck(doc, rules);
    if (complete) {
      const hard = check.issues.filter(i => i.severity === 'hard');
      if (hard.length) throw validationFailed(hard.flatMap(i => i.fields.map(path => ({ path, message: i.message }))),
        'requirements cannot be marked complete while a hard constraint fails');
      if (doc.aiPrefilled?.length) throw validationFailed(doc.aiPrefilled.map(path => ({ path, message: 'confirm this AI-filled value' })),
        'confirm the values filled by AI before marking requirements complete');
    }
    return inTransaction(this.d.pool, async tx => {
      const prior = await tx.query<{ response: VersionView }>(
        'SELECT response FROM idempotency_keys WHERE user_id = $1 AND key = $2', [user.userId, idempotencyKey]);
      if (prior.rows[0]) return prior.rows[0].response;
      await lockProject(tx, projectId);
      const prev = await this.latestRow(tx, projectId, false);
      // FR-REQ-32: setting or changing an override is an Architect's call; anyone who may edit may drop it.
      if (doc.setbackOverride && !sameOverride(doc.setbackOverride, prev?.document.setbackOverride) && m.role !== 'architect')
        throw forbidden('only an Architect member can override the regional setbacks');
      const id = randomUUID();
      const version = (prev?.version ?? 0) + 1;
      const { rows } = await tx.query<VersionRow>(
        `INSERT INTO requirement_versions (id, project_id, version, document, check_result, valid, complete, rule_set_version, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
        [id, projectId, version, JSON.stringify(doc), JSON.stringify(check), check.valid, complete, rules.version, user.userId]);
      await emit(tx, 'requirement.version_saved',
        { projectId, reqVersionId: id, version, complete, supersedes: prev?.id ?? null }, user.userId);
      const out = view(rows[0]);
      await tx.query('INSERT INTO idempotency_keys (user_id, key, response) VALUES ($1, $2, $3)', [user.userId, idempotencyKey, JSON.stringify(out)]);
      return out;
    });
  }

  async getDraft(projectId: string, token: string) {
    const m = await this.membership(projectId, token);
    const { rows } = await this.d.pool.query<{ document: Record<string, unknown>; updated_by: string; updated_at: Date }>(
      'SELECT document, updated_by, updated_at FROM requirement_drafts WHERE project_id = $1', [projectId]);
    if (!rows[0]) throw notFound('no draft yet');
    return this.draftView(m, rows[0].document, rows[0].updated_by, rows[0].updated_at);
  }

  /** FR-REQ-27 autosave with FR-REQ-20 field errors. */
  async putDraft(user: AuthUser, token: string, projectId: string, raw: unknown) {
    const m = authorize(await this.membership(projectId, token), { roles: CAN_EDIT_REQUIREMENTS, writable: true });
    const parsed = draftDocument.safeParse(raw);
    if (!parsed.success) throw badRequest(parsed.error.issues[0]?.message ?? 'invalid draft');
    const { rows } = await this.d.pool.query<{ updated_at: Date }>(
      `INSERT INTO requirement_drafts (project_id, document, updated_by) VALUES ($1, $2, $3)
       ON CONFLICT (project_id) DO UPDATE SET document = EXCLUDED.document, updated_by = EXCLUDED.updated_by, updated_at = now()
       RETURNING updated_at`, [projectId, JSON.stringify(parsed.data), user.userId]);
    return this.draftView(m, parsed.data, user.userId, rows[0].updated_at);
  }

  private async draftView(m: Membership, document: Record<string, unknown>, updatedBy: string, updatedAt: Date) {
    const parsed = requirementDocument.safeParse(document);
    return {
      document, updatedBy, updatedAt: updatedAt.toISOString(),
      fieldErrors: parsed.success ? [] : zodErrors(parsed.error),
      check: parsed.success ? runCheck(parsed.data, await this.d.rules.forRegion(m.region)) : null,
    };
  }

  /** FR-REQ-26: the rules this project's requirements are checked against. */
  async rulesFor(projectId: string, token: string) {
    const m = await this.membership(projectId, token);
    return this.d.rules.forRegion(m.region);
  }
}
