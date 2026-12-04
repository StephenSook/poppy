CREATE TABLE evaluations (
  id uuid NOT NULL,
  round_id uuid NOT NULL REFERENCES rounds (id),
  workflow_version_id uuid NOT NULL REFERENCES workflow_versions (id),
  attempt_number smallint NOT NULL,
  created_at timestamptz NOT NULL,
  PRIMARY KEY (id)
);
