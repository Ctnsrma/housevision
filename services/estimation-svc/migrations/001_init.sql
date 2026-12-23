-- estimation-svc owns price catalogs, the project's own prices and estimate snapshots (HLD 2, 3).
-- Projects, designs and versions are referenced by id only. Money in integer paise.

-- A catalog revision is immutable once published; a change is a new revision (FR-EST-08: every revision is dated).
CREATE TABLE price_catalogs (
  version     text PRIMARY KEY,                 -- '<region>@<revision>', e.g. 'IN@1'
  region      text NOT NULL,
  revision    int  NOT NULL,
  price_date  date NOT NULL,
  placeholder boolean NOT NULL,
  source      text NOT NULL,
  data        jsonb NOT NULL,                   -- items, labour, labourGstPct, factors
  created_by  uuid,                             -- null for the seeded placeholder
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (region, revision)
);

-- FR-EST-10: a project's own price for a catalog item, used instead of the catalog's and marked as user-entered.
CREATE TABLE project_prices (
  project_id  uuid NOT NULL,
  item_id     text NOT NULL,
  price_paise bigint NOT NULL CHECK (price_paise > 0),
  note        text,
  set_by      uuid NOT NULL,
  set_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, item_id)
);

-- FR-EST-24, 25: an estimate is a snapshot of one design version priced with one catalog revision; never changed.
CREATE TABLE estimates (
  id              uuid PRIMARY KEY,
  project_id      uuid NOT NULL,
  design_id       uuid NOT NULL,
  version_id      uuid NOT NULL,
  catalog_version text NOT NULL REFERENCES price_catalogs (version),
  price_date      date NOT NULL,
  contingency_pct numeric(5, 2) NOT NULL,
  low_paise       bigint NOT NULL,
  likely_paise    bigint NOT NULL,
  high_paise      bigint NOT NULL,
  inputs          jsonb NOT NULL,
  result          jsonb NOT NULL,
  created_by      uuid NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX estimates_project_idx ON estimates (project_id, created_at DESC, id DESC);
CREATE INDEX estimates_design_idx ON estimates (design_id, created_at DESC, id DESC);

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
