CREATE TABLE judge_sessions (
  id uuid NOT NULL,
  round_id uuid NOT NULL REFERENCES rounds (id),
  account_link_id uuid NOT NULL REFERENCES account_links (id),
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (id)
);
