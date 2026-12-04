CREATE TABLE workflow_versions (
  id uuid NOT NULL,
  workflow_id uuid NOT NULL REFERENCES workflows (id),
  version_number integer NOT NULL,
  harness_ref text NOT NULL,
  registered_at timestamptz NOT NULL,
  PRIMARY KEY (id)
);
