import { MongoClient, MongoServerError, type Collection, type Db, type Filter } from 'mongodb';
import type { ChannelPrefs, NotificationType } from './catalog.js';

/** FR-NOT-12: in-app notifications (and the delivery log) are deleted 90 days after their last change. */
export const RETENTION_S = 90 * 24 * 3600;

export interface NotificationDoc {
  _id: string;
  userId: string;
  type: NotificationType;
  projectId: string | null;
  title: string;
  /** The title of the first one, kept for the combined title (FR-NOT-17). */
  firstTitle: string;
  body: string;
  link: string;
  groupKey?: string;
  count: number;
  /** `<eventId>:<type>` of every event folded in: a redelivered event is recognised and skipped (FR-NOT-20). */
  keys: string[];
  read: boolean;
  createdAt: Date;
  updatedAt: Date;
}

/** FR-NOT-23. digest: waiting for the daily email; digested: sent inside one (digestId). bounced is not tracked yet. */
export type DeliveryStatus = 'queued' | 'sent' | 'failed' | 'digest' | 'digested';
export interface DeliveryDoc {
  _id: string;
  userId: string;
  type: NotificationType | 'digest';
  mandatory: boolean;
  status: DeliveryStatus;
  subject: string;
  text: string;
  /** Path in the web app, for the digest's list. */
  link?: string;
  attempts: number;
  nextAt: Date;
  createdAt: Date;
  sentAt?: Date;
  lastError?: string;
  digestId?: string;
}

export interface MemberDoc { _id: string; projectId: string; userId: string; role: string; active: boolean; at: Date }
export interface UserDoc { _id: string; email?: string; displayName?: string; nameAt?: Date }
export interface PrefsDoc { _id: string; types: Partial<Record<NotificationType, ChannelPrefs>>; updatedAt: Date }
export interface ReviewDoc { _id: string; projectId: string; designId: string; submittedBy?: string; reviewers: string[] }

const isDuplicate = (e: unknown) => e instanceof MongoServerError && e.code === 11000;

/**
 * MongoDB, owned by this service alone (ADR-004). Every write is a single-document operation, so no replica set or
 * transactions are needed; redeliveries are made harmless by derived ids and the keys on each notification.
 */
export class NotificationStore {
  private constructor(
    private readonly client: MongoClient,
    readonly notifications: Collection<NotificationDoc>,
    readonly deliveries: Collection<DeliveryDoc>,
    readonly members: Collection<MemberDoc>,
    readonly users: Collection<UserDoc>,
    readonly prefs: Collection<PrefsDoc>,
    readonly reviews: Collection<ReviewDoc>,
  ) {}

  static async connect(url: string, dbName: string): Promise<NotificationStore> {
    const client = await new MongoClient(url, { serverSelectionTimeoutMS: 5000 }).connect();
    const db: Db = client.db(dbName);
    const s = new NotificationStore(client, db.collection('notifications'), db.collection('deliveries'), db.collection('members'),
      db.collection('users'), db.collection('prefs'), db.collection('reviews'));
    await Promise.all([
      s.notifications.createIndex({ userId: 1, updatedAt: -1, _id: -1 }),
      s.notifications.createIndex({ userId: 1, read: 1, groupKey: 1 }),
      s.notifications.createIndex({ userId: 1, keys: 1 }),
      s.notifications.createIndex({ updatedAt: 1 }, { expireAfterSeconds: RETENTION_S }),
      s.deliveries.createIndex({ status: 1, nextAt: 1 }),
      s.deliveries.createIndex({ userId: 1, status: 1, sentAt: -1 }),
      s.deliveries.createIndex({ createdAt: 1 }, { expireAfterSeconds: RETENTION_S }),
      s.members.createIndex({ projectId: 1, active: 1 }),
    ]);
    return s;
  }

  ping = async () => (await this.notifications.db.command({ ping: 1 })).ok === 1;
  close = () => this.client.close();

  /**
   * Apply a replica update only if it is newer than what is stored (events can arrive out of order). An older event
   * finds no match, tries to insert the same _id and fails with a duplicate key, which is the "ignore" answer.
   */
  async putNewer<T extends { _id: string }>(coll: Collection<T>, id: string, stampField: string, at: Date, set: Partial<T>): Promise<void> {
    const filter = { _id: id, $or: [{ [stampField]: { $exists: false } }, { [stampField]: { $lt: at } }] } as unknown as Filter<T>;
    try {
      await coll.updateOne(filter, { $set: { ...set, [stampField]: at } } as never, { upsert: true });
    } catch (e) {
      if (!isDuplicate(e)) throw e;
    }
  }

  /** Insert unless the id exists. Returns false for a duplicate. */
  async insertOnce<T extends { _id: string }>(coll: Collection<T>, doc: T): Promise<boolean> {
    try {
      await coll.insertOne(doc as never);
      return true;
    } catch (e) {
      if (isDuplicate(e)) return false;
      throw e;
    }
  }

  unread = (userId: string) => this.notifications.countDocuments({ userId, read: false });

  /** Test helper: drop everything. */
  async clear() {
    await Promise.all([this.notifications, this.deliveries, this.members, this.users, this.prefs, this.reviews].map(c => c.deleteMany({})));
  }
}
