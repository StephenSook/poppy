import { text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { sealedSchema } from './schema.js';

export const side_seeds = sealedSchema.table('side_seeds', {
  round_id: uuid('round_id').primaryKey(),
  seed: text('seed').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

export type SideSeedRow = typeof side_seeds.$inferSelect;
export type SideSeedInsert = typeof side_seeds.$inferInsert;
