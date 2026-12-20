-- identity-svc schema (FR-IDN). Owned by identity-svc only (HLD 3).
CREATE TABLE users (
  id                uuid PRIMARY KEY,
  email             text NOT NULL UNIQUE,          -- stored lower-cased
  name              text NOT NULL,
  phone             text,
  password_hash     text NOT NULL,
  account_type      text NOT NULL CHECK (account_type IN ('homeowner','architect','designer','technician')),
  roles             text[] NOT NULL DEFAULT '{user}',
  email_verified_at timestamptz,
  terms_accepted_at timestamptz NOT NULL,
  failed_logins     int NOT NULL DEFAULT 0,
  locked_until      timestamptz,
  deactivated_at    timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);

-- One row per device login (FR-IDN-14/16). Refresh tokens are stored only as SHA-256 hashes.
CREATE TABLE sessions (
  id                  uuid PRIMARY KEY,
  user_id             uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  refresh_hash        text NOT NULL UNIQUE,
  previous_hash       text,
  user_agent          text,
  created_at          timestamptz NOT NULL DEFAULT now(),
  last_used_at        timestamptz NOT NULL DEFAULT now(),
  expires_at          timestamptz NOT NULL,
  revoked_at          timestamptz
);
CREATE INDEX sessions_user_idx ON sessions (user_id) WHERE revoked_at IS NULL;
CREATE INDEX sessions_previous_idx ON sessions (previous_hash);

-- Email verification and password reset links (FR-IDN-03/19). Single use, hashed.
CREATE TABLE one_time_tokens (
  token_hash  text PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose     text NOT NULL CHECK (purpose IN ('verify_email','reset_password')),
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX one_time_tokens_user_idx ON one_time_tokens (user_id, purpose, created_at);

-- FR-IDN-30. No IP address stored (NFR-PRIV-02 data minimisation).
CREATE TABLE security_events (
  id          bigserial PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type        text NOT NULL,
  user_agent  text,
  at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX security_events_user_idx ON security_events (user_id, at DESC);
