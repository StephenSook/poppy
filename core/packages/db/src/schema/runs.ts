import { check, integer, numeric, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

export const runs = pgTable('runs', {
  id: uuid('id').primaryKey(),
  workflow_version_id: uuid('workflow_version_id').notNull(),
  task_id: uuid('task_id').notNull(),
  envelope_hash: text('envelope_hash').notNull(),
  model: text('model').notNull(),
  effort: text('effort').notNull(),
  harness_ref: text('harness_ref').notNull(),
  input_tokens: integer('input_tokens').notNull(),
  output_tokens: integer('output_tokens').notNull(),
  cost_usd_cents: integer('cost_usd_cents').notNull(),
  wall_seconds: numeric('wall_seconds', { precision: 10, scale: 3 }).notNull(),
  output_hash: text('output_hash').notNull(),
  output_s3_key: text('output_s3_key').notNull(),
  status: text('status').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
}, (t) => [
  check('runs_status_check', sql`${t.status} IN ('ok', 'model-refused', 'upstream-error')`),
]);

export type RunRow = typeof runs.$inferSelect;
export type RunInsert = typeof runs.$inferInsert;
