CREATE TABLE model_budget_ledger (
  id uuid NOT NULL,
  run_id uuid NOT NULL REFERENCES runs (id),
  amount_micro_usd bigint NOT NULL,
  environment text NOT NULL,
  created_at timestamptz NOT NULL,
  PRIMARY KEY (id),
  CONSTRAINT model_budget_ledger_amount_check CHECK (amount_micro_usd > 0)
);
