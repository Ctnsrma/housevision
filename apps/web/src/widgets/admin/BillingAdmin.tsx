import { useState, type FormEvent } from 'react';
import {
  day, FORMAT_LABEL, money, useAccount, useBillingAdmin, usePlans, type Entitlements, type ExportFormat, type Invoice, type Plan, type PlanId,
} from '../../entities/billing';
import { describeError } from '../../shared/api';
import { dateTime, humanize } from '../../shared/lib/format';
import { Alert, Button, Card, SelectField, Spinner, TextField } from '../../shared/ui';
import { NumberField } from './common';

/**
 * Billing for admins (ADR-031): Support and Finance look up an account; Finance and the Super Admin refund
 * (FR-BIL-26); the Super Admin grants complimentary plans (FR-BIL-27) and changes plans (FR-BIL-02). Every change is
 * in the audit log; the services enforce the same rules.
 */
export function BillingAdmin({ canRefund, canGrant, canEditPlans }: { canRefund: boolean; canGrant: boolean; canEditPlans: boolean }) {
  const [text, setText] = useState('');
  const [userId, setUserId] = useState('');
  const account = useAccount(userId);
  const submit = (e: FormEvent) => { e.preventDefault(); setUserId(text.trim()); };
  return (
    <>
      <Card>
        <h2>An account's billing</h2>
        <form className="search-row" onSubmit={submit} role="search">
          <TextField label="User id" value={text} onChange={e => setText(e.target.value)} hint="From the Accounts section" />
          <Button type="submit" disabled={!/^[0-9a-f-]{36}$/i.test(text.trim())}>Look up</Button>
        </form>
        {account.isFetching && <Spinner />}
        {account.error && <Alert>{describeError(account.error)}</Alert>}
        {account.data && <>
          <p>
            <strong>{humanize(account.data.subscription.planId)}</strong> · {humanize(account.data.subscription.source)} · {account.data.subscription.status}
            {account.data.subscription.currentPeriodEnd && <> · until {day(account.data.subscription.currentPeriodEnd)}</>}
          </p>
          <h3>Invoices</h3>
          {account.data.invoices.length === 0 ? <p className="hint">None.</p> : (
            <ul className="user-list">{account.data.invoices.map(i => <InvoiceRow key={i.id} i={i} canRefund={canRefund} />)}</ul>
          )}
          <h3>Ledger</h3>
          <p className="hint">Every money and plan event, newest first. Entries are permanent.</p>
          <ol className="audit">
            {account.data.ledger.map(e => (
              <li key={e.seq} className="audit-entry">
                <span>{dateTime(e.at)}</span> <strong>{humanize(e.kind)}</strong>{e.amountPaise !== 0 && <> {money(e.amountPaise)}</>}
                {e.details.unapplied === true && <span className="hint"> (not applied: refund needed)</span>}
              </li>
            ))}
          </ol>
          {canGrant && <Grant userId={account.data.userId} />}
        </>}
      </Card>
      {canEditPlans && <PlansEditor />}
    </>
  );
}

function InvoiceRow({ i, canRefund }: { i: Invoice; canRefund: boolean }) {
  const { refund } = useBillingAdmin();
  const left = i.totalPaise - i.refundedPaise;
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState(left);
  const [reason, setReason] = useState('');
  return (
    <li className="user-row">
      <div>{i.number} · {day(i.issuedAt)} · {money(i.totalPaise)}{i.refundedPaise > 0 && <> · {money(i.refundedPaise)} refunded</>}</div>
      {canRefund && left > 0 && !open && <Button variant="link" onClick={() => setOpen(true)}>Refund</Button>}
      {open && (
        <form onSubmit={e => { e.preventDefault(); refund.mutate({ number: i.number, amountPaise: amount, reason: reason.trim() }, { onSuccess: () => setOpen(false) }); }}>
          {refund.error && <Alert>{describeError(refund.error)}</Alert>}
          <NumberField label="Amount (₹)" value={amount} onChange={setAmount} scale={100} step="0.01" hint={`At most ${money(left)}`} />
          <TextField label="Reason" value={reason} onChange={e => setReason(e.target.value)} required />
          <div className="actions">
            <Button type="submit" variant="danger" busy={refund.isPending} disabled={!reason.trim() || !(amount > 0 && amount <= left)}>Refund {Number.isNaN(amount) ? '' : money(amount)}</Button>
            <Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
          </div>
        </form>
      )}
    </li>
  );
}

