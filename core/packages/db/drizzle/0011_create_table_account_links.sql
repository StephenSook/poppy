CREATE TABLE account_links (
  id uuid NOT NULL,
  cognito_sub text NOT NULL,
  participant_id uuid REFERENCES participants (id),
  created_at timestamptz NOT NULL,
  PRIMARY KEY (id)
);
