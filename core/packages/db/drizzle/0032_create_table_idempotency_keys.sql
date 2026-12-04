CREATE TABLE idempotency_keys (
  id uuid NOT NULL,
  actor_id text NOT NULL,
  key text NOT NULL,
  route_id text NOT NULL,
  request_hash text NOT NULL,
  state text NOT NULL,
  response jsonb,
  created_at timestamptz NOT NULL,
  PRIMARY KEY (id),
  CONSTRAINT idempotency_keys_state_check CHECK (state IN ('in-flight', 'done')),
  CONSTRAINT idempotency_keys_key_check CHECK (length(key) >= 1 AND length(key) <= 128 AND key ~ '^[\x20-\x7E]+$')
);
