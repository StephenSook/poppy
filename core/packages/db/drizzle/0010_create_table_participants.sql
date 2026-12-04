CREATE TABLE participants (
  id uuid NOT NULL,
  created_at timestamptz NOT NULL,
  consent_recorded_at timestamptz,
  PRIMARY KEY (id)
);
