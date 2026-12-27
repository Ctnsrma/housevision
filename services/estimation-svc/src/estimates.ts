import { randomUUID } from 'node:crypto';
import type { Layout } from '@housevision/design-engine';
import {
  CONSTRUCTION_TYPES, estimate, type CostModel, STALE_AFTER_DAYS, suggestMaterials, type Budget, type ConstructionType, type EstimateInputs,
  type EstimateResult, type PriceCatalog, type Range, type Suggestions,
} from '@housevision/estimation';
import { authorize, conflict, inTransaction, limitedProject, notFound, ProblemError, type AuthUser, type MemberView } from '@housevision/shared';
import { CAN_ESTIMATE, decodeCursor, emit, encodeCursor, idempotent, remember, today, type Deps } from './core.js';
import type { PriceService } from './prices.js';

export interface EstimateContext {
  catalog: PriceCatalog; userPrices: Record<string, number>; inputs: EstimateInputs; budget: Budget | null;
  reqVersionId: string; suggestions: Suggestions; asOf: string;
}
export interface EstimateSummary {
  id: string; projectId: string; designId: string; versionId: string; catalogVersion: string; priceDate: string;
  total: Range; contingencyPct: number; stale: boolean; createdBy: string; createdAt: string;
}
export interface Estimate extends EstimateSummary { inputs: EstimateInputs; result: EstimateResult }

