CREATE TABLE round_deadline_extensions (
  id uuid NOT NULL,
  round_id uuid NOT NULL REFERENCES rounds (id),
  new_deadline timestamptz NOT NULL,
  decided_at timestamptz NOT NULL,
  reason_code text NOT NULL,
  created_at timestamptz NOT NULL,
  PRIMARY KEY (id)
);
