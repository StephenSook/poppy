CREATE TABLE guest_sessions (
  id uuid NOT NULL,
  round_id uuid NOT NULL REFERENCES rounds (id),
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (id)
);
