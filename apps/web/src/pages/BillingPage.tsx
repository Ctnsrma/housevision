import { useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  day, FORMAT_LABEL, money, openInvoice, priceOf, useBilling, useBillingActions, useInvoices, useOrder, usePlans, useSandboxOrder,
  useSandboxPay, useSandboxSettings, type BillingMe, type Period, type Plan, type PlanId,
} from '../entities/billing';
import { ApiError, describeError, newIdempotencyKey } from '../shared/api';
import { Alert, Button, Card, Spinner, TextField } from '../shared/ui';

const PERIOD_LABEL: Record<Period, string> = { monthly: 'Monthly', annual: 'Yearly' };
const SOURCE_LABEL = { free: 'Free plan', paid: 'Paid plan', trial: 'Free trial', complimentary: 'Complimentary' } as const;

/** The user's plan, the plan comparison, invoices and billing details (FR-BIL-01, 04..06, 11, 13..17, 19). */
export function BillingPage() {
  const me = useBilling();
  const plans = usePlans();
  return (
    <main id="main" className="page page-wide">
      <h1>Plan and billing</h1>
      {(me.isPending || plans.isPending) && <Spinner />}
      {me.error && <Alert>{describeError(me.error)}</Alert>}
      {plans.error && <Alert>{describeError(plans.error)}</Alert>}
      {me.data && plans.data && <>
        <CurrentPlan me={me.data} plans={plans.data} />
        <ComparePlans me={me.data} plans={plans.data} />
        <Invoices />
        <BillingDetails me={me.data} />
        <SandboxSettings />
      </>}
    </main>
  );
}

function CurrentPlan({ me, plans }: { me: BillingMe; plans: Plan[] }) {
  const a = useBillingActions();
  const s = me.subscription;
  const next = s.scheduledPlanId ? plans.find(p => p.id === s.scheduledPlanId) : undefined;
  const paid = s.source === 'paid';
  const err = a.cancel.error ?? a.resume.error ?? a.trial.error;
  return (
    <Card>
      <h2>Your plan: {me.plan.name}</h2>
      <p className="hint">{SOURCE_LABEL[s.source]}{s.period ? `, billed ${PERIOD_LABEL[s.period].toLowerCase()}` : ''}</p>
      {err && <Alert>{describeError(err)}</Alert>}
      {s.status === 'grace' && s.graceUntil && (
        <Alert tone="warning" title="The renewal payment did not go through">
          Your {me.plan.name} features stay until {day(s.graceUntil)} while we try again. After that the account moves to Free; nothing is deleted.
        </Alert>
      )}
      {paid && s.status === 'active' && s.currentPeriodEnd && !s.cancelAtPeriodEnd && !next && (
        <p>Renews on {day(s.currentPeriodEnd)} for {money(priceOf(me.plan, s.period!))}. We remind you before each charge.</p>
      )}
      {paid && s.cancelAtPeriodEnd && s.currentPeriodEnd && (
        <Alert tone="info">Cancelled: {me.plan.name} stays until {day(s.currentPeriodEnd)}, then the account moves to Free.</Alert>
      )}
      {paid && next && s.currentPeriodEnd && (
        <Alert tone="info">Changes to {next.name} ({PERIOD_LABEL[s.scheduledPeriod!].toLowerCase()}) on {day(s.currentPeriodEnd)}.</Alert>
      )}
      {(s.source === 'trial' || s.source === 'complimentary') && s.currentPeriodEnd && (
        <p>{SOURCE_LABEL[s.source]} until {day(s.currentPeriodEnd)}; then Free unless you choose a paid plan.</p>
      )}
      <Limits plan={me.plan} />
      <div className="actions">
        {paid && (s.cancelAtPeriodEnd || next) && <Button busy={a.resume.isPending} onClick={() => a.resume.mutate()}>Keep {me.plan.name}</Button>}
        {paid && s.status === 'active' && !s.cancelAtPeriodEnd && (
          <Button variant="secondary" busy={a.cancel.isPending} onClick={() => {
            if (window.confirm(`Cancel ${me.plan.name}? You keep it until the end of the period you paid for.`)) a.cancel.mutate();
          }}>Cancel plan</Button>
        )}
        {me.trialAvailable && <Button variant="secondary" busy={a.trial.isPending} onClick={() => a.trial.mutate()}>Try Pro free for 14 days</Button>}
      </div>
    </Card>
  );
}

