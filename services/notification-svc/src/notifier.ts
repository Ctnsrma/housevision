import { validateEvent, type EventEnvelope } from '@housevision/contracts';
import { NonRetryableError, validationFailed, notFound, stableUuid, type Logger } from '@housevision/shared';
import { CATALOG, TYPES, content, groupedTitle, type ChannelPrefs, type Content, type EmailMode, type NotificationType } from './catalog.js';
import type { NotificationDoc, NotificationStore } from './store.js';
import { signUnsubscribe } from './unsubscribe.js';

const unprocessable = (detail: string) => validationFailed([], detail);

/** Event types this service listens to (HLD 4). */
export const BINDINGS = [
  'user.registered', 'user.updated', 'user.deletion.requested',
  'member.added', 'member.removed', 'member.role_changed',
  'comment.added', 'review.requested', 'review.closed', 'design.version_approved',
  'design.options_ready', 'design.generation_failed', 'project.archived', 'project.deleted',
  'subscription.renewal_upcoming', 'payment.failed', 'export.ready',
];

/** Pushes a user's unread count to their open pages through realtime-gateway (Redis `rt:user:<id>`, FR-NOT-07). */
export interface UnreadPublisher { publish(userId: string, unread: number): Promise<void> }

export interface NotifierDeps {
  store: NotificationStore;
  logger: Logger;
  publisher?: UnreadPublisher;
  appBaseUrl: string;
  unsubscribeSecret: string;
  now?: () => Date;
}

export interface NotificationView {
  id: string; type: NotificationType; projectId: string | null; title: string; body: string; link: string;
  count: number; read: boolean; createdAt: string; updatedAt: string;
}
const view = (n: NotificationDoc): NotificationView => ({
  id: n._id, type: n.type, projectId: n.projectId, title: n.title, body: n.body, link: n.link, count: n.count, read: n.read,
  createdAt: n.createdAt.toISOString(), updatedAt: n.updatedAt.toISOString(),
});

export interface PrefView { type: NotificationType; label: string; mandatory: boolean; inApp: boolean; email: EmailMode }

const encodeCursor = (n: NotificationDoc) => Buffer.from(JSON.stringify([n.updatedAt.toISOString(), n._id])).toString('base64url');
function decodeCursor(c: string): [Date, string] {
  try {
    const [u, id] = JSON.parse(Buffer.from(c, 'base64url').toString()) as [string, string];
    const d = new Date(u);
    if (Number.isNaN(d.getTime()) || typeof id !== 'string') throw new Error();
    return [d, id];
  } catch { throw unprocessable('invalid cursor'); }
}

type Data = Record<string, unknown>;
const str = (v: unknown) => (typeof v === 'string' ? v : undefined);
const ids = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

export class Notifier {
  private readonly now: () => Date;
  constructor(private readonly d: NotifierDeps) { this.now = d.now ?? (() => new Date()); }

  // ------------------------------------------------------------------ events in

  /** The queue handler. Invalid events can never succeed, so they are dead-lettered instead of retried. */
  handle = async (message: unknown): Promise<void> => {
    const r = validateEvent(message);
    if (!r.ok) throw new NonRetryableError(`invalid event: ${r.errors.join('; ')}`);
    await this.onEvent(message as EventEnvelope<Data>);
  };

