import { validateEvent, type EventEnvelope } from '@housevision/contracts';
import { inTransaction, type Queryable, type TxPool } from './db.js';
import type { Logger } from './logger.js';
import { trackOutbox } from './metrics.js';

/**
 * Transactional outbox (ADR-001, HLD 3). A service writes its state change and the event row in the
 * same transaction; the relay publishes rows later. Delivery is at-least-once: consumers dedupe on id.
 */
export const OUTBOX_DDL = `
CREATE TABLE IF NOT EXISTS outbox (
  id              uuid PRIMARY KEY,
  seq             bigserial NOT NULL,  -- insertion order; created_at is equal for every row of one transaction
  type            text NOT NULL,
  version         int  NOT NULL,
  envelope        jsonb NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  published_at    timestamptz,
  attempts        int NOT NULL DEFAULT 0,
  last_error      text,
  next_attempt_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS outbox_pending_seq_idx ON outbox (seq) WHERE published_at IS NULL;
`;

/** Insert a validated event into the outbox using the caller's transaction. */
export async function enqueueEvent(tx: Queryable, evt: EventEnvelope): Promise<void> {
  const r = validateEvent(evt);
  if (!r.ok) throw new Error(`refusing to enqueue invalid event ${evt.type}: ${r.errors.join('; ')}`);
  await tx.query('INSERT INTO outbox (id, type, version, envelope) VALUES ($1, $2, $3, $4)',
    [evt.id, evt.type, evt.version, JSON.stringify(evt)]);
}

export interface Publisher {
  /** Publish one event (routing key = evt.type). Resolve only once the broker has confirmed it. */
  publish(evt: EventEnvelope): Promise<void>;
}

export interface RelayOptions {
  batchSize?: number;
  /** Max seconds between retries of a failing row. */
  maxBackoffSec?: number;
  logger?: Logger;
}

export class OutboxRelay {
  private timer?: NodeJS.Timeout;
  private running = false;
  private untrack?: () => void;

  constructor(private readonly pool: TxPool, private readonly publisher: Publisher, private readonly opts: RelayOptions = {}) {}

  /** Publish one batch of due rows. Safe to run from several instances (SKIP LOCKED). */
  async runOnce(): Promise<{ published: number; failed: number }> {
    const { batchSize = 100, maxBackoffSec = 300, logger } = this.opts;
    return inTransaction(this.pool, async tx => {
      const { rows } = await tx.query<{ id: string; envelope: EventEnvelope; attempts: number }>(
        `SELECT id, envelope, attempts FROM outbox
         WHERE published_at IS NULL AND next_attempt_at <= now()
         ORDER BY seq LIMIT $1 FOR UPDATE SKIP LOCKED`, [batchSize]);
      let published = 0, failed = 0;
      for (const row of rows) {
        try {
          await this.publisher.publish(row.envelope);
          await tx.query('UPDATE outbox SET published_at = now(), attempts = attempts + 1, last_error = NULL WHERE id = $1', [row.id]);
          published++;
        } catch (e) {
          const backoff = Math.min(2 ** row.attempts, maxBackoffSec);
          await tx.query(
            `UPDATE outbox SET attempts = attempts + 1, last_error = $2, next_attempt_at = now() + ($3 || ' seconds')::interval WHERE id = $1`,
            [row.id, String((e as Error)?.message ?? e).slice(0, 1000), String(backoff)]);
          logger?.warn({ eventId: row.id, type: row.envelope.type, attempts: row.attempts + 1, err: e }, 'outbox publish failed');
          failed++;
        }
      }
      return { published, failed };
    });
  }

  /** Poll every intervalMs until stop(). Errors are logged, never thrown. */
  start(intervalMs = 500): void {
    if (this.timer) return;
    // NFR-OBS-02: the backlog is reported at scrape time as hv_outbox_pending.
    this.untrack = trackOutbox(() => inTransaction(this.pool, async tx =>
      Number((await tx.query<{ n: string }>('SELECT count(*) AS n FROM outbox WHERE published_at IS NULL')).rows[0].n)));
    this.timer = setInterval(() => {
      if (this.running) return;
      this.running = true;
      this.runOnce().catch(e => this.opts.logger?.error({ err: e }, 'outbox relay batch failed')).finally(() => { this.running = false; });
    }, intervalMs);
  }

  stop(): void {
    clearInterval(this.timer);
    this.timer = undefined;
    this.untrack?.();
    this.untrack = undefined;
  }
}
