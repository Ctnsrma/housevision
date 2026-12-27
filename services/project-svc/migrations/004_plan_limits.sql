-- Plan limits from billing-svc (FR-BIL-03, 18; ADR-031). Each plan's limits come from plan.updated; each user's plan
-- from subscription.changed. A user with no row is on Free.
CREATE TABLE plan_limits (
  plan_id             text PRIMARY KEY,
  version             int  NOT NULL,
  max_active_projects int  NOT NULL,
  max_collaborators   int  NOT NULL,
  updated_at          timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE entitlements ADD COLUMN plan_id text, ADD COLUMN event_at timestamptz;
CREATE INDEX entitlements_plan_idx ON entitlements (plan_id);

-- FR-BIL-18: above the Owner's limits after a downgrade, nothing is deleted. Excess projects become read-only and
-- excess collaborators are paused (no access) until the limits allow them again.
ALTER TABLE projects ADD COLUMN limited_at timestamptz;
ALTER TABLE members ADD COLUMN paused_at timestamptz;
