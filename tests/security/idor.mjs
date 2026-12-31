#!/usr/bin/env node
// IDOR probe (ADR-036, NFR-SEC-14): an Owner builds one of everything, then a stranger, a signed-in user with no part in
// the project, calls every API operation that takes an id in its path, with the Owner's real ids and a valid body.
// Every call must be refused (403/404) without the Owner's data in the answer, and afterwards the Owner's resources
// must be as they were. Every operation in packages/contracts/openapi must be probed here or excluded with a reason,
// so a new route fails this check until someone decides.
//
//   node tests/security/idor.mjs     # against the demo stack; env BASE (http://localhost:18080), MAIL (Mailpit API)
//
// It keeps to the production rate limits (NFR-SEC-09): no infra/load.env needed.
import { readFileSync, readdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { REQUIREMENTS } from '../load/seed.mjs';
import { call, ok, mailLink, signUp, until, log } from './lib.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

// ---------------------------------------------------------------------------------------------------------------
// The Owner's world.

async function build() {
  log('setting up: an Owner, a member, a stranger, and one of everything');
  const A = await signUp('Idor Owner');
  const B = await signUp('Idor Stranger');
  const C = await signUp('Idor Architect', 'architect');
  const t = A.token;
  const name = `IDOR target ${randomUUID().slice(0, 6)}`;
  const P = (await ok('POST', '/v1/projects', { token: t, body: { name, region: 'IN-PB-LDH' } })).id;
  const req = await ok('POST', `/v1/projects/${P}/requirements`, { token: t, body: { document: REQUIREMENTS, complete: true } });
  await ok('PUT', `/v1/projects/${P}/site`, { token: t, body: { northDeg: 0, roadSides: ['front'] } });
  await ok('PUT', `/v1/projects/${P}/requirements/draft`, { token: t, body: { document: { ...REQUIREMENTS, floors: 1 } } });
  const run = await ok('POST', `/v1/projects/${P}/design-requests`, { token: t, body: { seed: 7 } });
  await until('designs', async () => (await ok('GET', `/v1/design-requests/${run.id}`, { token: t })).status === 'completed');
  const designs = (await ok('GET', `/v1/projects/${P}/designs`, { token: t })).items;
  const D = designs[0].id;
  await ok('PUT', `/v1/projects/${P}/selected-design`, { token: t, body: { designId: D } });
  const head = (await ok('GET', `/v1/designs/${D}`, { token: t })).head;
  const { revision } = await ok('POST', `/v1/designs/${D}/commands`, { token: t, body: { baseRevision: head.revision, command: { type: 'setFinish', surface: 'roof', material: 'clay-roof-tile' } } });
  const V = (await ok('POST', `/v1/designs/${D}/versions`, { token: t, body: { label: 'Probe' } })).id;
  const E = (await ok('POST', `/v1/projects/${P}/estimates`, { token: t, body: { designId: D, versionId: V } })).id;
  const ctx = await ok('GET', `/v1/projects/${P}/estimates/context?designId=${D}`, { token: t });
  const item = ctx.catalog.items[0].id;
  await ok('PUT', `/v1/projects/${P}/prices/${encodeURIComponent(item)}`, { token: t, body: { pricePaise: 12345 } });
  const T = (await ok('POST', `/v1/projects/${P}/threads`, { token: t, body: { designId: D, anchor: { floor: 0, x: 1, y: 1 }, body: 'Owner note' } })).id;
  await ok('POST', `/v1/threads/${T}/comments`, { token: t, body: { body: 'Owner reply' } });
  const R = (await ok('POST', `/v1/projects/${P}/reviews`, { token: t, body: { designId: D, versionId: V, reviewers: [] } })).id;

  // A member, so the stranger has someone to demote or remove; a pending invitation and transfer to try.
  await ok('POST', `/v1/projects/${P}/invitations`, { token: t, body: { email: C.email, role: 'architect' } });
  await ok('POST', `/v1/invitations/${await mailLink(C.email, /invitations\/accept\?token=([\w-]+)/)}/accept`, { token: C.token });
  const pendingEmail = `idor-pending-${randomUUID().slice(0, 6)}@example.test`;
  const I = (await ok('POST', `/v1/projects/${P}/invitations`, { token: t, body: { email: pendingEmail, role: 'architect' } })).id;
  await ok('POST', `/v1/projects/${P}/ownership-transfer`, { token: t, body: { userId: C.id } });
  const L = (await ok('POST', `/v1/projects/${P}/share-links`, { token: t, body: {} })).id;
  const X = (await ok('POST', '/v1/exports', { token: t, body: { designId: D, versionId: V, format: 'json' } })).id;

  // Account-level resources.
  const S = (await ok('GET', '/v1/users/me/sessions', { token: t })).items[0].id;
  // One paid order, for a real invoice; then an unpaid upgrade, for the sandbox checkout page.
  const providerId = o => o.checkoutUrl.replace(/\/+$/, '').split('/').pop().split('?')[0];
  const paid = await ok('POST', '/v1/billing/checkout', { token: t, body: { planId: 'pro', period: 'monthly' } });
  await ok('POST', `/v1/billing/sandbox/orders/${providerId(paid)}/pay`, { token: t, body: { outcome: 'success' } });
  const invoice = await until('an invoice', async () => (await ok('GET', '/v1/billing/invoices', { token: t })).items?.[0]?.id, 60_000);
  const order = await ok('POST', '/v1/billing/checkout', { token: t, body: { planId: 'professional', period: 'monthly' } });
  const providerOrderId = providerId(order);
  const N = await until('a notification for the Owner', async () => (await ok('GET', '/v1/notifications', { token: t })).items?.[0]?.id, 60_000).catch(() => null);
  const ai = await call('POST', `/v1/ai/designs/${D}/assistant`, { token: t, body: { message: 'What is the total area?' } });
  const responseId = ai.json?.responseId ?? ai.json?.id ?? null;

  return { A, B, C, name, P, reqVersionId: req.id, run: run.id, D, revision, V, E, item, T, R, I, L, X, S, order: order.id, providerOrderId, invoice, N, responseId };
}

// ---------------------------------------------------------------------------------------------------------------
// What the stranger tries: one entry per operation, the contract's path as the key.

export function probes(w) {
  const q = encodeURIComponent;
  const future = new Date(Date.now() + 30 * 86_400_000).toISOString();
  const doc = { document: REQUIREMENTS, complete: true };
  return {
    // ai-svc
    'POST /v1/ai/projects/{projectId}/requirements/parse': [`/v1/ai/projects/${w.P}/requirements/parse`, { text: 'Three bedrooms on a 30 by 50 plot' }],
    'POST /v1/ai/designs/{designId}/assistant': [`/v1/ai/designs/${w.D}/assistant`, { message: 'Delete the kitchen' }],
    'PUT /v1/ai/responses/{responseId}/feedback': w.responseId ? [`/v1/ai/responses/${w.responseId}/feedback`, { helpful: false }] : null,
    'DELETE /v1/ai/kb/documents/{documentId}': [`/v1/ai/kb/documents/${randomUUID()}`], // admin only
    // billing-svc
    'PUT /v1/billing/plans/{planId}': ['/v1/billing/plans/pro', { monthlyPaise: 1, annualPaise: 1, limits: { maxActiveProjects: 99, maxCollaborators: 99, generationsPerDay: 99, aiMessagesPerMonth: 99, exportFormats: ['png'] } }],
    'GET /v1/billing/orders/{orderId}': [`/v1/billing/orders/${w.order}`],
    'GET /v1/billing/invoices/{invoiceId}': w.invoice ? [`/v1/billing/invoices/${w.invoice}`] : null,
    'GET /v1/billing/invoices/{invoiceId}/document': w.invoice ? [`/v1/billing/invoices/${w.invoice}/document`] : null,
    'GET /v1/billing/admin/users/{userId}': [`/v1/billing/admin/users/${w.A.id}`],
    'POST /v1/billing/admin/users/{userId}/grant': [`/v1/billing/admin/users/${w.B.id}/grant`, { planId: 'professional', until: future }],
    'POST /v1/billing/admin/invoices/{number}/refund': ['/v1/billing/admin/invoices/HV-0001/refund', { amountPaise: 1, reason: 'probe' }],
    'GET /v1/billing/sandbox/orders/{providerOrderId}': w.providerOrderId ? [`/v1/billing/sandbox/orders/${w.providerOrderId}`] : null,
    'POST /v1/billing/sandbox/orders/{providerOrderId}/pay': w.providerOrderId ? [`/v1/billing/sandbox/orders/${w.providerOrderId}/pay`, { outcome: 'failure' }] : null,
    // collab-svc
    'GET /v1/projects/{projectId}/threads': [`/v1/projects/${w.P}/threads`],
    'POST /v1/projects/{projectId}/threads': [`/v1/projects/${w.P}/threads`, { designId: w.D, anchor: { floor: 0, x: 2, y: 2 }, body: 'Stranger note' }],
    'POST /v1/threads/{threadId}/comments': [`/v1/threads/${w.T}/comments`, { body: 'Stranger reply' }],
    'POST /v1/threads/{threadId}/resolve': [`/v1/threads/${w.T}/resolve`],
    'POST /v1/threads/{threadId}/reopen': [`/v1/threads/${w.T}/reopen`],
    'GET /v1/projects/{projectId}/reviews': [`/v1/projects/${w.P}/reviews`],
    'POST /v1/projects/{projectId}/reviews': [`/v1/projects/${w.P}/reviews`, { designId: w.D, versionId: w.V, reviewers: [] }],
    'GET /v1/reviews/{reviewId}': [`/v1/reviews/${w.R}`],
    'POST /v1/reviews/{reviewId}/decisions': [`/v1/reviews/${w.R}/decisions`, { decision: 'approve' }],
    'POST /v1/reviews/{reviewId}/cancel': [`/v1/reviews/${w.R}/cancel`],
    // design-svc
    'GET /v1/projects/{projectId}/design-requests': [`/v1/projects/${w.P}/design-requests`],
    'POST /v1/projects/{projectId}/design-requests': [`/v1/projects/${w.P}/design-requests`, { seed: 99 }],
    'GET /v1/design-requests/{designRequestId}': [`/v1/design-requests/${w.run}`],
    'POST /v1/design-requests/{designRequestId}/cancel': [`/v1/design-requests/${w.run}/cancel`],
    'GET /v1/projects/{projectId}/designs': [`/v1/projects/${w.P}/designs`],
    'PUT /v1/projects/{projectId}/selected-design': [`/v1/projects/${w.P}/selected-design`, { designId: w.D }],
    'GET /v1/designs/{designId}': [`/v1/designs/${w.D}`],
    'POST /v1/designs/{designId}/commands': [`/v1/designs/${w.D}/commands`, { baseRevision: w.revision, command: { type: 'setFinish', surface: 'roof', material: null } }],
    'GET /v1/designs/{designId}/versions': [`/v1/designs/${w.D}/versions`],
    'POST /v1/designs/{designId}/versions': [`/v1/designs/${w.D}/versions`, { label: 'Stranger' }],
    'GET /v1/designs/{designId}/versions/{versionId}': [`/v1/designs/${w.D}/versions/${w.V}`],
    // estimation-svc
    'GET /v1/projects/{projectId}/estimates/context': [`/v1/projects/${w.P}/estimates/context?designId=${w.D}`],
    'GET /v1/projects/{projectId}/estimates': [`/v1/projects/${w.P}/estimates`],
    'POST /v1/projects/{projectId}/estimates': [`/v1/projects/${w.P}/estimates`, { designId: w.D, versionId: w.V }],
    'GET /v1/estimates/{estimateId}': [`/v1/estimates/${w.E}`],
    'GET /v1/projects/{projectId}/prices': [`/v1/projects/${w.P}/prices`],
    'PUT /v1/projects/{projectId}/prices/{itemId}': [`/v1/projects/${w.P}/prices/${q(w.item)}`, { pricePaise: 1 }],
    'DELETE /v1/projects/{projectId}/prices/{itemId}': [`/v1/projects/${w.P}/prices/${q(w.item)}`],
    // export-worker
    'GET /v1/exports/{exportId}': [`/v1/exports/${w.X}`],
    // identity-svc
    'DELETE /v1/users/me/sessions/{sessionId}': [`/v1/users/me/sessions/${w.S}`],
    'POST /v1/admin/users/{userId}/two-factor/reset': [`/v1/admin/users/${w.A.id}/two-factor/reset`, {}],
    'POST /v1/admin/users/{userId}/deactivate': [`/v1/admin/users/${w.A.id}/deactivate`, {}],
    'POST /v1/admin/users/{userId}/reactivate': [`/v1/admin/users/${w.A.id}/reactivate`, {}],
    'PUT /v1/admin/users/{userId}/roles': [`/v1/admin/users/${w.B.id}/roles`, { roles: ['support'] }],
    // notification-svc
    'POST /v1/notifications/{notificationId}/read': w.N ? [`/v1/notifications/${w.N}/read`] : null,
    // project-svc
    'GET /v1/projects/{projectId}': [`/v1/projects/${w.P}`],
    'PATCH /v1/projects/{projectId}': [`/v1/projects/${w.P}`, { name: 'Taken over' }],
    'POST /v1/projects/{projectId}/archive': [`/v1/projects/${w.P}/archive`],
    'POST /v1/projects/{projectId}/restore': [`/v1/projects/${w.P}/restore`],
    'POST /v1/projects/{projectId}/reopen': [`/v1/projects/${w.P}/reopen`],
    'GET /v1/projects/{projectId}/membership': [`/v1/projects/${w.P}/membership`],
    'GET /v1/projects/{projectId}/activity': [`/v1/projects/${w.P}/activity`],
    'GET /v1/projects/{projectId}/members': [`/v1/projects/${w.P}/members`],
    'PATCH /v1/projects/{projectId}/members/{userId}': [`/v1/projects/${w.P}/members/${w.C.id}`, { role: 'designer' }],
    'DELETE /v1/projects/{projectId}/members/{userId}': [`/v1/projects/${w.P}/members/${w.C.id}`],
    'GET /v1/projects/{projectId}/invitations': [`/v1/projects/${w.P}/invitations`],
    'POST /v1/projects/{projectId}/invitations': [`/v1/projects/${w.P}/invitations`, { email: w.B.email, role: 'architect' }],
    'DELETE /v1/projects/{projectId}/invitations/{invitationId}': [`/v1/projects/${w.P}/invitations/${w.I}`],
    'POST /v1/projects/{projectId}/ownership-transfer': [`/v1/projects/${w.P}/ownership-transfer`, { userId: w.B.id }],
    'DELETE /v1/projects/{projectId}/ownership-transfer': [`/v1/projects/${w.P}/ownership-transfer`],
    'POST /v1/projects/{projectId}/ownership-transfer/accept': [`/v1/projects/${w.P}/ownership-transfer/accept`],
    'GET /v1/projects/{projectId}/share-links': [`/v1/projects/${w.P}/share-links`],
    'POST /v1/projects/{projectId}/share-links': [`/v1/projects/${w.P}/share-links`, {}],
    'DELETE /v1/share-links/{linkId}': [`/v1/share-links/${w.L}`],
    'DELETE /v1/projects/{projectId}': [`/v1/projects/${w.P}`, { confirmName: w.name }],
    // site-svc
    'GET /v1/projects/{projectId}/requirements': [`/v1/projects/${w.P}/requirements`],
    'POST /v1/projects/{projectId}/requirements': [`/v1/projects/${w.P}/requirements`, doc],
    'GET /v1/projects/{projectId}/requirements/draft': [`/v1/projects/${w.P}/requirements/draft`],
    'PUT /v1/projects/{projectId}/requirements/draft': [`/v1/projects/${w.P}/requirements/draft`, { document: { floors: 4 } }],
    'GET /v1/projects/{projectId}/requirements/latest': [`/v1/projects/${w.P}/requirements/latest`],
    'GET /v1/projects/{projectId}/requirements/{versionId}': [`/v1/projects/${w.P}/requirements/${w.reqVersionId}`],
    'GET /v1/projects/{projectId}/site': [`/v1/projects/${w.P}/site`],
    'PUT /v1/projects/{projectId}/site': [`/v1/projects/${w.P}/site`, { northDeg: 180, roadSides: ['rear'] }],
    'GET /v1/projects/{projectId}/site/foundation-suggestion': [`/v1/projects/${w.P}/site/foundation-suggestion?floors=2&constructionType=rcc_frame`],
    'GET /v1/projects/{projectId}/site/rules': [`/v1/projects/${w.P}/site/rules`],
  };
}

/** Operations not probed as a stranger, and why. Each is a decision; the reason is printed with the results. */
export const EXCLUDED = {
  'GET /v1/price-catalogs/{catalogVersion}': 'reference data: every signed-in user may read price catalogs (FR-EST-05)',
  'GET /v1/rule-sets/{ruleSetVersion}': 'reference data: every signed-in user may read rule sets (FR-SITE-08)',
  'GET /v1/shared/{token}': 'capability token in the path (ADR-010); a made-up token is checked below',
  'GET /v1/shared/{token}/design': 'capability token in the path (ADR-033); a made-up token is checked below',
  'GET /v1/invitations/{token}': 'capability token: possession of the emailed token is the proof (ADR-010)',
  'POST /v1/invitations/{token}/accept': 'capability token: possession of the emailed token is the proof (ADR-010)',
  'POST /v1/invitations/{token}/decline': 'capability token: possession of the emailed token is the proof (ADR-010)',
  'GET /v1/projects/{projectId}/cost-model': 'internal: design-svc calls it inside the network and the gateway does not route it; a stranger gets 404 (estimation-svc app.test.ts)',
  'GET /v1/exports/{exportId}/file': 'signed URL, the signature is the permission (FR-EXP-21); an unsigned request is checked below',
};

export function contractOperations() {
  const ops = [];
  const dir = path.join(ROOT, 'packages', 'contracts', 'openapi');
  for (const f of readdirSync(dir)) {
    const d = YAML.parse(readFileSync(path.join(dir, f), 'utf8'));
    for (const [p, item] of Object.entries(d.paths ?? {}))
      for (const m of Object.keys(item)) if (['get', 'post', 'put', 'patch', 'delete'].includes(m) && p.includes('{')) ops.push(`${m.toUpperCase()} ${p}`);
  }
  return ops.sort();
}

// ---------------------------------------------------------------------------------------------------------------

async function main() {
  const t0 = Date.now();
  const w = await build();
  const table = probes(w);
  const findings = [], skipped = [];

  const unclassified = contractOperations().filter(op => !(op in table) && !(op in EXCLUDED));
  for (const op of unclassified) findings.push(`${op}: in the contracts but neither probed nor excluded`);
  for (const op of Object.keys(table)) if (!contractOperations().includes(op)) findings.push(`${op}: probed but not in the contracts`);

  const secrets = [w.A.email, w.name, w.C.email];
  log(`probing ${Object.keys(table).length} operations as the stranger`);
  for (const [op, entry] of Object.entries(table)) {
    if (!entry) { skipped.push(op); continue; }
    const [p, body] = entry;
    const r = await call(op.split(' ')[0], p, { token: w.B.token, body });
    const leaked = secrets.filter(s => r.text.includes(s));
    // A 404 from the router means the probe has the path wrong, which would look like a refusal.
    if (r.status === 404 && /^no route /.test(r.json?.detail ?? '')) { findings.push(`${op}: the probe's path ${p} does not exist`); continue; }
    const refused = r.status === 403 || r.status === 404;
    if (!refused || leaked.length) findings.push(`${op}: ${r.status}${leaked.length ? ` and the answer contains ${leaked.join(', ')}` : ''} ${r.text.slice(0, 160)}`);
    log(`  ${refused && !leaked.length ? 'refused' : 'FINDING'} ${r.status} ${op}`);
  }

  // Control: the Owner reads every one of those paths, so a refusal above was about the stranger, not a wrong id.
  // Admin-only reads are refused to the Owner too and are left out.
  for (const [op, entry] of Object.entries(table)) {
    if (!entry || !op.startsWith('GET ') || op.includes('/admin/')) continue;
    const r = await call('GET', entry[0], { token: w.A.token });
    if (r.status !== 200) findings.push(`${op}: the Owner gets ${r.status}, so the stranger's refusal proves nothing`);
  }

  // Capability routes with made-up or missing credentials.
  for (const p of [`/v1/shared/${randomUUID()}`, `/v1/shared/${randomUUID()}/design`, `/v1/exports/${w.X}/file`]) {
    const r = await call('GET', p, { token: w.B.token });
    if (![400, 401, 403, 404, 422].includes(r.status)) findings.push(`GET ${p}: ${r.status} without a valid token or signature`);
  }

  // Lists the stranger can call must not show any of it.
  for (const p of ['/v1/projects?limit=50', '/v1/notifications', '/v1/billing/invoices', '/v1/users/me/sessions']) {
    const r = await call('GET', p, { token: w.B.token });
    const ids = [w.P, w.D, w.N, w.S, w.order, w.invoice].filter(Boolean).filter(id => r.text.includes(id));
    if (ids.length) findings.push(`GET ${p}: the stranger's list contains the Owner's ${ids.join(', ')}`);
  }

  // Nothing the stranger tried changed anything.
  const t = w.A.token;
  const checks = {
    'project name': async () => (await ok('GET', `/v1/projects/${w.P}`, { token: t })).name === w.name,
    'member role': async () => (await ok('GET', `/v1/projects/${w.P}/members`, { token: t })).items.some(m => m.userId === w.C.id && m.role === 'architect'),
    'pending invitation': async () => (await ok('GET', `/v1/projects/${w.P}/invitations`, { token: t })).items.some(i => i.id === w.I),
    'share link': async () => (await ok('GET', `/v1/projects/${w.P}/share-links`, { token: t })).items.some(l => l.id === w.L && !l.revokedAt),
    'design head': async () => (await ok('GET', `/v1/designs/${w.D}`, { token: t })).head.revision === w.revision,
    'thread comments': async () => JSON.stringify(await ok('GET', `/v1/projects/${w.P}/threads`, { token: t })).includes('Stranger') === false,
    'review open': async () => (await ok('GET', `/v1/reviews/${w.R}`, { token: t })).status === 'open',
    'price override': async () => (await ok('GET', `/v1/projects/${w.P}/prices`, { token: t })).items.some(i => i.itemId === w.item && Number(i.pricePaise) === 12345),
    'site north': async () => (await ok('GET', `/v1/projects/${w.P}/site`, { token: t })).northDeg === 0,
    'requirement versions': async () => (await ok('GET', `/v1/projects/${w.P}/requirements`, { token: t })).items.length === 1,
    "Owner's session": async () => (await call('GET', '/v1/users/me', { token: t })).status === 200,
    // Last: cancelling it answers 204 only while it is still pending.
    'ownership transfer still pending': async () => (await call('DELETE', `/v1/projects/${w.P}/ownership-transfer`, { token: t })).status === 204,
  };
  for (const [what, check] of Object.entries(checks)) {
    const good = await check().catch(e => { log(`    ${what}: ${e.message}`); return false; });
    if (!good) findings.push(`after the probes, ${what} is not as the Owner left it`);
  }

  log(`\nexcluded (${Object.keys(EXCLUDED).length}):`);
  for (const [op, why] of Object.entries(EXCLUDED)) log(`  ${op} — ${why}`);
  if (skipped.length) log(`not probed this run, no such resource was made (${skipped.length}): ${skipped.join('; ')}`);
  log(`\n${findings.length ? `${findings.length} FINDING(S)` : 'no findings'} in ${Math.round((Date.now() - t0) / 1000)} s`);
  for (const f of findings) log(`  - ${f}`);
  process.exit(findings.length ? 1 : 0);
}

if (process.argv[1]?.endsWith('idor.mjs')) main().catch(e => { log('probe failed:', e.stack); process.exit(2); });
