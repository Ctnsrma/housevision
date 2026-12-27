import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { accessToken, api, ApiError, toApiError } from '../../shared/api';

/** billing-svc (packages/contracts/openapi/billing-svc.yaml, ADR-031). Money is integer paise; prices include GST. */
export type PlanId = 'free' | 'pro' | 'professional';
export type Period = 'monthly' | 'annual';
export type ExportFormat = 'png' | 'pdf_plan' | 'pdf_report' | 'xlsx' | 'dxf' | 'gltf' | 'json';
export interface Entitlements {
  maxActiveProjects: number; maxCollaborators: number; generationsPerDay: number; aiMessagesPerMonth: number; exportFormats: ExportFormat[];
}
export interface Plan { id: PlanId; name: string; rank: number; monthlyPaise: number; annualPaise: number; limits: Entitlements; version: number; updatedAt: string }
export interface Subscription {
  planId: PlanId; source: 'free' | 'paid' | 'trial' | 'complimentary'; status: 'active' | 'grace'; period: Period | null;
  currentPeriodStart: string | null; currentPeriodEnd: string | null; cancelAtPeriodEnd: boolean;
  scheduledPlanId: PlanId | null; scheduledPeriod: Period | null; graceUntil: string | null;
}
export interface BillingMe {
  plan: Plan; subscription: Subscription; trialAvailable: boolean; billingDetails: { billingName: string | null; gstin: string | null };
}
export interface Order {
  id: string; kind: 'new' | 'upgrade' | 'renewal'; planId: PlanId; period: Period; amountPaise: number;
  status: 'created' | 'paid' | 'failed' | 'superseded'; periodStart: string; periodEnd: string; checkoutUrl: string | null;
  method: string | null; failureReason: string | null; createdAt: string; paidAt: string | null;
}
export type CheckoutResult = { applied: true; amountPaise: 0 } | (Order & { applied: false; taxablePaise: number; gstPaise: number });
export interface Invoice {
  id: string; number: string; orderId: string; issuedAt: string; billedTo: { name: string | null; email: string | null; gstin: string | null };
  description: string; taxablePaise: number; gstPaise: number; gstRateBp: number; totalPaise: number; refundedPaise: number;
}
export interface LedgerEntry { seq: number; kind: string; amountPaise: number; details: Record<string, unknown>; actorId: string | null; orderId: string | null; at: string }
export interface Account { userId: string; subscription: Subscription; orders: Order[]; invoices: Invoice[]; ledger: LedgerEntry[] }
export interface SandboxOrder { providerOrderId: string; orderId: string; amountPaise: number; status: Order['status']; planName: string; period: Period; kind: Order['kind'] }

export const FORMAT_LABEL: Record<ExportFormat, string> = {
  png: 'PNG image', json: 'JSON data', pdf_plan: 'PDF plan', pdf_report: 'PDF report', xlsx: 'Excel estimate', dxf: 'DXF (CAD)', gltf: 'glTF 3D model',
};

/** Exact to the paisa, for invoices and charges. */
export const money = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const priceOf = (p: Plan, period: Period) => (period === 'monthly' ? p.monthlyPaise : p.annualPaise);
export const day = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { dateStyle: 'medium', timeZone: 'UTC' });

/** A refused create or invite because the Owner's plan is full (FR-PRJ-25: offer the upgrade). */
export const isPlanLimit = (e: unknown) => e instanceof ApiError && e.status === 409 && !!e.problem.type?.endsWith('/plan-limit');

const ME = ['billing', 'me'] as const;

export const usePlans = () => useQuery({
  queryKey: ['billing', 'plans'], staleTime: 300_000,
  queryFn: async () => (await api<{ items: Plan[] }>('/v1/billing/plans', { auth: false })).items,
});
export const useBilling = () => useQuery({ queryKey: ME, queryFn: () => api<BillingMe>('/v1/billing/me') });
export const useInvoices = () => useQuery({
  queryKey: ['billing', 'invoices'], queryFn: async () => (await api<{ items: Invoice[] }>('/v1/billing/invoices')).items,
});
export const useOrder = (id: string | undefined, poll: boolean) => useQuery({
  queryKey: ['billing', 'order', id], enabled: !!id, refetchInterval: poll ? 1000 : false,
  queryFn: () => api<Order>(`/v1/billing/orders/${id}`),
});

