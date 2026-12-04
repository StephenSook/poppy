CREATE TABLE tasks (
  id uuid NOT NULL,
  task_set_id uuid NOT NULL REFERENCES task_sets (id),
  commitment text NOT NULL,
  created_at timestamptz NOT NULL,
  PRIMARY KEY (id)
);
