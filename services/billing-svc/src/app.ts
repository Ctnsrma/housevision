import type { FastifyRequest } from 'fastify';
import { badRequest, createHttpApp, requireAuth, requireRole, z, type AuthUser, type Logger } from '@housevision/shared';
import type { Billing } from './billing.js';
import type { Config } from './config.js';
import type { Plans } from './plans.js';
import type { SandboxProvider } from './provider.js';

export interface AppDeps {
  config: Config;
  logger: Logger;
  verify: (token: string) => Promise<AuthUser>;
  billing: Billing;
  plans: Plans;
  /** Present when the sandbox stands in for the provider: its checkout page and test switches. */
  sandbox?: SandboxProvider;
  healthChecks?: Record<string, () => Promise<boolean>>;
}

// Mirrors packages/contracts/openapi/billing-svc.yaml (NFR-SEC-06).
const uuid = z.string().uuid();
const planId = z.enum(['free', 'pro', 'professional']);
const period = z.enum(['monthly', 'annual']);
const paise = z.number().int().min(0).max(100_000_000);
const formats = z.enum(['png', 'pdf_plan', 'pdf_report', 'xlsx', 'dxf', 'gltf', 'json']);
const S = {
  planParam: z.object({ id: planId }),
  idParam: z.object({ id: uuid }),
  userParam: z.object({ userId: uuid }),
  numberParam: z.object({ number: z.string().regex(/^HV-\d{4}-\d{6}$/) }),
  providerOrder: z.object({ providerOrderId: z.string().regex(/^order_[0-9a-f]{14}$/) }),
  plan: z.object({
    name: z.string().trim().min(1).max(60).optional(), monthlyPaise: paise, annualPaise: paise, reason: z.string().max(500).optional(),
    limits: z.object({
      maxActiveProjects: z.number().int().min(1).max(10_000), maxCollaborators: z.number().int().min(0).max(1000),
      generationsPerDay: z.number().int().min(1).max(10_000), aiMessagesPerMonth: z.number().int().min(0).max(1_000_000),
      exportFormats: z.array(formats).max(7).refine(a => new Set(a).size === a.length, 'formats must not repeat'),
    }).strict(),
  }).strict(),
  details: z.object({
    billingName: z.string().trim().min(1).max(120).nullable().optional(),
    // 15 characters: state code, PAN, entity number, Z, check character (FR-BIL-14).
    gstin: z.string().trim().toUpperCase().regex(/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, 'not a valid GSTIN').nullable().optional(),
  }).strict(),
  checkout: z.object({ planId: z.enum(['pro', 'professional']), period }).strict(),
  downgrade: z.object({ planId, period: period.optional() }).strict(),
  grant: z.object({ planId: z.enum(['pro', 'professional']), until: z.string().datetime(), reason: z.string().max(500).optional() }).strict(),
  refund: z.object({ amountPaise: z.number().int().min(1).max(100_000_000), reason: z.string().trim().min(1).max(500) }).strict(),
  pay: z.object({ outcome: z.enum(['success', 'failure']), method: z.enum(['card', 'upi', 'netbanking']).default('card') }).strict(),
  sandboxSettings: z.object({ failRenewals: z.boolean() }).strict(),
};

const key = (req: FastifyRequest) => {
  const k = req.headers['idempotency-key'];
  if (typeof k !== 'string' || !k || k.length > 128) throw badRequest('Idempotency-Key header is required (max 128 chars)');
  return k;
};

declare module 'fastify' { interface FastifyRequest { rawBody?: string } }

