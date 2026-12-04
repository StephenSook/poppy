CREATE TABLE arena_envelopes (
  id uuid NOT NULL,
  arena_kind text NOT NULL,
  envelope jsonb NOT NULL,
  envelope_hash text NOT NULL,
  created_at timestamptz NOT NULL,
  PRIMARY KEY (id)
);
