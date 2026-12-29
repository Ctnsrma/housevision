import type { EventEnvelope } from '@housevision/contracts';
import type { Queryable } from '@housevision/shared';

/** The billing events the Owner's export formats are kept from (ADR-031, FR-EXP-23). */
export const PLAN_EVENTS = ['plan.updated', 'subscription.changed'];

interface Entitled { planId: string; version?: number; userId?: string; entitlements: { exportFormats: string[] } }

export async function applyPlanEvent(tx: Queryable, evt: EventEnvelope<Record<string, unknown>>) {
  const d = evt.data as unknown as Entitled;
  const formats = JSON.stringify(d.entitlements.exportFormats);
  if (evt.type === 'subscription.changed') {
    await tx.query(
      `INSERT INTO owner_plans (user_id, plan_id, formats, event_at) VALUES ($1, $2, $3, $4)
       ON CONFLICT (user_id) DO UPDATE SET plan_id = EXCLUDED.plan_id, formats = EXCLUDED.formats, event_at = EXCLUDED.event_at
       WHERE owner_plans.event_at < EXCLUDED.event_at`, [d.userId, d.planId, formats, evt.occurredAt]);
  } else if (evt.type === 'plan.updated') {
    const r = await tx.query(
      `INSERT INTO plan_formats (plan_id, version, formats) VALUES ($1, $2, $3)
       ON CONFLICT (plan_id) DO UPDATE SET version = EXCLUDED.version, formats = EXCLUDED.formats
       WHERE plan_formats.version < EXCLUDED.version`, [d.planId, d.version, formats]);
    if (r.rowCount) await tx.query('UPDATE owner_plans SET formats = $2 WHERE plan_id = $1', [d.planId, formats]);
  }
}

/** The Owner's plan; without one, Free as billing-svc announced it; before billing ever spoke, the configured formats. */
export async function ownerPlan(db: Queryable, ownerId: string | undefined, fallback: string[]): Promise<{ planId: string; formats: string[] }> {
  const { rows } = await db.query<{ plan_id: string; formats: string[] }>(
    `SELECT plan_id, formats FROM (SELECT 1 AS k, plan_id, formats FROM owner_plans WHERE user_id = $1
       UNION ALL SELECT 2, plan_id, formats FROM plan_formats WHERE plan_id = 'free') x ORDER BY k LIMIT 1`, [ownerId ?? null]);
  return rows[0] ? { planId: rows[0].plan_id, formats: rows[0].formats } : { planId: 'free', formats: fallback };
}
