import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { AppRoutes } from '../src/app/App';
import { choiceFor } from '../src/pages/BillingPage';
import type { BillingMe, Plan } from '../src/entities/billing';
import { useSession } from '../src/shared/api';
import { fakeGateway, tokens } from './fake-gateway';

const me = { id: 'u', name: 'Asha', email: 'a@example.com', emailVerified: true, accountType: 'homeowner', roles: ['user'], createdAt: '2026-12-01T00:00:00Z' };
const limits = (p: number, c: number) => ({ maxActiveProjects: p, maxCollaborators: c, generationsPerDay: 10, aiMessagesPerMonth: 50, exportFormats: ['png', 'json'] });
const PLANS: Plan[] = [
  { id: 'free', name: 'Free', rank: 0, monthlyPaise: 0, annualPaise: 0, limits: limits(3, 5) as Plan['limits'], version: 1, updatedAt: '2026-12-01T00:00:00Z' },
  { id: 'pro', name: 'Pro', rank: 1, monthlyPaise: 49_900, annualPaise: 499_000, limits: limits(15, 10) as Plan['limits'], version: 1, updatedAt: '2026-12-01T00:00:00Z' },
  { id: 'professional', name: 'Professional', rank: 2, monthlyPaise: 149_900, annualPaise: 1_499_000, limits: limits(100, 50) as Plan['limits'], version: 1, updatedAt: '2026-12-01T00:00:00Z' },
];
const sub = (o: Partial<BillingMe['subscription']> = {}): BillingMe['subscription'] => ({
  planId: 'free', source: 'free', status: 'active', period: null, currentPeriodStart: null, currentPeriodEnd: null,
  cancelAtPeriodEnd: false, scheduledPlanId: null, scheduledPeriod: null, graceUntil: null, ...o,
});
const billingMe = (o: Partial<BillingMe['subscription']> = {}, trialAvailable = false): BillingMe => {
  const s = sub(o);
  return { plan: PLANS.find(p => p.id === s.planId)!, subscription: s, trialAvailable, billingDetails: { billingName: null, gstin: null } };
};
const PRO_PAID = { planId: 'pro', source: 'paid', period: 'monthly', currentPeriodStart: '2027-01-10T00:00:00Z', currentPeriodEnd: '2027-02-10T00:00:00Z' } as const;

function Where() { const l = useLocation(); return <output data-testid="where">{l.pathname}</output>; }
function renderAt(path: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><MemoryRouter initialEntries={[path]}><AppRoutes /><Where /></MemoryRouter></QueryClientProvider>);
}
const base = { 'GET /v1/users/me': () => ({ body: me }), 'GET /v1/notifications/unread-count': () => ({ body: { unread: 0 } }) };

beforeEach(() => { useSession.getState().setTokens(tokens(1)); vi.stubGlobal('WebSocket', class { close() {} }); });

describe('what a plan choice means (FR-BIL-16, 17)', () => {
  it('upgrades now, downgrades at the period end, and Free is not "bought"', () => {
    const free = billingMe();
    expect(PLANS.map(p => choiceFor(free, PLANS, p, 'monthly').kind)).toEqual(['current', 'checkout', 'checkout']);
    const pro = billingMe(PRO_PAID);
    expect(PLANS.map(p => choiceFor(pro, PLANS, p, 'monthly').kind)).toEqual(['later', 'current', 'checkout']);
    expect(PLANS.map(p => choiceFor(pro, PLANS, p, 'annual').kind)).toEqual(['later', 'checkout', 'checkout']);
    const annual = billingMe({ ...PRO_PAID, period: 'annual' });
    expect(choiceFor(annual, PLANS, PLANS[1], 'monthly').kind).toBe('later');
    // In grace, or on a trial, any paid plan is a new checkout.
    expect(choiceFor(billingMe({ ...PRO_PAID, status: 'grace' }), PLANS, PLANS[1], 'monthly').kind).toBe('checkout');
    expect(choiceFor(billingMe({ planId: 'pro', source: 'trial' }), PLANS, PLANS[0], 'monthly').kind).toBe('none');
  });
});

