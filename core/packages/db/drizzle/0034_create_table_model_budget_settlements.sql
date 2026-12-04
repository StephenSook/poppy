CREATE TABLE model_budget_settlements (
  id uuid NOT NULL,
  reservation_id uuid NOT NULL REFERENCES model_budget_reservations (id),
  state text NOT NULL,
  created_at timestamptz NOT NULL,
  PRIMARY KEY (id),
  CONSTRAINT model_budget_settlements_state_check CHECK (state IN ('settled', 'released'))
);
