import { randomUUID } from 'node:crypto';
import { createEvent } from '@housevision/contracts';
import { enqueueEvent, getCorrelationId, badRequest, type Queryable, type TxPool, type Logger } from '@housevision/shared';
import type { MembershipAccess } from '@housevision/shared';
import type { RuleSets } from './rules.js';

export interface Deps {
  pool: TxPool & Queryable;
  logger: Logger;
  /** Viewing reads the local copy (`read`); changes ask project-svc (`get`). ADR-030. */
  membership: MembershipAccess;
  rules: RuleSets;
}

export async function emit(tx: Queryable, type: string, data: Record<string, unknown>, actorId?: string) {
  await enqueueEvent(tx, createEvent({
    type, producer: 'site-svc', correlationId: getCorrelationId() ?? randomUUID(),
    ...(actorId ? { actor: { userId: actorId } } : {}), data,
  }));
}

/** Serialise writers per project so version numbers are gap-free and ordered. */
export const lockProject = (tx: Queryable, projectId: string) => tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [projectId]);

export const encodeCursor = (v: number) => Buffer.from(String(v)).toString('base64url');
export function decodeCursor(c: string): number {
  const n = Number(Buffer.from(c, 'base64url').toString());
  if (!Number.isInteger(n) || n < 1 || n > 2_147_483_647) throw badRequest('invalid cursor');
  return n;
}
