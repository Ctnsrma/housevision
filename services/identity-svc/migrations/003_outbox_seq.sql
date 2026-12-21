-- Publish events in the order they were written: created_at is identical within one transaction.
ALTER TABLE outbox ADD COLUMN IF NOT EXISTS seq bigserial NOT NULL;
DROP INDEX IF EXISTS outbox_pending_idx;
CREATE INDEX IF NOT EXISTS outbox_pending_seq_idx ON outbox (seq) WHERE published_at IS NULL;
