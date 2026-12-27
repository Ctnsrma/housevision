import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { notFound, type Logger, type Queryable } from '@housevision/shared';

/**
 * The payment provider (FR-BIL-07, 08, 09). Card, UPI and bank details are entered on the provider's page and never
 * reach HouseVision; the provider tells this service the outcome with a signed webhook, and only that activates a plan.
 * Webhooks follow Razorpay's format (ADR-031): `X-Razorpay-Signature` is the hex HMAC-SHA256 of the raw body, and
 * `X-Razorpay-Event-Id` identifies the event for exactly-once processing (FR-BIL-10).
 */
export interface PaymentProvider {
  readonly name: string;
  /** A payable order; the user pays on `checkoutUrl`. */
  createOrder(o: { amountPaise: number; receipt: string; userId: string }): Promise<{ providerOrderId: string; checkoutUrl: string }>;
  /** Charge a renewal without the user present; the outcome arrives as a webhook. */
  chargeRenewal(o: { amountPaise: number; receipt: string; userId: string }): Promise<{ providerOrderId: string }>;
  refund(providerPaymentId: string, amountPaise: number): Promise<{ refundId: string }>;
}

export interface WebhookPayment {
  eventId: string;
  type: 'payment.captured' | 'payment.failed';
  providerOrderId: string;
  providerPaymentId: string;
  amountPaise: number;
  method?: string;
  error?: string;
}

export const SIGNATURE_HEADER = 'x-razorpay-signature';
export const EVENT_ID_HEADER = 'x-razorpay-event-id';

export const sign = (secret: string, rawBody: string) => createHmac('sha256', secret).update(rawBody).digest('hex');

export function verifySignature(secret: string, rawBody: string, signature: string | undefined): boolean {
  if (!signature || !/^[0-9a-f]{64}$/.test(signature)) return false;
  const want = Buffer.from(sign(secret, rawBody), 'hex'), got = Buffer.from(signature, 'hex');
  return want.length === got.length && timingSafeEqual(want, got);
}

/** The payment events this service acts on; anything else is acknowledged and ignored. */
export function parseWebhook(body: unknown, eventId: string | undefined): WebhookPayment | null {
  const b = body as { event?: string; payload?: { payment?: { entity?: Record<string, unknown> } } };
  if (!eventId || (b?.event !== 'payment.captured' && b?.event !== 'payment.failed')) return null;
  const p = b.payload?.payment?.entity;
  if (!p || typeof p.order_id !== 'string' || typeof p.id !== 'string' || typeof p.amount !== 'number' || p.currency !== 'INR') return null;
  return {
    eventId, type: b.event, providerOrderId: p.order_id, providerPaymentId: p.id, amountPaise: p.amount,
    ...(typeof p.method === 'string' ? { method: p.method } : {}),
    ...(typeof p.error_description === 'string' ? { error: p.error_description } : {}),
  };
}

const id = (prefix: string) => `${prefix}_${randomBytes(7).toString('hex')}`;

/** What the provider sends, signed, to `deliver` (in deployment: an HTTP POST to the webhook endpoint). */
export type Deliver = (rawBody: string, headers: Record<string, string>) => Promise<void>;

/**
 * A local stand-in for the provider, for development, the demo and tests. It keeps its own orders, offers a checkout
 * page in the web app where the user picks success or failure, and sends webhooks signed with the shared secret in
 * Razorpay's format, through the same verification path a real provider's would take.
 */
export class SandboxProvider implements PaymentProvider {
  readonly name = 'sandbox';
  private pending = new Set<Promise<void>>();

  constructor(private readonly o: { db: Queryable; secret: string; appBaseUrl: string; deliver: Deliver; logger: Logger }) {}

  async createOrder(x: { amountPaise: number; receipt: string }) {
    const providerOrderId = id('order');
    await this.o.db.query('INSERT INTO sandbox_orders (id, amount_paise, receipt) VALUES ($1, $2, $3)', [providerOrderId, x.amountPaise, x.receipt]);
    return { providerOrderId, checkoutUrl: `${this.o.appBaseUrl.replace(/\/$/, '')}/billing/checkout/${providerOrderId}` };
  }

