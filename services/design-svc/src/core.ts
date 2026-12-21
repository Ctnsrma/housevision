import { createHash, randomUUID } from 'node:crypto';
import { createEvent } from '@housevision/contracts';
import {
  enqueueEvent, getCorrelationId, badRequest, type Queryable, type TxPool, type Logger, type MembershipClient,
} from '@housevision/shared';
import type { LayoutStore } from './store.js';
import type { SiteClient } from './site-client.js';
import type { Config } from './config.js';

export interface Deps {
  pool: TxPool & Queryable;
  logger: Logger;
  membership: MembershipClient;
  site: SiteClient;
  store: LayoutStore;
  config: Pick<Config, 'GENERATION_DAILY_LIMIT' | 'GENERATION_TIMEOUT_S'>;
}

export async function emit(tx: Queryable, type: string, data: Record<string, unknown>, actorId?: string) {
  await enqueueEvent(tx, createEvent({
    type, producer: 'design-svc', correlationId: getCorrelationId() ?? randomUUID(),
    ...(actorId ? { actor: { userId: actorId } } : {}), data,
  }));
}

/** Serialise writers per project (queue checks, selection). */
export const lockProject = (tx: Queryable, projectId: string) => tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [projectId]);

/**
 * A stable UUID (v5 layout, SHA-1) from its parts. Ids of stored candidates derive from the run and candidate,
 * so a redelivered result writes the same MongoDB documents instead of orphans.
 */
export function stableUuid(...parts: string[]): string {
  const h = createHash('sha1').update(parts.join('\u0000')).digest();
  h[6] = (h[6] & 0x0f) | 0x50;
  h[8] = (h[8] & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString('hex');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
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
