CREATE TABLE time_tracker.device_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES time_tracker.users(id),
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  label text NOT NULL CHECK (length(trim(label)) BETWEEN 1 AND 120),
  last_used_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX device_tokens_active_hash
  ON time_tracker.device_tokens(token_hash) WHERE revoked_at IS NULL;

