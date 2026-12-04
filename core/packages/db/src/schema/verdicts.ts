import { customType, integer, pgTable, smallint, text, timestamp, uuid } from 'drizzle-orm/pg-core';

/** PostgreSQL bytea column, holds raw bytes as a Buffer in Node.js. */
const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return 'bytea';
  },
});

export const evaluations = pgTable('evaluations', {
  id: uuid('id').primaryKey(),
  round_id: uuid('round_id').notNull(),
  workflow_version_id: uuid('workflow_version_id').notNull(),
  attempt_number: smallint('attempt_number').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

export type EvaluationRow = typeof evaluations.$inferSelect;
export type EvaluationInsert = typeof evaluations.$inferInsert;

export const verdicts = pgTable('verdicts', {
  id: uuid('id').primaryKey(),
  round_id: uuid('round_id').notNull(),
  verdict_bytes: bytea('verdict_bytes').notNull(),
  verdict_hash: text('verdict_hash').notNull(),
  resample_count: integer('resample_count').notNull(),
  revealed_seed: text('revealed_seed').notNull(),
  computed_at: timestamp('computed_at', { withTimezone: true }).notNull(),
});

export type VerdictRow = typeof verdicts.$inferSelect;
export type VerdictInsert = typeof verdicts.$inferInsert;
