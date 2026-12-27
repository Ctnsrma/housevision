import { randomUUID } from 'node:crypto';
import {
  conflict, inTransaction, notFound, ProblemError, unauthorized, validationFailed, type AuthUser, type Queryable,
} from '@housevision/shared';
import {
  addPeriod, emit, gstSplit, idempotent, ledger, lockUser, remember, rupees, unusedValue,
  type Deps, type Period, type PlanId,
} from './core.js';
import { priceOf, type Plan, type Plans } from './plans.js';
import { EVENT_ID_HEADER, SIGNATURE_HEADER, parseWebhook, verifySignature, type WebhookPayment } from './provider.js';

interface SubRow {
  user_id: string; plan_id: PlanId; period: Period | null; source: 'free' | 'paid' | 'trial' | 'complimentary'; status: 'active' | 'grace';
  current_period_start: Date | null; current_period_end: Date | null; cancel_at_period_end: boolean;
  scheduled_plan_id: PlanId | null; scheduled_period: Period | null; grace_until: Date | null; next_retry_at: Date | null;
}
interface OrderRow {
  id: string; user_id: string; kind: 'new' | 'upgrade' | 'renewal'; plan_id: PlanId; period: Period; amount_paise: string;
  period_start: Date; period_end: Date; status: 'created' | 'paid' | 'failed' | 'superseded'; provider: string;
  provider_order_id: string | null; checkout_url: string | null; provider_payment_id: string | null; method: string | null;
  failure_reason: string | null; created_at: Date; paid_at: Date | null;
}
interface InvoiceRow {
  id: string; number: string; user_id: string; order_id: string; issued_at: Date; billed_to: { name: string | null; email: string | null; gstin: string | null };
  description: string; taxable_paise: string; gst_paise: string; gst_rate_bp: number; total_paise: string; refunded_paise: string;
}

export interface SubscriptionView {
  planId: PlanId; source: SubRow['source']; status: SubRow['status']; period: Period | null;
  currentPeriodStart: string | null; currentPeriodEnd: string | null; cancelAtPeriodEnd: boolean;
  scheduledPlanId: PlanId | null; scheduledPeriod: Period | null; graceUntil: string | null;
}
const iso = (d: Date | null) => (d ? d.toISOString() : null);
const subView = (s: SubRow | undefined): SubscriptionView => s ? {
  planId: s.plan_id, source: s.source, status: s.status, period: s.period, currentPeriodStart: iso(s.current_period_start),
  currentPeriodEnd: iso(s.current_period_end), cancelAtPeriodEnd: s.cancel_at_period_end, scheduledPlanId: s.scheduled_plan_id,
  scheduledPeriod: s.scheduled_period, graceUntil: iso(s.grace_until),
} : {
  planId: 'free', source: 'free', status: 'active', period: null, currentPeriodStart: null, currentPeriodEnd: null,
  cancelAtPeriodEnd: false, scheduledPlanId: null, scheduledPeriod: null, graceUntil: null,
};
const orderView = (o: OrderRow) => ({
  id: o.id, kind: o.kind, planId: o.plan_id, period: o.period, amountPaise: Number(o.amount_paise), status: o.status,
  periodStart: o.period_start.toISOString(), periodEnd: o.period_end.toISOString(), checkoutUrl: o.status === 'created' ? o.checkout_url : null,
  method: o.method, failureReason: o.failure_reason, createdAt: o.created_at.toISOString(), paidAt: iso(o.paid_at),
});
const invoiceView = (i: InvoiceRow) => ({
  id: i.id, number: i.number, orderId: i.order_id, issuedAt: i.issued_at.toISOString(), billedTo: i.billed_to, description: i.description,
  taxablePaise: Number(i.taxable_paise), gstPaise: Number(i.gst_paise), gstRateBp: i.gst_rate_bp, totalPaise: Number(i.total_paise),
  refundedPaise: Number(i.refunded_paise),
});
const PERIOD_LABEL: Record<Period, string> = { monthly: 'monthly', annual: 'annual' };
const date = (d: Date) => d.toISOString().slice(0, 10);
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Subscriptions, payments, invoices and the ledger (FR-BIL-03..27, ADR-031). */
export class Billing {
  private readonly now: () => Date;
  constructor(private readonly d: Deps, private readonly plans: Plans) { this.now = d.now ?? (() => new Date()); }

