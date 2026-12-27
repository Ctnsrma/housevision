import { randomInt, randomUUID } from 'node:crypto';
import { validateLayoutDocument, type EventEnvelope } from '@housevision/contracts';
import {
  area, designChecks, toFeet, validate, type GenerationRequest, type Layout, type RequirementRules,
} from '@housevision/design-engine';
import {
  inTransaction, authorize, conflict, notFound, tooManyRequests, type AuthUser, type Queryable,
} from '@housevision/shared';
import { emit, lockProject, stableUuid, encodeCursor, decodeCursor, idempotent, remember, type Deps } from './core.js';
import { CAN_GENERATE } from './permissions.js';
import { listDesigns, type DesignSummary } from './designs.js';
import { generationsPerDay } from './plan-limits.js';

/** design.generation_failed: the run ended without designs, for whoever started it (ADR-029). */
const failed = (tx: Queryable, r: { id: string; project_id: string; created_by: string }, reason: string) =>
  emit(tx, 'design.generation_failed', { projectId: r.project_id, designRequestId: r.id, requestedBy: r.created_by, reason: reason.slice(0, 2000) });

/** The job carries no cost model (estimation-svc unavailable): the nil id. */
export const NO_PRICE_SNAPSHOT = '00000000-0000-0000-0000-000000000000';
/** The id of a catalog version as generation.requested carries it (the catalog is immutable, so the id is stable). */
export const priceSnapshotId = (catalogVersion: string) => stableUuid(catalogVersion, 'catalog');
/** Engine fields of a rule set; region, source and soil data stay in site-svc. */
const RULE_KEYS = ['setbacks', 'maxFar', 'minRoomArea', 'circulationFactor', 'parkingSlotArea', 'minCostPerSqftPaise', 'interiorsFactor'] as const;
export const DEFAULT_SITE = { northDeg: 0, roadSides: ['front' as const] };

export type GenerationInput = Omit<GenerationRequest, 'seed'>;
type Status = 'queued' | 'completed' | 'failed' | 'cancelled';
export interface Progress { generation: number; generations: number; feasible: number; at: string }
interface Explanation { message: string; reasons: { code: string; count: number; explanation: string }[] }

interface RequestRow {
  id: string; project_id: string; req_version_id: string; rule_set_version: string; seed: string; status: Status;
  input: GenerationInput; assumptions: string[]; generator_version: string | null; settings: unknown; weights: unknown;
  explanation: Explanation | null; failure_reason: string | null; created_by: string; created_at: Date; finished_at: Date | null;
  progress: Progress | null;
}

const view = (r: RequestRow, designs: DesignSummary[]) => ({
  id: r.id, projectId: r.project_id, reqVersionId: r.req_version_id, ruleSetVersion: r.rule_set_version,
  seed: Number(r.seed), status: r.status, assumptions: r.assumptions,
  generatorVersion: r.generator_version, settings: r.settings ?? null, weights: r.weights ?? null,
  explanation: r.explanation, failureReason: r.failure_reason, createdBy: r.created_by,
  progress: r.progress ? { ...r.progress, percent: Math.round((100 * r.progress.generation) / r.progress.generations) } : null,
  createdAt: r.created_at.toISOString(), finishedAt: r.finished_at?.toISOString() ?? null, designs,
});
export type RequestView = ReturnType<typeof view>;

/** generation.completed v1 data (packages/contracts/events). */
export interface CompletedData {
  designRequestId: string;
  candidates: { candidateId: string; layout: Layout; focus?: string; bestMatch?: boolean; scores?: Record<string, number> }[];
  generatorVersion?: string; seed?: number; settings?: Record<string, unknown>; weights?: Record<string, number>;
  stats?: Record<string, number>; explanation?: Explanation;
}
export interface FailedData { designRequestId: string; reason: string; explanation?: Explanation }
export interface RequirementSavedData { projectId: string; reqVersionId: string; version?: number; complete?: boolean }

