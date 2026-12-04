import { text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { sealedSchema } from './schema.js';

export const task_bodies = sealedSchema.table('task_bodies', {
  task_id: uuid('task_id').primaryKey(),
  task_set_id: uuid('task_set_id').notNull(),
  body: text('body').notNull(),
  commitment_salt: text('commitment_salt').notNull(),
  fold_hash: text('fold_hash').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

export type TaskBodyRow = typeof task_bodies.$inferSelect;
export type TaskBodyInsert = typeof task_bodies.$inferInsert;