export function buildApp({ config, logger, verify, billing, plans, sandbox, healthChecks }: AppDeps) {
  const app = createHttpApp({ service: config.SERVICE_NAME, logger, healthChecks });
  // The webhook signature covers the exact bytes the provider sent, so keep them next to the parsed body.
  const json = app.getDefaultJsonParser('error', 'error');
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (req, body, done) => {
    req.rawBody = body as string;
    return json(req, body as string, done);
  });

  const auth = { preHandler: requireAuth(verify) };
  const role = (...roles: Parameters<typeof requireRole>) => ({ preHandler: [requireAuth(verify), requireRole(...roles)] });

  app.register(async v1 => {
    // ---- plans (FR-BIL-01, 02, 05)
    v1.get('/billing/plans', async () => ({ items: await plans.list() }));
    v1.put('/billing/plans/:id', role('super_admin'), async req => plans.update(req.user!, S.planParam.parse(req.params).id, S.plan.parse(req.body)));

    // ---- the user's plan (FR-BIL-04, 06, 11, 14, 16, 17, 19)
    v1.get('/billing/me', auth, async req => billing.me(req.user!));
    v1.put('/billing/me/billing-details', auth, async req => billing.setBillingDetails(req.user!, S.details.parse(req.body)));
    v1.post('/billing/checkout', auth, async (req, reply) => reply.status(201).send(await billing.checkout(req.user!, S.checkout.parse(req.body), key(req))));
    v1.get('/billing/orders/:id', auth, async req => billing.order(req.user!, S.idParam.parse(req.params).id));
    v1.post('/billing/subscription/downgrade', auth, async req => billing.scheduleDowngrade(req.user!, S.downgrade.parse(req.body)));
    v1.post('/billing/subscription/cancel', auth, async req => billing.cancel(req.user!));
    v1.post('/billing/subscription/resume', auth, async req => billing.resume(req.user!));
    v1.post('/billing/trial', auth, async req => billing.startTrial(req.user!));

    // ---- invoices (FR-BIL-13..15)
    v1.get('/billing/invoices', auth, async req => billing.invoices(req.user!));
    v1.get('/billing/invoices/:id', auth, async req => billing.invoiceFor(req.user!, S.idParam.parse(req.params).id));
    v1.get('/billing/invoices/:id/document', auth, async (req, reply) =>
      reply.type('text/html; charset=utf-8').header('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'")
        .send(await billing.invoiceDocument(req.user!, S.idParam.parse(req.params).id)));

    // ---- the provider's webhook: no token; the signature is the permission (FR-BIL-09, 10)
    v1.post('/billing/webhooks/provider', async req => billing.webhook(req.rawBody ?? '', req.headers, req.body));

    // ---- administration (FR-BIL-26, 27; FR-ADM)
    v1.get('/billing/admin/users/:userId', role('support', 'finance', 'super_admin'), async req => billing.account(S.userParam.parse(req.params).userId));
    v1.post('/billing/admin/users/:userId/grant', role('super_admin'), async req =>
      billing.grant(req.user!, S.userParam.parse(req.params).userId, S.grant.parse(req.body)));
    v1.post('/billing/admin/invoices/:number/refund', role('finance', 'super_admin'), async req =>
      billing.refund(req.user!, S.numberParam.parse(req.params).number, S.refund.parse(req.body)));

    // ---- the sandbox provider's checkout page (development and demo only)
    if (sandbox) {
      v1.get('/billing/sandbox/orders/:providerOrderId', auth, async req => billing.sandboxOrder(req.user!, S.providerOrder.parse(req.params).providerOrderId));
      v1.post('/billing/sandbox/orders/:providerOrderId/pay', auth, async req => {
        const { providerOrderId } = S.providerOrder.parse(req.params);
        await billing.sandboxOrder(req.user!, providerOrderId); // only the order's owner pays it
        const b = S.pay.parse(req.body);
        await sandbox.pay(providerOrderId, b.outcome, b.method);
        return billing.sandboxOrder(req.user!, providerOrderId);
      });
      v1.put('/billing/sandbox/settings', auth, async req => {
        const b = S.sandboxSettings.parse(req.body);
        await sandbox.setFailRenewals(req.user!.userId, b.failRenewals);
        return b;
      });
    }
  }, { prefix: '/v1' });

  return app;
}