function Grant({ userId }: { userId: string }) {
  const { grant } = useBillingAdmin();
  const [planId, setPlanId] = useState<Exclude<PlanId, 'free'>>('pro');
  const [until, setUntil] = useState('');
  const [reason, setReason] = useState('');
  return (
    <form aria-label="Complimentary plan" onSubmit={e => {
      e.preventDefault();
      grant.mutate({ userId, planId, until: new Date(`${until}T00:00:00Z`).toISOString(), reason: reason.trim() || undefined });
    }}>
      <h3>Complimentary plan</h3>
      {grant.error && <Alert>{describeError(grant.error)}</Alert>}
      {grant.isSuccess && <Alert tone="success">Granted.</Alert>}
      <SelectField label="Plan" value={planId} onChange={e => setPlanId(e.target.value as 'pro')} options={[{ value: 'pro', label: 'Pro' }, { value: 'professional', label: 'Professional' }]} />
      <TextField label="Until (UTC)" type="date" value={until} onChange={e => setUntil(e.target.value)} required />
      <TextField label="Reason" value={reason} onChange={e => setReason(e.target.value)} />
      <Button type="submit" busy={grant.isPending} disabled={!until}>Grant</Button>
    </form>
  );
}

const FORMATS = Object.keys(FORMAT_LABEL) as ExportFormat[];

function PlansEditor() {
  const plans = usePlans();
  return (
    <Card>
      <h2>Plans</h2>
      <p className="hint">PLACEHOLDER prices and limits until the team sets them (TBD-2). New prices apply to new payments and renewals; paid periods keep their price.</p>
      {plans.isPending && <Spinner />}
      {plans.error && <Alert>{describeError(plans.error)}</Alert>}
      {plans.data?.map(p => <PlanForm key={`${p.id}@${p.version}`} plan={p} />)}
    </Card>
  );
}

function PlanForm({ plan }: { plan: Plan }) {
  const { updatePlan } = useBillingAdmin();
  const [monthly, setMonthly] = useState(plan.monthlyPaise);
  const [annual, setAnnual] = useState(plan.annualPaise);
  const [limits, setLimits] = useState<Entitlements>(plan.limits);
  const [reason, setReason] = useState('');
  const set = (k: keyof Omit<Entitlements, 'exportFormats'>) => (v: number) => setLimits(l => ({ ...l, [k]: v }));
  const isThis = updatePlan.variables?.id === plan.id;
  return (
    <form aria-label={`${plan.name} plan`} className="plan-form" onSubmit={e => {
      e.preventDefault();
      updatePlan.mutate({ id: plan.id, monthlyPaise: monthly, annualPaise: annual, limits, reason: reason.trim() || undefined });
    }}>
      <h3>{plan.name} <span className="hint">version {plan.version}</span></h3>
      {isThis && updatePlan.error && <Alert>{describeError(updatePlan.error)}</Alert>}
      <NumberField label="Monthly price (₹, with GST)" value={monthly} onChange={setMonthly} scale={100} step="0.01" />
      <NumberField label="Yearly price (₹, with GST)" value={annual} onChange={setAnnual} scale={100} step="0.01" />
      <NumberField label="Active projects" value={limits.maxActiveProjects} onChange={set('maxActiveProjects')} step="1" />
      <NumberField label="Collaborators per project" value={limits.maxCollaborators} onChange={set('maxCollaborators')} step="1" />
      <NumberField label="Design generations a day" value={limits.generationsPerDay} onChange={set('generationsPerDay')} step="1" />
      <NumberField label="Assistant messages a month" value={limits.aiMessagesPerMonth} onChange={set('aiMessagesPerMonth')} step="1" />
      <fieldset>
        <legend>Export formats</legend>
        {FORMATS.map(f => (
          <label key={f}><input type="checkbox" checked={limits.exportFormats.includes(f)}
            onChange={e => setLimits(l => ({ ...l, exportFormats: e.target.checked ? [...l.exportFormats, f] : l.exportFormats.filter(x => x !== f) }))} /> {FORMAT_LABEL[f]}</label>
        ))}
      </fieldset>
      <TextField label="Reason (for the audit log)" value={reason} onChange={e => setReason(e.target.value)} />
      <Button type="submit" busy={isThis && updatePlan.isPending}>Save {plan.name}</Button>
    </form>
  );
}