function Limits({ plan }: { plan: Plan }) {
  const l = plan.limits;
  return (
    <ul className="plan-limits">
      <li>{l.maxActiveProjects} active projects</li>
      <li>{l.maxCollaborators === 0 ? 'No collaborators' : `${l.maxCollaborators} collaborators per project`}</li>
      <li>{l.generationsPerDay} design generations a day</li>
      <li>{l.aiMessagesPerMonth} assistant messages a month</li>
      <li>Exports: {l.exportFormats.map(f => FORMAT_LABEL[f]).join(', ')}</li>
    </ul>
  );
}

type Choice = { kind: 'current' } | { kind: 'checkout' } | { kind: 'later' } | { kind: 'none' };

/** What choosing `p` at `period` means from where the user is now (FR-BIL-16, 17). */
export function choiceFor(me: BillingMe, plans: Plan[], p: Plan, period: Period): Choice {
  const s = me.subscription;
  const paidActive = s.source === 'paid' && s.status === 'active';
  if (!paidActive) return p.id === 'free' ? (s.source === 'free' ? { kind: 'current' } : { kind: 'none' }) : { kind: 'checkout' };
  const cur = plans.find(x => x.id === s.planId) ?? me.plan;
  if (p.id === s.planId && period === s.period) return { kind: 'current' };
  if (p.id === 'free') return { kind: 'later' };
  const up = p.rank > cur.rank || (p.rank === cur.rank && period === 'annual' && s.period === 'monthly');
  return up ? { kind: 'checkout' } : { kind: 'later' };
}

function ComparePlans({ me, plans }: { me: BillingMe; plans: Plan[] }) {
  const [period, setPeriod] = useState<Period>(me.subscription.period ?? 'monthly');
  const a = useBillingActions();
  const navigate = useNavigate();
  const key = useRef(newIdempotencyKey());
  const [notice, setNotice] = useState<string>();
  const err = a.checkout.error ?? a.downgrade.error;

  async function choose(p: Plan, c: Choice) {
    setNotice(undefined);
    if (c.kind === 'later') {
      await a.downgrade.mutateAsync({ planId: p.id, ...(p.id === 'free' ? {} : { period }) });
      setNotice(p.id === 'free' ? 'Your plan ends at the end of the paid period.' : `${p.name} starts at the end of the paid period.`);
      return;
    }
    const r = await a.checkout.mutateAsync({ planId: p.id as Exclude<PlanId, 'free'>, period, key: key.current });
    key.current = newIdempotencyKey();
    if (r.applied) { setNotice(`You are on ${p.name} now. Nothing more to pay for this period.`); return; }
    // The provider's payment page. In development and the demo it is the sandbox page in this app.
    const url = new URL(r.checkoutUrl!, window.location.origin);
    if (url.origin === window.location.origin) void navigate(url.pathname); else window.location.assign(url.href);
  }

  return (
    <Card>
      <h2 id="compare">Compare plans</h2>
      <fieldset className="segmented">
        <legend className="visually-hidden">Billing period</legend>
        {(['monthly', 'annual'] as const).map(x => (
          <label key={x}><input type="radio" name="period" checked={period === x} onChange={() => setPeriod(x)} /> {PERIOD_LABEL[x]}</label>
        ))}
      </fieldset>
      <p className="hint">Prices include 18% GST. Upgrades apply at once and you pay only for the time left; downgrades wait for the end of the paid period.</p>
      {err && <Alert>{describeError(err)}</Alert>}
      {notice && <Alert tone="success">{notice}</Alert>}
      <div className="plan-grid" role="list" aria-labelledby="compare">
        {plans.map(p => {
          const c = choiceFor(me, plans, p, period);
          const price = priceOf(p, period);
          return (
            <section key={p.id} role="listitem" className={`plan-card${c.kind === 'current' ? ' current' : ''}`} aria-label={p.name}>
              <h3>{p.name}</h3>
              <p className="price">{price === 0 ? 'Free' : <>{money(price)}<span className="hint"> / {period === 'monthly' ? 'month' : 'year'}</span></>}</p>
              <Limits plan={p} />
              {c.kind === 'current' && <p className="hint">Your current plan</p>}
              {c.kind === 'checkout' && (
                <Button busy={a.checkout.isPending && a.checkout.variables?.planId === p.id} onClick={() => void choose(p, c).catch(() => undefined)}>
                  {me.subscription.source === 'paid' ? `Upgrade to ${p.name}` : `Choose ${p.name}`}
                </Button>
              )}
              {c.kind === 'later' && (
                <Button variant="secondary" busy={a.downgrade.isPending && a.downgrade.variables?.planId === p.id} onClick={() => void choose(p, c).catch(() => undefined)}>
                  {p.id === 'free' ? 'Move to Free at period end' : `Switch to ${p.name} at period end`}
                </Button>
              )}
            </section>
          );
        })}
      </div>
    </Card>
  );
}

