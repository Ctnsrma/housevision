import { applyMembershipEvent, idempotentHandler, MEMBERSHIP_EVENTS, type TxPool } from '@housevision/shared';
import type { ReviewService } from './reviews.js';

export const CONSUMER = 'collab-svc';
export const BINDINGS = ['design.version_saved', ...MEMBERSHIP_EVENTS];

/** One idempotent handler for the service queue, dispatching by event type (outbox + idempotent consumers, ADR-001). */
export function eventHandler(pool: TxPool, reviews: ReviewService) {
  return idempotentHandler({
    pool, consumer: CONSUMER,
    handle: async (evt, tx) => {
      await applyMembershipEvent(tx, evt); // the membership copy (ADR-030)
      switch (evt.type) {
        case 'design.version_saved': return reviews.onVersionSaved(tx, evt.data as never);
        case 'member.removed': return reviews.onMemberRemoved(tx, evt.data as never);
        default: return; // not ours; the binding list keeps this rare
      }
    },
  });
}
