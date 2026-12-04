CREATE TABLE export_files (
  id uuid NOT NULL,
  release_id text NOT NULL REFERENCES export_releases (id),
  file_name text NOT NULL,
  content_hash text NOT NULL,
  content_type text NOT NULL,
  s3_key text NOT NULL,
  PRIMARY KEY (id),
  CONSTRAINT export_files_file_name_check CHECK (file_name IN ('rounds.json', 'workflows.json', 'ballots.csv', 'evaluations.json', 'verdicts.json'))
);
