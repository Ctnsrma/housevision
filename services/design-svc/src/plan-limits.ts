import type { EventEnvelope } from '@housevision/contracts';
import type { Queryable } from '@housevision/shared';

/** The billing events the generation limit is kept from (ADR-031). */
export const PLAN_EVENTS = ['plan.updated', 'subscription.changed'];

export async function applyPlanEvent(tx: Queryable, evt: EventEnvelope<Record<string, unknown>>) {
  if (evt.type === 'subscription.changed') {
    const d = evt.data as { userId: string; planId: string; entitlements: { generationsPerDay: number } };
    await tx.query(
      `INSERT INTO owner_plans (user_id, plan_id, generations_per_day, event_at) VALUES ($1, $2, $3, $4)
       ON CONFLICT (user_id) DO UPDATE SET plan_id = EXCLUDED.plan_id, generations_per_day = EXCLUDED.generations_per_day, event_at = EXCLUDED.event_at
       WHERE owner_plans.event_at < EXCLUDED.event_at`, [d.userId, d.planId, d.entitlements.generationsPerDay, evt.occurredAt]);
  } else if (evt.type === 'plan.updated') {
    const d = evt.data as { planId: string; version: number; entitlements: { generationsPerDay: number } };
    const r = await tx.query(
      `INSERT INTO plan_limits (plan_id, version, generations_per_day) VALUES ($1, $2, $3)
       ON CONFLICT (plan_id) DO UPDATE SET version = EXCLUDED.version, generations_per_day = EXCLUDED.generations_per_day
       WHERE plan_limits.version < EXCLUDED.version`, [d.planId, d.version, d.entitlements.generationsPerDay]);
    if (r.rowCount) await tx.query('UPDATE owner_plans SET generations_per_day = $2 WHERE plan_id = $1', [d.planId, d.entitlements.generationsPerDay]);
  }
}

/** The Owner's plan; without one, Free as billing-svc announced it; before billing ever spoke, the configured value. */
export async function generationsPerDay(db: Queryable, ownerId: string, fallback: number): Promise<number> {
  const { rows } = await db.query<{ n: number }>(
    `SELECT n FROM (SELECT 1 AS k, generations_per_day AS n FROM owner_plans WHERE user_id = $1
       UNION ALL SELECT 2, generations_per_day FROM plan_limits WHERE plan_id = 'free') x ORDER BY k LIMIT 1`, [ownerId]);
  return rows[0]?.n ?? fallback;
}
