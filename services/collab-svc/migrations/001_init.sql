-- collab-svc owns comment threads and reviews (HLD 2, 3). Projects, designs, versions and users are referenced by id only.

-- FR-COL-21..25, 27. The anchor is a point on a floor (feet) and optionally the element it is about.
CREATE TABLE threads (
  id               uuid PRIMARY KEY,
  project_id       uuid NOT NULL,
  design_id        uuid NOT NULL,
  anchor           jsonb NOT NULL,
  floor            int  NOT NULL,                -- copied from the anchor for the floor filter
  status           text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
  created_by       uuid NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  resolved_by      uuid,
  resolved_at      timestamptz,
  last_activity_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX threads_design_idx ON threads (project_id, design_id, last_activity_at DESC);

CREATE TABLE comments (
  id         uuid PRIMARY KEY,
  thread_id  uuid NOT NULL REFERENCES threads (id) ON DELETE CASCADE,
  author_id  uuid NOT NULL,
  body       text NOT NULL CHECK (length(body) BETWEEN 1 AND 4000),
  mentions   uuid[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX comments_thread_idx ON comments (thread_id, created_at);
CREATE INDEX comments_author_idx ON comments (author_id);

-- FR-COL-28..32. A review is of one immutable version. At most one open review per project.
CREATE TABLE reviews (
  id            uuid PRIMARY KEY,
  project_id    uuid NOT NULL,
  design_id     uuid NOT NULL,
  version_id    uuid NOT NULL,
  status        text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'approved', 'changes_requested', 'superseded', 'cancelled')),
  submitted_by  uuid NOT NULL,
  submitted_at  timestamptz NOT NULL DEFAULT now(),
  closed_at     timestamptz,
  closed_reason text
);
CREATE UNIQUE INDEX reviews_one_open_idx ON reviews (project_id) WHERE status = 'open';
CREATE INDEX reviews_project_idx ON reviews (project_id, submitted_at DESC, id DESC);

-- Everyone whose approval is needed, the Owner included (FR-COL-30).
CREATE TABLE review_reviewers (
  review_id uuid NOT NULL REFERENCES reviews (id) ON DELETE CASCADE,
  user_id   uuid NOT NULL,
  removed   boolean NOT NULL DEFAULT false,    -- left or was removed from the project while the review was open
  PRIMARY KEY (review_id, user_id)
);

-- FR-COL-32: append-only; who decided, about which version, when.
CREATE TABLE review_decisions (
  id          uuid PRIMARY KEY,
  review_id   uuid NOT NULL REFERENCES reviews (id) ON DELETE CASCADE,
  version_id  uuid NOT NULL,
  reviewer_id uuid NOT NULL,
  decision    text NOT NULL CHECK (decision IN ('approve', 'request_changes')),
  comment     text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX review_decisions_idx ON review_decisions (review_id, created_at);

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
