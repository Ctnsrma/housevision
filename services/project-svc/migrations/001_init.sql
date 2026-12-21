-- project-svc schema (FR-PRJ, FR-COL-01..11, FR-EXP-01..10). Owned by project-svc only (HLD 3).

CREATE TABLE projects (
  id           uuid PRIMARY KEY,
  owner_id     uuid NOT NULL,                -- denormalised from members for fast owner queries
  name         text NOT NULL,
  description  text,
  region       text NOT NULL,                -- FR-PRJ-02: selects rules and prices
  location_lat double precision,             -- FR-PRJ-03: optional, never shown to guests
  location_lng double precision,
  status       text NOT NULL DEFAULT 'draft' CHECK (status IN
               ('draft','requirements_complete','designs_generated','design_selected','in_review','approved')),
  archived_at  timestamptz,
  deleted_at   timestamptz,                  -- in trash; purged 30 days later (FR-PRJ-18)
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX projects_owner_active_idx ON projects (owner_id) WHERE archived_at IS NULL AND deleted_at IS NULL;
CREATE INDEX projects_trash_idx ON projects (deleted_at) WHERE deleted_at IS NOT NULL;

CREATE TABLE members (
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL,
  role       text NOT NULL CHECK (role IN ('owner','architect','designer','technician','viewer')),
  joined_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, user_id)
);
CREATE INDEX members_user_idx ON members (user_id);
-- FR-PRJ-22: exactly one Owner, enforced by the database.
CREATE UNIQUE INDEX members_one_owner_idx ON members (project_id) WHERE role = 'owner';

CREATE TABLE invitations (
  id           uuid PRIMARY KEY,
  project_id   uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  email        text NOT NULL,
  role         text NOT NULL CHECK (role IN ('architect','designer','technician','viewer')),
  token_hash   text NOT NULL UNIQUE,
  invited_by   uuid NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  accepted_at  timestamptz,
  accepted_by  uuid,
  declined_at  timestamptz,
  cancelled_at timestamptz
);
CREATE UNIQUE INDEX invitations_one_pending_idx ON invitations (project_id, email)
  WHERE accepted_at IS NULL AND declined_at IS NULL AND cancelled_at IS NULL;

CREATE TABLE ownership_offers (
  project_id uuid PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  to_user_id uuid NOT NULL,
  offered_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE share_links (
  id           uuid PRIMARY KEY,
  project_id   uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  token_hash   text NOT NULL UNIQUE,         -- HLD 7: share tokens stored hashed
  version_mode text NOT NULL CHECK (version_mode IN ('latest_approved','fixed')),
  version_id   uuid,
  shows        jsonb NOT NULL,
  expires_at   timestamptz,
  revoked_at   timestamptz,
  created_by   uuid NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  view_count   bigint NOT NULL DEFAULT 0,
  CHECK (version_mode = 'latest_approved' OR version_id IS NOT NULL)
);
CREATE INDEX share_links_project_idx ON share_links (project_id);

-- FR-PRJ-23
CREATE TABLE activity (
  id         bigserial PRIMARY KEY,
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  actor_id   uuid,
  action     text NOT NULL,
  details    jsonb NOT NULL DEFAULT '{}',
  at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX activity_project_idx ON activity (project_id, id DESC);

-- Read model fed by user.registered / user.updated (HLD 3). Never authoritative.
CREATE TABLE user_directory (
  user_id      uuid PRIMARY KEY,
  email        text,
  display_name text,
  account_type text,
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX user_directory_email_idx ON user_directory (email);

-- Read model for plan limits (FR-PRJ-24, FR-COL-11); fed by subscription.changed once billing-svc exists.
CREATE TABLE entitlements (
  user_id             uuid PRIMARY KEY,
  max_active_projects int NOT NULL,
  max_collaborators   int NOT NULL,
  updated_at          timestamptz NOT NULL DEFAULT now()
);

-- Idempotency-Key replay for creates (HLD 4).
CREATE TABLE idempotency_keys (
  user_id    uuid NOT NULL,
  key        text NOT NULL,
  response   jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, key)
);

CREATE TABLE outbox (
  id              uuid PRIMARY KEY,
  type            text NOT NULL,
  version         int  NOT NULL,
  envelope        jsonb NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  published_at    timestamptz,
  attempts        int NOT NULL DEFAULT 0,
  last_error      text,
  next_attempt_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX outbox_pending_idx ON outbox (next_attempt_at, created_at) WHERE published_at IS NULL;

CREATE TABLE processed_events (
  consumer     text NOT NULL,
  event_id     uuid NOT NULL,
  processed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (consumer, event_id)
);