describe('Plan and billing page', () => {
  it('checks out, pays on the sandbox page and shows the result', async () => {
    let state = billingMe({}, true);
    let order = { id: 'o1', kind: 'new', planId: 'pro', period: 'monthly', amountPaise: 49_900, status: 'created', periodStart: '', periodEnd: '', checkoutUrl: 'http://localhost:3000/billing/checkout/order_0123456789abcd', method: null, failureReason: null, createdAt: '', paidAt: null };
    const { calls } = fakeGateway({
      ...base,
      'GET /v1/billing/plans': () => ({ body: { items: PLANS } }),
      'GET /v1/billing/me': () => ({ body: state }),
      'GET /v1/billing/invoices': () => ({ body: { items: [] } }),
      'POST /v1/billing/checkout': () => ({ status: 201, body: { applied: false, ...order, taxablePaise: 42_288, gstPaise: 7_612 } }),
      'GET /v1/billing/sandbox/orders/order_0123456789abcd': () => ({ body: { providerOrderId: 'order_0123456789abcd', orderId: 'o1', amountPaise: 49_900, status: order.status, planName: 'Pro', period: 'monthly', kind: 'new' } }),
      'POST /v1/billing/sandbox/orders/order_0123456789abcd/pay': () => {
        order = { ...order, status: 'paid', method: 'upi' as never };
        state = billingMe(PRO_PAID);
        return { body: { providerOrderId: 'order_0123456789abcd', orderId: 'o1', amountPaise: 49_900, status: 'paid', planName: 'Pro', period: 'monthly', kind: 'new' } };
      },
      'GET /v1/billing/orders/o1': () => ({ body: order }),
    });
    renderAt('/billing');
    expect(await screen.findByRole('heading', { name: 'Your plan: Free' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try Pro free for 14 days' })).toBeInTheDocument();
    const pro = screen.getByRole('listitem', { name: 'Pro' });
    expect(within(pro).getByText('₹499.00')).toBeInTheDocument();
    await userEvent.click(within(pro).getByRole('button', { name: 'Choose Pro' }));
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/billing/checkout/order_0123456789abcd'));
    const checkout = calls.find(c => c.path === '/v1/billing/checkout')!;
    expect(checkout.body).toEqual({ planId: 'pro', period: 'monthly' });
    expect(checkout.headers['idempotency-key']).toBeTruthy();

    expect(await screen.findByText(/No real money moves/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Pay ₹499.00' }));
    expect(await screen.findByText('Payment received')).toBeInTheDocument();
    expect(calls.find(c => c.path.endsWith('/pay'))!.body).toEqual({ outcome: 'success', method: 'upi' });
    await userEvent.click(screen.getByRole('link', { name: 'Back to Plan and billing' }));
    expect(await screen.findByRole('heading', { name: 'Your plan: Pro' })).toBeInTheDocument();
    expect(screen.getByText(/Renews on 10 Feb 2027 for ₹499.00/)).toBeInTheDocument();
  });

  it('shows the grace period, schedules a downgrade and lists invoices', async () => {
    let state = billingMe({ ...PRO_PAID, planId: 'professional', status: 'grace', graceUntil: '2027-02-17T00:00:00Z' });
    const { calls } = fakeGateway({
      ...base,
      'GET /v1/billing/plans': () => ({ body: { items: PLANS } }),
      'GET /v1/billing/me': () => ({ body: state }),
      'GET /v1/billing/invoices': () => ({ body: { items: [{ id: 'i1', number: 'HV-2027-000001', orderId: 'o1', issuedAt: '2027-01-10T00:00:00Z', billedTo: { name: 'Asha', email: null, gstin: null }, description: 'HouseVision Pro plan (monthly) subscription', taxablePaise: 42_288, gstPaise: 7_612, gstRateBp: 1800, totalPaise: 49_900, refundedPaise: 10_000 }] } }),
      'POST /v1/billing/subscription/downgrade': () => {
        state = billingMe({ ...PRO_PAID, planId: 'professional', scheduledPlanId: 'pro', scheduledPeriod: 'monthly' });
        return { body: state };
      },
    });
    const first = renderAt('/billing');
    expect(await screen.findByText('The renewal payment did not go through')).toBeInTheDocument();
    expect(screen.getByText(/stay until 17 Feb 2027/)).toBeInTheDocument();
    expect(await screen.findByRole('rowheader', { name: 'HV-2027-000001' })).toBeInTheDocument();
    expect(screen.getByText(/₹100.00 refunded/)).toBeInTheDocument();

    first.unmount();
    state = billingMe({ ...PRO_PAID, planId: 'professional' });
    renderAt('/billing');
    const pro = await screen.findByRole('listitem', { name: 'Pro' });
    await userEvent.click(within(pro).getByRole('button', { name: 'Switch to Pro at period end' }));
    await waitFor(() => expect(calls.some(c => c.path === '/v1/billing/subscription/downgrade')).toBe(true));
    expect(calls.find(c => c.path === '/v1/billing/subscription/downgrade')!.body).toEqual({ planId: 'pro', period: 'monthly' });
    expect((await screen.findAllByText(/Changes to Pro \(monthly\) on 10 Feb 2027/)).length).toBeGreaterThan(0);
  });

  it('offers the upgrade when a new project is over the plan limit (FR-PRJ-25)', async () => {
    fakeGateway({
      ...base,
      'GET /v1/projects': () => ({ body: { items: [], nextCursor: null } }),
      'POST /v1/projects': () => ({ status: 409, body: { type: 'https://housevision.dev/problems/plan-limit', title: 'Plan limit reached', status: 409, detail: 'your plan allows 3 active projects; archive one or upgrade' } }),
    });
    renderAt('/projects');
    await userEvent.click(await screen.findByRole('button', { name: 'New project' }));
    await userEvent.type(await screen.findByLabelText('Project name'), 'Fourth');
    await userEvent.click(screen.getByRole('button', { name: 'Create' }));
    expect(await screen.findByText(/allows 3 active projects/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'See plans' })).toHaveAttribute('href', '/billing');
  });
});

describe('billing for admins (FR-BIL-26)', () => {
  it('Finance looks up an account and refunds part of an invoice', async () => {
    const U = '22222222-2222-4222-8222-222222222222';
    let refunded = 0;
    const account = () => ({
      userId: U, subscription: sub(PRO_PAID), orders: [],
      invoices: [{ id: 'i1', number: 'HV-2027-000001', orderId: 'o1', issuedAt: '2027-01-10T00:00:00Z', billedTo: { name: null, email: null, gstin: null }, description: 'x', taxablePaise: 42_288, gstPaise: 7_612, gstRateBp: 1800, totalPaise: 49_900, refundedPaise: refunded }],
      ledger: [{ seq: 1, kind: 'payment', amountPaise: 49_900, details: {}, actorId: null, orderId: 'o1', at: '2027-01-10T00:00:00Z' }],
    });
    const { calls } = fakeGateway({
      ...base,
      'GET /v1/users/me': () => ({ body: { ...me, roles: ['user', 'finance'], twoFactor: { enabled: true, sessionVerified: true } } }),
      'GET /v1/admin/overview': () => ({ body: { roles: ['user', 'finance'], areas: ['billing'], recent: { items: [] } } }),
      [`GET /v1/billing/admin/users/${U}`]: () => ({ body: account() }),
      'POST /v1/billing/admin/invoices/HV-2027-000001/refund': req => { refunded += req.body.amountPaise; return { body: account().invoices[0] }; },
    });
    renderAt('/admin/billing');
    await userEvent.type(await screen.findByLabelText('User id'), U);
    await userEvent.click(screen.getByRole('button', { name: 'Look up' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Refund' }));
    const amount = screen.getByLabelText('Amount (₹)');
    await userEvent.clear(amount);
    await userEvent.type(amount, '100');
    await userEvent.type(screen.getByLabelText('Reason'), 'service outage');
    await userEvent.click(screen.getByRole('button', { name: 'Refund ₹100.00' }));
    await waitFor(() => expect(calls.find(c => c.path.endsWith('/refund'))?.body).toEqual({ amountPaise: 10_000, reason: 'service outage' }));
    expect(await screen.findByText(/₹100.00 refunded/)).toBeInTheDocument();
    expect(screen.queryByRole('form', { name: 'Complimentary plan' })).toBeNull(); // Super Admin only
  });
});