  private async sub(db: Queryable, userId: string, lock = false) {
    const { rows } = await db.query<SubRow>(`SELECT * FROM subscriptions WHERE user_id = $1 ${lock ? 'FOR UPDATE' : ''}`, [userId]);
    return rows[0];
  }

  private isPaidActive(s: SubRow | undefined): s is SubRow & { period: Period; current_period_start: Date; current_period_end: Date } {
    return !!s && s.source === 'paid' && s.status === 'active' && !!s.period && !!s.current_period_end && s.current_period_end > this.now();
  }

  // ------------------------------------------------------------------ the user's view (FR-BIL-04)

  async me(user: AuthUser) {
    const [s, c] = await Promise.all([
      this.sub(this.d.pool, user.userId),
      this.d.pool.query<{ gstin: string | null; billing_name: string | null; trial_used: boolean }>('SELECT gstin, billing_name, trial_used FROM customers WHERE user_id = $1', [user.userId]),
    ]);
    const plan = await this.plans.get(s?.plan_id ?? 'free');
    const customer = c.rows[0];
    return {
      plan, subscription: subView(s),
      trialAvailable: !customer?.trial_used && (!s || s.source === 'free'),
      billingDetails: { billingName: customer?.billing_name ?? null, gstin: customer?.gstin ?? null },
    };
  }

  /** FR-BIL-14: the GSTIN printed on later invoices. */
  async setBillingDetails(user: AuthUser, b: { billingName?: string | null; gstin?: string | null }) {
    await this.d.pool.query(
      `INSERT INTO customers (user_id, billing_name, gstin) VALUES ($1, $2, $3)
       ON CONFLICT (user_id) DO UPDATE SET billing_name = EXCLUDED.billing_name, gstin = EXCLUDED.gstin, updated_at = now()`,
      [user.userId, b.billingName ?? null, b.gstin ?? null]);
    return this.me(user);
  }

  // ------------------------------------------------------------------ changing plan (FR-BIL-06, 16, 17, 19, 11)

  /**
   * FR-BIL-06, 16: a new paid plan, or an upgrade. An upgrade within the same billing period keeps the period end and
   * charges the difference for the time left; switching to annual starts a new year, less what is left of the month.
   * The plan changes only when the provider confirms the payment (FR-BIL-09).
   */
  async checkout(user: AuthUser, b: { planId: PlanId; period: Period }, key: string) {
    if (b.planId === 'free') throw validationFailed([{ path: 'planId', message: 'to move to Free, cancel the paid plan' }]);
    const prior = await idempotent<object>(this.d.pool, user.userId, key);
    if (prior) return prior;
    return inTransaction(this.d.pool, async tx => {
      const again = await idempotent<object>(tx, user.userId, key);
      if (again) return again;
      await lockUser(tx, user.userId);
      const s = await this.sub(tx, user.userId, true);
      const target = await this.plans.get(b.planId, tx);
      const now = this.now();
      let kind: 'new' | 'upgrade' = 'new', start = now, end = addPeriod(now, b.period), amount = priceOf(target, b.period);
      if (this.isPaidActive(s)) {
        const current = await this.plans.get(s.plan_id, tx);
        if (s.plan_id === b.planId && s.period === b.period) throw conflict('you already have this plan');
        const down = target.rank < current.rank || (target.rank === current.rank && b.period === 'monthly');
        if (down) throw conflict('a downgrade takes effect at the end of the paid period; schedule it instead');
        kind = 'upgrade';
        if (s.period === b.period) {
          start = s.current_period_start; end = s.current_period_end;
          amount = unusedValue(priceOf(target, b.period), start, end, now) - unusedValue(priceOf(current, s.period), start, end, now);
        } else {
          amount = priceOf(target, b.period) - unusedValue(priceOf(current, s.period), s.current_period_start, s.current_period_end, now);
        }
      }
      // Any open order, a pending renewal included: a late webhook for it must not undo this plan.
      await tx.query(`UPDATE orders SET status = 'superseded' WHERE user_id = $1 AND status = 'created'`, [user.userId]);
      let out: object;
      if (amount < 100) { // under ₹1 left to pay: no payment to ask for
        await this.activate(tx, user.userId, { planId: b.planId, period: b.period, start, end, source: 'paid' }, s, { reason: kind, proratedPaise: Math.max(0, amount) });
        out = { applied: true, amountPaise: 0 };
      } else {
        const id = randomUUID();
        const created = await this.d.provider.createOrder({ amountPaise: amount, receipt: id, userId: user.userId });
        const { rows } = await tx.query<OrderRow>(
          `INSERT INTO orders (id, user_id, kind, plan_id, period, amount_paise, period_start, period_end, status, provider, provider_order_id, checkout_url)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'created', $9, $10, $11) RETURNING *`,
          [id, user.userId, kind, b.planId, b.period, amount, start, end, this.d.provider.name, created.providerOrderId, created.checkoutUrl]);
        out = { applied: false, ...orderView(rows[0]), ...gstSplit(amount, this.d.config.GST_RATE_BP) };
      }
      await remember(tx, user.userId, key, out);
      return out;
    });
  }