  async onEvent(evt: EventEnvelope<Data>): Promise<void> {
    const s = this.d.store, data = evt.data, at = new Date(evt.occurredAt), actor = evt.actor?.userId;
    const projectId = str(data.projectId) ?? '';
    switch (evt.type) {
      case 'user.registered': {
        const userId = data.userId as string;
        await s.users.updateOne({ _id: userId }, { $set: { email: data.email as string } }, { upsert: true });
        if (str(data.displayName)) await s.putNewer(s.users, userId, 'nameAt', at, { displayName: data.displayName as string });
        return;
      }
      case 'user.updated':
        return s.putNewer(s.users, data.userId as string, 'nameAt', at, { displayName: data.displayName as string });
      case 'user.deletion.requested': {
        const userId = data.userId as string;
        await Promise.all([s.users.deleteOne({ _id: userId }), s.prefs.deleteOne({ _id: userId }), s.notifications.deleteMany({ userId }),
          s.deliveries.deleteMany({ userId }), s.members.updateMany({ userId }, { $set: { active: false } })]);
        return;
      }
      case 'member.added': case 'member.role_changed': case 'member.removed': {
        const userId = data.userId as string;
        await s.putNewer(s.members, `${projectId}:${userId}`, 'at', at,
          { projectId, userId, role: data.role as string, active: evt.type !== 'member.removed' });
        // FR-BIL-18: paused by the Owner's plan, or back. The paused member is no longer active, so no membership check.
        if (data.reason === 'paused') return this.notify(evt, [userId], content.accessPaused({ projectId }), { anyone: true });
        if (data.reason === 'resumed') return this.notify(evt, [userId], content.accessResumed({ projectId }));
        return;
      }
      case 'comment.added': {
        const designId = str(data.designId), threadId = data.threadId as string;
        if (!designId || !projectId) return; // an older producer: not enough to link to
        const actorName = await this.name(actor ?? str(data.authorId));
        const p = { projectId, designId, threadId, actor: actorName, excerpt: str(data.excerpt) };
        const mentioned = ids(data.mentions);
        await this.notify(evt, mentioned, content.mention(p));
        // Earlier writers hear about the reply, unless they were mentioned in it (one notification is enough).
        if (data.reply) await this.notify(evt, ids(data.participants).filter(u => !mentioned.includes(u)), content.reply(p));
        return;
      }
      case 'review.requested': {
        const reviewId = str(data.reviewId), designId = str(data.designId);
        if (!reviewId || !designId || !projectId) return;
        const reviewers = ids(data.reviewers);
        await s.reviews.updateOne({ _id: reviewId }, { $set: { projectId, designId, submittedBy: actor, reviewers } }, { upsert: true });
        return this.notify(evt, reviewers, content.reviewRequested({ projectId, designId, actor: await this.name(actor) }));
      }
      case 'review.closed': {
        const review = await s.reviews.findOne({ _id: data.reviewId as string });
        const outcome = data.outcome as 'changes_requested' | 'superseded' | 'cancelled';
        const people = outcome === 'changes_requested'
          ? [review?.submittedBy, ...await this.owners(projectId)]
          : [...review?.reviewers ?? [], review?.submittedBy];
        return this.notify(evt, people, content.reviewClosed({ projectId, designId: data.designId as string, outcome, actor: await this.name(actor) }));
      }
      case 'design.version_approved': {
        const designId = str(data.designId);
        if (!designId || !projectId) return;
        const review = str(data.reviewId) ? await s.reviews.findOne({ _id: data.reviewId as string }) : null;
        const people = [review?.submittedBy, ...await this.owners(projectId), ...ids(data.approvers)].filter(u => u !== data.reviewerId);
        return this.notify(evt, people, content.approved({ projectId, designId }));
      }
      case 'design.options_ready':
        return this.notify(evt, [str(data.requestedBy)], content.designsReady({ projectId, count: ids(data.designIds).length }));
      case 'design.generation_failed':
        return this.notify(evt, [str(data.requestedBy)], content.generationFailed({ projectId, reason: data.reason as string }));
      case 'project.archived':
        return this.notify(evt, await this.everyone(projectId), content.archived({ projectId, actor: await this.name(actor) }));
      case 'project.deleted':
        return this.notify(evt, await this.everyone(projectId), content.deleted({ projectId, actor: await this.name(actor), purgeAt: data.purgeAt as string }));
      case 'subscription.renewal_upcoming':
        return this.notify(evt, [str(data.userId)], content.renewalUpcoming(data as never));
      case 'payment.failed':
        return this.notify(evt, [str(data.userId)], content.paymentFailed(data as never));
      case 'export.ready':
        return this.notify(evt, [str(data.userId)], content.exportReady({ projectId, fileName: String(data.fileName ?? 'Your file') }));
      default:
        return;
    }
  }

