CREATE TABLE model_budget_reservations (
  id uuid NOT NULL,
  cap_id uuid NOT NULL REFERENCES model_budget_cap (id),
  amount_micro_usd bigint NOT NULL,
  created_at timestamptz NOT NULL,
  PRIMARY KEY (id),
  CONSTRAINT model_budget_reservations_amount_check CHECK (amount_micro_usd > 0)
);
