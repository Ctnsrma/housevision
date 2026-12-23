import { MATERIALS, type Layout } from '@housevision/design-engine';
import { measure, takeoff } from './takeoff';
import { STAGES, type Budget, type BudgetComparison, type CatalogItem, type EstimateInputs, type EstimateResult, type PriceCatalog, type PricedLine, type Range } from './types';

export const DISCLAIMER =
  'Preliminary estimate, not a professional quotation. Quantities come from the plan and standard factors; ' +
  'structural and foundation quantities are advisory. Get a quote from a qualified contractor before you build.';
export const STALE_AFTER_DAYS = 90;

export interface EstimateOptions {
  /** FR-EST-13, percent added on top, 0..30. */
  contingencyPct?: number;
  /** FR-EST-10: the project's own prices, paise per unit, by item id. */
  userPrices?: Record<string, number>;
  budget?: Budget | null;
  /** Today, YYYY-MM-DD (UTC), for the staleness check. */
  asOf: string;
}

const zero = (): Range => ({ low: 0, likely: 0, high: 0 });
const add = (a: Range, b: Range): Range => ({ low: a.low + b.low, likely: a.likely + b.likely, high: a.high + b.high });
const map = (a: Range, fn: (n: number) => number): Range => ({ low: fn(a.low), likely: fn(a.likely), high: fn(a.high) });
const days = (from: string, to: string) => (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
const lakh = (paise: number) => `₹${(paise / 1e7).toLocaleString('en-IN', { maximumFractionDigits: 1 })} lakh`;

/** Items the takeoff can ask for that every catalog must price. Finish ids come from the layout and are checked per estimate. */
export const REQUIRED_ITEMS = ['cement', 'sand', 'aggregate', 'steel', 'bricks', 'excavation', 'door', 'window', 'electrical', 'plumbing'] as const;

/** Problems that make a catalog unusable; empty when it is fine. Used when an admin publishes one. */
export function catalogProblems(c: PriceCatalog): string[] {
  const ids = new Set(c.items.map(i => i.id)), out: string[] = [];
  for (const id of REQUIRED_ITEMS) if (!ids.has(id)) out.push(`missing item ${id}`);
  // Every finish a layout can choose must have a price, so no saved layout becomes impossible to estimate.
  for (const m of MATERIALS) if (!ids.has(m.id)) out.push(`missing finish ${m.id}`);
  if (ids.size !== c.items.length) out.push('item ids must be unique');
  for (const i of [...c.items.map(x => ({ id: x.id, price: x.price })), ...Object.entries(c.labour).map(([k, price]) => ({ id: `labour ${k}`, price }))])
    if (!(i.price.low <= i.price.likely && i.price.likely <= i.price.high)) out.push(`${i.id}: prices must be low ≤ likely ≤ high`);
  const share = Object.values(c.factors.labourShare).reduce((s, x) => s + x, 0);
  if (Math.abs(share - 1) > 1e-6) out.push(`labour shares add up to ${share}, not 1`);
  return out;
}

function compareBudget(b: Budget, total: Range, interiorsFactor: number): BudgetComparison {
  const comparablePaise = Math.round(b.includesInteriors ? b.budgetPaise / interiorsFactor : b.budgetPaise);
  const part = b.includesInteriors ? `the part of your budget left after interiors (${lakh(comparablePaise)} of ${lakh(b.budgetPaise)})` : `your budget of ${lakh(b.budgetPaise)}`;
  if (total.high <= comparablePaise) return { ...b, comparablePaise, status: 'within', message: `Even the high estimate fits within ${part}.` };
  if (total.likely <= comparablePaise) return { ...b, comparablePaise, status: 'tight', message: `The likely cost fits within ${part}, but the high estimate does not.` };
  return { ...b, comparablePaise, status: 'over', message: `The likely cost is ${lakh(total.likely - comparablePaise)} more than ${part}.` };
}

/** Price a layout (FR-EST-06..18). Pure: the same layout, catalog and options always give the same result. */
export function estimate(layout: Layout, inputs: EstimateInputs, catalog: PriceCatalog, opts: EstimateOptions): EstimateResult {
  const F = catalog.factors, items = new Map(catalog.items.map(i => [i.id, i]));
  const labourItem: CatalogItem = { id: 'labour', name: `Labour (${inputs.constructionType.replace('_', ' ')})`, unit: 'sqft', price: catalog.labour[inputs.constructionType], gstPct: catalog.labourGstPct, wastagePct: 0 };
  const contingencyPct = Math.max(0, Math.min(30, opts.contingencyPct ?? 10));
  const userPricedItems = new Set<string>();

  const lines: PricedLine[] = takeoff(layout, inputs, F).map(q => {
    const it = q.item === 'labour' ? labourItem : items.get(q.item);
    if (!it) throw new Error(`price catalog ${catalog.version} has no item ${q.item}`);
    const own = q.item === 'labour' ? undefined : opts.userPrices?.[q.item];
    const unitPrice = own !== undefined ? { low: own, likely: own, high: own } : it.price;
    if (own !== undefined) userPricedItems.add(q.item);
    let u = F.uncertainty[q.stage];
    if (q.stage === 'foundation' && inputs.soilAssumed) u += F.assumedSoilUncertainty;
    const qty = q.quantity * (1 + it.wastagePct / 100);
    const amount = { low: Math.round(qty * (1 - u) * unitPrice.low), likely: Math.round(qty * unitPrice.likely), high: Math.round(qty * (1 + u) * unitPrice.high) };
    return { ...q, name: it.name, wastagePct: it.wastagePct, unitPrice, priceSource: own !== undefined ? 'user' : 'catalog', amount, tax: map(amount, a => Math.round((a * it.gstPct) / 100)) };
  });

  const withTax = (l: PricedLine) => add(l.amount, l.tax);
  const byStage = STAGES.map(stage => ({ stage, amount: lines.filter(l => l.stage === stage).reduce((s, l) => add(s, withTax(l)), zero()) }));
  const byItemMap = new Map<string, { item: string; name: string; amount: Range }>();
  for (const l of lines) {
    const e = byItemMap.get(l.item) ?? { item: l.item, name: l.name, amount: zero() };
    e.amount = add(e.amount, withTax(l));
    byItemMap.set(l.item, e);
  }
  const subtotal = lines.reduce((s, l) => add(s, l.amount), zero()), tax = lines.reduce((s, l) => add(s, l.tax), zero());
  const contingency = map(add(subtotal, tax), a => Math.round((a * contingencyPct) / 100));
  const total = add(add(subtotal, tax), contingency);
  const { builtUpSqft } = measure(layout, F);

  const notes: string[] = [];
  if (inputs.soilAssumed) notes.push('The soil has not been tested, so the foundation range is wider. A soil test narrows it.');
  if (catalog.placeholder) notes.push('These prices are placeholders for development, not market rates.');
  if (userPricedItems.size) notes.push(`Your own prices are used for: ${[...userPricedItems].map(id => items.get(id)?.name ?? id).join(', ')}.`);

  return {
    catalogVersion: catalog.version, priceDate: catalog.priceDate, stale: days(catalog.priceDate, opts.asOf) > STALE_AFTER_DAYS,
    placeholderPrices: catalog.placeholder, builtUpAreaSqft: Math.round(builtUpSqft), lines, byStage,
    byItem: [...byItemMap.values()].sort((a, b) => b.amount.likely - a.amount.likely),
    subtotal, tax, contingencyPct, contingency, total,
    perSqft: map(total, a => (builtUpSqft > 0 ? Math.round(a / builtUpSqft) : 0)),
    userPricedItems: [...userPricedItems], budget: opts.budget ? compareBudget(opts.budget, total, F.interiorsFactor) : null,
    notes, disclaimer: DISCLAIMER,
  };
}
