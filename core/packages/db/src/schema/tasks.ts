import { check, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

export const task_sets = pgTable('task_sets', {
  id: uuid('id').primaryKey(),
  arena_kind: text('arena_kind').notNull(),
  class: text('class').notNull(),
  retired_at: timestamp('retired_at', { withTimezone: true }),
  retirement_salt: text('retirement_salt'),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
}, (t) => [
  check('task_sets_class_check', sql`${t.class} IN ('qualification', 'practice')`),
]);

export type TaskSetRow = typeof task_sets.$inferSelect;
export type TaskSetInsert = typeof task_sets.$inferInsert;

export const tasks = pgTable('tasks', {
  id: uuid('id').primaryKey(),
  task_set_id: uuid('task_set_id').notNull(),
  commitment: text('commitment').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

export type TaskRow = typeof tasks.$inferSelect;
export type TaskInsert = typeof tasks.$inferInsert;
