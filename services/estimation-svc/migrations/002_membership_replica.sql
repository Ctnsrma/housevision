-- Membership copy kept from project-svc events, for viewing (ADR-030). Changes still ask project-svc.
CREATE TABLE IF NOT EXISTS replica_members (
  project_id uuid NOT NULL,
  user_id    uuid NOT NULL,
  role       text NOT NULL,
  removed    boolean NOT NULL DEFAULT false,
  at         timestamptz NOT NULL,      -- occurredAt of the event applied last; older events are ignored
  PRIMARY KEY (project_id, user_id)
);
CREATE INDEX IF NOT EXISTS replica_members_user ON replica_members (user_id);
CREATE TABLE IF NOT EXISTS replica_projects (
  project_id uuid PRIMARY KEY,
  region     text,
  state      text NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'archived', 'trashed')),
  state_at   timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS processed_events (
  consumer     text NOT NULL,
  event_id     uuid NOT NULL,
  processed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (consumer, event_id)
);
