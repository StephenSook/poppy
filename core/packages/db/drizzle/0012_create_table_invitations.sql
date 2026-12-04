CREATE TABLE invitations (
  id uuid NOT NULL,
  code_hash text NOT NULL,
  participant_id uuid NOT NULL REFERENCES participants (id),
  redeemed_at timestamptz,
  created_at timestamptz NOT NULL,
  PRIMARY KEY (id)
);
