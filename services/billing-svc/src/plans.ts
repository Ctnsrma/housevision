import { inTransaction, notFound, validationFailed, type AuthUser, type Queryable } from '@housevision/shared';
import { emit, rupees, type Deps, type Entitlements, type Period, type PlanId } from './core.js';

interface PlanRow { id: PlanId; name: string; rank: number; monthly_paise: string; annual_paise: string; limits: Entitlements; version: number; updated_at: Date }
export interface Plan { id: PlanId; name: string; rank: number; monthlyPaise: number; annualPaise: number; limits: Entitlements; version: number; updatedAt: string }

const view = (r: PlanRow): Plan => ({
  id: r.id, name: r.name, rank: r.rank, monthlyPaise: Number(r.monthly_paise), annualPaise: Number(r.annual_paise), limits: r.limits, version: r.version,
  updatedAt: r.updated_at.toISOString(),
});

export const priceOf = (p: Plan, period: Period) => (period === 'monthly' ? p.monthlyPaise : p.annualPaise);

/** FR-BIL-01, 02, 05. Prices include GST. */
export class Plans {
  constructor(private readonly d: Deps) {}

  async list(db: Queryable = this.d.pool): Promise<Plan[]> {
    const { rows } = await db.query<PlanRow>('SELECT * FROM plans ORDER BY rank');
    return rows.map(view);
  }

  async get(id: PlanId, db: Queryable = this.d.pool): Promise<Plan> {
    const { rows } = await db.query<PlanRow>('SELECT * FROM plans WHERE id = $1', [id]);
    if (!rows[0]) throw notFound('plan not found');
    return view(rows[0]);
  }

  /**
   * FR-BIL-02, FR-ADM-18 (super admin): new prices and limits apply from now. Paid periods keep the price they were
   * paid at; renewals charge the new price. Every service hears the new limits (plan.updated); the change is audited.
   */
  async update(admin: AuthUser, id: PlanId, b: { name?: string; monthlyPaise: number; annualPaise: number; limits: Entitlements; reason?: string }): Promise<Plan> {
    if (id === 'free' && (b.monthlyPaise !== 0 || b.annualPaise !== 0)) throw validationFailed([{ path: 'monthlyPaise', message: 'the Free plan costs nothing' }]);
    if (id !== 'free' && (b.monthlyPaise < 100 || b.annualPaise < 100)) throw validationFailed([{ path: 'monthlyPaise', message: 'a paid plan costs at least ₹1' }]);
    return inTransaction(this.d.pool, async tx => {
      const before = await this.get(id, tx);
      const { rows } = await tx.query<PlanRow>(
        `UPDATE plans SET name = coalesce($2, name), monthly_paise = $3, annual_paise = $4, limits = $5, version = version + 1, updated_at = now(), updated_by = $6
         WHERE id = $1 RETURNING *`, [id, b.name ?? null, b.monthlyPaise, b.annualPaise, JSON.stringify(b.limits), admin.userId]);
      const after = view(rows[0]);
      await emit(tx, 'plan.updated', { planId: id, version: after.version, entitlements: after.limits });
      await emit(tx, 'admin.action', {
        action: 'plan.updated', target: { type: 'plan', id, label: after.name },
        summary: `${after.name}: ${rupees(after.monthlyPaise)}/month, ${rupees(after.annualPaise)}/year; ${after.limits.maxActiveProjects} projects, ${after.limits.maxCollaborators} collaborators`,
        ...(b.reason ? { reason: b.reason } : {}),
        before: { monthlyPaise: before.monthlyPaise, annualPaise: before.annualPaise, limits: before.limits },
        after: { monthlyPaise: after.monthlyPaise, annualPaise: after.annualPaise, limits: after.limits },
      }, admin.userId);
      return after;
    });
  }

  /** Every plan's limits, on start-up: services that started later, or lost an event, catch up. Older versions are ignored. */
  async publishAll(): Promise<void> {
    await inTransaction(this.d.pool, async tx => {
      for (const p of await this.list(tx)) await emit(tx, 'plan.updated', { planId: p.id, version: p.version, entitlements: p.limits });
    });
  }
}
