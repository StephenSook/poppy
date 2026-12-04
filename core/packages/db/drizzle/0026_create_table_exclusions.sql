CREATE TABLE exclusions (
  id uuid NOT NULL,
  round_id uuid NOT NULL REFERENCES rounds (id),
  seat_id uuid NOT NULL REFERENCES seats (id),
  rule_id text NOT NULL,
  seq bigint NOT NULL,
  excluded_at timestamptz NOT NULL,
  PRIMARY KEY (id)
);