export class GenerationService {
  constructor(private readonly d: Deps) {}

  /** FR-GEN-01, 02, 06, 29, 31. Builds the whole engine input here, so the worker needs no other service. */
  async create(user: AuthUser, token: string, projectId: string, body: { reqVersionId?: string; seed?: number }, idempotencyKey: string): Promise<RequestView> {
    const m = authorize(await this.d.membership.get(projectId, token), { roles: CAN_GENERATE, writable: true });
    const prior = await idempotent<RequestView>(this.d.pool, user.userId, idempotencyKey);
    if (prior) return prior;

    const req = await this.d.site.requirement(projectId, body.reqVersionId, token);
    if (!req.complete) throw conflict('this requirement version is not complete; complete it before generating designs');
    const [site, rules, cost] = await Promise.all([
      this.d.site.site(projectId, token), this.d.site.ruleSet(req.check.ruleSetVersion, token),
      // FR-EST-28. Never fails the request: without it, budget is scored by wall length.
      this.d.estimation ? this.d.estimation.costModel(projectId, req.id, req.document.floors, token) : Promise.resolve(null),
    ]);
    const assumptions: string[] = [];
    if (!site) assumptions.push('No site profile: north is taken along the plot depth and the road at the front. Enter the site details for better designs.');
    if (rules.placeholder) assumptions.push(`Rule set ${rules.version} holds placeholder values, not sourced bye-laws.`);
    if (!cost) assumptions.push('Prices were not available, so the budget score compares wall length instead of cost.');
    else if (!cost.budget) assumptions.push('No budget was given, so the budget score compares wall length instead of cost.');
    else if (cost.catalog.placeholder) assumptions.push(`Budget scores use price catalog ${cost.catalog.version}, which holds placeholder prices, not market rates.`);
    const input: GenerationInput = {
      requirement: toFeet(req.document),
      rules: Object.fromEntries(RULE_KEYS.map(k => [k, rules[k]])) as unknown as RequirementRules,
      site: site ?? DEFAULT_SITE,
      preferences: { priorities: req.document.priorities, vastu: req.document.vastu },
    };
    const seed = body.seed ?? randomInt(0, 2 ** 32);

    return inTransaction(this.d.pool, async tx => {
      const again = await idempotent<RequestView>(tx, user.userId, idempotencyKey);
      if (again) return again;
      await lockProject(tx, projectId);
      await this.expireStale(tx, projectId);
      const { rows: [q] } = await tx.query<{ queued: string }>(
        `SELECT count(*) AS queued FROM design_requests WHERE project_id = $1 AND status = 'queued'`, [projectId]);
      if (Number(q.queued) > 0) throw conflict('a generation is already running for this project; wait for it or cancel it');
      await this.assertDailyLimit(tx, projectId, m.ownerId);

      const id = randomUUID();
      const { rows } = await tx.query<RequestRow>(
        `INSERT INTO design_requests (id, project_id, req_version_id, rule_set_version, seed, status, input, assumptions, created_by, owner_id)
         VALUES ($1, $2, $3, $4, $5, 'queued', $6, $7, $8, $9) RETURNING *`,
        [id, projectId, req.id, rules.version, seed, JSON.stringify(input), JSON.stringify(assumptions), user.userId, m.ownerId ?? null]);
      await emit(tx, 'generation.requested', {
        designRequestId: id, projectId, reqVersionId: req.id, ruleSetVersion: rules.version,
        priceSnapshotId: cost ? priceSnapshotId(cost.catalog.version) : NO_PRICE_SNAPSHOT, seed, input,
        ...(cost ? { cost: { catalogVersion: cost.catalog.version, catalog: cost.catalog, userPrices: cost.userPrices, inputs: cost.inputs, budget: cost.budget, contingencyPct: cost.contingencyPct } } : {}),
      }, user.userId);
      const out = view(rows[0], []);
      await remember(tx, user.userId, idempotencyKey, out);
      return out;
    });
  }

