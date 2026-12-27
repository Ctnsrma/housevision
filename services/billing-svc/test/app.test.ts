import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { generateKeyPair, SignJWT } from 'jose';
import { validateEvent, type EventEnvelope } from '@housevision/contracts';
import { createLogger, createTokenVerifier, runMigrations, TOKEN_AUDIENCE, TOKEN_ISSUER } from '@housevision/shared';
import { buildApp } from '../src/app.js';
import { Billing } from '../src/billing.js';
import { readConfig } from '../src/config.js';
import { eventHandler } from '../src/consumers.js';
import { Plans } from '../src/plans.js';
import { EVENT_ID_HEADER, SandboxProvider, SIGNATURE_HEADER, sign, withRetries } from '../src/provider.js';

const url = process.env.TEST_DATABASE_URL;
const SCHEMA = 'billing_svc_test';
const SECRET = 'test-webhook-secret-0123456789';
const DAY = 86_400_000;
const { publicKey, privateKey } = await generateKeyPair('EdDSA', { crv: 'Ed25519' });
interface TestUser { id: string; token: string }

describe.skipIf(!url)('billing-svc (PostgreSQL)', () => {
  let pool: pg.Pool;
  let app: ReturnType<typeof buildApp>;
  let billing: Billing;
  let sandbox: SandboxProvider;
  let handle: ReturnType<typeof eventHandler>;
  let clock = new Date('2027-01-10T00:00:00Z');

  beforeAll(async () => {
    const admin = new pg.Pool({ connectionString: url });
    await admin.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE; CREATE SCHEMA ${SCHEMA}`);
    await admin.end();
    pool = new pg.Pool({ connectionString: url, options: `-c search_path=${SCHEMA}` });
    await runMigrations(pool, fileURLToPath(new URL('../migrations/', import.meta.url)));
    const logger = createLogger({ service: 'billing-svc', level: 'silent' });
    const config = readConfig({ DATABASE_URL: url, WEBHOOK_SECRET: SECRET, APP_BASE_URL: 'http://app.test' });
    sandbox = new SandboxProvider({
      db: pool, secret: SECRET, appBaseUrl: config.APP_BASE_URL, logger,
      deliver: withRetries(async (raw, headers) => {
        const r = await app.inject({ method: 'POST', url: '/v1/billing/webhooks/provider', headers, payload: raw });
        if (r.statusCode >= 300) throw new Error(`webhook answered ${r.statusCode}`);
      }, logger, [10, 30, 60]),
    });
    const deps = { pool, logger, config, provider: sandbox, now: () => clock };
    const plans = new Plans(deps);
    billing = new Billing(deps, plans);
    handle = eventHandler(pool, billing);
    await pool.query('CREATE TABLE plans_seed AS SELECT * FROM plans');
    app = buildApp({ config, logger, billing, plans, sandbox, verify: createTokenVerifier({ key: publicKey }) });
  });
  afterAll(async () => { await sandbox?.settle(); await pool?.end(); });
  beforeEach(async () => {
    clock = new Date('2027-01-10T00:00:00Z');
    await pool.query(`TRUNCATE customers, subscriptions, orders, provider_events, invoices, invoice_numbers, sandbox_orders, sandbox_settings,
      idempotency_keys, processed_events, outbox`);
    await pool.query(`UPDATE plans p SET name = s.name, monthly_paise = s.monthly_paise, annual_paise = s.annual_paise, limits = s.limits, version = s.version
      FROM plans_seed s WHERE s.id = p.id`);
  });

  async function user(roles: string[] = ['user']): Promise<TestUser> {
    const id = crypto.randomUUID();
    const token = await new SignJWT({ sid: crypto.randomUUID(), roles, acct: 'homeowner', ev: true })
      .setProtectedHeader({ alg: 'EdDSA' }).setSubject(id).setIssuer(TOKEN_ISSUER).setAudience(TOKEN_AUDIENCE)
      .setIssuedAt().setExpirationTime('5m').sign(privateKey);
    return { id, token };
  }
  const call = (u: TestUser | undefined, method: 'GET' | 'POST' | 'PUT', path: string, body?: object, headers: Record<string, string> = {}) =>
    app.inject({ method, url: `/v1/billing${path}`, headers: { ...(u ? { authorization: `Bearer ${u.token}` } : {}), ...headers }, ...(body ? { payload: body } : {}) });
  const outbox = async (type?: string) => (await pool.query<{ envelope: EventEnvelope }>('SELECT envelope FROM outbox ORDER BY seq')).rows
    .map(r => r.envelope).filter(e => !type || e.type === type);
  const entries = async (userId: string) => (await pool.query<{ kind: string; amount_paise: string; details: Record<string, unknown> }>(
    'SELECT kind, amount_paise, details FROM ledger WHERE user_id = $1 ORDER BY seq', [userId])).rows.map(r => ({ ...r, amount: Number(r.amount_paise) }));
  let n = 0;
  const idem = () => ({ 'idempotency-key': `k-${++n}` });

  /** Check out and pay on the sandbox page; returns the order. */
  async function subscribe(u: TestUser, planId = 'pro', period = 'monthly', outcome: 'success' | 'failure' = 'success') {
    const r = await call(u, 'POST', '/checkout', { planId, period }, idem());
    expect(r.statusCode, r.body).toBe(201);
    const order = r.json();
    if (order.applied) return order;
    const providerOrderId = order.checkoutUrl.split('/').pop();
    const paid = await call(u, 'POST', `/sandbox/orders/${providerOrderId}/pay`, { outcome, method: 'upi' });
    expect(paid.statusCode, paid.body).toBe(200);
    return { ...order, providerOrderId };
  }

  it('every event it writes matches its contract', async () => {
    const u = await user();
    await subscribe(u);
    await billing.tick();
    for (const e of await outbox()) expect(validateEvent(e).ok, `${e.type}: ${JSON.stringify(validateEvent(e))}`).toBe(true);
  });

  it('lists the plans without a token; a new user is on Free with the trial available', async () => {
    const plans = (await call(undefined, 'GET', '/plans')).json().items;
    expect(plans.map((p: { id: string }) => p.id)).toEqual(['free', 'pro', 'professional']);
    expect(plans[1]).toMatchObject({ monthlyPaise: 49_900, limits: { maxActiveProjects: 15 } });
    const u = await user();
    expect((await call(u, 'GET', '/me')).json()).toMatchObject({ plan: { id: 'free' }, subscription: { planId: 'free', source: 'free' }, trialAvailable: true });
  });

  it('checkout → payment on the provider page → signed webhook → plan, invoice and ledger (FR-BIL-06, 09, 13)', async () => {
    const u = await user();
    await handle((await import('@housevision/contracts')).createEvent({
      type: 'user.registered', producer: 'identity-svc', correlationId: crypto.randomUUID(),
      data: { userId: u.id, email: 'asha@example.com', displayName: 'Asha', accountType: 'homeowner' },
    }));
    await call(u, 'PUT', '/me/billing-details', { gstin: '27aapfu0939f1zv' });
    const r = await call(u, 'POST', '/checkout', { planId: 'pro', period: 'monthly' }, { 'idempotency-key': 'same' });
    expect(r.statusCode).toBe(201);
    const order = r.json();
    expect(order).toMatchObject({ applied: false, kind: 'new', amountPaise: 49_900, status: 'created', taxablePaise: 42_288, gstPaise: 7_612 });
    expect(order.checkoutUrl).toMatch(/^http:\/\/app\.test\/billing\/checkout\/order_/);
    // The same key gives the same order; nothing changes until the provider confirms.
    expect((await call(u, 'POST', '/checkout', { planId: 'pro', period: 'monthly' }, { 'idempotency-key': 'same' })).json().id).toBe(order.id);
    expect((await call(u, 'GET', '/me')).json().subscription.planId).toBe('free');

    const providerOrderId = order.checkoutUrl.split('/').pop();
    const page = (await call(u, 'GET', `/sandbox/orders/${providerOrderId}`)).json();
    expect(page).toMatchObject({ amountPaise: 49_900, planName: 'Pro', status: 'created' });
    expect((await call(await user(), 'GET', `/sandbox/orders/${providerOrderId}`)).statusCode).toBe(404);
    await call(u, 'POST', `/sandbox/orders/${providerOrderId}/pay`, { outcome: 'success', method: 'upi' });

    const me = (await call(u, 'GET', '/me')).json();
    expect(me.subscription).toMatchObject({ planId: 'pro', source: 'paid', period: 'monthly', status: 'active', currentPeriodEnd: '2027-02-10T00:00:00.000Z' });
    expect(me.trialAvailable).toBe(false);
    expect((await call(u, 'GET', `/orders/${order.id}`)).json()).toMatchObject({ status: 'paid', method: 'upi', checkoutUrl: null });

    const [inv] = (await call(u, 'GET', '/invoices')).json().items;
    expect(inv).toMatchObject({ number: 'HV-2027-000001', totalPaise: 49_900, taxablePaise: 42_288, gstPaise: 7_612, gstRateBp: 1800,
      billedTo: { name: 'Asha', email: 'asha@example.com', gstin: '27AAPFU0939F1ZV' } });
    const doc = await call(u, 'GET', `/invoices/${inv.id}/document`);
    expect(doc.headers['content-type']).toMatch(/text\/html/);
    expect(doc.body).toContain('HV-2027-000001');
    expect(doc.body).toContain('₹499.00');
    expect((await call(await user(), 'GET', `/invoices/${inv.id}`)).statusCode).toBe(404);

    expect((await entries(u.id)).map(e => e.kind)).toEqual(['plan_changed', 'payment']);
    const [changed] = await outbox('subscription.changed');
    expect(changed.data).toMatchObject({ userId: u.id, planId: 'pro', source: 'paid', entitlements: { maxActiveProjects: 15, maxCollaborators: 10 } });
  });

  it('refuses unsigned or altered webhooks and processes each event once (FR-BIL-09, 10)', async () => {
    const u = await user();
    const order = (await call(u, 'POST', '/checkout', { planId: 'pro', period: 'monthly' }, idem())).json();
    const providerOrderId = order.checkoutUrl.split('/').pop();
    const raw = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: 'pay_x', order_id: providerOrderId, amount: 49_900, currency: 'INR' } } } });
    const post = (body: string, sig: string, evt = 'evt_1') => app.inject({ method: 'POST', url: '/v1/billing/webhooks/provider',
      headers: { 'content-type': 'application/json', [SIGNATURE_HEADER]: sig, [EVENT_ID_HEADER]: evt }, payload: body });

    expect((await post(raw, 'f'.repeat(64))).statusCode).toBe(401);
    expect((await post(raw.replace('49900', '100'), sign(SECRET, raw))).statusCode).toBe(401);
    // Re-serialising would break the signature; the bytes as sent are what is checked.
    const spaced = raw.replace(/,/g, ', ');
    expect((await post(spaced, sign(SECRET, spaced))).json()).toEqual({ status: 'processed' });
    expect((await post(spaced, sign(SECRET, spaced))).json()).toEqual({ status: 'duplicate' });
    expect((await entries(u.id)).filter(e => e.kind === 'payment')).toHaveLength(1);
    expect((await pool.query('SELECT 1 FROM invoices')).rowCount).toBe(1);

    // A different event for an order that is already paid is kept on record, not applied twice.
    const again = raw.replace('pay_x', 'pay_y');
    expect((await post(again, sign(SECRET, again), 'evt_2')).json()).toEqual({ status: 'processed' });
    const payments = (await entries(u.id)).filter(e => e.kind === 'payment');
    expect(payments[1].details).toMatchObject({ unapplied: true, orderStatus: 'paid' });
    expect((await pool.query('SELECT 1 FROM invoices')).rowCount).toBe(1);

    // An order this service has not recorded: 503, so the provider retries.
    const unknown = raw.replace(providerOrderId, 'order_00000000000000');
    expect((await post(unknown, sign(SECRET, unknown), 'evt_3')).statusCode).toBe(503);
  });

  it('a declined payment leaves the plan and tells the user (payment.failed)', async () => {
    const u = await user();
    const o = await subscribe(u, 'pro', 'monthly', 'failure');
    expect((await call(u, 'GET', `/orders/${o.id}`)).json()).toMatchObject({ status: 'failed', failureReason: expect.stringMatching(/declined/) });
    expect((await call(u, 'GET', '/me')).json().subscription.planId).toBe('free');
    expect((await outbox('payment.failed'))[0].data).toMatchObject({ userId: u.id, renewal: false, amountPaise: 49_900 });
  });

  it('upgrades now for the difference over the time left; downgrades wait for the period end (FR-BIL-16, 17)', async () => {
    const u = await user();
    await subscribe(u, 'pro', 'monthly'); // 2027-01-10 .. 2027-02-10, 31 days
    clock = new Date(clock.getTime() + 15.5 * DAY); // half the period left
    const up = (await call(u, 'POST', '/checkout', { planId: 'professional', period: 'monthly' }, idem())).json();
    expect(up).toMatchObject({ kind: 'upgrade', amountPaise: Math.round(149_900 / 2) - Math.round(49_900 / 2), periodEnd: '2027-02-10T00:00:00.000Z' });
    await call(u, 'POST', `/sandbox/orders/${up.checkoutUrl.split('/').pop()}/pay`, { outcome: 'success' });
    expect((await call(u, 'GET', '/me')).json().subscription).toMatchObject({ planId: 'professional', currentPeriodEnd: '2027-02-10T00:00:00.000Z' });

    expect((await call(u, 'POST', '/checkout', { planId: 'pro', period: 'monthly' }, idem())).statusCode).toBe(409);
    expect((await call(u, 'POST', '/checkout', { planId: 'professional', period: 'monthly' }, idem())).statusCode).toBe(409);
    const down = (await call(u, 'POST', '/subscription/downgrade', { planId: 'pro' })).json();
    expect(down.subscription).toMatchObject({ planId: 'professional', scheduledPlanId: 'pro', scheduledPeriod: 'monthly' });
    expect((await call(u, 'POST', '/subscription/downgrade', { planId: 'professional', period: 'annual' })).statusCode).toBe(409);

    // At the period end the renewal is charged at the scheduled plan's price.
    clock = new Date('2027-02-10T00:00:01Z');
    await billing.tick();
    await sandbox.settle();
    const me = (await call(u, 'GET', '/me')).json().subscription;
    expect(me).toMatchObject({ planId: 'pro', status: 'active', currentPeriodStart: '2027-02-10T00:00:00.000Z', currentPeriodEnd: '2027-03-10T00:00:00.000Z', scheduledPlanId: null });
    expect((await pool.query<{ amount_paise: string }>(`SELECT amount_paise FROM orders WHERE kind = 'renewal'`)).rows[0].amount_paise).toBe('49900');
  });

  it('monthly to annual starts a new year, less what is left of the month', async () => {
    const u = await user();
    await subscribe(u, 'pro', 'monthly');
    clock = new Date(clock.getTime() + 31 * DAY * 0.75);
    const o = (await call(u, 'POST', '/checkout', { planId: 'pro', period: 'annual' }, idem())).json();
    expect(o).toMatchObject({ kind: 'upgrade', amountPaise: 499_000 - Math.round(49_900 / 4) });
    expect(new Date(o.periodEnd).getTime() - new Date(o.periodStart).getTime()).toBe(365 * DAY);
  });

  it('a cancelled plan runs to its end, then Free; resume undoes it (FR-BIL-19)', async () => {
    const u = await user();
    await subscribe(u);
    await call(u, 'POST', '/subscription/cancel');
    expect((await call(u, 'GET', '/me')).json().subscription).toMatchObject({ planId: 'pro', cancelAtPeriodEnd: true });
    await call(u, 'POST', '/subscription/resume');
    expect((await call(u, 'GET', '/me')).json().subscription.cancelAtPeriodEnd).toBe(false);
    expect((await call(u, 'POST', '/subscription/resume')).statusCode).toBe(409);
    await call(u, 'POST', '/subscription/downgrade', { planId: 'free' });
    clock = new Date('2027-02-07T00:00:00Z');
    await billing.tick();
    expect(await outbox('subscription.renewal_upcoming')).toHaveLength(0); // no charge is coming
    clock = new Date('2027-02-10T00:00:00Z');
    await billing.tick();
    expect((await call(u, 'GET', '/me')).json().subscription).toMatchObject({ planId: 'free', source: 'free' });
    expect((await pool.query(`SELECT 1 FROM orders WHERE kind = 'renewal'`)).rowCount).toBe(0);
    expect((await outbox('subscription.changed')).at(-1)!.data).toMatchObject({ planId: 'free', entitlements: { maxActiveProjects: 3 } });
  });

  it('renewal notice once, failed renewals keep paid features in grace, then Free (FR-BIL-20..22)', async () => {
    const u = await user();
    await subscribe(u);
    await call(u, 'PUT', '/sandbox/settings', { failRenewals: true });
    clock = new Date('2027-02-07T12:00:00Z');
    await billing.tick();
    await billing.tick();
    const notices = await outbox('subscription.renewal_upcoming');
    expect(notices).toHaveLength(1);
    expect(notices[0].data).toMatchObject({ userId: u.id, planId: 'pro', amountPaise: 49_900, chargeAt: '2027-02-10T00:00:00.000Z' });

    clock = new Date('2027-02-10T00:00:00Z');
    await billing.tick();
    await sandbox.settle();
    expect((await call(u, 'GET', '/me')).json().subscription).toMatchObject({ planId: 'pro', status: 'grace', graceUntil: '2027-02-17T00:00:00.000Z' });
    const failed = await outbox('payment.failed');
    expect(failed[0].data).toMatchObject({ renewal: true, graceUntil: '2027-02-17T00:00:00.000Z' });

    clock = new Date('2027-02-11T00:00:01Z'); // a day later: retried, fails again
    await billing.tick();
    await sandbox.settle();
    expect(await outbox('payment.failed')).toHaveLength(2);

    clock = new Date('2027-02-17T00:00:00Z');
    await billing.tick();
    expect((await call(u, 'GET', '/me')).json().subscription).toMatchObject({ planId: 'free', status: 'active' });
    expect((await entries(u.id)).at(-1)).toMatchObject({ kind: 'plan_changed', details: { reason: 'grace_ended' } });
  });

  it('a new checkout during grace replaces the pending renewal; its late webhook is not applied', async () => {
    const u = await user();
    await subscribe(u, 'pro', 'monthly');
    await call(u, 'PUT', '/sandbox/settings', { failRenewals: true });
    clock = new Date('2027-02-10T00:00:00Z');
    await billing.tick();
    await sandbox.settle();
    clock = new Date('2027-02-11T00:00:01Z'); // the daily retry: a new renewal order, left open
    await call(u, 'PUT', '/sandbox/settings', { failRenewals: false });
    const sandboxPay = sandbox.pay.bind(sandbox);
    let held: string | undefined;
    sandbox.pay = async id => { held = id; return true; }; // the provider answers late
    await billing.tick();
    await sandbox.settle();
    sandbox.pay = sandboxPay;
    await subscribe(u, 'professional', 'annual');
    expect((await call(u, 'GET', '/me')).json().subscription).toMatchObject({ planId: 'professional', period: 'annual', status: 'active' });
    await sandbox.pay(held!, 'success', 'card'); // the renewal's webhook arrives after all
    expect((await call(u, 'GET', '/me')).json().subscription).toMatchObject({ planId: 'professional', period: 'annual' });
    expect((await entries(u.id)).at(-1)).toMatchObject({ kind: 'payment', details: { unapplied: true, orderStatus: 'superseded' } });
  });

  it('a renewal paid during grace continues the plan from the old period end', async () => {
    const u = await user();
    await subscribe(u, 'pro', 'annual');
    clock = new Date('2028-01-10T00:00:00Z');
    await billing.tick();
    await sandbox.settle();
    expect((await call(u, 'GET', '/me')).json().subscription).toMatchObject({ status: 'active', currentPeriodEnd: '2029-01-10T00:00:00.000Z' });
    expect((await call(u, 'GET', '/invoices')).json().items).toHaveLength(2);
  });

  it('one free Pro trial per user, ending on Free (FR-BIL-11)', async () => {
    const u = await user();
    const r = (await call(u, 'POST', '/trial')).json();
    expect(r.subscription).toMatchObject({ planId: 'pro', source: 'trial', currentPeriodEnd: '2027-01-24T00:00:00.000Z' });
    expect((await call(u, 'POST', '/trial')).statusCode).toBe(409);
    // Paying during a trial starts a full paid period.
    const o = (await call(u, 'POST', '/checkout', { planId: 'pro', period: 'monthly' }, idem())).json();
    expect(o).toMatchObject({ kind: 'new', amountPaise: 49_900 });
    clock = new Date('2027-01-24T00:00:00Z');
    await billing.tick();
    expect((await call(u, 'GET', '/me')).json().subscription.planId).toBe('free');
    expect((await call(u, 'POST', '/trial')).statusCode).toBe(409);
  });

  it('admins: plan changes, complimentary plans and refunds are audited; roles are checked (FR-BIL-02, 26, 27)', async () => {
    const [u, root, finance, support] = [await user(), await user(['user', 'super_admin']), await user(['user', 'finance']), await user(['user', 'support'])];
    const limits = { maxActiveProjects: 20, maxCollaborators: 10, generationsPerDay: 30, aiMessagesPerMonth: 500, exportFormats: ['png', 'json', 'pdf_plan'] };
    expect((await call(finance, 'PUT', '/plans/pro', { monthlyPaise: 59_900, annualPaise: 599_000, limits })).statusCode).toBe(403);
    expect((await call(root, 'PUT', '/plans/free', { monthlyPaise: 100, annualPaise: 0, limits })).statusCode).toBe(422);
    const p = (await call(root, 'PUT', '/plans/pro', { monthlyPaise: 59_900, annualPaise: 599_000, limits, reason: 'price review' })).json();
    expect(p).toMatchObject({ version: 2, monthlyPaise: 59_900, limits: { maxActiveProjects: 20 } });
    expect((await outbox('plan.updated'))[0].data).toMatchObject({ planId: 'pro', version: 2 });

    const g = await call(root, 'POST', `/admin/users/${u.id}/grant`, { planId: 'professional', until: '2027-03-01T00:00:00Z', reason: 'competition winner' });
    expect(g.json().subscription).toMatchObject({ planId: 'professional', source: 'complimentary' });
    expect((await call(support, 'POST', `/admin/users/${u.id}/grant`, { planId: 'pro', until: '2027-03-01T00:00:00Z' })).statusCode).toBe(403);

    const v = await user();
    await subscribe(v); // at the new price
    const [inv] = (await call(v, 'GET', '/invoices')).json().items;
    expect(inv.totalPaise).toBe(59_900);
    expect((await call(support, 'POST', `/admin/invoices/${inv.number}/refund`, { amountPaise: 100, reason: 'x' })).statusCode).toBe(403);
    expect((await call(finance, 'POST', `/admin/invoices/${inv.number}/refund`, { amountPaise: 20_000, reason: 'service issue' })).json().refundedPaise).toBe(20_000);
    expect((await call(finance, 'POST', `/admin/invoices/${inv.number}/refund`, { amountPaise: 40_000, reason: 'again' })).statusCode).toBe(422);
    const acct = (await call(support, 'GET', `/admin/users/${v.id}`)).json();
    expect(acct.ledger[0]).toMatchObject({ kind: 'refund', amountPaise: -20_000 });
    expect((await call(u, 'GET', `/admin/users/${v.id}`)).statusCode).toBe(403);
    expect((await outbox('admin.action')).map(e => e.data.action)).toEqual(['plan.updated', 'subscription.granted', 'payment.refunded']);
    expect((await outbox('admin.action'))[2].actor).toMatchObject({ userId: finance.id });
  });

  it('the ledger cannot be changed or deleted (FR-BIL-24)', async () => {
    const u = await user();
    await subscribe(u);
    await expect(pool.query('UPDATE ledger SET amount_paise = 0')).rejects.toThrow(/cannot be changed/);
    await expect(pool.query('DELETE FROM ledger')).rejects.toThrow(/cannot be changed/);
    await expect(pool.query('TRUNCATE ledger')).rejects.toThrow(/cannot be changed/);
  });

  it('a small upgrade remainder under ₹1 applies without a payment', async () => {
    const u = await user();
    await subscribe(u, 'pro', 'monthly');
    clock = new Date('2027-02-09T23:59:00Z');
    const r = (await call(u, 'POST', '/checkout', { planId: 'professional', period: 'monthly' }, idem())).json();
    expect(r).toEqual({ applied: true, amountPaise: 0 });
    expect((await call(u, 'GET', '/me')).json().subscription.planId).toBe('professional');
  });
});
