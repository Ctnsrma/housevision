import { MongoClient, type Collection, type Db } from 'mongodb';
import type { Command, Layout, ValidationResult } from '@housevision/design-engine';

/** Recent commands kept on the working layout, newest last. Versions hold the long-term history. */
export const LOG_LIMIT = 200;

export interface LogEntry { revision: number; command: Command; inverse: Command; actorId: string; at: Date }

/** The working layout of a design: changed only by commands, with optimistic concurrency on `revision`. */
export interface HeadDoc {
  _id: string; // design id
  projectId: string;
  revision: number;
  layout: Layout;
  validation: ValidationResult;
  log: LogEntry[];
  updatedAt: Date;
}

/** An immutable version snapshot. */
export interface VersionDoc {
  _id: string; // version id
  designId: string;
  projectId: string;
  layout: Layout;
  validation: ValidationResult;
  createdAt: Date;
}

/**
 * MongoDB layout documents (ADR-004). Every write is a single-document operation, so no replica set is needed:
 * a head update and its log entry are one atomic update, and snapshots are written before their PG row (PG is the truth).
 */
export class LayoutStore {
  private constructor(private readonly client: MongoClient, private readonly heads: Collection<HeadDoc>, private readonly versions: Collection<VersionDoc>) {}

  static async connect(url: string, dbName: string): Promise<LayoutStore> {
    const client = await new MongoClient(url, { serverSelectionTimeoutMS: 5000 }).connect();
    const db: Db = client.db(dbName);
    const store = new LayoutStore(client, db.collection<HeadDoc>('design_heads'), db.collection<VersionDoc>('layout_versions'));
    await store.versions.createIndex({ designId: 1 });
    return store;
  }

  ping = async () => (await this.heads.db.command({ ping: 1 })).ok === 1;
  close = () => this.client.close();

  /** Idempotent: the same id always holds the same snapshot. */
  async putVersion(doc: VersionDoc): Promise<void> {
    await this.versions.updateOne({ _id: doc._id }, { $setOnInsert: doc }, { upsert: true });
  }

  getVersion = (id: string) => this.versions.findOne({ _id: id });

  /** Idempotent: an existing head is left alone. */
  async createHead(doc: Omit<HeadDoc, 'log' | 'revision' | 'updatedAt'>): Promise<void> {
    await this.heads.updateOne({ _id: doc._id }, { $setOnInsert: { ...doc, revision: 0, log: [], updatedAt: new Date() } }, { upsert: true });
  }

  getHead = (designId: string) => this.heads.findOne({ _id: designId }, { projection: { log: 0 } }) as Promise<Omit<HeadDoc, 'log'> | null>;

  /** The head with its command log, to rebase a command made on an older revision (ADR-028). */
  getHeadWithLog = (designId: string) => this.heads.findOne({ _id: designId }) as Promise<HeadDoc | null>;

  /** Compare-and-set on the revision. Returns false when someone else changed the layout first. */
  async updateHead(designId: string, baseRevision: number, layout: Layout, validation: ValidationResult, entry: Omit<LogEntry, 'revision' | 'at'>): Promise<boolean> {
    const revision = baseRevision + 1;
    const at = new Date();
    const r = await this.heads.updateOne(
      { _id: designId, revision: baseRevision },
      { $set: { layout, validation, revision, updatedAt: at }, $push: { log: { $each: [{ ...entry, revision, at }], $slice: -LOG_LIMIT } } },
    );
    return r.modifiedCount === 1;
  }

  /** Test helper and ops: drop everything. */
  async clear() { await Promise.all([this.heads.deleteMany({}), this.versions.deleteMany({})]); }
}