  async order(user: AuthUser, id: string) {
    const { rows } = await this.d.pool.query<OrderRow>('SELECT * FROM orders WHERE id = $1 AND user_id = $2', [id, user.userId]);
    if (!rows[0]) throw notFound('order not found');
    return orderView(rows[0]);
  }

  /** FR-BIL-17: a cheaper plan (or monthly instead of annual) from the end of the paid period; nothing is charged now. */
  async scheduleDowngrade(user: AuthUser, b: { planId: PlanId; period?: Period }) {
    if (b.planId === 'free') return this.cancel(user);
    await inTransaction(this.d.pool, async tx => {
      await lockUser(tx, user.userId);
      const s = await this.sub(tx, user.userId, true);
      if (!this.isPaidActive(s)) throw conflict('only a paid plan can be downgraded');
      const [current, target] = [await this.plans.get(s.plan_id, tx), await this.plans.get(b.planId, tx)];
      const period = b.period ?? s.period;
      if (!(target.rank < current.rank || (target.rank === current.rank && s.period === 'annual' && period === 'monthly')))
        throw conflict('that is not a downgrade; upgrades apply at once through checkout');
      await tx.query('UPDATE subscriptions SET scheduled_plan_id = $2, scheduled_period = $3, cancel_at_period_end = false, updated_at = now() WHERE user_id = $1',
        [user.userId, b.planId, period]);
      await ledger(tx, { userId: user.userId, kind: 'downgrade_scheduled', details: { from: s.plan_id, to: b.planId, period, at: s.current_period_end }, actorId: user.userId });
    });
    return this.me(user);
  }

  /** FR-BIL-19: paid features stay until the period end, then Free. */
  async cancel(user: AuthUser) {
    await inTransaction(this.d.pool, async tx => {
      await lockUser(tx, user.userId);
      const s = await this.sub(tx, user.userId, true);
      if (!this.isPaidActive(s)) throw conflict('there is no paid plan to cancel');
      await tx.query('UPDATE subscriptions SET cancel_at_period_end = true, scheduled_plan_id = NULL, scheduled_period = NULL, updated_at = now() WHERE user_id = $1', [user.userId]);
      await ledger(tx, { userId: user.userId, kind: 'cancel_requested', details: { plan: s.plan_id, endsAt: s.current_period_end }, actorId: user.userId });
    });
    return this.me(user);
  }

  /** Undo a cancellation or a scheduled downgrade before the period ends. */
  async resume(user: AuthUser) {
    const r = await this.d.pool.query(
      `UPDATE subscriptions SET cancel_at_period_end = false, scheduled_plan_id = NULL, scheduled_period = NULL, updated_at = now()
       WHERE user_id = $1 AND source = 'paid' AND status = 'active' AND (cancel_at_period_end OR scheduled_plan_id IS NOT NULL)`, [user.userId]);
    if (!r.rowCount) throw conflict('nothing is scheduled to change');
    return this.me(user);
  }

  /** FR-BIL-11: one Pro trial per user, no payment details asked. */
  async startTrial(user: AuthUser) {
    await inTransaction(this.d.pool, async tx => {
      await lockUser(tx, user.userId);
      const { rows: [c] } = await tx.query<{ trial_used: boolean }>(
        `INSERT INTO customers (user_id) VALUES ($1) ON CONFLICT (user_id) DO UPDATE SET user_id = EXCLUDED.user_id RETURNING trial_used`, [user.userId]);
      const s = await this.sub(tx, user.userId, true);
      if (c.trial_used) throw conflict('the free trial has already been used');
      if (s && s.source !== 'free') throw conflict('the trial is for accounts on the Free plan');
      const now = this.now(), end = new Date(now.getTime() + this.d.config.TRIAL_DAYS * 86_400_000);
      await tx.query('UPDATE customers SET trial_used = true, updated_at = now() WHERE user_id = $1', [user.userId]);
      await this.activate(tx, user.userId, { planId: 'pro', period: null, start: now, end, source: 'trial' }, s, { reason: 'trial' });
      await ledger(tx, { userId: user.userId, kind: 'trial_started', details: { plan: 'pro', endsAt: end }, actorId: user.userId });
    });
    return this.me(user);
  }

