import { boolean, check, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

export const rounds = pgTable('rounds', {
  id: uuid('id').primaryKey(),
  arena_id: uuid('arena_id').notNull(),
  task_set_id: uuid('task_set_id').notNull(),
  task_set_hash: text('task_set_hash').notNull(),
  envelope_id: uuid('envelope_id').notNull(),
  envelope_hash: text('envelope_hash').notNull(),
  baseline_version_id: uuid('baseline_version_id').notNull(),
  workflow_version_ids: jsonb('workflow_version_ids').notNull(),
  task_ids: jsonb('task_ids').notNull(),
  plan: jsonb('plan').notNull(),
  exclusion_rules: jsonb('exclusion_rules'),
  round_deadline: timestamp('round_deadline', { withTimezone: true }).notNull(),
  seed_commitment: text('seed_commitment').notNull(),
  closed: boolean('closed').notNull().default(false),
  seeded: boolean('seeded').notNull(),
  ready_at: timestamp('ready_at', { withTimezone: true }),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
}, (t) => [
  check('rounds_seed_commitment_check', sql`${t.seed_commitment} ~ '^[0-9a-f]{64}$'`),
]);

export type RoundRow = typeof rounds.$inferSelect;
export type RoundInsert = typeof rounds.$inferInsert;

export const round_deadline_extensions = pgTable('round_deadline_extensions', {
  id: uuid('id').primaryKey(),
  round_id: uuid('round_id').notNull(),
  new_deadline: timestamp('new_deadline', { withTimezone: true }).notNull(),
  decided_at: timestamp('decided_at', { withTimezone: true }).notNull(),
  reason_code: text('reason_code').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

export type RoundDeadlineExtensionRow = typeof round_deadline_extensions.$inferSelect;
export type RoundDeadlineExtensionInsert = typeof round_deadline_extensions.$inferInsert;
