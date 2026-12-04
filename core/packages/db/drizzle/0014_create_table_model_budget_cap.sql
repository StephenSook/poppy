CREATE TABLE model_budget_cap (
  id uuid NOT NULL,
  cap_micro_usd bigint NOT NULL,
  created_at timestamptz NOT NULL,
  PRIMARY KEY (id)
);
