import type { Layout } from '@housevision/design-engine';
import { estimate } from './price';
import type { Budget, EstimateInputs, PriceCatalog } from './types';

/** What the generator needs to price candidate layouts (FR-EST-28). estimation-svc builds it; it travels in the job. */
export interface CostModel {
  catalog: PriceCatalog;
  userPrices: Record<string, number>;
  inputs: EstimateInputs;
  budget: Budget | null;
  contingencyPct: number;
}

/**
 * Budget score 0..1 from the likely cost against the comparable budget (the same comparison an estimate shows).
 * A smooth curve, not a cut-off: 0.5 at exactly the budget, about 0.88 at 70% of it and 0.12 at 130%, and a cheaper
 * design always scores a little higher, so the search still prefers it when every design fits.
 */
export function budgetScore(likelyPaise: number, comparablePaise: number): number {
  if (comparablePaise <= 0) return 0;
  return 1 / (1 + Math.exp((likelyPaise / comparablePaise - 1) / 0.15));
}

/** The part of the budget that pays for construction; interiors are taken out first, as in the estimate (FR-REQ-08). */
export function comparableBudget(b: Budget, interiorsFactor: number): number {
  return Math.round(b.includesInteriors ? b.budgetPaise / interiorsFactor : b.budgetPaise);
}

/**
 * The generator's cost hook: layout -> { likely total in paise, budget score }. Uses the same estimate() as the saved
 * estimate, so a design's generation score and its later estimate agree. Returns null without a budget, and the
 * generator then keeps its wall-length score.
 */
export function costScorer(model: CostModel): ((layout: Layout) => { likelyPaise: number; score: number }) | null {
  if (!model.budget || model.budget.budgetPaise <= 0) return null;
  const comparable = comparableBudget(model.budget, model.catalog.factors.interiorsFactor);
  const opts = { contingencyPct: model.contingencyPct, userPrices: model.userPrices, asOf: model.catalog.priceDate };
  return layout => {
    const likelyPaise = estimate(layout, model.inputs, model.catalog, opts).total.likely;
    return { likelyPaise, score: budgetScore(likelyPaise, comparable) };
  };
}
