import type { EventEnvelope } from '@housevision/contracts';
import { applyMembershipEvent, idempotentHandler, MEMBERSHIP_EVENTS, type Queryable, type TxPool } from '@housevision/shared';
import type { ExportService } from './exports.js';
import { applyPlanEvent, PLAN_EVENTS } from './plans.js';

export const CONSUMER = 'export-worker';
export const QUEUE = 'export-worker.events';
export const BINDINGS = ['export.requested', ...PLAN_EVENTS, ...MEMBERSHIP_EVENTS];

/** One idempotent handler for the service queue, dispatching by event type (outbox + idempotent consumers, ADR-001). */
export function eventHandler(pool: TxPool & Queryable, exports: ExportService) {
  return idempotentHandler({
    pool, consumer: CONSUMER,
    handle: async (evt: EventEnvelope<Record<string, unknown>>, tx) => {
      const d = evt.data as { exportId?: string; projectId?: string; userId?: string };
      switch (evt.type) {
        case 'export.requested': return exports.make(d.exportId!, tx);
        case 'plan.updated': case 'subscription.changed': return applyPlanEvent(tx, evt);
        case 'project.deleted':
          await applyMembershipEvent(tx, evt);
          await exports.onProjectDeleted(d.projectId!);
          return;
        case 'user.deletion.requested':
          await applyMembershipEvent(tx, evt);
          await exports.onUserDeleted(d.userId!);
          return;
        default: await applyMembershipEvent(tx, evt); // the membership copy (ADR-030)
      }
    },
  });
}
