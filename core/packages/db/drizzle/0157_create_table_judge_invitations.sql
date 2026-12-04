CREATE TABLE judge_invitations (
  id uuid NOT NULL,
  code_hash text NOT NULL,
  round_id uuid NOT NULL REFERENCES rounds (id),
  account_link_id uuid NOT NULL REFERENCES account_links (id),
  redeemed_at timestamptz,
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (id)
);