  /** Set the user's plan, write the ledger and tell every service (subscription.changed). */
  private async activate(tx: Queryable, userId: string, p: { planId: PlanId; period: Period | null; start: Date; end: Date; source: SubRow['source'] },
    before: SubRow | undefined, details: object, actorId?: string) {
    await tx.query(
      `INSERT INTO subscriptions (user_id, plan_id, period, source, status, current_period_start, current_period_end)
       VALUES ($1, $2, $3, $4, 'active', $5, $6)
       ON CONFLICT (user_id) DO UPDATE SET plan_id = EXCLUDED.plan_id, period = EXCLUDED.period, source = EXCLUDED.source, status = 'active',
         current_period_start = EXCLUDED.current_period_start, current_period_end = EXCLUDED.current_period_end, cancel_at_period_end = false,
         scheduled_plan_id = NULL, scheduled_period = NULL, grace_until = NULL, next_retry_at = NULL, updated_at = now()`,
      [userId, p.planId, p.period, p.source, p.start, p.end]);
    if ((before?.plan_id ?? 'free') !== p.planId || (before?.source ?? 'free') !== p.source)
      await ledger(tx, { userId, kind: 'plan_changed', details: { from: before?.plan_id ?? 'free', to: p.planId, source: p.source, ...details }, actorId });
    await this.announce(tx, userId, p.planId, p.source, p.end);
  }

  private async announce(tx: Queryable, userId: string, planId: PlanId, source: SubRow['source'], end: Date | null) {
    const plan = await this.plans.get(planId, tx);
    await emit(tx, 'subscription.changed', { userId, planId, entitlements: plan.limits, source, currentPeriodEnd: iso(end) });
  }

  private async toFree(tx: Queryable, s: SubRow, reason: string) {
    await tx.query(
      `UPDATE subscriptions SET plan_id = 'free', period = NULL, source = 'free', status = 'active', current_period_start = NULL, current_period_end = NULL,
         cancel_at_period_end = false, scheduled_plan_id = NULL, scheduled_period = NULL, grace_until = NULL, next_retry_at = NULL, updated_at = now()
       WHERE user_id = $1`, [s.user_id]);
    await tx.query(`UPDATE orders SET status = 'superseded' WHERE user_id = $1 AND status = 'created'`, [s.user_id]);
    await ledger(tx, { userId: s.user_id, kind: 'plan_changed', details: { from: s.plan_id, to: 'free', source: 'free', reason } });
    await this.announce(tx, s.user_id, 'free', 'free', null);
  }

  // ------------------------------------------------------------------ provider webhooks (FR-BIL-09, 10)

