import { integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

export const workflows = pgTable('workflows', {
  id: uuid('id').primaryKey(),
  creator_account_id: uuid('creator_account_id').notNull(),
  name: text('name').notNull(),
  arena_kind: text('arena_kind').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  retired_at: timestamp('retired_at', { withTimezone: true }),
});

export type WorkflowRow = typeof workflows.$inferSelect;
export type WorkflowInsert = typeof workflows.$inferInsert;

export const workflow_versions = pgTable('workflow_versions', {
  id: uuid('id').primaryKey(),
  workflow_id: uuid('workflow_id').notNull(),
  version_number: integer('version_number').notNull(),
  harness_ref: text('harness_ref').notNull(),
  registered_at: timestamp('registered_at', { withTimezone: true }).notNull(),
});

export type WorkflowVersionRow = typeof workflow_versions.$inferSelect;
export type WorkflowVersionInsert = typeof workflow_versions.$inferInsert;