  /**
   * A run the worker never answered stops blocking the project (FR-GEN-02 must not wedge on a lost job). Each run that
   * times out emits design.generation_failed in the same transaction, so the requester hears about it once (ADR-029).
   */
  private async expireStale(db: Queryable, projectId: string) {
    const expire = async (tx: Queryable) => {
      const { rows } = await tx.query<{ id: string; created_by: string }>(
        `UPDATE design_requests SET status = 'failed', failure_reason = 'generation timed out', finished_at = now()
         WHERE project_id = $1 AND status = 'queued' AND created_at < now() - make_interval(secs => $2) RETURNING id, created_by`,
        [projectId, this.d.config.GENERATION_TIMEOUT_S]);
      for (const r of rows) await failed(tx, { id: r.id, project_id: projectId, created_by: r.created_by }, 'generation timed out');
    };
    if (db !== this.d.pool) return expire(db);
    // Reads check first without a transaction: almost always nothing is stale.
    const { rows: [any] } = await db.query(
      `SELECT 1 FROM design_requests WHERE project_id = $1 AND status = 'queued' AND created_at < now() - make_interval(secs => $2) LIMIT 1`,
      [projectId, this.d.config.GENERATION_TIMEOUT_S]);
    if (any) await inTransaction(this.d.pool, expire);
  }

  private async row(id: string) {
    const { rows } = await this.d.pool.query<RequestRow>('SELECT * FROM design_requests WHERE id = $1', [id]);
    if (!rows[0]) throw notFound('design request not found');
    return rows[0];
  }

  async get(id: string, token: string): Promise<RequestView> {
    const r = await this.row(id);
    await this.d.membership.read(r.project_id, token); // all members may view
    await this.expireStale(this.d.pool, r.project_id);
    const fresh = await this.row(id);
    return view(fresh, await listDesigns(this.d.pool, { requestId: id }));
  }

