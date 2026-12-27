-- FR-GEN-06, FR-BIL-03 (ADR-031): generations per day follow the project Owner's plan, from billing-svc events.
CREATE TABLE plan_limits (
  plan_id             text PRIMARY KEY,
  version             int  NOT NULL,
  generations_per_day int  NOT NULL
);
CREATE TABLE owner_plans (
  user_id             uuid PRIMARY KEY,
  plan_id             text NOT NULL,
  generations_per_day int  NOT NULL,
  event_at            timestamptz NOT NULL
);
CREATE INDEX owner_plans_plan_idx ON owner_plans (plan_id);
-- Whose plan a run counted against.
ALTER TABLE design_requests ADD COLUMN owner_id uuid;
CREATE INDEX design_requests_owner_day_idx ON design_requests (owner_id, created_at);
