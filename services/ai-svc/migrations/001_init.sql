-- ai-svc (ADR-032). Owns the knowledge base, AI usage counters and response ratings. No prompt or answer text is kept
-- (FR-AI-28): a response row records only who asked what kind of question, for usage and ratings.
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE kb_documents (
  id          uuid PRIMARY KEY,
  title       text NOT NULL,
  source      text,
  created_by  uuid,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- One passage per section (long sections are split). The embedding is ai_svc.embed (384 dimensions).
CREATE TABLE kb_passages (
  id           uuid PRIMARY KEY,
  document_id  uuid NOT NULL REFERENCES kb_documents (id) ON DELETE CASCADE,
  ord          integer NOT NULL,
  heading      text NOT NULL,
  body         text NOT NULL,
  embedding    vector(384) NOT NULL
);
CREATE INDEX kb_passages_document_idx ON kb_passages (document_id, ord);
CREATE INDEX kb_passages_embedding_idx ON kb_passages USING hnsw (embedding vector_cosine_ops);

-- Read model of billing-svc plans (plan.updated). Free is seeded so a user never heard of from billing has a limit;
-- the numbers match billing-svc's seed (TBD-2 placeholders).
CREATE TABLE plan_limits (
  plan_id                text PRIMARY KEY,
  version                integer NOT NULL,
  ai_messages_per_month  integer NOT NULL CHECK (ai_messages_per_month >= 0),
  updated_at             timestamptz NOT NULL DEFAULT now()
);
INSERT INTO plan_limits (plan_id, version, ai_messages_per_month) VALUES ('free', 0, 50), ('pro', 0, 500), ('professional', 0, 5000);

-- Read model of each user's plan (subscription.changed); the newest event wins.
CREATE TABLE user_plans (
  user_id                uuid PRIMARY KEY,
  plan_id                text NOT NULL,
  ai_messages_per_month  integer NOT NULL,
  event_at               timestamptz NOT NULL,
  updated_at             timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX user_plans_plan_idx ON user_plans (plan_id);

-- FR-AI-27: one row per user per calendar month (UTC).
CREATE TABLE ai_usage (
  user_id  uuid NOT NULL,
  period   text NOT NULL CHECK (period ~ '^\d{4}-\d{2}$'),
  used     integer NOT NULL DEFAULT 0 CHECK (used >= 0),
  PRIMARY KEY (user_id, period)
);

CREATE TABLE ai_responses (
  id          uuid PRIMARY KEY,
  user_id     uuid NOT NULL,
  kind        text NOT NULL CHECK (kind IN ('parse', 'ask', 'assistant')),
  project_id  uuid,
  provider    text NOT NULL,
  known       boolean,
  helpful     boolean,           -- FR-AI-29
  rated_at    timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ai_responses_user_idx ON ai_responses (user_id, created_at DESC);

CREATE TABLE processed_events (
  event_id      uuid PRIMARY KEY,
  processed_at  timestamptz NOT NULL DEFAULT now()
);
