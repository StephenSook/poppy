import { check, integer, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { sealedSchema } from './schema.js';

export const pairs = sealedSchema.table('pairs', {
  id: text('id').primaryKey(),
  round_id: uuid('round_id').notNull(),
  seat_id: uuid('seat_id'),
  entry_index: integer('entry_index'),
  ballot_token: text('ballot_token').notNull(),
  left_arm: text('left_arm').notNull(),
  right_arm: text('right_arm').notNull(),
  workflow_id: text('workflow_id').notNull(),
  task_id: text('task_id').notNull(),
  left_output_id: text('left_output_id').notNull(),
  right_output_id: text('right_output_id').notNull(),
  left_run_id: uuid('left_run_id').notNull(),
  right_run_id: uuid('right_run_id').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
}, (t) => [
  check('pairs_arms_differ_check', sql`${t.left_arm} <> ${t.right_arm}`),
  check(
    'pairs_entry_index_null_iff_seat_null',
    sql`(${t.seat_id} IS NULL) = (${t.entry_index} IS NULL)`,
  ),
]);

export type PairRow = typeof pairs.$inferSelect;
export type PairInsert = typeof pairs.$inferInsert;
