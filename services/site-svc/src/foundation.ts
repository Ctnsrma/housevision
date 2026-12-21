import type { RuleSet, SoilType, SeismicZone } from './rules.js';

/**
 * Site analysis (FR-SITE-07..16). Explainable rules, not machine learning (FR-SITE-10/11 rationale).
 * Every result is ADVISORY: thresholds are indicative and a qualified structural engineer decides.
 */
export const ADVISORY_DISCLAIMER =
  'Preliminary and advisory only. This is not a structural design. Get a soil test and have the foundation and ' +
  'structure designed by a qualified structural engineer before construction.';

export type Source = 'user' | 'report' | 'default';
export interface Sourced<T> { value: T; source: Source; assumed: boolean }

/** As stored: only what someone entered. */
export interface SiteData {
  northDeg: number;
  roadSides: ('front' | 'rear' | 'left' | 'right')[];
  soilType?: SoilType;
  sbcKnPerM2?: number;
  groundwaterDepthM?: number;
  sources?: Partial<Record<'soilType' | 'sbcKnPerM2' | 'groundwaterDepthM', 'user' | 'report'>>;
}

export interface Soil { soilType: Sourced<SoilType>; sbcKnPerM2: Sourced<number>; groundwaterDepthM: Sourced<number> }

/** FR-SITE-07, 09: fill unknown values with conservative regional defaults and say where each value came from. */
export function resolveSoil(data: Partial<SiteData> | undefined, rules: RuleSet): Soil {
  const d = rules.soilDefaults;
  const given = <T>(key: keyof NonNullable<SiteData['sources']>, v: T | undefined, fallback: T): Sourced<T> =>
    v === undefined ? { value: fallback, source: 'default', assumed: true } : { value: v, source: data?.sources?.[key] ?? 'user', assumed: false };
  const soilType = given('soilType', data?.soilType, d.soilType);
  // A user who answers "unknown" has not told us the soil: the bearing capacity default is the unknown-soil one.
  if (soilType.value === 'unknown') soilType.assumed = true;
  return {
    soilType,
    sbcKnPerM2: given('sbcKnPerM2', data?.sbcKnPerM2, d.sbcKnPerM2ByType[soilType.value] ?? d.sbcKnPerM2ByType.unknown),
    groundwaterDepthM: given('groundwaterDepthM', data?.groundwaterDepthM, d.groundwaterDepthM),
  };
}

export type Foundation = 'isolated' | 'combined' | 'raft' | 'pile';
export interface Risk { code: string; severity: 'low' | 'medium' | 'high'; message: string }
export interface FoundationSuggestion {
  advisory: true; disclaimer: string; foundation: Foundation; reasons: string[]; risks: Risk[];
  seismicZone: SeismicZone; earthquakeResistantRequired: boolean; soilTestRecommended: boolean; assumedValues: string[];
  inputs: { floors: number; constructionType: string; soil: Soil }; ruleSetVersion: string;
}

const ZONE_RANK: Record<SeismicZone, number> = { II: 2, III: 3, IV: 4, V: 5 };
const CONSTRUCTION_LABEL: Record<string, string> = {
  rcc_frame: 'RCC frame', load_bearing: 'load-bearing masonry', steel_frame: 'steel frame', prefab: 'prefabricated',
};

