-- design-svc: the PostgreSQL index of designs (HLD 2, 3; ADR-004, ADR-014). Layout documents live in MongoDB;
-- a design or version exists when its row here exists (PG is the truth). Projects and requirements are referenced by id.

-- One generation run (FR-GEN-01..06, 29..34). `input` is the engine GenerationRequest without the seed, as sent to the worker.
CREATE TABLE design_requests (
  id                uuid PRIMARY KEY,
  project_id        uuid NOT NULL,
  req_version_id    uuid NOT NULL,
  rule_set_version  text NOT NULL,
  seed              bigint NOT NULL CHECK (seed BETWEEN 0 AND 4294967295),
  status            text NOT NULL CHECK (status IN ('queued', 'completed', 'failed', 'cancelled')),
  input             jsonb NOT NULL,
  assumptions       jsonb NOT NULL DEFAULT '[]',
  generator_version text,
  settings          jsonb,
  weights           jsonb,
  explanation       jsonb,
  failure_reason    text,
  created_by        uuid NOT NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  finished_at       timestamptz
);
CREATE INDEX design_requests_project_idx ON design_requests (project_id, created_at DESC);

CREATE TABLE designs (
  id                uuid PRIMARY KEY,
  project_id        uuid NOT NULL,
  design_request_id uuid REFERENCES design_requests (id),
  req_version_id    uuid NOT NULL,
  rank              int,                      -- order presented in its run, 1 = best match
  focus             text,
  best_match        boolean NOT NULL DEFAULT false,
  scores            jsonb,                    -- as generated (FR-GEN-24)
  total_area        numeric NOT NULL,
  valid             boolean NOT NULL,         -- the working layout passes every hard check
  head_revision     int NOT NULL DEFAULT 0,   -- revision `valid` was computed at (updates arrive out of order)
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX designs_project_idx ON designs (project_id, created_at DESC, rank);

-- Immutable snapshots. Approval (collab-svc) binds to a version id; nothing here is ever updated.
CREATE TABLE design_versions (
  id               uuid PRIMARY KEY,
  design_id        uuid NOT NULL REFERENCES designs (id),
  number           int  NOT NULL,
  label            text,
  source           text NOT NULL CHECK (source IN ('generated', 'saved')),
  revision         int  NOT NULL,             -- working-layout revision the snapshot was taken at
  valid            boolean NOT NULL,
  hard_violations  int  NOT NULL,
  created_by       uuid,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (design_id, number)
);

-- FR-GEN-27: the Owner's choice.
CREATE TABLE selected_designs (
  project_id  uuid PRIMARY KEY,
  design_id   uuid NOT NULL REFERENCES designs (id),
  selected_by uuid NOT NULL,
  selected_at timestamptz NOT NULL DEFAULT now()
);

-- Read model from requirement.version_saved: designs from older versions are outdated (FR-REQ-29, FR-GEN-28).
CREATE TABLE latest_requirements (
  project_id     uuid PRIMARY KEY,
  req_version_id uuid NOT NULL,
  version        int  NOT NULL
);

CREATE TABLE idempotency_keys (
  user_id    uuid NOT NULL,
  key        text NOT NULL,
  response   jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, key)
);

CREATE TABLE outbox (
  id              uuid PRIMARY KEY,
  seq             bigserial NOT NULL,
  type            text NOT NULL,
  version         int  NOT NULL,
  envelope        jsonb NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  published_at    timestamptz,
  attempts        int NOT NULL DEFAULT 0,
  last_error      text,
  next_attempt_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX outbox_pending_seq_idx ON outbox (seq) WHERE published_at IS NULL;

CREATE TABLE processed_events (
  consumer     text NOT NULL,
  event_id     uuid NOT NULL,
  processed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (consumer, event_id)
);
