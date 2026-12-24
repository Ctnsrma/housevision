import { stableUuid, type Logger, type Mailer } from '@housevision/shared';
import type { NotificationType } from './catalog.js';
import type { DeliveryDoc, NotificationStore } from './store.js';
import { signUnsubscribe } from './unsubscribe.js';

export interface DeliveryOptions {
  store: NotificationStore;
  mailer?: Mailer;
  logger: Logger;
  appBaseUrl: string;
  unsubscribeSecret: string;
  emailsPerHour: number;
  /** "HH:MM" in UTC. */
  digestAt: string;
  attempts: number;
  retryMs: number;
  pollMs: number;
  now?: () => Date;
}

const HOUR = 3600_000;
/** A claimed email is invisible to other instances for this long; a crash mid-send makes it due again after. */
const LEASE_MS = 60_000;
const DIGEST_ITEMS = 50;
const BATCH = 50;

/** The most recent digest time at or before now. */
export function lastDigestTime(now: Date, at: string): Date {
  const [h, m] = at.split(':').map(Number);
  const t = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), h, m));
  return t > now ? new Date(t.getTime() - 24 * HOUR) : t;
}

/**
 * Sends email in the background (FR-NOT-08, 18, 19, 21, 22). A failure never reaches the action that caused the
 * notification (FR-NOT-25): that action finished long before, in another service.
 */
export class DeliveryWorker {
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;
  private readonly now: () => Date;

  constructor(private readonly o: DeliveryOptions) { this.now = o.now ?? (() => new Date()); }

  start() {
    if (!this.o.mailer) { this.o.logger.warn('SMTP_URL not set: emails stay queued'); return; }
    this.timer = setInterval(() => { this.running ??= this.tick().catch(err => this.o.logger.error({ err }, 'delivery tick failed')).finally(() => { this.running = undefined; }); }, this.o.pollMs);
  }

  async stop() { clearInterval(this.timer); await this.running; }

  /** One round: build due digests, then send what is due. */
  async tick(): Promise<void> {
    await this.digests();
    for (let i = 0; i < BATCH && await this.sendOne(); i++);
  }

  /** Claims and sends one due email. Returns false when nothing is due. */
  async sendOne(): Promise<boolean> {
    const s = this.o.store, now = this.now();
    const d = await s.deliveries.findOneAndUpdate(
      { status: 'queued', nextAt: { $lte: now } },
      { $set: { nextAt: new Date(now.getTime() + LEASE_MS) }, $inc: { attempts: 1 } },
      { sort: { nextAt: 1 }, returnDocument: 'after' });
    if (!d) return false;
    const set = (fields: Partial<DeliveryDoc>) => s.deliveries.updateOne({ _id: d._id }, { $set: fields });

    if (!d.mandatory && d.type !== 'digest') { // FR-NOT-19: over the hourly cap it waits for the digest
      const recent = await s.deliveries.countDocuments({ userId: d.userId, status: 'sent', type: { $ne: 'digest' }, sentAt: { $gt: new Date(now.getTime() - HOUR) } });
      if (recent >= this.o.emailsPerHour) { await set({ status: 'digest', nextAt: now, attempts: d.attempts - 1 }); return true; }
    }
    const email = (await s.users.findOne({ _id: d.userId }))?.email;
    if (!email) { await set({ status: 'failed', lastError: 'no email address on record' }); return true; }

    try {
      await this.o.mailer!.send({ to: email, subject: d.subject, text: d.text, headers: this.headers(d) });
      await set({ status: 'sent', sentAt: now, lastError: undefined });
    } catch (err) {
      const lastError = String((err as Error)?.message ?? err).slice(0, 500);
      if (d.attempts >= this.o.attempts) { // FR-NOT-22: kept for an administrator; other emails go on
        this.o.logger.error({ deliveryId: d._id, attempts: d.attempts, err }, 'email failed after the last attempt');
        await set({ status: 'failed', lastError });
      } else { // FR-NOT-21: increasing delays
        await set({ nextAt: new Date(now.getTime() + this.o.retryMs * 2 ** (d.attempts - 1)), lastError });
      }
    }
    return true;
  }

  /** RFC 8058 one-click unsubscribe for an email that can be turned off (FR-NOT-16). */
  private headers(d: DeliveryDoc): Record<string, string> | undefined {
    if (d.mandatory || d.type === 'digest') return undefined;
    const token = signUnsubscribe(this.o.unsubscribeSecret, d.userId, d.type as NotificationType);
    return {
      'List-Unsubscribe': `<${this.o.appBaseUrl.replace(/\/$/, '')}/v1/notifications/unsubscribe?token=${token}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    };
  }

  /**
   * FR-NOT-18: once a day, everything waiting for the digest since before the digest time becomes one email. The
   * digest id derives from its first item, so a crash between writing the digest and marking its items repeats nothing.
   */
  async digests(): Promise<void> {
    const s = this.o.store, due = lastDigestTime(this.now(), this.o.digestAt);
    const users = await s.deliveries.distinct('userId', { status: 'digest', nextAt: { $lt: due } });
    for (const userId of users) {
      const items = await s.deliveries.find({ userId, status: 'digest', nextAt: { $lt: due } }).sort({ nextAt: 1, _id: 1 }).limit(DIGEST_ITEMS).toArray();
      if (!items.length) continue;
      const id = stableUuid(items[0]._id, 'digest');
      const base = this.o.appBaseUrl.replace(/\/$/, '');
      const text = [
        `Here is what happened on HouseVision since your last digest (${items.length} update${items.length === 1 ? '' : 's'}):`, '',
        ...items.flatMap(i => [`- ${i.subject}`, ...(i.link ? [`  ${base}${i.link}`] : [])]),
        '', '--', `Choose which emails you get: ${base}/notifications`,
      ].join('\n');
      await s.insertOnce(s.deliveries, {
        _id: id, userId, type: 'digest', mandatory: false, status: 'queued', subject: `Your HouseVision digest: ${items.length} update${items.length === 1 ? '' : 's'}`,
        text, attempts: 0, nextAt: this.now(), createdAt: this.now(),
      });
      await s.deliveries.updateMany({ _id: { $in: items.map(i => i._id) } }, { $set: { status: 'digested', digestId: id } });
    }
  }

  /** FR-NOT-22: the emails that failed for good, newest first, for an administrator. */
  async failed(limit = 100) {
    const rows = await this.o.store.deliveries.find({ status: 'failed' }).sort({ createdAt: -1 }).limit(limit).toArray();
    return {
      items: rows.map(d => ({ id: d._id, userId: d.userId, type: d.type, subject: d.subject, attempts: d.attempts, lastError: d.lastError ?? null, createdAt: d.createdAt.toISOString() })),
    };
  }
}
