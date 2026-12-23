/**
 * Cost estimation types (FR-EST). Lengths in the layout are feet; quantities here are metric, as Indian rates are quoted.
 * Money is integer paise. Every estimate is a range: low, likely, high.
 */
export interface Range { low: number; likely: number; high: number }

export const STAGES = ['foundation', 'structure', 'masonry', 'plastering', 'flooring', 'finishing', 'doors_windows', 'electrical_plumbing'] as const;
export type Stage = (typeof STAGES)[number];
export const TIERS = ['economy', 'standard', 'premium'] as const;
export type Tier = (typeof TIERS)[number];
export type Unit = 'm3' | 'kg' | 'bag' | 'nos' | 'm2' | 'sqft';
export const CONSTRUCTION_TYPES = ['rcc_frame', 'load_bearing', 'steel_frame', 'prefab'] as const;
export type ConstructionType = (typeof CONSTRUCTION_TYPES)[number];
export const FOUNDATIONS = ['isolated', 'combined', 'raft', 'pile'] as const;
export type Foundation = (typeof FOUNDATIONS)[number];
export type SeismicZone = 'II' | 'III' | 'IV' | 'V';
export type FinishSurface = 'floor' | 'exteriorWall' | 'interiorWall' | 'roof';

export interface CatalogItem {
  /** Stable id. Finish items use the design-engine material id, so a layout's choice prices directly. */
  id: string;
  name: string;
  unit: Unit;
  /** Per unit, before tax. */
  price: Range;
  gstPct: number;
  wastagePct: number;
  /** For finishes and alternatives shown side by side (FR-EST-19, 21). */
  tier?: Tier;
  surfaces?: FinishSurface[];
  /** 1 (poor) to 5 (excellent), for comparison only. */
  durability?: number;
  thermal?: number;
  speed?: number;
  note?: string;
}

/** Mix as parts by volume, e.g. cement 1 : sand 6. */
export interface Mix { cement: number; sand: number; aggregate?: number }

/** Takeoff factors: configurable data, not code (FR-EST-01 rationale). All PLACEHOLDER until checked by an engineer. */
export interface Factors {
  floorHeightM: number;
  slabM: number;
  doorHeightM: number;
  windowHeightM: number;
  /** Wall thickness (m) by construction type. */
  walls: Record<ConstructionType, { exterior: number; interior: number }>;
  bricksPerM3: number;
  /** Wet mortar per m3 of brickwork. */
  mortarPerM3: number;
  /** Dry volume of materials per unit of wet volume. */
  dryFactor: { concrete: number; mortar: number };
  bagM3: number;
  mixes: { concrete: Mix; masonry: Mix; plaster: Mix };
  plasterM: { interior: number; exterior: number; ceiling: number };
  /** Beams, columns and bands as a share of slab concrete; rebar density; structural steel per m2 of floor. */
  structure: Record<ConstructionType, { frameRatio: number; rebarKgPerM3: number; structuralSteelKgPerM2: number }>;
  /** Per m2 of plinth area (ground floor). */
  foundation: Record<Foundation, { excavationM3PerM2: number; concreteM3PerM2: number; rebarKgPerM3: number }>;
  /** FR-EST-03: rebar multiplier by IS 1893 zone. */
  seismicSteel: Record<SeismicZone, number>;
  /** Share of the labour rate charged to each stage; sums to 1. */
  labourShare: Record<Stage, number>;
  /** Quantity uncertainty by stage, as a fraction; widens the range. */
  uncertainty: Record<Stage, number>;
  /** Extra foundation uncertainty when the soil was assumed rather than tested. */
  assumedSoilUncertainty: number;
  /** A budget that includes interiors is divided by this before comparing (as in the requirement check, FR-REQ-08). */
  interiorsFactor: number;
  /** Room types with plumbing. */
  wetRooms: string[];
  /** Finish used when none was chosen in the layout. */
  defaultFinish: Record<FinishSurface, string>;
}

export interface PriceCatalog {
  /** '<region>@<revision>', immutable once published. */
  version: string;
  region: string;
  /** Date the prices were collected (FR-EST-08), YYYY-MM-DD. */
  priceDate: string;
  placeholder: boolean;
  source: string;
  items: CatalogItem[];
  /** Labour per sq ft of built-up area by construction type. */
  labour: Record<ConstructionType, Range>;
  labourGstPct: number;
  factors: Factors;
}

/** What the estimate depends on besides the layout. */
export interface EstimateInputs {
  constructionType: ConstructionType;
  foundation: Foundation;
  seismicZone: SeismicZone;
  /** The soil was not tested, so foundation quantities are less certain. */
  soilAssumed: boolean;
}

/** One quantity, before pricing (FR-EST-05: `basis` says how it was worked out). */
export interface QuantityLine { stage: Stage; item: string; quantity: number; unit: Unit; basis: string }

export interface PricedLine extends QuantityLine {
  name: string;
  wastagePct: number;
  unitPrice: Range;
  priceSource: 'catalog' | 'user';
  /** Before tax, wastage included. */
  amount: Range;
  tax: Range;
}

export interface Budget { budgetPaise: number; includesInteriors: boolean }
export interface BudgetComparison extends Budget {
  /** The part of the budget the estimate is compared with. */
  comparablePaise: number;
  status: 'within' | 'tight' | 'over';
  message: string;
}

export interface EstimateResult {
  catalogVersion: string;
  priceDate: string;
  /** FR-EST-09: prices older than 90 days. */
  stale: boolean;
  placeholderPrices: boolean;
  builtUpAreaSqft: number;
  lines: PricedLine[];
  byStage: { stage: Stage; amount: Range }[];
  byItem: { item: string; name: string; amount: Range }[];
  subtotal: Range;
  tax: Range;
  contingencyPct: number;
  contingency: Range;
  total: Range;
  perSqft: Range;
  userPricedItems: string[];
  budget: BudgetComparison | null;
  notes: string[];
  disclaimer: string;
}
