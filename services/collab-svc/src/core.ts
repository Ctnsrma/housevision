import { randomUUID } from 'node:crypto';
import { createEvent } from '@housevision/contracts';
import { conflict, enqueueEvent, limitedProject, getCorrelationId, type Logger, type Membership, type MembershipAccess, type Queryable, type Role, type TxPool } from '@housevision/shared';
import type { Upstream } from './upstream.js';

export interface Deps {
  pool: TxPool & Queryable;
  logger: Logger;
  /** Viewing reads the local copy (`read`); changes ask project-svc (`get`). ADR-030. */
  membership: MembershipAccess;
  upstream: Upstream;
}

/** ROLES.md Matrix 1b: every member comments; only the Owner submits for review. */
export const CAN_COMMENT = ['owner', 'architect', 'designer', 'technician', 'viewer'] as const satisfies readonly Role[];

/**
 * Comments stay open on an approved project (Matrix 3 forbids edits to the design, not discussion), but archived and
 * trashed projects are read-only.
 */
export function active(m: Membership) {
  if (m.state !== 'active') throw conflict(`project is ${m.state}; restore it first`);
  if (m.limited) throw limitedProject(); // FR-BIL-18
  return m;
}

export async function emit(tx: Queryable, type: string, data: Record<string, unknown>, actorId?: string) {
  await enqueueEvent(tx, createEvent({
    type, producer: 'collab-svc', correlationId: getCorrelationId() ?? randomUUID(),
    ...(actorId ? { actor: { userId: actorId } } : {}), data,
  }));
}

export async function idempotent<T>(tx: Queryable, userId: string, key: string): Promise<T | undefined> {
  const { rows } = await tx.query<{ response: T }>('SELECT response FROM idempotency_keys WHERE user_id = $1 AND key = $2', [userId, key]);
  return rows[0]?.response;
}
export const remember = (tx: Queryable, userId: string, key: string, response: unknown) =>
  tx.query('INSERT INTO idempotency_keys (user_id, key, response) VALUES ($1, $2, $3)', [userId, key, JSON.stringify(response)]);

/** Serialise writers per project (one open review). */
export const lockProject = (tx: Queryable, projectId: string) => tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [projectId]);
