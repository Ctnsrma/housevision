import { randomUUID } from 'node:crypto';
import { createEvent } from '@housevision/contracts';
import { getCorrelationId } from './correlation.js';
import { enqueueEvent } from './outbox.js';
import type { Queryable } from './db.js';

export type AdminActionType = 'rule_set.published' | 'price_catalog.published' | 'user.deactivated' | 'user.reactivated' | 'user.roles_changed' | 'user.two_factor_reset';

export interface AdminAction {
  producer: string;
  actorId: string;
  action: AdminActionType;
  target: { type: 'rule_set' | 'price_catalog' | 'user'; id: string; label?: string };
  summary: string;
  reason?: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
}

/**
 * Record an admin action (FR-ADM-03) in the caller's transaction: the change and its audit event commit together,
 * so there is never a change without its log entry. admin-bff consumes `admin.action` into the permanent log.
 */
export async function enqueueAdminAction(tx: Queryable, a: AdminAction): Promise<void> {
  const { producer, actorId, ...data } = a;
  await enqueueEvent(tx, createEvent({
    type: 'admin.action', producer, correlationId: getCorrelationId() ?? randomUUID(), actor: { userId: actorId },
    data: Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined)),
  }));
}