interface Row {
  id: string; project_id: string; design_id: string; version_id: string; catalog_version: string; price_date: string; contingency_pct: string;
  low_paise: string; likely_paise: string; high_paise: string; inputs: EstimateInputs; result: EstimateResult; created_by: string; created_at: Date;
}
const COLUMNS = 'id, project_id, design_id, version_id, catalog_version, price_date::text AS price_date, contingency_pct, low_paise, likely_paise, high_paise, created_by, created_at';
/** FR-EST-13 default; the same as the editor's starting value. */
export const DEFAULT_CONTINGENCY_PCT = 10;
const daysBetween = (from: string, to: string) => (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;

export class EstimateService {
  constructor(private readonly d: Deps, private readonly prices: PriceService) {}

  private summary(r: Row): EstimateSummary {
    return {
      id: r.id, projectId: r.project_id, designId: r.design_id, versionId: r.version_id, catalogVersion: r.catalog_version, priceDate: r.price_date,
      total: { low: Number(r.low_paise), likely: Number(r.likely_paise), high: Number(r.high_paise) }, contingencyPct: Number(r.contingency_pct),
      // Staleness is about today, not the day it was saved (FR-EST-09).
      stale: daysBetween(r.price_date, today(this.d)) > STALE_AFTER_DAYS, createdBy: r.created_by, createdAt: r.created_at.toISOString(),
    };
  }

  /**
   * What an estimate depends on besides the layout. The browser gets the same object for the live cost (FR-EST-27), so
   * the live figure and the saved one come from the same function and inputs.
   */
  private async build(m: MemberView, token: string, designId: string, floors: number | undefined): Promise<Omit<EstimateContext, 'asOf'> & { head: Layout }> {
    const design = await this.d.upstream.design(designId, token);
    if (design.projectId !== m.projectId) throw notFound('design not found in this project');
    const { site, ...base } = await this.forRequirement(m, token, design.reqVersionId, floors ?? design.head.layout.floors.length);
    const soil = site.inputs.soil;
    return {
      ...base, head: design.head.layout,
      suggestions: suggestMaterials(base.catalog, { soilType: soil.soilType.assumed ? undefined : soil.soilType.value, groundwaterDepthM: soil.groundwaterDepthM.assumed ? undefined : soil.groundwaterDepthM.value, seismicZone: site.seismicZone }),
    };
  }

  /** The inputs that depend on the requirement and the number of floors, not on any one design. */
  private async forRequirement(m: MemberView, token: string, reqVersionId: string, floors: number) {
    const req = await this.d.upstream.requirement(m.projectId, reqVersionId, token);
    const ct = req.document.constructionType;
    if (!(CONSTRUCTION_TYPES as readonly string[]).includes(ct)) throw conflict(`construction type ${ct} cannot be estimated yet`);
    const [site, catalog, userPrices] = await Promise.all([
      this.d.upstream.foundation(m.projectId, Math.min(4, Math.max(1, floors)), ct, token),
      this.d.catalogs.forRegion(m.region),
      this.prices.map(m.projectId),
    ]);
    const soil = site.inputs.soil;
    const inputs: EstimateInputs = { constructionType: ct as ConstructionType, foundation: site.foundation, seismicZone: site.seismicZone, soilAssumed: soil.soilType.assumed || soil.sbcKnPerM2.assumed };
    const budget: Budget | null = req.document.budgetPaise > 0 ? { budgetPaise: req.document.budgetPaise, includesInteriors: req.document.budgetIncludesInteriors } : null;
    return { catalog, userPrices, reqVersionId: req.id, inputs, budget, site };
  }

  /**
   * FR-EST-28: what the generator needs to price candidates of one requirement version. design-svc asks for it when a
   * generation starts and puts it in the job. Contingency is the default, so generated costs match the editor's figure.
   */
  async costModel(projectId: string, reqVersionId: string, floors: number, token: string): Promise<CostModel & { reqVersionId: string }> {
    const m = await this.d.membership.read(projectId, token);
    const { site: _site, ...base } = await this.forRequirement(m, token, reqVersionId, floors);
    return { ...base, contingencyPct: DEFAULT_CONTINGENCY_PCT };
  }

  async context(projectId: string, designId: string, token: string): Promise<EstimateContext> {
    const m = await this.d.membership.read(projectId, token);
    const { head: _head, ...ctx } = await this.build(m, token, designId, undefined);
    return { ...ctx, asOf: today(this.d) };
  }

  /** FR-EST-24, 25: price one version now and keep it; earlier snapshots are never changed. */
  async create(user: AuthUser, token: string, projectId: string, b: { designId: string; versionId: string; contingencyPct: number }, key: string): Promise<Estimate> {
    const m = authorize(await this.d.membership.get(projectId, token), { roles: CAN_ESTIMATE });
    if (m.state !== 'active') throw conflict(`project is ${m.state}; restore it first`);
    if (m.limited) throw limitedProject(); // FR-BIL-18
    const prior = await idempotent<Estimate>(this.d.pool, user.userId, key);
    if (prior) return prior;
    const version = await this.d.upstream.version(b.designId, b.versionId, token);
    if (version.designId !== b.designId) throw notFound('design version not found');
    const ctx = await this.build(m, token, b.designId, version.layout.floors.length);
    let result: EstimateResult;
    try {
      result = estimate(version.layout, ctx.inputs, ctx.catalog, { contingencyPct: b.contingencyPct, userPrices: ctx.userPrices, budget: ctx.budget, asOf: today(this.d) });
    } catch (e) {
      // A layout can only hold finishes the catalog prices (catalogProblems), so this means a catalog bug.
      this.d.logger.error({ err: e, catalog: ctx.catalog.version }, 'estimate failed');
      throw new ProblemError(500, 'internal', 'Internal error', 'the price catalog cannot price this design');
    }
    const id = randomUUID();
    return inTransaction(this.d.pool, async tx => {
      const again = await idempotent<Estimate>(tx, user.userId, key);
      if (again) return again;
      const { rows } = await tx.query<Row>(
        `INSERT INTO estimates (id, project_id, design_id, version_id, catalog_version, price_date, contingency_pct, low_paise, likely_paise, high_paise, inputs, result, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING ${COLUMNS}`,
        [id, projectId, b.designId, b.versionId, ctx.catalog.version, ctx.catalog.priceDate, result.contingencyPct, result.total.low, result.total.likely, result.total.high,
          JSON.stringify(ctx.inputs), JSON.stringify(result), user.userId]);
      await emit(tx, 'estimate.ready', {
        estimateId: id, projectId, designId: b.designId, versionId: b.versionId, catalogVersion: ctx.catalog.version,
        lowPaise: result.total.low, likelyPaise: result.total.likely, highPaise: result.total.high, priceDate: ctx.catalog.priceDate,
      }, user.userId);
      const out: Estimate = { ...this.summary(rows[0]), inputs: ctx.inputs, result };
      await remember(tx, user.userId, key, out);
      return out;
    });
  }

  async list(projectId: string, token: string, q: { designId?: string; cursor?: string; limit: number }) {
    await this.d.membership.read(projectId, token);
    const c = q.cursor ? decodeCursor(q.cursor) : undefined;
    const params: unknown[] = [projectId, q.limit + 1];
    const where = ['project_id = $1'];
    if (q.designId) { params.push(q.designId); where.push(`design_id = $${params.length}`); }
    if (c) { params.push(c.at, c.id); where.push(`(created_at, id) < ($${params.length - 1}, $${params.length})`); }
    const { rows } = await this.d.pool.query<Row>(`SELECT ${COLUMNS} FROM estimates WHERE ${where.join(' AND ')} ORDER BY created_at DESC, id DESC LIMIT $2`, params);
    const page = rows.slice(0, q.limit), last = page[page.length - 1];
    return { items: page.map(r => this.summary(r)), nextCursor: rows.length > q.limit ? encodeCursor(last.created_at, last.id) : null };
  }

  async get(estimateId: string, token: string): Promise<Estimate> {
    const { rows } = await this.d.pool.query<Row>(`SELECT ${COLUMNS}, inputs, result FROM estimates WHERE id = $1`, [estimateId]);
    if (!rows[0]) throw notFound('estimate not found');
    await this.d.membership.read(rows[0].project_id, token); // 404 for anyone outside the project
    return { ...this.summary(rows[0]), inputs: rows[0].inputs, result: rows[0].result };
  }
}
