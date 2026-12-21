import { idempotentHandler, type TxPool } from '@housevision/shared';
import type { GenerationService, CompletedData, FailedData, RequirementSavedData } from './requests.js';

export const CONSUMER = 'design-svc';
export const BINDINGS = ['generation.completed', 'generation.failed', 'requirement.version_saved'];

/** One idempotent handler for the service queue, dispatching by event type (outbox + idempotent consumers, ADR-001). */
export function eventHandler(pool: TxPool, generation: GenerationService) {
  return idempotentHandler({
    pool, consumer: CONSUMER,
    handle: async (evt, tx) => {
      switch (evt.type) {
        case 'generation.completed': return generation.onCompleted(evt as never, tx);
        case 'generation.failed': return generation.onFailed(evt as never, tx);
        case 'requirement.version_saved': return generation.onRequirementSaved(evt as never, tx);
        default: return; // not ours; the binding list keeps this rare
      }
    },
  });
}
export type { CompletedData, FailedData, RequirementSavedData };
