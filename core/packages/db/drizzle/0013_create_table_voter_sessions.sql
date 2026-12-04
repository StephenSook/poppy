CREATE TABLE voter_sessions (
  id uuid NOT NULL,
  token_hash text NOT NULL,
  participant_id uuid NOT NULL REFERENCES participants (id),
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (id)
);
