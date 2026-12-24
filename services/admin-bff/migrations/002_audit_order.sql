-- Two actions in the same millisecond had no stable order (the tiebreak was a random event id), so a page of the log
-- could repeat or skip one. Ties now go by the order entries were recorded in.
ALTER TABLE audit_log ADD COLUMN seq bigserial;
DROP INDEX audit_log_time_idx;
CREATE INDEX audit_log_order_idx ON audit_log (occurred_at DESC, seq DESC);
