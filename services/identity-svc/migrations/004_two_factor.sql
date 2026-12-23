-- Two-factor sign-in (FR-IDN-21, FR-ADM-02; ADR-024).
-- Secrets are sealed with AES-256-GCM by the service (TWO_FACTOR_KEY); the database alone cannot produce codes.
ALTER TABLE users
  ADD COLUMN two_factor_secret     text,         -- sealed; set while enabled
  ADD COLUMN two_factor_pending    text,         -- sealed; set between setup and the first confirmed code
  ADD COLUMN two_factor_enabled_at timestamptz,
  ADD COLUMN two_factor_last_step  bigint;       -- RFC 6238 §5.2: a code is accepted once

-- Single-use recovery codes, stored as SHA-256 hashes only.
CREATE TABLE recovery_codes (
  user_id   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash text NOT NULL,
  used_at   timestamptz,
  PRIMARY KEY (user_id, code_hash)
);

-- A session that passed two-factor. Admin roles go into access tokens only for such sessions (FR-ADM-02).
ALTER TABLE sessions ADD COLUMN two_factor_at timestamptz;

-- The second step of a sign-in: the password was right, a code is still needed. Short-lived, hashed, few attempts.
CREATE TABLE login_challenges (
  token_hash  text PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_agent  text,
  attempts    int NOT NULL DEFAULT 0,
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX login_challenges_user_idx ON login_challenges (user_id, created_at);