  async chargeRenewal(x: { amountPaise: number; receipt: string; userId: string }) {
    const { providerOrderId } = await this.createOrder(x);
    const { rows } = await this.o.db.query<{ fail_renewals: boolean }>('SELECT fail_renewals FROM sandbox_settings WHERE user_id = $1', [x.userId]);
    // Like a real provider, the answer comes later, as a webhook.
    this.later(() => this.pay(providerOrderId, rows[0]?.fail_renewals ? 'failure' : 'success', 'card'));
    return { providerOrderId };
  }

  async refund(providerPaymentId: string, amountPaise: number) {
    const r = await this.o.db.query('UPDATE sandbox_orders SET refunded = refunded + $2 WHERE payment_id = $1 AND refunded + $2 <= amount_paise', [providerPaymentId, amountPaise]);
    if (!r.rowCount) throw notFound('payment not found at the provider, or refund larger than the payment');
    return { refundId: id('rfnd') };
  }

  async order(providerOrderId: string) {
    const { rows } = await this.o.db.query<{ id: string; amount_paise: string; status: string }>('SELECT id, amount_paise, status FROM sandbox_orders WHERE id = $1', [providerOrderId]);
    return rows[0] ? { id: rows[0].id, amountPaise: Number(rows[0].amount_paise), status: rows[0].status } : undefined;
  }

  /** The user's choice on the checkout page, or the renewal outcome: mark the order and send the webhook. */
  async pay(providerOrderId: string, outcome: 'success' | 'failure', method: 'card' | 'upi' | 'netbanking') {
    const paymentId = id('pay');
    const { rows } = await this.o.db.query<{ amount_paise: string }>(
      `UPDATE sandbox_orders SET status = $2, payment_id = $3 WHERE id = $1 AND status = 'created' RETURNING amount_paise`,
      [providerOrderId, outcome === 'success' ? 'paid' : 'failed', paymentId]);
    if (!rows[0]) return false;
    const event = outcome === 'success' ? 'payment.captured' : 'payment.failed';
    const raw = JSON.stringify({
      entity: 'event', account_id: 'acc_sandbox', event, contains: ['payment'], created_at: Math.floor(Date.now() / 1000),
      payload: { payment: { entity: {
        id: paymentId, entity: 'payment', amount: Number(rows[0].amount_paise), currency: 'INR', status: outcome === 'success' ? 'captured' : 'failed',
        order_id: providerOrderId, method, ...(outcome === 'failure' ? { error_description: 'The payment was declined (sandbox).' } : {}),
      } } },
    });
    await this.o.deliver(raw, { 'content-type': 'application/json', [SIGNATURE_HEADER]: sign(this.o.secret, raw), [EVENT_ID_HEADER]: id('evt') });
    return true;
  }

  /** The test switch on the checkout page: make this user's automatic renewals fail. */
  async setFailRenewals(userId: string, fail: boolean) {
    await this.o.db.query(
      'INSERT INTO sandbox_settings (user_id, fail_renewals) VALUES ($1, $2) ON CONFLICT (user_id) DO UPDATE SET fail_renewals = EXCLUDED.fail_renewals', [userId, fail]);
  }

  /** Tests wait for webhooks sent in the background. */
  async settle() { while (this.pending.size) await Promise.all([...this.pending]); }

  private later(f: () => Promise<unknown>) {
    const p: Promise<void> = new Promise<void>(r => setImmediate(r)).then(f).then(() => undefined)
      .catch(err => this.o.logger.error({ err }, 'sandbox webhook failed'))
      .finally(() => { this.pending.delete(p); });
    this.pending.add(p);
  }
}

/**
 * Deliveries are retried with backoff, as a provider would: a webhook can arrive before this service has saved the
 * order it belongs to (answered 503), or while the service restarts.
 */
export function withRetries(deliver: Deliver, logger: Logger, delaysMs = [200, 1000, 3000, 10_000]): Deliver {
  return async (raw, headers) => {
    for (let i = 0; ; i++) {
      try { return await deliver(raw, headers); }
      catch (err) {
        if (i >= delaysMs.length) throw err;
        logger.warn({ err, attempt: i + 1 }, 'webhook delivery failed; retrying');
        await new Promise(r => setTimeout(r, delaysMs[i]));
      }
    }
  };
}

/** Deliver over HTTP; anything but 2xx counts as a failure. */
export const httpDeliver = (url: string): Deliver => async (raw, headers) => {
  const r = await fetch(url, { method: 'POST', headers, body: raw, signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new Error(`webhook answered ${r.status}`);
};
