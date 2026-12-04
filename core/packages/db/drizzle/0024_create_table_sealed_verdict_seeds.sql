CREATE TABLE sealed.verdict_seeds (
  round_id uuid NOT NULL REFERENCES rounds (id),
  seed text NOT NULL,
  created_at timestamptz NOT NULL,
  PRIMARY KEY (round_id)
);