  /**
   * Only a verified webhook activates a plan. Each provider event is processed once (FR-BIL-10). A webhook for an
   * order this service has not saved yet is answered 503, so the provider sends it again.
   */
  async webhook(rawBody: string, headers: Record<string, string | string[] | undefined>, body: unknown) {
    const h = (n: string) => { const v = headers[n]; return Array.isArray(v) ? v[0] : v; };
    if (!verifySignature(this.d.config.WEBHOOK_SECRET, rawBody, h(SIGNATURE_HEADER))) throw unauthorized('invalid webhook signature');
    const p = parseWebhook(body, h(EVENT_ID_HEADER));
    if (!p) return { status: 'ignored' as const };
    return inTransaction(this.d.pool, async tx => {
      const { rows: [o] } = await tx.query<OrderRow>('SELECT * FROM orders WHERE provider = $1 AND provider_order_id = $2 FOR UPDATE', [this.d.provider.name, p.providerOrderId]);
      if (!o) {
        const { rows: seen } = await tx.query('SELECT 1 FROM provider_events WHERE provider = $1 AND event_id = $2', [this.d.provider.name, p.eventId]);
        if (seen.length) return { status: 'duplicate' as const };
        throw new ProblemError(503, 'order-pending', 'Order not recorded yet', 'the order is not recorded yet; send the webhook again');
      }
      const ins = await tx.query('INSERT INTO provider_events (provider, event_id, type) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [this.d.provider.name, p.eventId, p.type]);
      if (!ins.rowCount) return { status: 'duplicate' as const };
      await lockUser(tx, o.user_id);
      if (p.type === 'payment.captured') await this.captured(tx, o, p);
      else await this.failed(tx, o, p);
      return { status: 'processed' as const };
    });
  }

  private async captured(tx: Queryable, o: OrderRow, p: WebhookPayment) {
    const amount = Number(o.amount_paise);
    if (o.status !== 'created' || p.amountPaise !== amount) {
      // Money arrived for an order that no longer applies (or with the wrong amount): kept on record for a refund.
      await ledger(tx, { userId: o.user_id, kind: 'payment', orderId: o.id, amountPaise: p.amountPaise,
        details: { unapplied: true, orderStatus: o.status, expectedPaise: amount, providerPaymentId: p.providerPaymentId } });
      this.d.logger.error({ orderId: o.id, status: o.status, amount: p.amountPaise }, 'payment for an order that does not apply; refund needed');
      return;
    }
    await tx.query(`UPDATE orders SET status = 'paid', provider_payment_id = $2, method = $3, paid_at = $4 WHERE id = $1`, [o.id, p.providerPaymentId, p.method ?? null, this.now()]);
    const before = await this.sub(tx, o.user_id, true);
    await this.activate(tx, o.user_id, { planId: o.plan_id, period: o.period, start: o.period_start, end: o.period_end, source: 'paid' }, before, { reason: o.kind, orderId: o.id });
    await ledger(tx, { userId: o.user_id, kind: 'payment', orderId: o.id, amountPaise: amount, details: { kind: o.kind, plan: o.plan_id, period: o.period, method: p.method, providerPaymentId: p.providerPaymentId } });
    await this.invoice(tx, o);
  }

  private async failed(tx: Queryable, o: OrderRow, p: WebhookPayment) {
    if (o.status !== 'created') return;
    const reason = (p.error ?? 'the payment did not go through').slice(0, 500);
    await tx.query(`UPDATE orders SET status = 'failed', failure_reason = $2 WHERE id = $1`, [o.id, reason]);
    await ledger(tx, { userId: o.user_id, kind: 'payment_failed', orderId: o.id, details: { kind: o.kind, reason } });
    const s = o.kind === 'renewal' ? await this.sub(tx, o.user_id) : undefined;
    await emit(tx, 'payment.failed', {
      userId: o.user_id, reason, planId: o.plan_id, amountPaise: Number(o.amount_paise), renewal: o.kind === 'renewal', graceUntil: iso(s?.grace_until ?? null),
    });
  }

  /** FR-BIL-13, 14: one invoice per payment, numbered without gaps per year, GST shown. */
  private async invoice(tx: Queryable, o: OrderRow) {
    const now = this.now(), year = now.getUTCFullYear();
    const { rows: [n] } = await tx.query<{ last: number }>(
      'INSERT INTO invoice_numbers (year, last) VALUES ($1, 1) ON CONFLICT (year) DO UPDATE SET last = invoice_numbers.last + 1 RETURNING last', [year]);
    const { rows: [c] } = await tx.query<{ email: string | null; display_name: string | null; billing_name: string | null; gstin: string | null }>(
      'SELECT email, display_name, billing_name, gstin FROM customers WHERE user_id = $1', [o.user_id]);
    const plan = await this.plans.get(o.plan_id, tx);
    const total = Number(o.amount_paise), { taxablePaise, gstPaise } = gstSplit(total, this.d.config.GST_RATE_BP);
    const what = o.kind === 'upgrade' ? 'upgrade, for the rest of the period' : o.kind === 'renewal' ? 'renewal' : 'subscription';
    await tx.query(
      `INSERT INTO invoices (id, number, user_id, order_id, issued_at, billed_to, description, taxable_paise, gst_paise, gst_rate_bp, total_paise)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [randomUUID(), `HV-${year}-${String(n.last).padStart(6, '0')}`, o.user_id, o.id, now,
        JSON.stringify({ name: c?.billing_name ?? c?.display_name ?? null, email: c?.email ?? null, gstin: c?.gstin ?? null }),
        `HouseVision ${plan.name} plan (${PERIOD_LABEL[o.period]}) ${what}: ${date(o.period_start)} to ${date(o.period_end)}`,
        taxablePaise, gstPaise, this.d.config.GST_RATE_BP, total]);
  }

  // ------------------------------------------------------------------ invoices (FR-BIL-15)

  async invoices(user: AuthUser) {
    const { rows } = await this.d.pool.query<InvoiceRow>('SELECT * FROM invoices WHERE user_id = $1 ORDER BY issued_at DESC LIMIT 200', [user.userId]);
    return { items: rows.map(invoiceView) };
  }

  private async invoiceRow(id: string, userId?: string) {
    const { rows } = await this.d.pool.query<InvoiceRow>(`SELECT * FROM invoices WHERE id = $1 ${userId ? 'AND user_id = $2' : ''}`, userId ? [id, userId] : [id]);
    if (!rows[0]) throw notFound('invoice not found');
    return rows[0];
  }

  async invoiceFor(user: AuthUser, id: string) { return invoiceView(await this.invoiceRow(id, user.userId)); }

  /** A printable invoice (save as PDF from the browser). */
  async invoiceDocument(user: AuthUser, id: string): Promise<string> {
    const i = invoiceView(await this.invoiceRow(id, user.userId));
    const c = this.d.config, pct = `${i.gstRateBp / 100}%`;
    return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Invoice ${esc(i.number)}</title>
<style>body{font-family:system-ui,sans-serif;max-width:720px;margin:2rem auto;color:#111}table{width:100%;border-collapse:collapse}td,th{padding:.5rem;border-bottom:1px solid #ddd;text-align:left}.r{text-align:right}.muted{color:#555}</style></head><body>
<h1>Tax invoice ${esc(i.number)}</h1>
<p class="muted">Issued ${esc(date(new Date(i.issuedAt)))} (UTC)</p>
<p><strong>${esc(c.SELLER_NAME)}</strong><br>GSTIN ${esc(c.SELLER_GSTIN)}</p>
<p>Billed to: <strong>${esc(i.billedTo.name ?? i.billedTo.email ?? 'Customer')}</strong>${i.billedTo.email ? `<br>${esc(i.billedTo.email)}` : ''}${i.billedTo.gstin ? `<br>GSTIN ${esc(i.billedTo.gstin)}` : ''}</p>
<table><thead><tr><th>Description</th><th class="r">Amount</th></tr></thead><tbody>
<tr><td>${esc(i.description)}</td><td class="r">${rupees(i.taxablePaise)}</td></tr>
<tr><td>GST ${pct}</td><td class="r">${rupees(i.gstPaise)}</td></tr>
<tr><th>Total</th><th class="r">${rupees(i.totalPaise)}</th></tr>
${i.refundedPaise ? `<tr><td>Refunded</td><td class="r">−${rupees(i.refundedPaise)}</td></tr>` : ''}
</tbody></table>
<p class="muted">Paid through the payment provider. HouseVision never stores card, UPI or bank details.</p>
</body></html>`;
  }

  // ------------------------------------------------------------------ renewals, grace and period ends (FR-BIL-20..22)

  /** One round of the scheduler. Safe to run on several instances: each subscription is locked while it changes. */
  async tick(): Promise<void> {
    await this.notices();
    const due = await this.d.pool.query<{ user_id: string }>(
      `SELECT user_id FROM subscriptions WHERE source <> 'free' AND (
         (status = 'active' AND current_period_end <= $1) OR (status = 'grace' AND (grace_until <= $1 OR next_retry_at <= $1)))`, [this.now()]);
    for (const { user_id } of due.rows) {
      try { await this.advance(user_id); }
      catch (err) { this.d.logger.error({ err, userId: user_id }, 'subscription step failed; retried next round'); }
    }
  }

  /** FR-BIL-20: a notice before each automatic charge, once per period. */
  private async notices() {
    const now = this.now(), soon = new Date(now.getTime() + this.d.config.RENEWAL_NOTICE_DAYS * 86_400_000);
    await inTransaction(this.d.pool, async tx => {
      const { rows } = await tx.query<SubRow>(
        `UPDATE subscriptions SET renewal_notice_for = current_period_end
         WHERE source = 'paid' AND status = 'active' AND NOT cancel_at_period_end AND current_period_end > $1 AND current_period_end <= $2
           AND renewal_notice_for IS DISTINCT FROM current_period_end AND coalesce(scheduled_plan_id, plan_id) <> 'free'
         RETURNING *`, [now, soon]);
      for (const s of rows) {
        const plan = await this.plans.get(s.scheduled_plan_id ?? s.plan_id, tx), period = s.scheduled_period ?? s.period!;
        await emit(tx, 'subscription.renewal_upcoming', { userId: s.user_id, planId: plan.id, period, amountPaise: priceOf(plan, period), chargeAt: s.current_period_end!.toISOString() });
      }
    });
  }

  private async advance(userId: string) {
    const charge = await inTransaction(this.d.pool, async tx => {
      await lockUser(tx, userId);
      const s = await this.sub(tx, userId, true);
      const now = this.now();
      if (!s || s.source === 'free') return undefined;
      if (s.status === 'active' && s.current_period_end && s.current_period_end <= now) {
        if (s.source !== 'paid' || s.cancel_at_period_end || s.scheduled_plan_id === 'free') { await this.toFree(tx, s, s.source === 'paid' ? 'cancelled' : `${s.source}_ended`); return undefined; }
        // Paid features stay during the grace period while the renewal is charged (FR-BIL-21).
        await tx.query(`UPDATE subscriptions SET status = 'grace', grace_until = $2, next_retry_at = $3, updated_at = now() WHERE user_id = $1`,
          [userId, new Date(s.current_period_end.getTime() + this.d.config.GRACE_DAYS * 86_400_000), new Date(now.getTime() + this.d.config.RETRY_INTERVAL_S * 1000)]);
        return this.renewalOrder(tx, s);
      }
      if (s.status === 'grace' && s.grace_until && s.grace_until <= now) { await this.toFree(tx, s, 'grace_ended'); return undefined; } // FR-BIL-22
      if (s.status === 'grace' && s.next_retry_at && s.next_retry_at <= now) {
        await tx.query(`UPDATE subscriptions SET next_retry_at = $2, updated_at = now() WHERE user_id = $1`, [userId, new Date(now.getTime() + this.d.config.RETRY_INTERVAL_S * 1000)]);
        return this.renewalOrder(tx, s);
      }
      return undefined;
    });
    // The provider is called after the order is saved; its webhook may arrive before the id is stored, and is then retried.
    if (charge) {
      const r = await this.d.provider.chargeRenewal({ amountPaise: charge.amount, receipt: charge.id, userId });
      await this.d.pool.query('UPDATE orders SET provider_order_id = $2 WHERE id = $1', [charge.id, r.providerOrderId]);
    }
  }

  /** A renewal at the plan and period that apply next (a scheduled downgrade takes effect here, FR-BIL-17). */
  private async renewalOrder(tx: Queryable, s: SubRow) {
    const plan = await this.plans.get(s.scheduled_plan_id ?? s.plan_id, tx), period = s.scheduled_period ?? s.period!;
    const start = s.current_period_end!, end = addPeriod(start, period), amount = priceOf(plan, period), id = randomUUID();
    await tx.query(`UPDATE orders SET status = 'superseded' WHERE user_id = $1 AND status = 'created' AND kind = 'renewal'`, [s.user_id]);
    await tx.query(
      `INSERT INTO orders (id, user_id, kind, plan_id, period, amount_paise, period_start, period_end, status, provider)
       VALUES ($1, $2, 'renewal', $3, $4, $5, $6, $7, 'created', $8)`, [id, s.user_id, plan.id, period, amount, start, end, this.d.provider.name]);
    return { id, amount };
  }

  // ------------------------------------------------------------------ administration (FR-BIL-26, 27)

  /** FR-BIL-27: a complimentary plan until a date, without payment. */
  async grant(admin: AuthUser, userId: string, b: { planId: Exclude<PlanId, 'free'>; until: string; reason?: string }) {
    const until = new Date(b.until);
    if (!(until > this.now())) throw validationFailed([{ path: 'until', message: 'must be in the future' }]);
    await inTransaction(this.d.pool, async tx => {
      await lockUser(tx, userId);
      const s = await this.sub(tx, userId, true);
      if (this.isPaidActive(s)) throw conflict('the user has a paid plan; cancel or refund it first');
      await this.activate(tx, userId, { planId: b.planId, period: null, start: this.now(), end: until, source: 'complimentary' }, s, { reason: 'complimentary' }, admin.userId);
      await ledger(tx, { userId, kind: 'complimentary_granted', details: { plan: b.planId, until, reason: b.reason ?? null }, actorId: admin.userId });
      await emit(tx, 'admin.action', {
        action: 'subscription.granted', target: { type: 'subscription', id: userId }, summary: `Complimentary ${b.planId} plan until ${date(until)}`,
        ...(b.reason ? { reason: b.reason } : {}), before: s ? { planId: s.plan_id, source: s.source } : null, after: { planId: b.planId, source: 'complimentary', until: until.toISOString() },
      }, admin.userId);
    });
    return this.account(userId);
  }

  /** FR-BIL-26: a full or partial refund through the provider, recorded on the invoice and in the ledger. */
  async refund(admin: AuthUser, number: string, b: { amountPaise: number; reason: string }) {
    return inTransaction(this.d.pool, async tx => {
      const { rows: [i] } = await tx.query<InvoiceRow & { provider_payment_id: string | null }>(
        'SELECT i.*, o.provider_payment_id FROM invoices i JOIN orders o ON o.id = i.order_id WHERE i.number = $1 FOR UPDATE OF i', [number]);
      if (!i) throw notFound('invoice not found');
      const left = Number(i.total_paise) - Number(i.refunded_paise);
      if (b.amountPaise > left) throw validationFailed([{ path: 'amountPaise', message: `at most ${rupees(left)} can be refunded` }]);
      const r = await this.d.provider.refund(i.provider_payment_id!, b.amountPaise);
      await tx.query('UPDATE invoices SET refunded_paise = refunded_paise + $2 WHERE id = $1', [i.id, b.amountPaise]);
      await ledger(tx, { userId: i.user_id, kind: 'refund', orderId: i.order_id, amountPaise: -b.amountPaise, details: { invoice: number, reason: b.reason, refundId: r.refundId }, actorId: admin.userId });
      await emit(tx, 'admin.action', {
        action: 'payment.refunded', target: { type: 'invoice', id: number }, summary: `Refunded ${rupees(b.amountPaise)} of ${rupees(Number(i.total_paise))}`,
        reason: b.reason, before: { refundedPaise: Number(i.refunded_paise) }, after: { refundedPaise: Number(i.refunded_paise) + b.amountPaise },
      }, admin.userId);
      return invoiceView({ ...i, refunded_paise: String(Number(i.refunded_paise) + b.amountPaise) });
    });
  }

  /** Support and finance: one account's billing, read-only. */
  async account(userId: string) {
    const [s, orders, invoices, entries] = await Promise.all([
      this.sub(this.d.pool, userId),
      this.d.pool.query<OrderRow>('SELECT * FROM orders WHERE user_id = $1 ORDER BY created_at DESC LIMIT 20', [userId]),
      this.d.pool.query<InvoiceRow>('SELECT * FROM invoices WHERE user_id = $1 ORDER BY issued_at DESC LIMIT 50', [userId]),
      this.d.pool.query<{ seq: string; kind: string; amount_paise: string; details: object; actor_id: string | null; at: Date; order_id: string | null }>(
        'SELECT seq, kind, amount_paise, details, actor_id, at, order_id FROM ledger WHERE user_id = $1 ORDER BY seq DESC LIMIT 100', [userId]),
    ]);
    return {
      userId, subscription: subView(s), orders: orders.rows.map(orderView), invoices: invoices.rows.map(invoiceView),
      ledger: entries.rows.map(e => ({ seq: Number(e.seq), kind: e.kind, amountPaise: Number(e.amount_paise), details: e.details, actorId: e.actor_id, orderId: e.order_id, at: e.at.toISOString() })),
    };
  }

  // ------------------------------------------------------------------ the sandbox checkout page

  async sandboxOrder(user: AuthUser, providerOrderId: string) {
    const { rows: [o] } = await this.d.pool.query<OrderRow>('SELECT * FROM orders WHERE provider_order_id = $1 AND user_id = $2', [providerOrderId, user.userId]);
    if (!o) throw notFound('order not found');
    const plan: Plan = await this.plans.get(o.plan_id);
    return { providerOrderId, orderId: o.id, amountPaise: Number(o.amount_paise), status: o.status, planName: plan.name, period: o.period, kind: o.kind };
  }

  /** Users on the user directory (user.registered / user.updated), for invoices. */
  async onUser(tx: Queryable, d: { userId: string; email?: string; displayName?: string }) {
    await tx.query(
      `INSERT INTO customers (user_id, email, display_name) VALUES ($1, $2, $3)
       ON CONFLICT (user_id) DO UPDATE SET email = coalesce(EXCLUDED.email, customers.email), display_name = coalesce(EXCLUDED.display_name, customers.display_name), updated_at = now()`,
      [d.userId, d.email ?? null, d.displayName ?? null]);
  }
}
