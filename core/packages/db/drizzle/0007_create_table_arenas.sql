CREATE TABLE arenas (
  id uuid NOT NULL,
  arena_kind text NOT NULL,
  name text NOT NULL,
  summary text NOT NULL,
  seeded boolean NOT NULL,
  created_at timestamptz NOT NULL,
  PRIMARY KEY (id)
);
