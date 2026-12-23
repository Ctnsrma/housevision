import {
  catalogProblems, CONSTRUCTION_TYPES, FOUNDATIONS, PLACEHOLDER_CATALOG, STAGES, TIERS, type PriceCatalog,
} from '@housevision/estimation';
import { inTransaction, notFound, ProblemError, enqueueAdminAction, z, type AuthUser, type Queryable, type TxPool } from '@housevision/shared';

// Mirrors CatalogInput in packages/contracts/openapi/estimation-svc.yaml and Factors in packages/estimation (NFR-SEC-06).
const paise = z.number().int().min(0).max(1e11);
const range = z.object({ low: paise, likely: paise, high: paise }).strict();
const pct = z.number().min(0).max(50);
const frac = z.number().min(0).max(1);
const pos = z.number().positive().max(10_000);
const rating = z.number().int().min(1).max(5);
/** An object with exactly these keys, each of type t. */
const keyed = <K extends string, T extends z.ZodType>(keys: readonly K[], t: T) =>
  z.object(Object.fromEntries(keys.map(k => [k, t])) as unknown as Record<K, T>).strict();
const byStage = <T extends z.ZodType>(t: T) => keyed(STAGES, t);
const byType = <T extends z.ZodType>(t: T) => keyed(CONSTRUCTION_TYPES, t);
const mix = z.object({ cement: pos, sand: pos, aggregate: pos.optional() }).strict();

const factors = z.object({
  floorHeightM: pos, slabM: pos, doorHeightM: pos, windowHeightM: pos,
  walls: byType(z.object({ exterior: pos, interior: pos }).strict()),
  bricksPerM3: pos, mortarPerM3: frac, dryFactor: z.object({ concrete: pos, mortar: pos }).strict(), bagM3: pos,
  mixes: z.object({ concrete: mix.required({ aggregate: true }), masonry: mix, plaster: mix }).strict(),
  plasterM: z.object({ interior: frac, exterior: frac, ceiling: frac }).strict(),
  structure: byType(z.object({ frameRatio: z.number().min(0).max(5), rebarKgPerM3: z.number().min(0).max(500), structuralSteelKgPerM2: z.number().min(0).max(500) }).strict()),
  foundation: keyed(FOUNDATIONS, z.object({ excavationM3PerM2: pos, concreteM3PerM2: pos, rebarKgPerM3: z.number().min(0).max(500) }).strict()),
  seismicSteel: z.object({ II: pos, III: pos, IV: pos, V: pos }).strict(),
  labourShare: byStage(frac), uncertainty: byStage(frac), assumedSoilUncertainty: frac,
  interiorsFactor: z.number().min(1).max(5),
  wetRooms: z.array(z.string().min(1).max(40)).max(40),
  defaultFinish: z.object({ floor: z.string(), interiorWall: z.string(), exteriorWall: z.string(), roof: z.string() }).strict(),
}).strict();

export const catalogInput = z.object({
  region: z.string().regex(/^[A-Za-z]{2}(-[A-Za-z0-9]+)*$/).transform(s => s.toUpperCase()),
  priceDate: z.iso.date(),
  placeholder: z.boolean().default(false),
  source: z.string().min(3).max(300),
  /** Why it changed; goes to the audit log only (FR-ADM-03). */
  reason: z.string().trim().max(500).optional(),
  items: z.array(z.object({
    id: z.string().regex(/^[a-z0-9-]{1,64}$/), name: z.string().min(1).max(120),
    unit: z.enum(['m3', 'kg', 'bag', 'nos', 'm2', 'sqft']), price: range, gstPct: pct, wastagePct: pct,
    tier: z.enum(TIERS).optional(), surfaces: z.array(z.enum(['floor', 'exteriorWall', 'interiorWall', 'roof'])).optional(),
    durability: rating.optional(), thermal: rating.optional(), speed: rating.optional(), note: z.string().max(300).optional(),
  }).strict()).min(1).max(500),
  labour: byType(range), labourGstPct: pct, factors,
}).strict();
export type CatalogInput = z.infer<typeof catalogInput>;

