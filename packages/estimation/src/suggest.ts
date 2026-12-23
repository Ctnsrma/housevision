import { TIERS, type CatalogItem, type FinishSurface, type PriceCatalog, type Range, type SeismicZone, type Tier } from './types';

/** What site analysis knows; unknown values are allowed (FR-EST-20). */
export interface SiteConditions { soilType?: string; groundwaterDepthM?: number; seismicZone?: SeismicZone }

export interface Option {
  item: string; name: string; tier: Tier; price: Range; unit: string;
  durability?: number; thermal?: number; speed?: number;
  /** FR-EST-22: why it is offered. */
  reasons: string[];
  recommended: boolean;
}
/** Which rooms a floor suggestion is for. */
export type Scope = 'all' | 'wet';
export interface FinishSuggestion { surface: FinishSurface; scope: Scope; title: string; options: Option[] }
/** Not a finish: the layout cannot hold it, so it is advice for the estimate and the builder. */
export interface SiteAdvice { item: string; name: string; reason: string }
export interface Suggestions { finishes: FinishSuggestion[]; site: SiteAdvice[]; advisory: string }

const TIER_REASON: Record<Tier, string> = {
  economy: 'Lowest cost that still does the job.',
  standard: 'The usual balance of cost and durability for homes in this region.',
  premium: 'Costs more, lasts longer or looks better.',
};

function options(catalog: PriceCatalog, surface: FinishSurface, prefer: (i: CatalogItem) => string | null): Option[] {
  const fits = catalog.items.filter(i => i.surfaces?.includes(surface) && i.tier);
  const out: Option[] = [];
  for (const tier of TIERS) {
    // Within a tier, the item with a site reason first, then the cheapest.
    const pick = fits.filter(i => i.tier === tier).sort((a, b) => Number(!prefer(a)) - Number(!prefer(b)) || a.price.likely - b.price.likely)[0];
    if (!pick) continue;
    const why = prefer(pick);
    out.push({
      item: pick.id, name: pick.name, tier, price: pick.price, unit: pick.unit, durability: pick.durability, thermal: pick.thermal, speed: pick.speed,
      reasons: [TIER_REASON[tier], ...(why ? [why] : [])], recommended: false,
    });
  }
  // The recommendation is the option with a site reason, else the standard tier.
  const rec = out.find(o => o.reasons.length > 1) ?? out.find(o => o.tier === 'standard') ?? out[0];
  if (rec) rec.recommended = true;
  return out;
}

/**
 * Rule-based material suggestions in three tiers, with reasons (FR-EST-19..22). Deterministic; the rules use site data
 * where it exists. Advisory, like everything about soil and structure.
 */
export function suggestMaterials(catalog: PriceCatalog, site: SiteConditions): Suggestions {
  const finishes: FinishSuggestion[] = [
    { surface: 'floor', scope: 'all', title: 'Floors, except bathrooms and kitchens', options: options(catalog, 'floor', () => null) },
    { surface: 'floor', scope: 'wet', title: 'Bathroom and kitchen floors',
      options: options(catalog, 'floor', i => (i.id === 'ceramic-tile' ? 'Anti-skid tiles are safer where floors get wet.' : null)) },
    { surface: 'exteriorWall', scope: 'all', title: 'Outside walls',
      options: options(catalog, 'exteriorWall', i => ((i.thermal ?? 0) >= 4 ? 'A light colour reflects sun and keeps rooms cooler.' : null)) },
    { surface: 'interiorWall', scope: 'all', title: 'Inside walls', options: options(catalog, 'interiorWall', () => null) },
    { surface: 'roof', scope: 'all', title: 'Roof',
      options: options(catalog, 'roof', i => ((i.thermal ?? 0) >= 5 ? 'Reflects heat, so the top floor stays cooler in summer.' : null)) },
  ].filter(s => s.options.length > 0) as FinishSuggestion[];

  const has = (id: string) => catalog.items.find(i => i.id === id);
  const advice = new Map<string, SiteAdvice>();
  const add = (id: string, reason: string) => {
    const i = has(id), seen = advice.get(id);
    if (seen) seen.reason += ` ${reason}`; else if (i) advice.set(id, { item: i.id, name: i.name, reason });
  };
  if (site.groundwaterDepthM !== undefined && site.groundwaterDepthM < 3)
    add('waterproofing', `Groundwater is about ${site.groundwaterDepthM} m below the surface, so waterproof the foundation and plinth.`);
  if (site.soilType === 'expansive')
    add('waterproofing', 'Expansive soil swells when wet: keep water away from the foundation with a membrane and good drainage.');
  if (site.seismicZone === 'IV' || site.seismicZone === 'V')
    add('steel-fe500d', `Seismic zone ${site.seismicZone}: ductile Fe 500D steel bends instead of snapping in an earthquake.`);
  return {
    finishes, site: [...advice.values()],
    advisory: 'Suggestions are general guidance. Soil and structural advice is advisory; confirm it with a qualified engineer.',
  };
}
