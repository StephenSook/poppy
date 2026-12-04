CREATE TABLE workflows (
  id uuid NOT NULL,
  creator_account_id uuid NOT NULL REFERENCES account_links (id),
  name text NOT NULL,
  arena_kind text NOT NULL,
  created_at timestamptz NOT NULL,
  retired_at timestamptz,
  PRIMARY KEY (id)
);