interface Row { created_by?: string | null; version: string; region: string; price_date: string | Date; placeholder: boolean; source: string; data: Omit<PriceCatalog, 'version' | 'region' | 'priceDate' | 'placeholder' | 'source'>; created_at: Date }
const day = (d: string | Date) => (typeof d === 'string' ? d.slice(0, 10) : d.toISOString().slice(0, 10));
const toCatalog = (r: Row): PriceCatalog => ({ ...r.data, version: r.version, region: r.region, priceDate: day(r.price_date), placeholder: r.placeholder, source: r.source });
const COLUMNS = 'version, region, price_date::text AS price_date, placeholder, source, data, created_at, created_by';

/** Catalog revisions are immutable, so they are cached by version for the life of the process. */
export class Catalogs {
  private readonly byVersion = new Map<string, PriceCatalog>();
  constructor(private readonly db: TxPool & Queryable) {}

  /** The placeholder is written once; publishing a revision never touches it. */
  async seed(c: PriceCatalog = PLACEHOLDER_CATALOG) {
    const { version, region, priceDate, placeholder, source, ...data } = c;
    await this.db.query(
      `INSERT INTO price_catalogs (version, region, revision, price_date, placeholder, source, data) VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (version) DO NOTHING`, [version, region, Number(version.split('@')[1]), priceDate, placeholder, source, JSON.stringify(data)]);
  }

  async get(version: string): Promise<PriceCatalog> {
    const hit = this.byVersion.get(version);
    if (hit) return hit;
    const { rows } = await this.db.query<Row>(`SELECT ${COLUMNS} FROM price_catalogs WHERE version = $1`, [version]);
    if (!rows[0]) throw notFound('price catalog not found');
    const c = toCatalog(rows[0]);
    this.byVersion.set(version, c);
    return c;
  }

  /** Latest revision for the most specific region that has one. Not cached: a new revision applies at once. */
  async forRegion(region: string): Promise<PriceCatalog> {
    const parts = region.toUpperCase().split('-');
    const candidates = parts.map((_, i) => parts.slice(0, parts.length - i).join('-'));
    const { rows } = await this.db.query<Row>(
      `SELECT ${COLUMNS} FROM price_catalogs WHERE region = ANY($1) ORDER BY length(region) DESC, revision DESC LIMIT 1`, [candidates]);
    if (!rows[0]) throw notFound(`no price catalog covers region ${region}`);
    return toCatalog(rows[0]);
  }

  async list(region?: string) {
    const { rows } = await this.db.query<Row>(
      `SELECT ${COLUMNS} FROM price_catalogs ${region ? 'WHERE region = $1' : ''} ORDER BY region, revision DESC LIMIT 200`, region ? [region.toUpperCase()] : []);
    return { items: rows.map(r => ({ version: r.version, region: r.region, priceDate: day(r.price_date), placeholder: r.placeholder, source: r.source, createdAt: r.created_at.toISOString(), createdBy: r.created_by ?? null })) };
  }

  /** Admin: publish the next revision for a region, refused while anything would make estimates fail. */
  async publish(user: AuthUser, input: CatalogInput): Promise<PriceCatalog> {
    const { region, priceDate, placeholder, source, reason, ...data } = input;
    const problems = catalogProblems({ ...input, version: `${region}@0` } as PriceCatalog);
    if (problems.length)
      throw new ProblemError(422, 'validation', 'Validation failed', 'the catalog cannot be used for estimates', problems.map(message => ({ path: '', message })));
    return inTransaction(this.db, async tx => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`catalog:${region}`]);
      const { rows: prev } = await tx.query<Row & { revision: number }>(
        `SELECT ${COLUMNS}, revision FROM price_catalogs WHERE region = $1 ORDER BY revision DESC LIMIT 1`, [region]);
      const next = (prev[0]?.revision ?? 0) + 1;
      const version = `${region}@${next}`;
      const { rows } = await tx.query<Row>(
        `INSERT INTO price_catalogs (version, region, revision, price_date, placeholder, source, data, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING ${COLUMNS}`, [version, region, next, priceDate, placeholder, source, JSON.stringify(data), user.userId]);
      const after = toCatalog(rows[0]);
      // FR-ADM-03: the log entry commits with the revision.
      await enqueueAdminAction(tx, {
        producer: 'estimation-svc', actorId: user.userId, action: 'price_catalog.published',
        target: { type: 'price_catalog', id: version, label: region },
        summary: prev[0] ? `Published prices ${version} (prices of ${priceDate}), replacing ${prev[0].version}` : `Published the first prices for ${region} (${version})`,
        reason, before: prev[0] ? { ...toCatalog(prev[0]) } : null, after: { ...after },
      });
      return after;
    });
  }
}
