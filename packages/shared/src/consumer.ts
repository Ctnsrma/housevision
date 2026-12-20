import { validateEvent, type EventEnvelope } from '@housevision/contracts';
import { inTransaction, type Queryable, type TxPool } from './db.js';
import { withCorrelation } from './correlation.js';

/** Dedupe table: one row per (consumer, event id). Written in the same transaction as the handler's effects. */
export const PROCESSED_EVENTS_DDL = `
CREATE TABLE IF NOT EXISTS processed_events (
  consumer     text NOT NULL,
  event_id     uuid NOT NULL,
  processed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (consumer, event_id)
);
`;

/** The message can never succeed (bad schema); the transport should dead-letter it instead of retrying. */
export class NonRetryableError extends Error {
  constructor(message: string) { super(message); this.name = 'NonRetryableError'; }
}

export type EventHandler<T = Record<string, unknown>> = (evt: EventEnvelope<T>, tx: Queryable) => Promise<void>;

/**
 * Wrap a handler so each event id is applied at most once per consumer, even with at-least-once delivery.
 * Returns 'processed' or 'duplicate'. Handler errors roll back the dedupe row, so a redelivery retries.
 */
export function idempotentHandler<T = Record<string, unknown>>(opts: { pool: TxPool; consumer: string; handle: EventHandler<T> }) {
  return async (message: unknown): Promise<'processed' | 'duplicate'> => {
    const r = validateEvent(message);
    if (!r.ok) throw new NonRetryableError(`invalid event: ${r.errors.join('; ')}`);
    const evt = message as EventEnvelope<T>;
    return withCorrelation(evt.correlationId, () => inTransaction(opts.pool, async tx => {
      const ins = await tx.query('INSERT INTO processed_events (consumer, event_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [opts.consumer, evt.id]);
      if (!ins.rowCount) return 'duplicate' as const;
      await opts.handle(evt, tx);
      return 'processed' as const;
    }));
  };
}