function Invoices() {
  const invoices = useInvoices();
  const [error, setError] = useState<string>();
  return (
    <Card>
      <h2 id="invoices">Invoices</h2>
      {invoices.isPending && <Spinner />}
      {(invoices.error || error) && <Alert>{error ?? describeError(invoices.error)}</Alert>}
      {invoices.data && !invoices.data.length && <p className="hint">No invoices yet. Each payment gets a GST invoice here.</p>}
      {!!invoices.data?.length && (
        <table className="invoice-table" aria-labelledby="invoices">
          <thead><tr><th scope="col">Number</th><th scope="col">Date</th><th scope="col">For</th><th scope="col">Total</th><th scope="col"><span className="visually-hidden">Actions</span></th></tr></thead>
          <tbody>
            {invoices.data.map(i => (
              <tr key={i.id}>
                <th scope="row">{i.number}</th>
                <td>{day(i.issuedAt)}</td>
                <td>{i.description}</td>
                <td>{money(i.totalPaise)}{i.refundedPaise > 0 && <span className="hint"> ({money(i.refundedPaise)} refunded)</span>}</td>
                <td><Button variant="link" onClick={() => void openInvoice(i.id).catch(e => setError(describeError(e)))} aria-label={`Open invoice ${i.number}`}>Open</Button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}

function BillingDetails({ me }: { me: BillingMe }) {
  const { details } = useBillingActions();
  const [name, setName] = useState(me.billingDetails.billingName ?? '');
  const [gstin, setGstin] = useState(me.billingDetails.gstin ?? '');
  const [saved, setSaved] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setSaved(false);
    await details.mutateAsync({ billingName: name.trim() || null, gstin: gstin.trim() || null }).then(() => setSaved(true), () => undefined);
  }
  const field = details.error instanceof ApiError ? details.error.fieldErrors : {};
  return (
    <Card>
      <form onSubmit={submit} noValidate aria-label="Billing details">
        <h2>Billing details</h2>
        <p className="hint">Printed on invoices issued from now on (FR-BIL-14). Earlier invoices keep the details they were issued with.</p>
        {details.error && !Object.keys(field).length && <Alert>{describeError(details.error)}</Alert>}
        {saved && <Alert tone="success">Saved.</Alert>}
        <TextField label="Name on invoices" value={name} onChange={e => setName(e.target.value)} hint="Your name or your business name" />
        <TextField label="GSTIN" value={gstin} onChange={e => setGstin(e.target.value.toUpperCase())} maxLength={15}
          hint="Optional: 15 characters, for businesses registered for GST" error={field.gstin ?? field['/gstin']} />
        <Button type="submit" busy={details.isPending}>Save</Button>
      </form>
    </Card>
  );
}

/** Only does anything while the sandbox stands in for the payment provider (development and the demo). */
function SandboxSettings() {
  const set = useSandboxSettings();
  return (
    <details className="card sandbox">
      <summary>Testing payments (sandbox only)</summary>
      <p className="hint">The sandbox stands in for the payment provider: no real money moves. Make your automatic renewals fail to see the grace period.</p>
      {set.error && <Alert>{describeError(set.error)}</Alert>}
      {set.data && <Alert tone="success">{set.data.failRenewals ? 'Renewals will fail.' : 'Renewals will succeed.'}</Alert>}
      <div className="actions">
        <Button variant="secondary" busy={set.isPending} onClick={() => set.mutate(true)}>Make renewals fail</Button>
        <Button variant="secondary" busy={set.isPending} onClick={() => set.mutate(false)}>Make renewals succeed</Button>
      </div>
    </details>
  );
}

/**
 * The sandbox provider's payment page (ADR-031). With the real provider the user pays on the provider's own page and
 * card, UPI or bank details never reach HouseVision; this page only lets you pick the outcome.
 */
export function SandboxCheckoutPage() {
  const { providerOrderId = '' } = useParams();
  const order = useSandboxOrder(providerOrderId);
  const pay = useSandboxPay(providerOrderId);
  const [method, setMethod] = useState<'upi' | 'card' | 'netbanking'>('upi');
  const settled = pay.isSuccess || (order.data && order.data.status !== 'created');
  // The plan changes when billing-svc has the provider's webhook; follow the order until it says so.
  const billing = useOrder(order.data?.orderId, !!settled);
  const status = billing.data?.status;
  const final = status === 'paid' || status === 'failed' || status === 'superseded';

  return (
    <main id="main" className="page">
      <h1>Payment</h1>
      <Alert tone="warning" title="Sandbox payment page">This page stands in for the payment provider in development and demos. No real money moves.</Alert>
      {order.isPending && <Spinner />}
      {order.error && <Alert>{describeError(order.error)}</Alert>}
      {pay.error && <Alert>{describeError(pay.error)}</Alert>}
      {order.data && (
        <Card>
          <h2>{order.data.planName} plan, {PERIOD_LABEL[order.data.period].toLowerCase()}{order.data.kind === 'upgrade' ? ' (upgrade, for the time left)' : ''}</h2>
          <p className="price">{money(order.data.amountPaise)} <span className="hint">including GST</span></p>
          {!settled && <>
            <fieldset>
              <legend>Pay with</legend>
              {(['upi', 'card', 'netbanking'] as const).map(m => (
                <label key={m}><input type="radio" name="method" checked={method === m} onChange={() => setMethod(m)} /> {m === 'upi' ? 'UPI' : m === 'card' ? 'Card' : 'Net banking'}</label>
              ))}
            </fieldset>
            <div className="actions">
              <Button busy={pay.isPending && pay.variables?.outcome === 'success'} disabled={pay.isPending} onClick={() => pay.mutate({ outcome: 'success', method })}>
                Pay {money(order.data.amountPaise)}
              </Button>
              <Button variant="secondary" busy={pay.isPending && pay.variables?.outcome === 'failure'} disabled={pay.isPending} onClick={() => pay.mutate({ outcome: 'failure', method })}>
                Decline the payment
              </Button>
            </div>
          </>}
          {settled && !final && <Spinner label="Confirming the payment" />}
          {status === 'paid' && <Alert tone="success" title="Payment received">Your {order.data.planName} plan is active.</Alert>}
          {status === 'failed' && <Alert title="The payment did not go through">{billing.data?.failureReason ?? 'Nothing was charged.'} Your plan has not changed.</Alert>}
          {status === 'superseded' && <Alert tone="info">This order was replaced by a newer one. Nothing was applied.</Alert>}
          {final && <p><Link to="/billing">Back to Plan and billing</Link></p>}
        </Card>
      )}
    </main>
  );
}
