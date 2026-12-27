-- billing-svc (ADR-031). Money in integer paise, time in UTC. Card, UPI and bank details never reach this database (FR-BIL-07).

-- FR-BIL-01, 02. PLACEHOLDER prices and limits (TBD-2, SRS): replace with the team's figures; admins can change them.
CREATE TABLE plans (
  id            text PRIMARY KEY CHECK (id IN ('free', 'pro', 'professional')),
  name          text NOT NULL,
  rank          int  NOT NULL UNIQUE,              -- higher = more; decides upgrade or downgrade
  monthly_paise bigint NOT NULL CHECK (monthly_paise >= 0),
  annual_paise  bigint NOT NULL CHECK (annual_paise >= 0),
  limits        jsonb NOT NULL,
  version       int NOT NULL DEFAULT 1,
  updated_at    timestamptz NOT NULL DEFAULT now(),
  updated_by    uuid
);
INSERT INTO plans (id, name, rank, monthly_paise, annual_paise, limits) VALUES
  ('free', 'Free', 0, 0, 0,
   '{"maxActiveProjects":3,"maxCollaborators":5,"generationsPerDay":10,"aiMessagesPerMonth":50,"exportFormats":["png","json"]}'),
  ('pro', 'Pro', 1, 49900, 499000,
   '{"maxActiveProjects":15,"maxCollaborators":10,"generationsPerDay":30,"aiMessagesPerMonth":500,"exportFormats":["png","json","pdf_plan","pdf_report","xlsx"]}'),
  ('professional', 'Professional', 2, 149900, 1499000,
   '{"maxActiveProjects":100,"maxCollaborators":50,"generationsPerDay":100,"aiMessagesPerMonth":5000,"exportFormats":["png","json","pdf_plan","pdf_report","xlsx","dxf","gltf"]}');

-- From user.registered / user.updated; the GSTIN is entered by the user (FR-BIL-14).
CREATE TABLE customers (
  user_id      uuid PRIMARY KEY,
  email        text,
  display_name text,
  gstin        text,
  billing_name text,
  trial_used   boolean NOT NULL DEFAULT false,
  updated_at   timestamptz NOT NULL DEFAULT now()
);

-- One row per user who ever left the Free plan; no row = Free.
CREATE TABLE subscriptions (
  user_id              uuid PRIMARY KEY,
  plan_id              text NOT NULL REFERENCES plans(id),
  period               text CHECK (period IN ('monthly', 'annual')),
  source               text NOT NULL CHECK (source IN ('free', 'paid', 'trial', 'complimentary')),
  status               text NOT NULL CHECK (status IN ('active', 'grace')),
  current_period_start timestamptz,
  current_period_end   timestamptz,
  cancel_at_period_end boolean NOT NULL DEFAULT false,
  scheduled_plan_id    text REFERENCES plans(id),      -- FR-BIL-17: a downgrade waits for the period end
  scheduled_period     text CHECK (scheduled_period IN ('monthly', 'annual')),
  grace_until          timestamptz,                    -- FR-BIL-21
  next_retry_at        timestamptz,
  renewal_notice_for   timestamptz,                    -- the period end a renewal notice was sent for (FR-BIL-20)
  updated_at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX subscriptions_due_idx ON subscriptions (current_period_end) WHERE source <> 'free';

-- A charge asked of the provider: a new plan, an upgrade (prorated) or a renewal.
CREATE TABLE orders (
  id                  uuid PRIMARY KEY,
  user_id             uuid NOT NULL,
  kind                text NOT NULL CHECK (kind IN ('new', 'upgrade', 'renewal')),
  plan_id             text NOT NULL REFERENCES plans(id),
  period              text NOT NULL CHECK (period IN ('monthly', 'annual')),
  amount_paise        bigint NOT NULL CHECK (amount_paise > 0),      -- GST included
  period_start        timestamptz NOT NULL,
  period_end          timestamptz NOT NULL,
  status              text NOT NULL CHECK (status IN ('created', 'paid', 'failed', 'superseded')),
  provider            text NOT NULL,
  provider_order_id   text UNIQUE,
  checkout_url        text,
  provider_payment_id text,
  method              text,
  failure_reason      text,
  created_at          timestamptz NOT NULL DEFAULT now(),
  paid_at             timestamptz
);
CREATE INDEX orders_user_idx ON orders (user_id, created_at DESC);

-- FR-BIL-10: each provider event once.
CREATE TABLE provider_events (
  provider    text NOT NULL,
  event_id    text NOT NULL,
  type        text NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, event_id)
);

-- FR-BIL-24: every billing event, permanently. The trigger refuses updates and deletes.
CREATE TABLE ledger (
  seq          bigserial PRIMARY KEY,
  id           uuid NOT NULL UNIQUE,
  user_id      uuid NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('payment', 'payment_failed', 'refund', 'plan_changed', 'trial_started', 'complimentary_granted', 'cancel_requested', 'downgrade_scheduled')),
  order_id     uuid,
  amount_paise bigint NOT NULL DEFAULT 0,   -- money in (+) or out (-) of the business
  details      jsonb NOT NULL DEFAULT '{}',
  actor_id     uuid,
  at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ledger_user_idx ON ledger (user_id, seq DESC);
CREATE FUNCTION ledger_is_permanent() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION 'the billing ledger cannot be changed (FR-BIL-24)'; END $$ LANGUAGE plpgsql;
CREATE TRIGGER ledger_no_update BEFORE UPDATE OR DELETE ON ledger FOR EACH ROW EXECUTE FUNCTION ledger_is_permanent();
CREATE TRIGGER ledger_no_truncate BEFORE TRUNCATE ON ledger FOR EACH STATEMENT EXECUTE FUNCTION ledger_is_permanent();

-- FR-BIL-13, 14, 15. Numbers have no gaps: taken from invoice_numbers inside the payment transaction.
CREATE TABLE invoice_numbers (year int PRIMARY KEY, last int NOT NULL);
CREATE TABLE invoices (
  id             uuid PRIMARY KEY,
  number         text NOT NULL UNIQUE,
  user_id        uuid NOT NULL,
  order_id       uuid NOT NULL UNIQUE REFERENCES orders(id),
  issued_at      timestamptz NOT NULL DEFAULT now(),
  billed_to      jsonb NOT NULL,            -- name, email, GSTIN as they were at the time
  description    text NOT NULL,
  taxable_paise  bigint NOT NULL,
  gst_paise      bigint NOT NULL,
  gst_rate_bp    int NOT NULL,              -- basis points: 1800 = 18%
  total_paise    bigint NOT NULL,
  refunded_paise bigint NOT NULL DEFAULT 0
);
CREATE INDEX invoices_user_idx ON invoices (user_id, issued_at DESC);

-- The local sandbox provider's own records (ADR-031). A real provider keeps these on its side.
CREATE TABLE sandbox_orders (
  id           text PRIMARY KEY,
  amount_paise bigint NOT NULL,
  receipt      text NOT NULL,
  status       text NOT NULL DEFAULT 'created',
  payment_id   text,
  refunded     bigint NOT NULL DEFAULT 0,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE sandbox_settings (user_id uuid PRIMARY KEY, fail_renewals boolean NOT NULL DEFAULT false);

CREATE TABLE idempotency_keys (
  user_id    uuid NOT NULL,
  key        text NOT NULL,
  response   jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, key)
);

CREATE TABLE processed_events (
  consumer     text NOT NULL,
  event_id     uuid NOT NULL,
  processed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (consumer, event_id)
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
