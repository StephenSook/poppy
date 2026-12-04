CREATE TABLE task_sets (
  id uuid NOT NULL,
  arena_kind text NOT NULL,
  class text NOT NULL,
  retired_at timestamptz,
  retirement_salt text,
  created_at timestamptz NOT NULL,
  PRIMARY KEY (id),
  CONSTRAINT task_sets_class_check CHECK (class IN ('qualification', 'practice'))
);
