import { randomUUID } from 'node:crypto';
import { createEvent } from '@housevision/contracts';
import { enqueueEvent, getCorrelationId, badRequest, type Queryable, type TxPool, type Logger, type MembershipAccess, type Role } from '@housevision/shared';
import type { Catalogs } from './catalogs.js';
import type { Upstream } from './upstream.js';

export interface Deps {
  pool: TxPool & Queryable;
  logger: Logger;
  /** Viewing reads the local copy (`read`); changes ask project-svc (`get`). ADR-030. */
  membership: MembershipAccess;
  upstream: Upstream;
  catalogs: Catalogs;
  /** Injected so tests can move the clock; prices go stale after 90 days (FR-EST-09). */
  now?: () => Date;
}

/** ROLES.md Matrix 1c. */
export const CAN_ESTIMATE = ['owner', 'architect', 'designer', 'technician'] as const satisfies readonly Role[];
export const CAN_SET_PRICES = ['owner', 'technician'] as const satisfies readonly Role[];

export const today = (d: Deps) => (d.now?.() ?? new Date()).toISOString().slice(0, 10);

export async function emit(tx: Queryable, type: string, data: Record<string, unknown>, actorId?: string) {
  await enqueueEvent(tx, createEvent({
    type, producer: 'estimation-svc', correlationId: getCorrelationId() ?? randomUUID(),
    ...(actorId ? { actor: { userId: actorId } } : {}), data,
  }));
}

/** Keyset cursor over (created_at, id), newest first. */
export const encodeCursor = (at: Date, id: string) => Buffer.from(`${at.toISOString()}|${id}`).toString('base64url');
export function decodeCursor(c: string): { at: Date; id: string } {
  const [iso, id] = Buffer.from(c, 'base64url').toString().split('|');
  const at = new Date(iso ?? '');
  if (Number.isNaN(at.getTime()) || !/^[0-9a-f-]{36}$/.test(id ?? '')) throw badRequest('invalid cursor');
  return { at, id };
}

export async function idempotent<T>(tx: Queryable, userId: string, key: string): Promise<T | undefined> {
  const { rows } = await tx.query<{ response: T }>('SELECT response FROM idempotency_keys WHERE user_id = $1 AND key = $2', [userId, key]);
  return rows[0]?.response;
}
export const remember = (tx: Queryable, userId: string, key: string, response: unknown) =>
  tx.query('INSERT INTO idempotency_keys (user_id, key, response) VALUES ($1, $2, $3)', [userId, key, JSON.stringify(response)]);
