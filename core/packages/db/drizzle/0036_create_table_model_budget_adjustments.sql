CREATE TABLE model_budget_adjustments (
  id uuid NOT NULL,
  ledger_id uuid NOT NULL REFERENCES model_budget_ledger (id),
  amount_micro_usd bigint NOT NULL,
  reason_code text NOT NULL,
  created_at timestamptz NOT NULL,
  PRIMARY KEY (id),
  CONSTRAINT model_budget_adjustments_amount_check CHECK (amount_micro_usd <> 0)
);
