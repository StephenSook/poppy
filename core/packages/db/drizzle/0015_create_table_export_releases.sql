CREATE TABLE export_releases (
  id text NOT NULL,
  manifest jsonb NOT NULL,
  study_salt_commitment text NOT NULL,
  created_at timestamptz NOT NULL,
  PRIMARY KEY (id)
);
