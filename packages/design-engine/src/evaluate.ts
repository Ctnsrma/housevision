import type { Layout, RuleSet, ValidationResult } from './types';
import { validate, type ValidateOptions } from './validate';
import { score, type Priority, type Scores } from './generator';
import type { Metrics } from './metrics';

/** What a design is judged by: fixed by the run that produced it. Plain JSON, so the editor can use it too. */
export interface EvaluationContext {
  rules: RuleSet;
  options: ValidateOptions;
  weights: Partial<Record<Priority, number>>;
  parkingArea: number;
}
export interface DesignEvaluation { validation: ValidationResult; scores: Scores; metrics: Metrics }

/**
 * Checks and scores after an edit (FR-EDT-38, 41). The editor runs this for instant feedback and design-svc runs
 * the same code on save; only the service's answer is stored.
 */
export function evaluate(layout: Layout, c: EvaluationContext): DesignEvaluation {
  const { scores, metrics } = score(layout, c.weights, { parkingArea: c.parkingArea });
  return { validation: validate(layout, c.rules, c.options), scores, metrics };
}