export function useBillingActions() {
  const qc = useQueryClient();
  const done = () => qc.invalidateQueries({ queryKey: ['billing'] });
  const post = <T,>(path: string, body?: unknown) => api<T>(path, { method: 'POST', body });
  return {
    checkout: useMutation({
      mutationFn: (v: { planId: Exclude<PlanId, 'free'>; period: Period; key: string }) =>
        api<CheckoutResult>('/v1/billing/checkout', { method: 'POST', body: { planId: v.planId, period: v.period }, idempotencyKey: v.key }),
      onSuccess: done,
    }),
    downgrade: useMutation({ mutationFn: (v: { planId: PlanId; period?: Period }) => post<BillingMe>('/v1/billing/subscription/downgrade', v), onSuccess: done }),
    cancel: useMutation({ mutationFn: () => post<BillingMe>('/v1/billing/subscription/cancel'), onSuccess: done }),
    resume: useMutation({ mutationFn: () => post<BillingMe>('/v1/billing/subscription/resume'), onSuccess: done }),
    trial: useMutation({ mutationFn: () => post<BillingMe>('/v1/billing/trial'), onSuccess: done }),
    details: useMutation({
      mutationFn: (b: { billingName: string | null; gstin: string | null }) => api<BillingMe>('/v1/billing/me/billing-details', { method: 'PUT', body: b }),
      onSuccess: data => qc.setQueryData(ME, data),
    }),
  };
}

/** The printable invoice needs the access token, so it is fetched and opened as a page of its own. */
export async function openInvoice(id: string) {
  const win = window.open('', '_blank'); // opened now, inside the click, so it is not blocked as a pop-up
  const res = await fetch(`/v1/billing/invoices/${id}/document`, { headers: { authorization: `Bearer ${await accessToken()}` } });
  if (!res.ok) { win?.close(); throw await toApiError(res); }
  const url = URL.createObjectURL(new Blob([await res.text()], { type: 'text/html' }));
  if (win) win.location.href = url; else window.location.assign(url);
}

// ---- the sandbox provider's checkout page (development and demo only)
export const useSandboxOrder = (providerOrderId: string) => useQuery({
  queryKey: ['billing', 'sandbox', providerOrderId], queryFn: () => api<SandboxOrder>(`/v1/billing/sandbox/orders/${providerOrderId}`),
});
export function useSandboxPay(providerOrderId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (b: { outcome: 'success' | 'failure'; method: 'card' | 'upi' | 'netbanking' }) =>
      api<SandboxOrder>(`/v1/billing/sandbox/orders/${providerOrderId}/pay`, { method: 'POST', body: b }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['billing'] }),
  });
}
export const useSandboxSettings = () => useMutation({
  mutationFn: (failRenewals: boolean) => api<{ failRenewals: boolean }>('/v1/billing/sandbox/settings', { method: 'PUT', body: { failRenewals } }),
});

// ---- administration (support, finance, super_admin)
export const useAccount = (userId: string) => useQuery({
  queryKey: ['billing', 'account', userId], enabled: /^[0-9a-f-]{36}$/i.test(userId),
  queryFn: () => api<Account>(`/v1/billing/admin/users/${userId}`),
});
export function useBillingAdmin() {
  const qc = useQueryClient();
  const done = () => qc.invalidateQueries({ queryKey: ['billing'] });
  return {
    grant: useMutation({
      mutationFn: (v: { userId: string; planId: Exclude<PlanId, 'free'>; until: string; reason?: string }) =>
        api<Account>(`/v1/billing/admin/users/${v.userId}/grant`, { method: 'POST', body: { planId: v.planId, until: v.until, ...(v.reason ? { reason: v.reason } : {}) } }),
      onSuccess: done,
    }),
    refund: useMutation({
      mutationFn: (v: { number: string; amountPaise: number; reason: string }) =>
        api<Invoice>(`/v1/billing/admin/invoices/${v.number}/refund`, { method: 'POST', body: { amountPaise: v.amountPaise, reason: v.reason } }),
      onSuccess: done,
    }),
    updatePlan: useMutation({
      mutationFn: (v: { id: PlanId; name?: string; monthlyPaise: number; annualPaise: number; limits: Entitlements; reason?: string }) => {
        const { id, ...body } = v;
        return api<Plan>(`/v1/billing/plans/${id}`, { method: 'PUT', body });
      },
      onSuccess: done,
    }),
  };
}
