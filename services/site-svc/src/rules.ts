import type { RequirementRules } from '@housevision/design-engine';
import { notFound, type Queryable } from '@housevision/shared';

export type SeismicZone = 'II' | 'III' | 'IV' | 'V';
export const SOIL_TYPES = ['sandy', 'clayey', 'silty', 'gravelly', 'rocky', 'expansive', 'unknown'] as const;
export type SoilType = (typeof SOIL_TYPES)[number];

export interface RuleData extends RequirementRules {
  seismicZone: SeismicZone;
  soilDefaults: { soilType: SoilType; sbcKnPerM2ByType: Record<SoilType, number>; groundwaterDepthM: number };
}
export interface RuleSet extends RuleData { version: string; region: string; placeholder: boolean; source: string }

interface Row { version: string; region: string; placeholder: boolean; source: string; data: RuleData }
const toRuleSet = (r: Row): RuleSet => ({ ...r.data, version: r.version, region: r.region, placeholder: r.placeholder, source: r.source });

/** Rule sets are immutable per version, so they are cached for the life of the process. */
export class RuleSets {
  private readonly byVersion = new Map<string, RuleSet>();
  constructor(private readonly db: Queryable) {}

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
}
