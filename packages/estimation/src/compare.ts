import { STAGES, type EstimateInputs, type EstimateResult, type Stage, type Unit } from './types';

/** One estimate as compared: its result, and the inputs it was priced with when known. */
export interface ComparedEstimate { result: EstimateResult; inputs?: EstimateInputs }

export interface LineChange {
  stage: Stage;
  item: string;
  name: string;
  unit: Unit;
  quantity: { from: number; to: number };
  /** Likely cost per unit, wastage and tax included. */
  unitCost: { from: number; to: number };
  /** Likely amounts with tax, before contingency. design + price = to - from. */
  from: number;
  to: number;
  design: number;
  price: number;
}

export interface EstimateComparison {
  /** Likely totals. */
  from: number;
  to: number;
  change: number;
  /** change = design + price + contingency. Contingency here is only the effect of changing its percentage. */
  design: number;
  price: number;
  contingency: number;
  byStage: { stage: Stage; design: number; price: number }[];
  /** Lines whose amount changed, largest change first. */
  lines: LineChange[];
  notes: string[];
}

const key = (stage: string, item: string) => `${stage}|${item}`;
const value = (l: EstimateResult['lines'][number]) => l.amount.likely + l.tax.likely;
const lakh = (paise: number) => `₹${(paise / 1e7).toLocaleString('en-IN', { maximumFractionDigits: 2 })} lakh`;
const human = (s: string) => s.replace(/_/g, ' ');

/**
 * FR-EST-26: what changed between two estimates, and whether it came from the design or from prices.
 *
 * For each line, likely cost = quantity × unit cost. The design part is the change in quantity at the old unit cost;
 * the price part is the change in unit cost at the new quantity. The two add up to the line's change exactly. A line
 * that exists on one side only (an added room type, another finish) is all design. Quantities also move with the
 * construction and site inputs (foundation type, seismic zone), and those count as design here; the notes name them.
 * Contingency follows the lines it is added to, except for a change in its percentage, shown on its own.
 */
export function compareEstimates(a: ComparedEstimate, b: ComparedEstimate): EstimateComparison {
  const A = new Map(a.result.lines.map(l => [key(l.stage, l.item), l]));
  const B = new Map(b.result.lines.map(l => [key(l.stage, l.item), l]));
  const lines: LineChange[] = [];
  let design = 0;
  for (const k of new Set([...A.keys(), ...B.keys()])) {
    const x = A.get(k), y = B.get(k), any = (y ?? x)!;
    const q1 = x?.quantity ?? 0, q2 = y?.quantity ?? 0, v1 = x ? value(x) : 0, v2 = y ? value(y) : 0;
    const u1 = q1 > 0 ? v1 / q1 : 0, u2 = q2 > 0 ? v2 / q2 : 0;
    // No old line: there is no old unit cost, so the whole amount is the design's.
    const d = x ? (q2 - q1) * u1 : v2;
    design += d;
    if (v1 === v2 && q1 === q2) continue;
    lines.push({
      stage: any.stage, item: any.item, name: any.name, unit: any.unit, quantity: { from: q1, to: q2 },
      unitCost: { from: Math.round(u1), to: Math.round(u2) }, from: v1, to: v2, design: Math.round(d), price: v2 - v1 - Math.round(d),
    });
  }
  lines.sort((m, n) => Math.abs(n.to - n.from) - Math.abs(m.to - m.from) || (m.name < n.name ? -1 : 1));

  const c1 = a.result.contingencyPct / 100, c2 = b.result.contingencyPct / 100;
  const before = b.result.subtotal.likely + b.result.tax.likely;
  const from = a.result.total.likely, to = b.result.total.likely, change = to - from;
  const contingency = Math.round((c2 - c1) * before);
  const designTotal = Math.round(design * (1 + c1));
  // Rounding (a paisa or two) is left with prices, so the three parts always add up to the change.
  const priceTotal = change - designTotal - contingency;

  const byStage = STAGES.map(stage => {
    const own = lines.filter(l => l.stage === stage);
    return { stage, design: own.reduce((s, l) => s + l.design, 0), price: own.reduce((s, l) => s + l.price, 0) };
  }).filter(s => s.design !== 0 || s.price !== 0);

  const notes: string[] = [];
  const ra = a.result, rb = b.result;
  if (ra.catalogVersion !== rb.catalogVersion || ra.priceDate !== rb.priceDate)
    notes.push(`Prices: catalog ${ra.catalogVersion} of ${ra.priceDate}, then ${rb.catalogVersion} of ${rb.priceDate}.`);
  else notes.push(`Both use catalog ${ra.catalogVersion} of ${ra.priceDate}.`);
  const own1 = [...ra.userPricedItems].sort().join(','), own2 = [...rb.userPricedItems].sort().join(',');
  if (own1 !== own2) notes.push('Your own prices differ between the two, which counts as a price change.');
  if (ra.builtUpAreaSqft !== rb.builtUpAreaSqft) notes.push(`Built-up area: ${ra.builtUpAreaSqft} sq ft, then ${rb.builtUpAreaSqft} sq ft.`);
  if (a.inputs && b.inputs) {
    const I = [['constructionType', 'Construction'], ['foundation', 'Foundation (advisory)'], ['seismicZone', 'Seismic zone']] as const;
    for (const [f, label] of I) if (a.inputs[f] !== b.inputs[f]) notes.push(`${label}: ${human(String(a.inputs[f]))}, then ${human(String(b.inputs[f]))}. Its effect counts as design.`);
    if (a.inputs.soilAssumed !== b.inputs.soilAssumed) notes.push(b.inputs.soilAssumed ? 'The later one assumes the soil.' : 'The soil was tested for the later one, so its foundation range is narrower.');
  }
  if (c1 !== c2) notes.push(`Contingency: ${ra.contingencyPct}%, then ${rb.contingencyPct}% (${contingency >= 0 ? '+' : '−'}${lakh(Math.abs(contingency))}).`);

  return { from, to, change, design: designTotal, price: priceTotal, contingency, byStage, lines, notes };
}
