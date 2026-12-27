import { describe, it, expect, beforeAll, afterAll, onTestFailed } from 'vitest';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import type { Layout } from '@housevision/design-engine';
import { estimate } from '@housevision/estimation';
import { buildModel } from '../../../apps/web/src/entities/design/model3d.ts';
import { base32Decode, totp } from '../../../services/identity-svc/src/totp.ts';
import { Stack, stackEnv } from '../src/stack.ts';

/**
 * Increment 1 end to end (ROADMAP): register -> project -> requirements -> generate -> view, against the real
 * services started from their own entry points. Everything goes through the gateway, as the web app does.
 */
const env = stackEnv();

describe.skipIf(!env)('Increment 1 flow across the services', () => {
  const stack = new Stack(env!);
  beforeAll(() => stack.start());
  afterAll(() => stack.stop());

  type Res = { status: number; body: any; headers: Headers };
  const call = async (method: string, path: string, o: { token?: string; body?: unknown; key?: string } = {}): Promise<Res> => {
    const headers: Record<string, string> = {};
    if (o.body !== undefined) headers['content-type'] = 'application/json';
    if (o.token) headers.authorization = `Bearer ${o.token}`;
    if (o.key) headers['idempotency-key'] = o.key;
    const res = await fetch(`${stack.gatewayUrl}${path}`, { method, headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers };
  };
  const ok = (r: Res, status = 200) => {
    if (r.status !== status) throw new Error(`expected ${status}, got ${r.status}: ${JSON.stringify(r.body)}`);
    return r.body;
  };
  /** Events cross the broker, so read models catch up shortly after the call. */
  const waitUntil = async (check: () => Promise<boolean>, ms = 15_000) => {
    for (const end = Date.now() + ms; Date.now() < end; await new Promise(r => setTimeout(r, 200))) if (await check()) return;
    throw new Error('timed out waiting');
  };

  it('takes a new user from sign-up to viewing generated designs', async () => {
    onTestFailed(() => { console.error(stack.logs()); });
    const email = `it-${randomUUID().slice(0, 8)}@example.test`;
    const password = 'brick-and-mortar-2026';

    // 1. Register; the account is confirmed through the link in the email (FR-IDN-01, 02).
    ok(await call('POST', '/v1/auth/register', { body: { name: 'Integration Tester', email, password, accountType: 'homeowner', acceptTerms: true } }), 202);
    const mail = await stack.smtp.waitFor(email, /verify-email\?token=/);
    const token = /verify-email\?token=([\w-]+)/.exec(mail.text)![1];
    expect(mail.text).toContain('http://localhost:8080/verify-email?token=');

    // Before verifying, the user can sign in but not create a project.
    const early = ok(await call('POST', '/v1/auth/login', { body: { email, password } }));
    expect((await call('POST', '/v1/projects', { token: early.accessToken, body: { name: 'Too soon', region: 'IN-PB-LDH' }, key: randomUUID() })).status).toBe(403);

    ok(await call('POST', '/v1/auth/verify-email', { body: { token } }), 204);
    const { accessToken: at } = ok(await call('POST', '/v1/auth/login', { body: { email, password } }));
    expect(ok(await call('GET', '/v1/users/me', { token: at }))).toMatchObject({ email, emailVerified: true });

    // 2. Project (FR-PRJ-01). A retry with the same key returns the same project.
    const key = randomUUID();
    const project = ok(await call('POST', '/v1/projects', { token: at, body: { name: 'Integration Villa', region: 'IN-PB-LDH' }, key }), 201);
    expect(project).toMatchObject({ name: 'Integration Villa', myRole: 'owner', status: 'draft' });
    expect(ok(await call('POST', '/v1/projects', { token: at, body: { name: 'Integration Villa', region: 'IN-PB-LDH' }, key }), 201).id).toBe(project.id);
    const P = project.id as string;

    // 3. Requirements and site (FR-REQ, FR-SITE). site-svc checks membership with project-svc on each call.
    const document = {
      unit: 'ft', plot: { width: 30, depth: 50 }, builtUpArea: 1600, floors: 2, budgetPaise: 50_00_000_00,
      budgetIncludesInteriors: false, constructionType: 'rcc_frame',
      rooms: { bedrooms: 3, bathrooms: 2, kitchens: 1, attachedBathrooms: 1, livingDining: 'combined', parkingSlots: 0, extras: [] },
      style: 'modern', priorities: ['space', 'light', 'budget', 'vastu'], vastu: true,
    };
    const tooBig = await call('POST', `/v1/projects/${P}/requirements`, { token: at, body: { document: { ...document, builtUpArea: 9000 }, complete: true }, key: randomUUID() });
    expect(tooBig.status).toBe(422); // the engine's hard constraints refuse a complete version
    const req = ok(await call('POST', `/v1/projects/${P}/requirements`, { token: at, body: { document, complete: true }, key: randomUUID() }), 201);
    expect(req).toMatchObject({ version: 1, complete: true, check: { valid: true } });
    ok(await call('PUT', `/v1/projects/${P}/site`, { token: at, body: { northDeg: 0, roadSides: ['front'] } }));

    // 4. Generate: design-svc publishes a job, the worker runs the engine, design-svc stores the results (FR-GEN).
    const genKey = randomUUID();
    const run = ok(await call('POST', `/v1/projects/${P}/design-requests`, { token: at, body: { seed: 42 }, key: genKey }), 202);
    expect(run).toMatchObject({ status: 'queued', reqVersionId: req.id, seed: 42 });
    expect(ok(await call('POST', `/v1/projects/${P}/design-requests`, { token: at, body: { seed: 42 }, key: genKey }), 202).id).toBe(run.id);
    expect((await call('POST', `/v1/projects/${P}/design-requests`, { token: at, body: {}, key: randomUUID() })).status).toBe(409); // one run at a time

    let done = run;
    let sawProgress = false;
    const end = Date.now() + 180_000;
    while (done.status === 'queued' && Date.now() < end) {
      await new Promise(r => setTimeout(r, 500));
      done = ok(await call('GET', `/v1/design-requests/${run.id}`, { token: at }));
      if (done.progress) sawProgress = true;
    }
    expect(done.status, `run ended as ${done.status}: ${done.failureReason}`).toBe('completed');
    expect(sawProgress || done.progress !== null).toBe(true);
    expect(done.designs.length).toBeGreaterThanOrEqual(1);

    // 5. View: the options list, then one design with its layout; every option passes the engine's checks.
    const list = ok(await call('GET', `/v1/projects/${P}/designs`, { token: at }));
    expect(list.items.length).toBe(done.designs.length);
    expect(list.items.every((d: { valid: boolean }) => d.valid)).toBe(true);
    expect(list.items.filter((d: { bestMatch: boolean }) => d.bestMatch)).toHaveLength(1);

    const best = list.items.find((d: { bestMatch: boolean }) => d.bestMatch);

    // The requester hears that the designs are ready, in the app and by email (FR-NOT-01, 07, 08), and one click in
    // the email turns that email off without signing in (FR-NOT-16).
    await waitUntil(async () => ok(await call('GET', '/v1/notifications/unread-count', { token: at })).unread > 0);
    expect(ok(await call('GET', '/v1/notifications', { token: at })).items[0]).toMatchObject({
      type: 'designs_ready', title: 'Your designs are ready', link: `/projects/${P}?tab=designs`, read: false,
    });
    const ready = await stack.smtp.waitFor(email, /Your designs are ready/);
    expect(ready.raw).toMatch(/List-Unsubscribe-Post: List-Unsubscribe=One-Click/);
    const unsub = /unsubscribe\?token=([\w.-]+)/.exec(ready.text)![1];
    expect(ok(await call('POST', `/v1/notifications/unsubscribe?token=${unsub}`))).toMatchObject({ type: 'designs_ready', email: 'off' });
    expect(ok(await call('GET', '/v1/notifications/preferences', { token: at })).types.find((t: { type: string }) => t.type === 'designs_ready').email).toBe('off');
    ok(await call('POST', '/v1/notifications/read-all', { token: at }));

    const design = ok(await call('GET', `/v1/designs/${best.id}`, { token: at }));
    expect(design.head.validation).toMatchObject({ valid: true, violations: [] });
    const layout = design.head.layout as Layout;
    expect(layout.plot).toMatchObject({ width: 30, depth: 50 });
    expect(layout.floors.map(f => f.level)).toEqual([0, 1]);
    const bedrooms = layout.floors.flatMap(f => f.rooms).filter(r => r.type === 'bedroom');
    expect(bedrooms.length).toBe(3);

    // The web app's 3D model builds from the stored layout: every room has a floor tile and is listed for screen readers.
    const model = buildModel(layout);
    const rooms = layout.floors.flatMap(f => f.rooms);
    expect(model.boxes.filter(b => b.kind === 'floor')).toHaveLength(rooms.length);
    expect(model.boxes.some(b => b.kind === 'wall')).toBe(true);
    expect(model.summary.flatMap(f => f.rooms).map(r => r.id).sort()).toEqual(rooms.map(r => r.id).sort());

    // The owner selects the option they like (FR-GEN-27).
    ok(await call('PUT', `/v1/projects/${P}/selected-design`, { token: at, body: { designId: best.id } }));
    expect(ok(await call('GET', `/v1/projects/${P}/designs`, { token: at })).selectedDesignId).toBe(best.id);

    // Edit the design through the gateway, as the web editor does: checks and scores come back, and the inverse undoes it (FR-EDT-13, 18, 34).
    const send = (baseRevision: number, command: unknown) => call('POST', `/v1/designs/${best.id}/commands`, { token: at, body: { baseRevision, command } });
    const moved = ok(await send(design.head.revision, { type: 'moveRoom', roomId: bedrooms[0].id, x: 0, y: 0 }));
    expect(moved.validation.valid).toBe(false); // over the setback: a draft may be invalid, but it says so
    expect((await send(design.head.revision, moved.inverse)).status).toBe(409); // based on an old revision
    const undone = ok(await send(moved.revision, moved.inverse));
    expect(undone.validation.valid).toBe(true);
    ok(await send(undone.revision, { type: 'setFinish', surface: 'roof', material: 'clay-roof-tile' }));
    const edited = ok(await call('GET', `/v1/designs/${best.id}`, { token: at }));
    expect(edited.head.layout).toEqual({ ...layout, finishes: { roof: 'clay-roof-tile' } });

    // Live collaboration (ADR-028): someone watching the design over realtime-gateway sees each saved command.
    if (stack.realtimeUrl) {
      const ws = new WebSocket(stack.realtimeUrl);
      const frames: any[] = [];
      ws.addEventListener('message', e => frames.push(JSON.parse(String(e.data))));
      await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
      const seen = async (test: (m: any) => boolean) => { await waitUntil(async () => frames.some(test), 5000); return frames.find(test); };
      ws.send(JSON.stringify({ type: 'hello', token: at }));
      await seen(m => m.type === 'ready');
      ws.send(JSON.stringify({ type: 'join', designId: best.id }));
      expect((await seen(m => m.type === 'presence')).viewers).toHaveLength(1);
      const again = ok(await call('POST', `/v1/designs/${best.id}/commands`, { token: at, body: { baseRevision: edited.head.revision, command: { type: 'setFinish', surface: 'roof', material: 'clay-roof-tile' }, clientId: 'it-flow-tab' } }));
      expect(await seen(m => m.type === 'change')).toMatchObject({ designId: best.id, projectId: P, revision: again.revision, clientId: 'it-flow-tab', command: { type: 'setFinish' } });
      ws.close();
    }

    // Price a saved version (FR-EST): estimation-svc reads the version from design-svc and the inputs from site-svc.
    const version = ok(await call('POST', `/v1/designs/${best.id}/versions`, { token: at, body: { label: 'Priced' }, key: randomUUID() }), 201);
    const ctx = ok(await call('GET', `/v1/projects/${P}/estimates/context?designId=${best.id}`, { token: at }));
    expect(ctx.inputs).toMatchObject({ constructionType: 'rcc_frame', soilAssumed: true });
    expect(ctx.budget).toEqual({ budgetPaise: document.budgetPaise, includesInteriors: false });
    const priced = ok(await call('POST', `/v1/projects/${P}/estimates`, { token: at, body: { designId: best.id, versionId: version.id }, key: randomUUID() }), 201);
    expect(priced.result.total.low).toBeLessThan(priced.result.total.likely);
    expect(priced.result.total.likely).toBeLessThan(priced.result.total.high);
    expect(priced.result.builtUpAreaSqft).toBeGreaterThan(1000);
    expect(priced.result.disclaimer).toMatch(/not a professional quotation/);
    // The browser computes the same figure from the context and the same layout (FR-EST-27).
    const live = estimate(edited.head.layout, ctx.inputs, ctx.catalog, { userPrices: ctx.userPrices, budget: ctx.budget, asOf: ctx.asOf, contingencyPct: 10 });
    expect(live.total).toEqual(priced.result.total);

    // Comment on the plan, submit the priced version for review and approve it as the only reviewer (FR-COL, ADR-027).
    const thread = ok(await call('POST', `/v1/projects/${P}/threads`, { token: at, key: randomUUID(), body: {
      designId: best.id, anchor: { floor: 0, x: 10, y: 10, elementId: bedrooms[0].id, view: 'plan' }, body: 'Bigger window here?', mentions: [] } }), 201);
    ok(await call('POST', `/v1/threads/${thread.id}/resolve`, { token: at }));
    const review = ok(await call('POST', `/v1/projects/${P}/reviews`, { token: at, key: randomUUID(), body: { designId: best.id, versionId: version.id, reviewers: [] } }), 201);
    const status = async () => ok(await call('GET', `/v1/projects/${P}`, { token: at })).status as string;
    await waitUntil(async () => (await status()) === 'in_review');
    ok(await call('POST', `/v1/reviews/${review.id}/decisions`, { token: at, body: { decision: 'approve' } }), 201);
    expect(ok(await call('GET', `/v1/reviews/${review.id}`, { token: at })).status).toBe('approved');
    await waitUntil(async () => (await status()) === 'approved');
    await waitUntil(async () => ok(await call('GET', `/v1/designs/${best.id}/versions`, { token: at })).items.find((v: { id: string }) => v.id === version.id).approvedAt != null);

    // Another user sees none of it (FR-PRJ: membership checked by each service).
    const stranger = `it-${randomUUID().slice(0, 8)}@example.test`;
    ok(await call('POST', '/v1/auth/register', { body: { name: 'Stranger', email: stranger, password, accountType: 'homeowner', acceptTerms: true } }), 202);
    const { accessToken: st } = ok(await call('POST', '/v1/auth/login', { body: { email: stranger, password } }));
    for (const path of [`/v1/projects/${P}`, `/v1/projects/${P}/requirements/latest`, `/v1/projects/${P}/designs`, `/v1/designs/${best.id}`, `/v1/estimates/${priced.id}`]) {
      expect([403, 404], path).toContain((await call('GET', path, { token: st })).status);
    }
    expect((await call('GET', `/v1/designs/${best.id}`)).status).toBe(401);
  });

  /** Register and verify through the email link; returns the email. */
  const signUp = async (name: string) => {
    const email = `it-${randomUUID().slice(0, 8)}@example.test`;
    ok(await call('POST', '/v1/auth/register', { body: { name, email, password: 'brick-and-mortar-2026', accountType: 'homeowner', acceptTerms: true } }), 202);
    const mail = await stack.smtp.waitFor(email, /verify-email\?token=/);
    ok(await call('POST', '/v1/auth/verify-email', { body: { token: /verify-email\?token=([\w-]+)/.exec(mail.text)![1] } }), 204);
    return email;
  };
  const signIn = async (email: string) => ok(await call('POST', '/v1/auth/login', { body: { email, password: 'brick-and-mortar-2026' } })).accessToken as string;

  it('shows a removed member nothing more, from every service (ADR-003, ADR-030)', async () => {
    onTestFailed(() => { console.error(stack.logs()); });
    const owner = await signIn(await signUp('Copy Owner'));
    const guestEmail = await signUp('Copy Guest');
    const guest = await signIn(guestEmail);
    const P = ok(await call('POST', '/v1/projects', { token: owner, body: { name: 'Copy check', region: 'IN-PB-LDH' }, key: randomUUID() }), 201).id;
    ok(await call('POST', `/v1/projects/${P}/invitations`, { token: owner, body: { email: guestEmail, role: 'viewer' }, key: randomUUID() }), 201);
    const invite = await stack.smtp.waitFor(guestEmail, /invitations\/accept\?token=/);
    ok(await call('POST', `/v1/invitations/${/invitations\/accept\?token=([\w-]+)/.exec(invite.text)![1]}/accept`, { token: guest }));
    const guestId = ok(await call('GET', '/v1/users/me', { token: guest })).id;

    // Views, one per service. site-svc's "no draft yet" is a 404 too, so the problem detail tells them apart.
    const views = [`/v1/projects/${P}/designs`, `/v1/projects/${P}/threads`, `/v1/projects/${P}/prices`, `/v1/projects/${P}/requirements/draft`];
    const refused = async (path: string) => { const r = await call('GET', path, { token: guest }); return r.status === 404 && r.body.detail === 'project not found'; };
    for (const path of views) expect(await refused(path), path).toBe(false);
    // Every service has its own copy of the membership from the events.
    const copies = ['design', 'collab', 'site', 'estimation'] as const;
    const has = async (svc: (typeof copies)[number], removed: boolean) => {
      const db = new pg.Client({ connectionString: stack.db(svc) });
      await db.connect();
      try { return (await db.query('SELECT 1 FROM replica_members WHERE project_id = $1 AND user_id = $2 AND removed = $3', [P, guestId, removed])).rowCount === 1; }
      finally { await db.end(); }
    };
    for (const svc of copies) await waitUntil(() => has(svc, false));

    ok(await call('DELETE', `/v1/projects/${P}/members/${guestId}`, { token: owner }), 204);
    // A change asks project-svc, so it is refused at once.
    const thread = await call('POST', `/v1/projects/${P}/threads`, { token: guest, key: randomUUID(), body: { designId: randomUUID(), anchor: { floor: 0, x: 1, y: 1 }, body: 'Still here?' } });
    expect(thread.status).toBe(404);
    // Views follow as soon as the event arrives.
    for (const svc of copies) await waitUntil(() => has(svc, true));
    for (const path of views) expect(await refused(path), path).toBe(true);
    expect(await refused(`/v1/projects/${P}/designs`)).toBe(true);
    // The owner still sees everything.
    expect((await call('GET', `/v1/projects/${P}/threads`, { token: owner })).status).toBe(200);
  });

  it('a paid plan: checkout, the provider\'s signed webhook through the gateway, invoice, and higher limits everywhere (ADR-031)', async () => {
    onTestFailed(() => { console.error(stack.logs()); });
    const plans = ok(await call('GET', '/v1/billing/plans')).items; // public: the plan comparison
    expect(plans.map((p: { id: string }) => p.id)).toEqual(['free', 'pro', 'professional']);
    const token = await signIn(await signUp('Paying Owner'));
    for (const name of ['One', 'Two', 'Three']) ok(await call('POST', '/v1/projects', { token, body: { name, region: 'IN-PB-LDH' }, key: randomUUID() }), 201);
    const fourth = () => call('POST', '/v1/projects', { token, body: { name: 'Four', region: 'IN-PB-LDH' }, key: randomUUID() });
    expect((await fourth()).body).toMatchObject({ status: 409, type: expect.stringMatching(/plan-limit$/) });

    // The name on the invoice comes from user.registered; wait until billing-svc has it (event lag).
    const userId = ok(await call('GET', '/v1/users/me', { token })).id;
    await waitUntil(async () => {
      const db = new pg.Client({ connectionString: stack.db('billing') });
      await db.connect();
      try { return (await db.query('SELECT 1 FROM customers WHERE user_id = $1 AND display_name IS NOT NULL', [userId])).rowCount === 1; }
      finally { await db.end(); }
    });
    const order = ok(await call('POST', '/v1/billing/checkout', { token, body: { planId: 'pro', period: 'monthly' }, key: randomUUID() }), 201);
    expect(order).toMatchObject({ amountPaise: 49_900, status: 'created' });
    const providerOrderId = order.checkoutUrl.split('/').pop();
    // The sandbox page's choice; the sandbox then posts the signed webhook to the gateway, which passes it on unchanged.
    ok(await call('POST', `/v1/billing/sandbox/orders/${providerOrderId}/pay`, { token, body: { outcome: 'success', method: 'upi' } }));
    await waitUntil(async () => ok(await call('GET', `/v1/billing/orders/${order.id}`, { token })).status === 'paid');
    expect(ok(await call('GET', '/v1/billing/me', { token })).subscription).toMatchObject({ planId: 'pro', source: 'paid', status: 'active' });
    const [invoice] = ok(await call('GET', '/v1/billing/invoices', { token })).items;
    expect(invoice).toMatchObject({ totalPaise: 49_900, gstPaise: 7_612, billedTo: { name: 'Paying Owner' } });
    const doc = await fetch(`${stack.gatewayUrl}/v1/billing/invoices/${invoice.id}/document`, { headers: { authorization: `Bearer ${token}` } });
    expect(await doc.text()).toContain(invoice.number);

    // project-svc hears subscription.changed and applies the Pro limits.
    await waitUntil(async () => (await fourth()).status === 201);
    // A forged webhook is refused at billing-svc, even though the gateway lets it through without a token.
    const forged = await fetch(`${stack.gatewayUrl}/v1/billing/webhooks/provider`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-razorpay-signature': '0'.repeat(64), 'x-razorpay-event-id': 'evt_forged' },
      body: JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: 'pay_x', order_id: providerOrderId, amount: 49_900, currency: 'INR' } } } }),
    });
    expect(forged.status).toBe(401);
  });

  it('lets an admin change rules, prices and accounts, each kept in the audit log (FR-ADM-03, 04, 05, 19, 20)', async () => {
    onTestFailed(() => { console.error(stack.logs()); });
    const adminEmail = await signUp('Platform Admin');
    const userEmail = await signUp('Someone Else');
    // The first admin is made in the database, as tools/README and the grant-role CLI describe.
    const db = new pg.Client({ connectionString: stack.db('identity') });
    await db.connect();
    try { await db.query(`UPDATE users SET roles = '{user,super_admin}' WHERE email = $1`, [adminEmail]); } finally { await db.end(); }
    // Admin roles stay dormant until the account has two-factor sign-in (FR-ADM-02, ADR-024).
    const dormant = await signIn(adminEmail);
    expect((await call('GET', '/v1/admin/overview', { token: dormant })).status).toBe(403);
    expect(ok(await call('GET', '/v1/users/me', { token: dormant })).twoFactor).toMatchObject({ enabled: false, required: true });
    const setup = ok(await call('POST', '/v1/users/me/two-factor/setup', { token: dormant, body: { password: 'brick-and-mortar-2026' } }));
    const secret = base32Decode(setup.secret);
    const enabled = ok(await call('POST', '/v1/users/me/two-factor/enable', { token: dormant, body: { code: totp(secret, Date.now()) } }));
    expect(enabled.recoveryCodes).toHaveLength(10);
    expect(ok(await call('GET', '/v1/admin/overview', { token: enabled.tokens.accessToken })).areas).toEqual(['content', 'users', 'billing']);
    // Signing in again takes the password, then a code; a fresh code is needed, so use a recovery code here.
    const step1 = ok(await call('POST', '/v1/auth/login', { body: { email: adminEmail, password: 'brick-and-mortar-2026' } }));
    expect(step1).toMatchObject({ twoFactorRequired: true });
    expect((await call('POST', '/v1/auth/login/two-factor', { body: { challenge: step1.challenge, code: '000000' } })).status).toBe(401);
    const at = ok(await call('POST', '/v1/auth/login/two-factor', { body: { challenge: step1.challenge, code: enabled.recoveryCodes[0] } })).accessToken as string;
    const plain = await signIn(userEmail);
    expect((await call('GET', '/v1/admin/overview', { token: plain })).status).toBe(403);
    expect((await call('POST', '/v1/rule-sets', { token: plain, body: {} })).status).toBe(403);

    // Prices: a Punjab catalog from the national one, with a reason.
    const { version: _cv, region: _cr, ...catalog } = ok(await call('GET', '/v1/price-catalogs/IN@1', { token: at }));
    const priced = ok(await call('POST', '/v1/price-catalogs', { token: at, body: { ...catalog, region: 'IN-PB', source: 'Integration quotes', reason: 'Regional prices' } }), 201);
    expect(priced.version).toBe('IN-PB@1');

    // Rules: a wider front setback for Punjab.
    const { version: _rv, region: _rr, ...rules } = ok(await call('GET', '/v1/rule-sets/IN-PB@1', { token: at }));
    const published = ok(await call('POST', '/v1/rule-sets', { token: at, body: { ...rules, region: 'IN-PB', setbacks: { ...rules.setbacks, front: 6 }, reason: 'Amendment' } }), 201);
    expect(published).toMatchObject({ version: 'IN-PB@2', setbacks: { front: 6 } });

    // Accounts: find and deactivate.
    const found = ok(await call('GET', `/v1/admin/users?q=${encodeURIComponent(userEmail)}`, { token: at })).items;
    expect(found).toHaveLength(1);
    ok(await call('POST', `/v1/admin/users/${found[0].id}/deactivate`, { token: at, body: { reason: 'Asked to close' } }), 204);
    expect((await call('POST', '/v1/auth/login', { body: { email: userEmail, password: 'brick-and-mortar-2026' } })).status).toBe(401);

    // Each change reaches admin-bff's log through the outbox and the broker.
    let log: any[] = [];
    for (let i = 0; i < 60 && log.length < 3; i++) {
      log = ok(await call('GET', '/v1/admin/audit', { token: at })).items;
      if (log.length < 3) await new Promise(r => setTimeout(r, 250));
    }
    expect(log.map(e => e.action)).toEqual(['user.deactivated', 'rule_set.published', 'price_catalog.published']);
    expect(log[0]).toMatchObject({ actor: { email: adminEmail, name: 'Platform Admin' }, target: { label: userEmail }, reason: 'Asked to close', before: { active: true }, after: { active: false } });
    expect(log[1]).toMatchObject({ before: { version: 'IN-PB@1', setbacks: { front: 5 } }, after: { version: 'IN-PB@2', setbacks: { front: 6 } } });

    const overview = ok(await call('GET', '/v1/admin/overview', { token: at }));
    expect(overview.ruleSets.items.map((r: any) => r.version)).toEqual(['IN@1', 'IN-PB@2']);
    expect(overview.catalogs.items.map((c: any) => c.version)).toEqual(['IN@1', 'IN-PB@1']);
    expect(overview.recent.items).toHaveLength(3);
  });
});
