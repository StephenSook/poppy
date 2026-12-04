import { bigint, check, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

export const model_budget_cap = pgTable('model_budget_cap', {
  id: uuid('id').primaryKey(),
  cap_micro_usd: bigint('cap_micro_usd', { mode: 'bigint' }).notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

export type ModelBudgetCapRow = typeof model_budget_cap.$inferSelect;
export type ModelBudgetCapInsert = typeof model_budget_cap.$inferInsert;

export const model_budget_reservations = pgTable('model_budget_reservations', {
  id: uuid('id').primaryKey(),
  cap_id: uuid('cap_id').notNull(),
  amount_micro_usd: bigint('amount_micro_usd', { mode: 'bigint' }).notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
}, (t) => [
  check('model_budget_reservations_amount_check', sql`${t.amount_micro_usd} > 0`),
]);

export type ModelBudgetReservationRow = typeof model_budget_reservations.$inferSelect;
export type ModelBudgetReservationInsert = typeof model_budget_reservations.$inferInsert;

export const model_budget_settlements = pgTable('model_budget_settlements', {
  id: uuid('id').primaryKey(),
  reservation_id: uuid('reservation_id').notNull(),
  state: text('state').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
}, (t) => [
  check('model_budget_settlements_state_check', sql`${t.state} IN ('settled', 'released')`),
]);

export type ModelBudgetSettlementRow = typeof model_budget_settlements.$inferSelect;
export type ModelBudgetSettlementInsert = typeof model_budget_settlements.$inferInsert;

export const model_budget_ledger = pgTable('model_budget_ledger', {
  id: uuid('id').primaryKey(),
  run_id: uuid('run_id').notNull(),
  amount_micro_usd: bigint('amount_micro_usd', { mode: 'bigint' }).notNull(),
  environment: text('environment').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
}, (t) => [
  check('model_budget_ledger_amount_check', sql`${t.amount_micro_usd} > 0`),
]);

export type ModelBudgetLedgerRow = typeof model_budget_ledger.$inferSelect;
export type ModelBudgetLedgerInsert = typeof model_budget_ledger.$inferInsert;

export const model_budget_adjustments = pgTable('model_budget_adjustments', {
  id: uuid('id').primaryKey(),
  ledger_id: uuid('ledger_id').notNull(),
  amount_micro_usd: bigint('amount_micro_usd', { mode: 'bigint' }).notNull(),
  reason_code: text('reason_code').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
}, (t) => [
  check('model_budget_adjustments_amount_check', sql`${t.amount_micro_usd} <> 0`),
]);

export type ModelBudgetAdjustmentRow = typeof model_budget_adjustments.$inferSelect;
export type ModelBudgetAdjustmentInsert = typeof model_budget_adjustments.$inferInsert;