  private async name(userId: string | undefined) {
    return userId ? (await this.d.store.users.findOne({ _id: userId }))?.displayName : undefined;
  }

  private async owners(projectId: string) {
    return (await this.d.store.members.find({ projectId, active: true, role: 'owner' }).toArray()).map(m => m.userId);
  }

  private async everyone(projectId: string) {
    return (await this.d.store.members.find({ projectId, active: true }).toArray()).map(m => m.userId);
  }

  /**
   * One notification per recipient: never the person who acted, only current members of the project (FR-NOT-04), on
   * the channels they chose (FR-NOT-13). Ids derive from the event, so a redelivery changes nothing (FR-NOT-20).
   */
  private async notify(evt: EventEnvelope<Data>, people: (string | undefined)[], c: Content, opts: { anyone?: boolean } = {}): Promise<void> {
    const s = this.d.store, actor = evt.actor?.userId, at = new Date(evt.occurredAt);
    const wanted = [...new Set(people.filter((u): u is string => !!u && u !== actor))];
    if (!wanted.length) return;
    // Account notices (no project) and the paused-access notice go to the person themselves, member or not.
    const members = c.projectId === null || opts.anyone ? new Set(wanted)
      : new Set((await s.members.find({ projectId: c.projectId, active: true, userId: { $in: wanted } }).toArray()).map(m => m.userId));
    const key = `${evt.id}:${c.type}`;
    for (const userId of wanted.filter(u => members.has(u))) {
      const pref = await this.pref(userId, c.type);
      let changed = false;
      if (pref.inApp) changed = await this.inApp(userId, key, c, at);
      if (pref.email !== 'off') {
        const mandatory = CATALOG[c.type].mandatory;
        await s.insertOnce(s.deliveries, {
          _id: stableUuid(key, userId, 'email'), userId, type: c.type, mandatory, status: pref.email === 'instant' ? 'queued' : 'digest',
          subject: c.title, text: this.emailText(userId, c), link: c.link, attempts: 0, nextAt: this.now(), createdAt: this.now(),
        });
      }
      if (changed) await this.push(userId);
    }
  }

  /** Returns false when this event was already applied for the user. */
  private async inApp(userId: string, key: string, c: Content, at: Date): Promise<boolean> {
    const s = this.d.store.notifications;
    if (await s.findOne({ userId, keys: key }, { projection: { _id: 1 } })) return false;
    const now = this.now();
    if (c.groupKey) { // FR-NOT-17: fold into the unread one about the same thing
      const merged = await s.findOneAndUpdate(
        { userId, type: c.type, groupKey: c.groupKey, read: false, keys: { $ne: key } },
        { $inc: { count: 1 }, $push: { keys: { $each: [key], $slice: -200 } }, $set: { body: c.body, link: c.link, updatedAt: now } },
        { returnDocument: 'after' });
      if (merged) {
        await s.updateOne({ _id: merged._id }, { $set: { title: groupedTitle(c.type, merged.count, merged.firstTitle) } });
        return true;
      }
    }
    return this.d.store.insertOnce(s, {
      _id: stableUuid(key, userId), userId, type: c.type, projectId: c.projectId, title: c.title, firstTitle: c.title, body: c.body,
      link: c.link, groupKey: c.groupKey, count: 1, keys: [key], read: false, createdAt: at > now ? now : at, updatedAt: now,
    });
  }

  private emailText(userId: string, c: Content): string {
    const base = this.d.appBaseUrl.replace(/\/$/, '');
    const footer = CATALOG[c.type].mandatory
      ? 'You get this email whatever your settings, because it is about your data.'
      : `Stop emails like this: ${base}/unsubscribe?token=${signUnsubscribe(this.d.unsubscribeSecret, userId, c.type)}`;
    return [c.title, '', c.body, '', `Open it: ${base}${c.link}`, '', '--', footer, `Choose which emails you get: ${base}/notifications`]
      .filter((l, i) => !(i === 2 && !l)).join('\n');
  }

