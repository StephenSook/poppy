CREATE TABLE sealed.pairs (
  id text NOT NULL,
  round_id uuid NOT NULL REFERENCES rounds (id),
  seat_id uuid REFERENCES seats (id),
  entry_index integer,
  ballot_token text NOT NULL,
  left_arm text NOT NULL,
  right_arm text NOT NULL,
  workflow_id text NOT NULL,
  task_id text NOT NULL,
  left_output_id text NOT NULL,
  right_output_id text NOT NULL,
  left_run_id uuid NOT NULL REFERENCES runs (id),
  right_run_id uuid NOT NULL REFERENCES runs (id),
  created_at timestamptz NOT NULL,
  PRIMARY KEY (id),
  CONSTRAINT pairs_arms_differ_check CHECK (left_arm <> right_arm),
  CONSTRAINT pairs_entry_index_null_iff_seat_null CHECK ((seat_id IS NULL) = (entry_index IS NULL))
);
