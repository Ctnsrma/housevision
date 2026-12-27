import { randomUUID } from 'node:crypto';
import { createEvent } from '@housevision/contracts';
import { enqueueEvent, getCorrelationId, type Logger, type Queryable, type TxPool } from '@housevision/shared';
import type { Config } from './config.js';
import type { PaymentProvider } from './provider.js';

export interface Deps {
  pool: TxPool & Queryable;
  logger: Logger;
  config: Config;
  provider: PaymentProvider;
  now?: () => Date;
}

export type PlanId = 'free' | 'pro' | 'professional';
export type Period = 'monthly' | 'annual';
export interface Entitlements {
  maxActiveProjects: number; maxCollaborators: number; generationsPerDay: number; aiMessagesPerMonth: number; exportFormats: string[];
}

export async function emit(tx: Queryable, type: string, data: Record<string, unknown>, actorId?: string) {
  await enqueueEvent(tx, createEvent({
    type, producer: 'billing-svc', correlationId: getCorrelationId() ?? randomUUID(),
    ...(actorId ? { actor: { userId: actorId } } : {}), data,
  }));
}

export async function idempotent<T>(tx: Queryable, userId: string, key: string): Promise<T | undefined> {
  const { rows } = await tx.query<{ response: T }>('SELECT response FROM idempotency_keys WHERE user_id = $1 AND key = $2', [userId, key]);
  return rows[0]?.response;
}
export const remember = (tx: Queryable, userId: string, key: string, response: unknown) =>
  tx.query('INSERT INTO idempotency_keys (user_id, key, response) VALUES ($1, $2, $3)', [userId, key, JSON.stringify(response)]);

/** One writer at a time per user's billing. */
export const lockUser = (tx: Queryable, userId: string) => tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`billing:${userId}`]);

export async function ledger(tx: Queryable, e: { userId: string; kind: string; orderId?: string | null; amountPaise?: number; details?: object; actorId?: string | null; at?: Date }) {
  await tx.query(
    'INSERT INTO ledger (id, user_id, kind, order_id, amount_paise, details, actor_id, at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
    [randomUUID(), e.userId, e.kind, e.orderId ?? null, e.amountPaise ?? 0, JSON.stringify(e.details ?? {}), e.actorId ?? null, e.at ?? new Date()]);
}

/** One calendar month or year later, in UTC; the 31st becomes the month's last day. */
export function addPeriod(from: Date, period: Period): Date {
  const d = new Date(from);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  if (period === 'monthly') d.setUTCMonth(d.getUTCMonth() + 1); else d.setUTCFullYear(d.getUTCFullYear() + 1);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d;
}

/** Prices include GST: the taxable part is total / (1 + rate), rounded to the paisa; GST is the rest (FR-BIL-14). */
export function gstSplit(totalPaise: number, rateBp: number) {
  const taxable = Math.round((totalPaise * 10_000) / (10_000 + rateBp));
  return { taxablePaise: taxable, gstPaise: totalPaise - taxable };
}

/** The unused value of a period at `now`, by time left (FR-BIL-16). */
export function unusedValue(pricePaise: number, start: Date, end: Date, now: Date): number {
  const total = end.getTime() - start.getTime();
  if (total <= 0 || now >= end) return 0;
  return Math.round((pricePaise * Math.min(total, end.getTime() - now.getTime())) / total);
}

export const rupees = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
