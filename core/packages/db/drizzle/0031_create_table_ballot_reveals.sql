CREATE TABLE ballot_reveals (
  id uuid NOT NULL,
  ballot_token text NOT NULL REFERENCES ballots (ballot_token),
  round_id uuid NOT NULL REFERENCES rounds (id),
  left_arm text NOT NULL,
  right_arm text NOT NULL,
  created_at timestamptz NOT NULL,
  PRIMARY KEY (id)
);
