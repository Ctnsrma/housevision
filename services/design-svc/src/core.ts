import { randomUUID } from 'node:crypto';
import { createEvent } from '@housevision/contracts';
import {
  enqueueEvent, getCorrelationId, badRequest, type Queryable, type TxPool, type Logger, type MembershipAccess,
} from '@housevision/shared';
import type { LayoutStore } from './store.js';
import type { SiteClient } from './site-client.js';
import type { EstimationClient } from './estimation-client.js';
import type { Config } from './config.js';

/** A saved command, for the people viewing the design (schemas/realtime.v1.json#/$defs/liveChange). */
export interface LiveChange { type: 'change'; projectId: string; designId: string; revision: number; command: unknown; actorId: string; clientId?: string; at: string }
export interface LivePublisher { publish(change: LiveChange): Promise<void> }

export interface Deps {
  pool: TxPool & Queryable;
  logger: Logger;
  /** Viewing reads the local copy (`read`); changes ask project-svc (`get`). ADR-030. */
  membership: MembershipAccess;
  site: SiteClient;
  /** Optional: without it, generation scores budget by wall length. */
  estimation?: EstimationClient;
  store: LayoutStore;
  /** Optional: publishes each saved command for realtime-gateway (ADR-028). Never fails an edit. */
  live?: LivePublisher;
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

export { stableUuid } from '@housevision/shared';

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
