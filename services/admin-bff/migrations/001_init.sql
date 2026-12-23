-- admin-bff schema. Owned by admin-bff only (HLD 3). Fed by events; no other service's tables are read.

-- FR-ADM-03: every admin action, permanently. Rows are inserted by the admin.action consumer and never changed.
CREATE TABLE audit_log (
  event_id     uuid PRIMARY KEY,                 -- the admin.action event id; redeliveries are no-ops
  occurred_at  timestamptz NOT NULL,             -- when the producer committed the change
  recorded_at  timestamptz NOT NULL DEFAULT now(),
  producer     text NOT NULL,
  actor_id     uuid NOT NULL,
  action       text NOT NULL,
  area         text NOT NULL CHECK (area IN ('content', 'users')),
  target_type  text NOT NULL,
  target_id    text NOT NULL,
  target_label text,
  summary      text NOT NULL,
  reason       text,
  before       jsonb,
  after        jsonb
);
CREATE INDEX audit_log_time_idx ON audit_log (occurred_at DESC, event_id DESC);
CREATE INDEX audit_log_area_idx ON audit_log (area, occurred_at DESC, event_id DESC);
CREATE INDEX audit_log_target_idx ON audit_log (target_type, target_id);

-- Permanent means permanent: the database refuses to change or delete an entry, whoever asks.
CREATE FUNCTION audit_log_is_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'audit_log is append-only'; END $$;
CREATE TRIGGER audit_log_append_only BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_log_is_append_only();
CREATE TRIGGER audit_log_no_truncate BEFORE TRUNCATE ON audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION audit_log_is_append_only();

-- Names for the log's "who", from user.registered / user.updated (a read model, ADR-003).
CREATE TABLE user_directory (
  user_id    uuid PRIMARY KEY,
  email      text,
  name       text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS processed_events (
  consumer     text NOT NULL,
  event_id     uuid NOT NULL,
  processed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (consumer, event_id)
);
