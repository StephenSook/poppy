CREATE TABLE runs (
  id uuid NOT NULL,
  workflow_version_id uuid NOT NULL REFERENCES workflow_versions (id),
  task_id uuid NOT NULL REFERENCES tasks (id),
  envelope_hash text NOT NULL,
  model text NOT NULL,
  effort text NOT NULL,
  harness_ref text NOT NULL,
  input_tokens integer NOT NULL,
  output_tokens integer NOT NULL,
  cost_usd_cents integer NOT NULL,
  wall_seconds numeric(10,3) NOT NULL,
  output_hash text NOT NULL,
  output_s3_key text NOT NULL,
  status text NOT NULL,
  created_at timestamptz NOT NULL,
  PRIMARY KEY (id),
  CONSTRAINT runs_status_check CHECK (status IN ('ok', 'model-refused', 'upstream-error'))
);
