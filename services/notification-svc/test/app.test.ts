import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { generateKeyPair, SignJWT } from 'jose';
import { createEvent, validateRealtime, type EventEnvelope } from '@housevision/contracts';
import { createLogger, createTokenVerifier, MemoryMailer, NonRetryableError, TOKEN_AUDIENCE, TOKEN_ISSUER, type Mail } from '@housevision/shared';
import { buildApp } from '../src/app.js';
import { readConfig } from '../src/config.js';
import { DeliveryWorker } from '../src/delivery.js';
import { Notifier } from '../src/notifier.js';
import { NotificationStore } from '../src/store.js';

const url = process.env.TEST_MONGO_URL;
const SECRET = 's'.repeat(40);
const { publicKey, privateKey } = await generateKeyPair('EdDSA', { crv: 'Ed25519' });
interface TestUser { id: string; token: string; email: string }

/** Fails while `failing` is set; otherwise keeps mail like MemoryMailer. */
class FlakyMailer extends MemoryMailer {
  failing = false;
  override async send(m: Mail) { if (this.failing) throw new Error('smtp down'); await super.send(m); }
}

describe.skipIf(!url)('notification-svc (MongoDB)', () => {
  let store: NotificationStore;
  let notifier: Notifier;
  let delivery: DeliveryWorker;
  let app: ReturnType<typeof buildApp>;
  const mailer = new FlakyMailer();
  const pushed: { userId: string; unread: number }[] = [];
  let clock = new Date('2026-12-24T06:00:00Z');

  beforeAll(async () => {
    store = await NotificationStore.connect(url!, `notification_svc_test_${process.pid}`);
    const logger = createLogger({ service: 'notification-svc', level: 'silent' });
    const config = readConfig({ MONGO_URL: url, UNSUBSCRIBE_SECRET: SECRET, APP_BASE_URL: 'http://app.test' });
    notifier = new Notifier({ store, logger, appBaseUrl: config.APP_BASE_URL, unsubscribeSecret: SECRET, now: () => clock, publisher: { publish: async (userId, unread) => { pushed.push({ userId, unread }); } } });
    delivery = new DeliveryWorker({
      store, logger, mailer, appBaseUrl: config.APP_BASE_URL, unsubscribeSecret: SECRET, emailsPerHour: 3, digestAt: '02:30',
      attempts: 3, retryMs: 1000, pollMs: 1000, now: () => clock,
    });
    app = buildApp({ config, logger, notifier, delivery, verify: createTokenVerifier({ key: publicKey }) });
  });
  afterAll(async () => { await store?.notifications.db.dropDatabase(); await store?.close(); });
  beforeEach(async () => { await store.clear(); mailer.sent = []; mailer.failing = false; pushed.length = 0; clock = new Date('2026-12-24T06:00:00Z'); });

  const event = (type: string, data: Record<string, unknown>, actor?: TestUser, occurredAt?: string): EventEnvelope<Record<string, unknown>> => {
    const e = createEvent({ type, producer: 'test', correlationId: crypto.randomUUID(), data, ...(actor ? { actor: { userId: actor.id } } : {}) });
    return occurredAt ? { ...e, occurredAt } : e;
  };
  const handle = (e: unknown) => { clock = new Date(clock.getTime() + 1); return notifier.handle(e); }; // time moves on between events

  async function user(name: string, roles = ['user']): Promise<TestUser> {
    const id = crypto.randomUUID(), email = `${name.toLowerCase()}-${id.slice(0, 6)}@example.test`;
    const token = await new SignJWT({ sid: crypto.randomUUID(), roles, acct: 'homeowner', ev: true })
      .setProtectedHeader({ alg: 'EdDSA' }).setSubject(id).setIssuer(TOKEN_ISSUER).setAudience(TOKEN_AUDIENCE)
      .setIssuedAt().setExpirationTime('5m').sign(privateKey);
    await handle(event('user.registered', { userId: id, email, displayName: name }));
    return { id, token, email };
  }
  async function project(members: [TestUser, string][]) {
    const projectId = crypto.randomUUID(), designId = crypto.randomUUID();
    for (const [u, role] of members) await handle(event('member.added', { projectId, userId: u.id, role }));
    return { projectId, designId };
  }
  const call = (method: string, path: string, u?: TestUser, payload?: object, headers: Record<string, string> = {}) =>
    app.inject({ method: method as never, url: `/v1${path}`, payload, headers: { ...(u ? { authorization: `Bearer ${u.token}` } : {}), ...headers } });
  const inbox = async (u: TestUser) => (await call('GET', '/notifications', u)).json();
  const comment = (p: { projectId: string; designId: string }, author: TestUser, extra: Record<string, unknown>) => event('comment.added', {
    projectId: p.projectId, designId: p.designId, threadId: extra.threadId ?? crypto.randomUUID(), commentId: crypto.randomUUID(), authorId: author.id,
    mentions: [], reply: false, participants: [], excerpt: 'Can the window be wider?', ...extra,
  }, author);

  it('notifies mentioned members once, never the author or outsiders (FR-NOT-01, 04, 20)', async () => {
    const asha = await user('Asha'), ravi = await user('Ravi'), stranger = await user('Stranger');
    const p = await project([[asha, 'owner'], [ravi, 'architect']]);
    const e = comment(p, asha, { mentions: [ravi.id, asha.id, stranger.id] });
    await handle(e);
    await handle(e); // redelivered
    const box = await inbox(ravi);
    expect(box.unread).toBe(1);
    expect(box.items).toEqual([expect.objectContaining({
      type: 'mention', projectId: p.projectId, title: 'Asha mentioned you in a comment', body: 'Can the window be wider?',
      link: `/designs/${p.designId}?thread=${e.data.threadId}`, count: 1, read: false,
    })]);
    expect((await inbox(asha)).items).toEqual([]);
    expect((await inbox(stranger)).items).toEqual([]);
    expect(await store.deliveries.countDocuments({ userId: ravi.id, type: 'mention', status: 'queued' })).toBe(1);
    expect(pushed).toEqual([{ userId: ravi.id, unread: 1 }]);
    expect(validateRealtime('userNotice', { type: 'notification', ...pushed[0] })).toEqual({ ok: true });
  });

  it('tells earlier writers about replies and combines them while unread (FR-NOT-17)', async () => {
    const asha = await user('Asha'), ravi = await user('Ravi'), meera = await user('Meera');
    const p = await project([[asha, 'owner'], [ravi, 'architect'], [meera, 'designer']]);
    const threadId = crypto.randomUUID();
    await handle(comment(p, asha, { threadId }));
    await handle(comment(p, ravi, { threadId, reply: true, participants: [asha.id], excerpt: 'Yes, by 1 ft.' }));
    // Meera mentions Ravi in her reply: Ravi gets the mention, not also a reply notice.
    await handle(comment(p, meera, { threadId, reply: true, participants: [asha.id, ravi.id], mentions: [ravi.id], excerpt: 'Agreed.' }));
    const a = await inbox(asha);
    expect(a.items).toEqual([expect.objectContaining({ type: 'reply', count: 2, title: '2 new replies in a thread you wrote in', body: 'Agreed.' })]);
    expect((await inbox(ravi)).items).toEqual([expect.objectContaining({ type: 'mention', title: 'Meera mentioned you in a comment' })]);
    // Once read, the next reply starts a new notification.
    await call('POST', `/notifications/${a.items[0].id}/read`, asha);
    await handle(comment(p, ravi, { threadId, reply: true, participants: [asha.id, meera.id] }));
    expect((await inbox(asha)).items.map((n: { count: number; read: boolean }) => [n.count, n.read])).toEqual([[1, false], [2, true]]);
  });

  it('lists, counts and marks read only the caller’s own notifications (FR-NOT-10, 11)', async () => {
    const asha = await user('Asha'), ravi = await user('Ravi');
    const p = await project([[asha, 'owner'], [ravi, 'architect']]);
    for (let i = 0; i < 5; i++) await handle(comment(p, asha, { mentions: [ravi.id] }));
    expect((await call('GET', '/notifications/unread-count', ravi)).json()).toEqual({ unread: 5 });
    const first = (await call('GET', '/notifications?limit=2', ravi)).json();
    expect(first.items).toHaveLength(2);
    const rest = (await call('GET', `/notifications?limit=10&cursor=${first.nextCursor}`, ravi)).json();
    expect(rest.items).toHaveLength(3);
    expect(rest.nextCursor).toBeNull();
    expect(new Set([...first.items, ...rest.items].map((n: { id: string }) => n.id)).size).toBe(5);
    expect((await call('POST', `/notifications/${first.items[0].id}/read`, asha)).statusCode).toBe(404);
    expect((await call('POST', `/notifications/${first.items[0].id}/read`, ravi)).json()).toMatchObject({ read: true });
    expect((await call('GET', '/notifications?unread=true', ravi)).json().items).toHaveLength(4);
    expect((await call('POST', '/notifications/read-all', ravi)).json()).toEqual({ unread: 0 });
    expect(pushed.at(-1)).toEqual({ userId: ravi.id, unread: 0 });
    expect((await call('GET', '/notifications')).statusCode).toBe(401);
    expect((await call('GET', '/notifications?cursor=bad', ravi)).statusCode).toBe(422);
  });

  it('follows each user’s channel choices; mandatory types cannot be turned off (FR-NOT-13, 14)', async () => {
    const asha = await user('Asha'), ravi = await user('Ravi');
    const p = await project([[asha, 'owner'], [ravi, 'architect']]);
    const prefs = (await call('GET', '/notifications/preferences', ravi)).json().types;
    expect(prefs.find((t: { type: string }) => t.type === 'mention')).toMatchObject({ inApp: true, email: 'instant', mandatory: false });
    expect(prefs.find((t: { type: string }) => t.type === 'project_deleted')).toMatchObject({ mandatory: true });

    const put = await call('PUT', '/notifications/preferences', ravi, { types: { mention: { email: 'off' }, reply: { inApp: false } } });
    expect(put.json().types.find((t: { type: string }) => t.type === 'mention')).toMatchObject({ inApp: true, email: 'off' });
    expect((await call('PUT', '/notifications/preferences', ravi, { types: { project_deleted: { email: 'off' } } })).statusCode).toBe(422);
    expect((await call('PUT', '/notifications/preferences', ravi, { types: { nope: { email: 'off' } } })).statusCode).toBe(422);

    await handle(comment(p, asha, { mentions: [ravi.id] }));
    await handle(comment(p, asha, { reply: true, participants: [ravi.id] }));
    expect((await inbox(ravi)).items.map((n: { type: string }) => n.type)).toEqual(['mention']); // reply in-app is off
    expect(await store.deliveries.countDocuments({ userId: ravi.id, type: 'mention' })).toBe(0); // mention email is off
    expect(await store.deliveries.countDocuments({ userId: ravi.id, type: 'reply', status: 'digest' })).toBe(1);

    // A mandatory notice goes out whatever was saved (FR-NOT-14).
    await store.prefs.updateOne({ _id: ravi.id }, { $set: { 'types.project_deleted': { inApp: false, email: 'off' } } });
    await handle(event('project.deleted', { projectId: p.projectId, purgeAt: '2027-01-23T00:00:00.000Z' }, asha));
    expect((await inbox(ravi)).items[0]).toMatchObject({ type: 'project_deleted', title: 'Asha moved a project you are in to the trash' });
    const d = await store.deliveries.findOne({ userId: ravi.id, type: 'project_deleted' });
    expect(d).toMatchObject({ status: 'queued', mandatory: true });
    expect(d!.text).not.toContain('/unsubscribe');
  });

  it('sends queued emails with a one-click unsubscribe that turns that type off (FR-NOT-08, 16)', async () => {
    const asha = await user('Asha'), ravi = await user('Ravi');
    const p = await project([[asha, 'owner'], [ravi, 'architect']]);
    await handle(comment(p, asha, { mentions: [ravi.id] }));
    await delivery.tick();
    const mail = mailer.last(ravi.email)!;
    expect(mail.subject).toBe('Asha mentioned you in a comment');
    expect(mail.text).toContain(`Open it: http://app.test/designs/${p.designId}?thread=`);
    expect(mail.headers?.['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
    const token = /unsubscribe\?token=([\w.-]+)/.exec(mail.text)![1];
    expect(mail.headers?.['List-Unsubscribe']).toBe(`<http://app.test/v1/notifications/unsubscribe?token=${token}>`);
    expect(await store.deliveries.findOne({ userId: ravi.id })).toMatchObject({ status: 'sent', attempts: 1 });

    // A mail client's one-click POST is a form; no sign-in.
    const r = await app.inject({ method: 'POST', url: `/v1/notifications/unsubscribe?token=${token}`, payload: 'List-Unsubscribe=One-Click', headers: { 'content-type': 'application/x-www-form-urlencoded' } });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toMatchObject({ type: 'mention', email: 'off' });
    expect((await call('POST', `/notifications/unsubscribe?token=${token}x`)).statusCode).toBe(401);
    await handle(comment(p, asha, { mentions: [ravi.id] }));
    expect(await store.deliveries.countDocuments({ userId: ravi.id })).toBe(1); // no new email
    expect((await inbox(ravi)).unread).toBe(2); // in-app stays on
  });

  it('retries failed emails with growing delays, then keeps them for an administrator (FR-NOT-21, 22, 23)', async () => {
    const asha = await user('Asha'), ravi = await user('Ravi'), admin = await user('Admin', ['user', 'support']);
    const p = await project([[asha, 'owner'], [ravi, 'architect']]);
    await handle(comment(p, asha, { mentions: [ravi.id] }));
    mailer.failing = true;
    await delivery.tick();
    let d = await store.deliveries.findOne({ userId: ravi.id });
    expect(d).toMatchObject({ status: 'queued', attempts: 1, lastError: 'smtp down' });
    expect(d!.nextAt.getTime() - clock.getTime()).toBe(1000);
    clock = new Date(clock.getTime() + 1000);
    await delivery.tick();
    d = await store.deliveries.findOne({ userId: ravi.id });
    expect(d!.nextAt.getTime() - clock.getTime()).toBe(2000);
    await delivery.tick(); // not due yet
    expect((await store.deliveries.findOne({ userId: ravi.id }))!.attempts).toBe(2);
    clock = new Date(clock.getTime() + 2000);
    await delivery.tick();
    expect(await store.deliveries.findOne({ userId: ravi.id })).toMatchObject({ status: 'failed', attempts: 3 });

    const list = await call('GET', '/notifications/deliveries/failed', admin);
    expect(list.json().items).toEqual([expect.objectContaining({ userId: ravi.id, type: 'mention', attempts: 3, lastError: 'smtp down' })]);
    expect((await call('GET', '/notifications/deliveries/failed', ravi)).statusCode).toBe(403);
  });

  it('caps instant emails per hour and sends the rest, and digest choices, in one daily email (FR-NOT-18, 19)', async () => {
    const asha = await user('Asha'), ravi = await user('Ravi');
    const p = await project([[asha, 'owner'], [ravi, 'architect']]);
    for (let i = 0; i < 5; i++) await handle(comment(p, asha, { mentions: [ravi.id] }));
    await handle(comment(p, asha, { reply: true, participants: [ravi.id] })); // reply email defaults to the digest
    await delivery.tick();
    expect(mailer.sent).toHaveLength(3); // the cap is 3 in this test
    expect(await store.deliveries.countDocuments({ userId: ravi.id, status: 'digest' })).toBe(3);

    await delivery.tick(); // before the next digest time: nothing
    expect(mailer.sent).toHaveLength(3);
    clock = new Date('2026-12-25T02:31:00Z');
    await delivery.tick();
    await delivery.tick();
    expect(mailer.sent).toHaveLength(4);
    const digest = mailer.last(ravi.email)!;
    expect(digest.subject).toBe('Your HouseVision digest: 3 updates');
    expect(digest.text).toContain('- Asha replied in a thread you wrote in');
    expect(digest.text).toContain(`http://app.test/designs/${p.designId}?thread=`);
    expect(await store.deliveries.countDocuments({ userId: ravi.id, status: 'digested' })).toBe(3);
  });

  it('tells reviewers, the submitter and the Owner about reviews (FR-NOT-01)', async () => {
    const owner = await user('Owner'), arch = await user('Arch'), rev = await user('Rev');
    const p = await project([[owner, 'owner'], [arch, 'architect'], [rev, 'designer']]);
    const reviewId = crypto.randomUUID(), versionId = crypto.randomUUID();
    await handle(event('review.requested', { projectId: p.projectId, designId: p.designId, reviewId, versionId, reviewers: [owner.id, rev.id, arch.id] }, arch));
    expect((await inbox(rev)).items[0]).toMatchObject({ type: 'review_requested', title: 'Arch asked you to review a design', link: `/designs/${p.designId}` });
    expect((await inbox(owner)).items).toHaveLength(1);
    expect((await inbox(arch)).items).toHaveLength(0);

    await handle(event('review.closed', { projectId: p.projectId, designId: p.designId, reviewId, versionId, outcome: 'changes_requested' }, rev));
    expect((await inbox(arch)).items[0]).toMatchObject({ type: 'review_outcome', title: 'Rev requested changes to a design' });
    expect((await inbox(owner)).items).toHaveLength(2);
    expect((await inbox(rev)).items).toHaveLength(1);

    await handle(event('design.version_approved', { projectId: p.projectId, designId: p.designId, versionId, reviewId, reviewerId: owner.id, approvers: [rev.id, owner.id] }, owner));
    expect((await inbox(arch)).items[0]).toMatchObject({ title: 'A design was approved' });
    expect((await inbox(rev)).items[0]).toMatchObject({ title: 'A design was approved' });
    expect((await inbox(owner)).items).toHaveLength(2); // the last approver needs no notice
  });

  it('tells the requester about designs and failures, and members about archiving (FR-NOT-01, 02)', async () => {
    const owner = await user('Owner'), arch = await user('Arch');
    const p = await project([[owner, 'owner'], [arch, 'architect']]);
    await handle(event('design.options_ready', { projectId: p.projectId, designRequestId: crypto.randomUUID(), designIds: [crypto.randomUUID(), crypto.randomUUID()], requestedBy: arch.id }));
    await handle(event('design.generation_failed', { projectId: p.projectId, designRequestId: crypto.randomUUID(), requestedBy: arch.id, reason: 'generation timed out' }));
    expect((await inbox(arch)).items.map((n: { title: string; body: string; link: string }) => [n.title, n.body, n.link])).toEqual([
      ['Design generation did not finish', 'generation timed out', `/projects/${p.projectId}?tab=designs`],
      ['Your designs are ready', '2 design options to compare. Every one passes the hard rules.', `/projects/${p.projectId}?tab=designs`],
    ]);
    await handle(event('project.archived', { projectId: p.projectId }, owner));
    expect((await inbox(arch)).items[0]).toMatchObject({ type: 'project_archived', title: 'Owner archived a project you are in' });
    expect((await inbox(owner)).items).toHaveLength(0);
  });

  it('billing notices go to the account holder and cannot be turned off (FR-BIL-20, 21, FR-NOT-14)', async () => {
    const u = await user('Payer');
    await handle(event('subscription.renewal_upcoming', { userId: u.id, planId: 'pro', period: 'monthly', amountPaise: 49_900, chargeAt: '2027-02-10T00:00:00.000Z' }));
    await handle(event('payment.failed', { userId: u.id, planId: 'pro', amountPaise: 49_900, renewal: true, graceUntil: '2027-02-17T00:00:00.000Z', reason: 'The payment was declined.' }));
    const items = (await inbox(u)).items;
    expect(items.map((n: { title: string }) => n.title)).toEqual(['The renewal of your Pro plan did not go through', 'Your Pro plan renews on 2027-02-10']);
    expect(items[0]).toMatchObject({ type: 'billing', projectId: null, link: '/billing' });
    expect(items[0].body).toMatch(/declined\. .*stay until 2027-02-17/);
    expect(items[1].body).toContain('₹499.00');
    const r = await call('PUT', '/notifications/preferences', u, { types: { billing: { email: 'off' } } });
    expect(r.statusCode).toBe(422);
  });

  it("tells a collaborator their access is paused, and back, by the Owner's plan (FR-BIL-18)", async () => {
    const owner = await user('Owner'), viewer = await user('Viewer');
    const p = await project([[owner, 'owner'], [viewer, 'viewer']]);
    await handle(event('member.removed', { projectId: p.projectId, userId: viewer.id, role: 'viewer', reason: 'paused' }));
    expect((await inbox(viewer)).items[0]).toMatchObject({ type: 'access_paused', title: 'Your access to a project is paused', link: '/projects' });
    await handle(event('member.added', { projectId: p.projectId, userId: viewer.id, role: 'viewer', reason: 'resumed' }));
    expect((await inbox(viewer)).items[0]).toMatchObject({ title: 'Your access to a project is back', link: `/projects/${p.projectId}` });
    // An ordinary removal still says nothing.
    await handle(event('member.removed', { projectId: p.projectId, userId: viewer.id, role: 'viewer' }));
    expect((await inbox(viewer)).items).toHaveLength(2);
  });

  it('tells the requester an export is ready, in the app only by default (FR-EXP-20)', async () => {
    const owner = await user('Owner'), arch = await user('Arch');
    const p = await project([[owner, 'owner'], [arch, 'architect']]);
    await handle(event('export.ready', {
      exportId: crypto.randomUUID(), projectId: p.projectId, userId: arch.id, format: 'pdf_plan', fileName: 'House-v3-plans.pdf',
      url: 'https://hv.example/v1/exports/x/file?expires=1&sig=s', expiresAt: '2026-12-29T10:00:00.000Z',
    }));
    expect((await inbox(arch)).items[0]).toMatchObject({
      type: 'export_ready', title: 'Your export is ready', body: 'House-v3-plans.pdf can be downloaded for 7 days.', link: `/projects/${p.projectId}?tab=sharing`,
    });
    expect((await inbox(owner)).items).toEqual([]);
  });

  it('keeps the member list right when events arrive out of order, and forgets deleted users', async () => {
    const owner = await user('Owner'), arch = await user('Arch');
    const p = await project([[owner, 'owner']]);
    await handle(event('member.removed', { projectId: p.projectId, userId: arch.id, role: 'architect' }, owner, '2026-12-24T05:00:00.000Z'));
    await handle(event('member.added', { projectId: p.projectId, userId: arch.id, role: 'architect' }, owner, '2026-12-24T04:00:00.000Z'));
    await handle(comment(p, owner, { mentions: [arch.id] }));
    expect((await inbox(arch)).items).toHaveLength(0);
    await handle(event('user.updated', { userId: owner.id, displayName: 'Old name' }, undefined, '2000-01-01T00:00:00.000Z'));
    expect((await store.users.findOne({ _id: owner.id }))?.displayName).toBe('Owner');

    await handle(event('member.added', { projectId: p.projectId, userId: arch.id, role: 'architect' }, owner));
    await handle(comment(p, owner, { mentions: [arch.id] }));
    expect((await inbox(arch)).items).toHaveLength(1);
    await handle(event('user.deletion.requested', { userId: arch.id }));
    expect((await inbox(arch)).items).toHaveLength(0);
    expect(await store.deliveries.countDocuments({ userId: arch.id })).toBe(0);
    await expect(handle({ type: 'comment.added', data: {} })).rejects.toBeInstanceOf(NonRetryableError);
  });
});