  /**
   * FR-GEN-06, FR-BIL-03: runs per UTC day across all the Owner's projects, as their plan allows. Without an Owner from
   * project-svc (an older version), the configured limit applies per project.
   */
  private async assertDailyLimit(tx: Queryable, projectId: string, ownerId: string | undefined) {
    const today = `created_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'`;
    if (!ownerId) {
      const { rows: [r] } = await tx.query<{ n: string }>(`SELECT count(*) AS n FROM design_requests WHERE project_id = $1 AND ${today}`, [projectId]);
      if (Number(r.n) >= this.d.config.GENERATION_DAILY_LIMIT) throw tooManyRequests(`at most ${this.d.config.GENERATION_DAILY_LIMIT} generations per project per day`);
      return;
    }
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`generations:${ownerId}`]); // concurrent runs on two projects
    const max = await generationsPerDay(tx, ownerId, this.d.config.GENERATION_DAILY_LIMIT);
    const { rows: [r] } = await tx.query<{ n: string }>(`SELECT count(*) AS n FROM design_requests WHERE owner_id = $1 AND ${today}`, [ownerId]);
    if (Number(r.n) >= max) throw tooManyRequests(`the project Owner's plan allows ${max} design generations a day; more are possible tomorrow (UTC) or on a bigger plan`);
  }

  async list(projectId: string, token: string, cursor: string | undefined, limit: number) {
    await this.d.membership.read(projectId, token);
    await this.expireStale(this.d.pool, projectId);
    const c = cursor ? decodeCursor(cursor) : undefined;
    const { rows } = await this.d.pool.query<RequestRow>(
      `SELECT * FROM design_requests WHERE project_id = $1 ${c ? 'AND (created_at, id) < ($3, $4)' : ''}
       ORDER BY created_at DESC, id DESC LIMIT $2`, c ? [projectId, limit + 1, c.at, c.id] : [projectId, limit + 1]);
    const page = rows.slice(0, limit);
    const items = await Promise.all(page.map(async r => view(r, await listDesigns(this.d.pool, { requestId: r.id }))));
    const last = page[page.length - 1];
    return { items, nextCursor: rows.length > limit ? encodeCursor(last.created_at, last.id) : null };
  }

  /** FR-GEN-04. A result that arrives afterwards is discarded. */
  async cancel(user: AuthUser, token: string, id: string): Promise<RequestView> {
    const r = await this.row(id);
    authorize(await this.d.membership.get(r.project_id, token), { roles: CAN_GENERATE });
    const row = await inTransaction(this.d.pool, async tx => {
      const { rows } = await tx.query<RequestRow>(
        `UPDATE design_requests SET status = 'cancelled', finished_at = now() WHERE id = $1 AND status = 'queued' RETURNING *`, [id]);
      if (!rows[0]) throw conflict(`the generation already ${r.status === 'cancelled' ? 'was cancelled' : 'finished'}`);
      // Every worker instance hears this and stops or skips the job (ADR-015).
      await emit(tx, 'generation.cancelled', { designRequestId: id, projectId: r.project_id }, user.userId);
      return rows[0];
    });
    this.d.logger.info({ designRequestId: id, userId: user.userId }, 'generation cancelled');
    return view(row, []);
  }

  // ------------------------------------------------------------ events in (idempotent; run inside the dedupe transaction)

  /**
   * generation.completed: re-check every candidate with the engine (constraint-first), store layouts in MongoDB,
   * then index them here. Candidate ids derive from the run, so a redelivery rewrites the same documents.
   */
  async onCompleted(evt: EventEnvelope<CompletedData>, tx: Queryable): Promise<void> {
    const data = evt.data;
    const { rows: [r] } = await tx.query<RequestRow>('SELECT * FROM design_requests WHERE id = $1 FOR UPDATE', [data.designRequestId]);
    if (!r) { this.d.logger.warn({ designRequestId: data.designRequestId }, 'result for an unknown design request ignored'); return; }
    if (r.status !== 'queued') { this.d.logger.info({ designRequestId: r.id, status: r.status }, 'late generation result discarded'); return; }

    const { rules, options } = designChecks(r.input);
    const kept: { designId: string; versionId: string; layout: Layout; c: CompletedData['candidates'][number]; validation: ReturnType<typeof validate> }[] = [];
    for (const c of data.candidates) {
      const shape = validateLayoutDocument(c.layout);
      const validation = shape.ok ? validate(c.layout, rules, options) : undefined;
      if (!validation?.valid) {
        this.d.logger.error({ designRequestId: r.id, candidateId: c.candidateId, errors: shape.ok ? validation?.violations : shape.errors }, 'invalid candidate from the generator rejected');
        continue;
      }
      kept.push({ designId: stableUuid(r.id, c.candidateId, 'design'), versionId: stableUuid(r.id, c.candidateId, 'v1'), layout: c.layout, c, validation });
    }

    if (!kept.length) {
      await tx.query(`UPDATE design_requests SET status = 'failed', failure_reason = $2, explanation = $3, generator_version = $4, finished_at = now() WHERE id = $1`,
        [r.id, 'no valid design was produced', data.explanation ? JSON.stringify(data.explanation) : null, data.generatorVersion ?? null]);
      await failed(tx, r, 'no valid design was produced');
      return;
    }

    for (const k of kept) {
      await this.d.store.putVersion({ _id: k.versionId, designId: k.designId, projectId: r.project_id, layout: k.layout, validation: k.validation, createdAt: new Date(evt.occurredAt) });
      await this.d.store.createHead({ _id: k.designId, projectId: r.project_id, layout: k.layout, validation: k.validation });
    }
    for (const [i, k] of kept.entries()) {
      const totalArea = k.layout.floors.reduce((s, f) => s + f.rooms.reduce((a, room) => a + area(room), 0), 0);
      await tx.query(
        `INSERT INTO designs (id, project_id, design_request_id, req_version_id, rank, focus, best_match, scores, total_area, valid, head_revision)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, true, 0)`,
        [k.designId, r.project_id, r.id, r.req_version_id, i + 1, k.c.focus ?? null, k.c.bestMatch ?? i === 0,
          k.c.scores ? JSON.stringify(k.c.scores) : null, Math.round(totalArea * 100) / 100]);
      await tx.query(
        `INSERT INTO design_versions (id, design_id, number, source, revision, valid, hard_violations) VALUES ($1, $2, 1, 'generated', 0, true, 0)`,
        [k.versionId, k.designId]);
      await emit(tx, 'design.version_saved', { projectId: r.project_id, designId: k.designId, versionId: k.versionId });
    }

    const rejected = data.candidates.length - kept.length;
    const explanation = data.explanation ?? (kept.length < 3
      ? { message: `Only ${kept.length} valid design(s) were found; designs are never padded with invalid ones.`, reasons: [] }
      : null);
    await tx.query(
      `UPDATE design_requests SET status = 'completed', generator_version = $2, settings = $3, weights = $4, explanation = $5, finished_at = now() WHERE id = $1`,
      [r.id, data.generatorVersion ?? null, data.settings ? JSON.stringify(data.settings) : null,
        data.weights ? JSON.stringify(data.weights) : null, explanation ? JSON.stringify(explanation) : null]);
    if (rejected) this.d.logger.error({ designRequestId: r.id, rejected }, 'some generated candidates failed validation');
    await emit(tx, 'design.options_ready', { projectId: r.project_id, designRequestId: r.id, designIds: kept.map(k => k.designId), requestedBy: r.created_by });
  }

  /**
   * generation.progress (FR-GEN-03): ephemeral and frequent, so it skips the dedupe table; only forward progress on a
   * queued run is kept, which makes duplicates and reordering harmless.
   */
  async onProgress(data: { designRequestId: string; generation: number; generations: number; feasible: number }): Promise<void> {
    const progress: Progress = { generation: data.generation, generations: data.generations, feasible: data.feasible, at: new Date().toISOString() };
    await this.d.pool.query(
      `UPDATE design_requests SET progress = $2 WHERE id = $1 AND status = 'queued'
       AND coalesce((progress->>'generation')::int, -1) < $3`, [data.designRequestId, JSON.stringify(progress), data.generation]);
  }

  /** generation.failed: the user sees the reason (FR-GEN-33); running again is safe. */
  async onFailed(evt: EventEnvelope<FailedData>, tx: Queryable): Promise<void> {
    const { rows: [r] } = await tx.query<Pick<RequestRow, 'id' | 'project_id' | 'created_by'>>(
      `UPDATE design_requests SET status = 'failed', failure_reason = $2, explanation = $3, finished_at = now() WHERE id = $1 AND status = 'queued'
       RETURNING id, project_id, created_by`,
      [evt.data.designRequestId, evt.data.reason, evt.data.explanation ? JSON.stringify(evt.data.explanation) : null]);
    if (r) await failed(tx, r, evt.data.reason);
  }

  /** requirement.version_saved: remember the newest version, so older designs show as outdated (FR-REQ-29). */
  async onRequirementSaved(evt: EventEnvelope<RequirementSavedData>, tx: Queryable): Promise<void> {
    const { projectId, reqVersionId, version } = evt.data;
    if (version === undefined) return;
    await tx.query(
      `INSERT INTO latest_requirements (project_id, req_version_id, version) VALUES ($1, $2, $3)
       ON CONFLICT (project_id) DO UPDATE SET req_version_id = EXCLUDED.req_version_id, version = EXCLUDED.version
       WHERE latest_requirements.version < EXCLUDED.version`, [projectId, reqVersionId, version]);
  }
}