  private async push(userId: string) {
    if (!this.d.publisher) return;
    try {
      await this.d.publisher.publish(userId, await this.d.store.unread(userId));
    } catch (err) {
      this.d.logger.warn({ err, userId }, 'unread count not pushed'); // the page still shows it on its next fetch
    }
  }

  // ------------------------------------------------------------------ the user's inbox (FR-NOT-10, 11)

  async list(userId: string, q: { cursor?: string; limit: number; unread?: boolean }) {
    const filter: Record<string, unknown> = { userId, ...(q.unread ? { read: false } : {}) };
    if (q.cursor) {
      const [u, id] = decodeCursor(q.cursor);
      filter.$or = [{ updatedAt: { $lt: u } }, { updatedAt: u, _id: { $lt: id } }];
    }
    const rows = await this.d.store.notifications.find(filter).sort({ updatedAt: -1, _id: -1 }).limit(q.limit + 1).toArray();
    const page = rows.slice(0, q.limit);
    return { items: page.map(view), nextCursor: rows.length > q.limit ? encodeCursor(page[page.length - 1]) : null, unread: await this.d.store.unread(userId) };
  }

  unreadCount = async (userId: string) => ({ unread: await this.d.store.unread(userId) });

  async markRead(userId: string, id: string): Promise<NotificationView> {
    const n = await this.d.store.notifications.findOneAndUpdate({ _id: id, userId }, { $set: { read: true } }, { returnDocument: 'after' });
    if (!n) throw notFound('notification not found');
    await this.push(userId);
    return view(n);
  }

  async markAllRead(userId: string) {
    await this.d.store.notifications.updateMany({ userId, read: false }, { $set: { read: true } });
    await this.push(userId);
    return { unread: 0 };
  }

  // ------------------------------------------------------------------ preferences (FR-NOT-13, 14, 16)

  private async pref(userId: string, type: NotificationType): Promise<ChannelPrefs> {
    const doc = await this.d.store.prefs.findOne({ _id: userId });
    return effective(type, doc?.types[type]);
  }

  async prefs(userId: string): Promise<{ types: PrefView[] }> {
    const doc = await this.d.store.prefs.findOne({ _id: userId });
    return { types: TYPES.map(t => ({ type: t, label: CATALOG[t].label, mandatory: CATALOG[t].mandatory, ...effective(t, doc?.types[t]) })) };
  }

  async setPrefs(userId: string, types: Partial<Record<NotificationType, Partial<ChannelPrefs>>>) {
    const set: Record<string, unknown> = { updatedAt: this.now() };
    const doc = await this.d.store.prefs.findOne({ _id: userId });
    for (const [t, p] of Object.entries(types) as [NotificationType, Partial<ChannelPrefs>][]) {
      const next = { ...effective(t, doc?.types[t]), ...p };
      if (CATALOG[t].mandatory && (!next.inApp || next.email === 'off')) {
        throw unprocessable(`"${CATALOG[t].label}" notifications cannot be turned off`);
      }
      set[`types.${t}`] = next;
    }
    await this.d.store.prefs.updateOne({ _id: userId }, { $set: set }, { upsert: true });
    return this.prefs(userId);
  }

  /** One-click unsubscribe from an email link: that type's email only; the in-app notification stays. */
  async unsubscribe(userId: string, type: NotificationType) {
    if (!CATALOG[type].mandatory) {
      await this.d.store.prefs.updateOne({ _id: userId }, { $set: { [`types.${type}`]: { ...await this.pref(userId, type), email: 'off' }, updatedAt: this.now() } }, { upsert: true });
    }
    return { type, label: CATALOG[type].label, email: CATALOG[type].mandatory ? CATALOG[type].defaults.email : 'off' as EmailMode };
  }
}

/** The user's choice for one type, over the defaults; a mandatory type is always on (FR-NOT-14). */
export function effective(type: NotificationType, saved: Partial<ChannelPrefs> | undefined): ChannelPrefs {
  const p = { ...CATALOG[type].defaults, ...saved };
  return CATALOG[type].mandatory ? { inApp: true, email: p.email === 'off' ? CATALOG[type].defaults.email : p.email } : p;
}
