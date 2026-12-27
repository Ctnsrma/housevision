import { validateEvent, type EventEnvelope } from '@housevision/contracts';
import { applyMembershipEvent, idempotentHandler, MEMBERSHIP_EVENTS, NonRetryableError, type TxPool } from '@housevision/shared';
import type { GenerationService, CompletedData, FailedData, RequirementSavedData } from './requests.js';
import { onReviewEvent } from './designs.js';
import { applyPlanEvent, PLAN_EVENTS } from './plan-limits.js';

export const CONSUMER = 'design-svc';
export const BINDINGS = ['generation.completed', 'generation.failed', 'generation.progress', 'requirement.version_saved', 'review.requested', 'review.closed', 'design.version_approved', ...PLAN_EVENTS, ...MEMBERSHIP_EVENTS];

/** One idempotent handler for the service queue, dispatching by event type (outbox + idempotent consumers, ADR-001). */
export function eventHandler(pool: TxPool, generation: GenerationService) {
  const once = idempotentHandler({
    pool, consumer: CONSUMER,
    handle: async (evt, tx) => {
      switch (evt.type) {
        case 'generation.completed': return generation.onCompleted(evt as never, tx);
        case 'generation.failed': return generation.onFailed(evt as never, tx);
        case 'requirement.version_saved': return generation.onRequirementSaved(evt as never, tx);
        case 'review.requested': case 'review.closed': case 'design.version_approved': return onReviewEvent(tx, evt.type, evt.data as never);
        case 'plan.updated': case 'subscription.changed': return applyPlanEvent(tx, evt);
        default: await applyMembershipEvent(tx, evt); // the membership copy (ADR-030); anything else is not ours
      }
    },
  });
  return async (message: unknown): Promise<'processed' | 'duplicate'> => {
    if ((message as { type?: unknown } | null)?.type === 'generation.progress') {
      const v = validateEvent(message);
      if (!v.ok) throw new NonRetryableError(`invalid event: ${v.errors.join('; ')}`);
      await generation.onProgress((message as EventEnvelope<Parameters<GenerationService['onProgress']>[0]>).data);
      return 'processed';
    }
    return once(message);
  };
}
export type { CompletedData, FailedData, RequirementSavedData };