/** FR-SITE-10..16. */
export function suggestFoundation(soil: Soil, floors: number, constructionType: string, rules: RuleSet): FoundationSuggestion {
  const sbc = soil.sbcKnPerM2.value, gw = soil.groundwaterDepthM.value, type = soil.soilType.value;
  const sbcText = `${sbc} kN/m²${soil.sbcKnPerM2.assumed ? ' (assumed)' : ''}`;
  const reasons = [`For ${floors} floor(s) of ${CONSTRUCTION_LABEL[constructionType] ?? constructionType} construction on ${type} soil with a safe bearing capacity of ${sbcText}.`];
  let foundation: Foundation;

  if (type === 'expansive') {
    foundation = 'pile';
    reasons.push('Expansive (black cotton) soil swells when wet and shrinks when dry; under-reamed piles carry the load below the zone of seasonal movement.');
  } else if (sbc < 50) {
    foundation = 'pile';
    reasons.push('Bearing capacity below 50 kN/m² is very low; shallow footings would need impractically large areas, so piles carry the load to firmer strata.');
  } else if (sbc < 100) {
    foundation = floors >= 3 ? 'raft' : 'combined';
    reasons.push(floors >= 3
      ? 'Low bearing capacity with three or more floors: a raft spreads the whole building load over the plot and limits differential settlement.'
      : 'Low bearing capacity: combined footings share load between neighbouring columns and need less area than separate footings.');
  } else if (sbc < 150) {
    foundation = floors >= 3 ? 'combined' : 'isolated';
    reasons.push(floors >= 3
      ? 'Moderate bearing capacity with three or more floors: column footings may overlap, so combined footings are likely.'
      : 'Moderate bearing capacity and a low-rise building: separate footings under each column are usually enough.');
  } else {
    foundation = 'isolated';
    reasons.push('Good bearing capacity: separate footings under each column are usually enough.');
  }
  if (gw < 1.5 && (foundation === 'isolated' || foundation === 'combined')) {
    foundation = 'raft';
    reasons.push(`Groundwater at ${gw} m is shallow: it lowers bearing capacity and makes deep excavation hard, so a raft at shallow depth is preferred.`);
  }
  if (constructionType === 'load_bearing' && foundation === 'isolated') {
    foundation = 'combined';
    reasons.push('Load-bearing walls need continuous strip footings rather than separate column footings; shown here as combined footing.');
  }

  const risks: Risk[] = [];
  if (sbc < 100) risks.push({ code: 'LOW_BEARING_CAPACITY', severity: sbc < 50 ? 'high' : 'medium',
    message: `Safe bearing capacity ${sbcText} is low; foundations will be larger and costlier.` });
  if (type === 'expansive') risks.push({ code: 'EXPANSIVE_SOIL', severity: 'high',
    message: 'Expansive soil can crack walls and floors as it swells and shrinks; plinth protection and deep foundations are needed.' });
  if (gw <= 2) risks.push({ code: 'HIGH_GROUNDWATER', severity: gw < 1.5 ? 'high' : 'medium',
    message: `Groundwater at ${gw} m${soil.groundwaterDepthM.assumed ? ' (assumed)' : ''} may need dewatering during excavation and waterproofing below plinth.` });
  const zone = rules.seismicZone;
  const quake = ZONE_RANK[zone] >= 3;
  if (quake) risks.push({ code: 'SEISMIC_ZONE', severity: ZONE_RANK[zone] >= 4 ? 'high' : 'medium',
    message: `Seismic zone ${zone} (IS 1893): earthquake-resistant design and ductile detailing are required.` });
  if (constructionType === 'load_bearing' && floors >= 3) risks.push({ code: 'MASONRY_HEIGHT', severity: 'high',
    message: 'Load-bearing masonry above two storeys needs special design, and more so in seismic zones; an RCC frame is usually safer.' });

  const assumedValues = (Object.keys(soil) as (keyof Soil)[]).filter(k => soil[k].assumed);
  if (assumedValues.length) risks.push({ code: 'ASSUMED_SOIL_VALUES', severity: 'medium',
    message: `Some soil values are regional defaults, not measurements: ${assumedValues.join(', ')}.` });

  return {
    advisory: true, disclaimer: ADVISORY_DISCLAIMER, foundation, reasons, risks,
    seismicZone: zone, earthquakeResistantRequired: quake,
    soilTestRecommended: assumedValues.length > 0, // FR-SITE-16
    assumedValues, inputs: { floors, constructionType, soil }, ruleSetVersion: rules.version,
  };
}
