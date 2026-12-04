CREATE TABLE sealed.task_bodies (
  task_id uuid NOT NULL,
  task_set_id uuid NOT NULL REFERENCES task_sets (id),
  body text NOT NULL,
  commitment_salt text NOT NULL,
  fold_hash text NOT NULL,
  created_at timestamptz NOT NULL,
  PRIMARY KEY (task_id)
);
