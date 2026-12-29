-- export-worker (ADR-033). Files live in the blob store; this is their metadata.
CREATE TABLE exports (
  id            uuid PRIMARY KEY,
  project_id    uuid NOT NULL,
  design_id     uuid NOT NULL,
  version_id    uuid NOT NULL,
  version_no    int  NOT NULL,
  user_id       uuid NOT NULL,                 -- who asked; the only one who sees it
  format        text NOT NULL CHECK (format IN ('pdf_plan', 'svg_plan', 'pdf_report', 'xlsx', 'dxf', 'gltf', 'json')),
  options       jsonb NOT NULL DEFAULT '{}',
  input         jsonb,                         -- what the file is made from, gathered with the caller's token; cleared once made
  watermarked   boolean NOT NULL DEFAULT false,
  status        text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'ready', 'failed', 'deleted')),
  error         text,
  file_key      text,
  file_name     text,
  content_type  text,
  size_bytes    int,
  created_at    timestamptz NOT NULL DEFAULT now(),
  ready_at      timestamptz,
  delete_at     timestamptz
);
CREATE INDEX exports_user_project ON exports (user_id, project_id, created_at DESC);
CREATE INDEX exports_project ON exports (project_id);
CREATE INDEX exports_sweep ON exports (delete_at) WHERE status = 'ready';

-- The Owner's plan formats (FR-EXP-23), kept from billing-svc events as design-svc keeps its limits (ADR-031).
CREATE TABLE plan_formats (
  plan_id  text PRIMARY KEY,
  version  int  NOT NULL,
  formats  jsonb NOT NULL
);
CREATE TABLE owner_plans (
  user_id   uuid PRIMARY KEY,
  plan_id   text NOT NULL,
  formats   jsonb NOT NULL,
  event_at  timestamptz NOT NULL
);
CREATE INDEX owner_plans_plan ON owner_plans (plan_id);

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

-- The membership copy for viewing (ADR-030; packages/shared MEMBERSHIP_REPLICA_DDL).
CREATE TABLE IF NOT EXISTS replica_members (
  project_id uuid NOT NULL,
  user_id    uuid NOT NULL,
  role       text NOT NULL,
  removed    boolean NOT NULL DEFAULT false,
  at         timestamptz NOT NULL,
  PRIMARY KEY (project_id, user_id)
);
CREATE INDEX IF NOT EXISTS replica_members_user ON replica_members (user_id);
CREATE TABLE IF NOT EXISTS replica_projects (
  project_id uuid PRIMARY KEY,
  region     text,
  state      text NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'archived', 'trashed')),
  state_at   timestamptz NOT NULL
);
