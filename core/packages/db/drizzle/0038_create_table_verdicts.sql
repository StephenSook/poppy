CREATE TABLE verdicts (
  id uuid NOT NULL,
  round_id uuid NOT NULL REFERENCES rounds (id),
  verdict_bytes bytea NOT NULL,
  verdict_hash text NOT NULL,
  resample_count integer NOT NULL,
  revealed_seed text NOT NULL,
  computed_at timestamptz NOT NULL,
  PRIMARY KEY (id)
);
