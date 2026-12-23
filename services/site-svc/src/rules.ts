import type { RequirementRules } from '@housevision/design-engine';
import { notFound, inTransaction, enqueueAdminAction, type AuthUser, type Queryable, type TxPool } from '@housevision/shared';
import type { RuleSetInput } from './rule-input.js';

export type SeismicZone = 'II' | 'III' | 'IV' | 'V';
export const SOIL_TYPES = ['sandy', 'clayey', 'silty', 'gravelly', 'rocky', 'expansive', 'unknown'] as const;
export type SoilType = (typeof SOIL_TYPES)[number];

export interface RuleData extends RequirementRules {
  seismicZone: SeismicZone;
  soilDefaults: { soilType: SoilType; sbcKnPerM2ByType: Record<SoilType, number>; groundwaterDepthM: number };
}
export interface RuleSet extends RuleData { version: string; region: string; placeholder: boolean; source: string }
export interface RuleSetSummary { version: string; region: string; revision: number; placeholder: boolean; source: string; createdAt: string; createdBy: string | null }

interface Row { version: string; region: string; placeholder: boolean; source: string; data: RuleData }
const toRuleSet = (r: Row): RuleSet => ({ ...r.data, version: r.version, region: r.region, placeholder: r.placeholder, source: r.source });

/** Rule sets are immutable per version, so they are cached for the life of the process. */
export class RuleSets {
  private readonly byVersion = new Map<string, RuleSet>();
  constructor(private readonly db: TxPool & Queryable) {}

  async get(version: string): Promise<RuleSet> {
    const hit = this.byVersion.get(version);
    if (hit) return hit;
    const { rows } = await this.db.query<Row>('SELECT version, region, placeholder, source, data FROM rule_sets WHERE version = $1', [version]);
    if (!rows[0]) throw notFound('rule set not found');
    const rs = toRuleSet(rows[0]);
    this.byVersion.set(version, rs);
    return rs;
  }

  /**
   * Latest revision for the most specific region that has rules: 'IN-PB-LDH' tries IN-PB-LDH, IN-PB, then IN.
   * Not cached: a new revision must apply to new requirement versions at once.
   */
  async forRegion(region: string): Promise<RuleSet> {
    const parts = region.toUpperCase().split('-');
    const candidates = parts.map((_, i) => parts.slice(0, parts.length - i).join('-'));
    const { rows } = await this.db.query<Row>(
      `SELECT version, region, placeholder, source, data FROM rule_sets WHERE region = ANY($1)
       ORDER BY length(region) DESC, revision DESC LIMIT 1`, [candidates]);
    if (!rows[0]) throw notFound(`no rule set covers region ${region}`);
    return toRuleSet(rows[0]);
  }

  /** Every revision, newest first per region (FR-ADM-10). */
  async list(region?: string): Promise<RuleSetSummary[]> {
    const { rows } = await this.db.query<{ version: string; region: string; revision: number; placeholder: boolean; source: string; created_at: Date; created_by: string | null }>(
      `SELECT version, region, revision, placeholder, source, created_at, created_by FROM rule_sets
       WHERE $1::text IS NULL OR region = $1 ORDER BY region, revision DESC`, [region?.toUpperCase() ?? null]);
    return rows.map(r => ({ version: r.version, region: r.region, revision: r.revision, placeholder: r.placeholder, source: r.source,
      createdAt: r.created_at.toISOString(), createdBy: r.created_by }));
  }

  /**
   * Publish the next revision for a region (FR-ADM-04, 09). Existing requirement versions keep the revision they
   * were checked against; new ones use this one at once. Restoring an old revision is publishing its values again
   * (FR-ADM-10), so history only grows. The audit event commits with the row (FR-ADM-03).
   */
  async publish(user: AuthUser, input: RuleSetInput): Promise<RuleSet> {
    const { region, source, placeholder, reason, ...data } = input;
    return inTransaction(this.db, async tx => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`rules:${region}`]);
      const { rows: prev } = await tx.query<Row & { revision: number }>(
        'SELECT version, region, placeholder, source, data, revision FROM rule_sets WHERE region = $1 ORDER BY revision DESC LIMIT 1', [region]);
      const next = (prev[0]?.revision ?? 0) + 1;
      const version = `${region}@${next}`;
      const { rows } = await tx.query<Row>(
        `INSERT INTO rule_sets (version, region, revision, placeholder, source, data, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING version, region, placeholder, source, data`, [version, region, next, placeholder, source, JSON.stringify(data), user.userId]);
      const after = toRuleSet(rows[0]);
      await enqueueAdminAction(tx, {
        producer: 'site-svc', actorId: user.userId, action: 'rule_set.published',
        target: { type: 'rule_set', id: version, label: region },
        summary: prev[0] ? `Published rules ${version}, replacing ${prev[0].version}` : `Published the first rules for ${region} (${version})`,
        reason, before: prev[0] ? { ...toRuleSet(prev[0]) } : null, after: { ...after },
      });
      return after;
    });
  }
}
