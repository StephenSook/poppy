import { text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { sealedSchema } from './schema.js';

export const verdict_seeds = sealedSchema.table('verdict_seeds', {
  round_id: uuid('round_id').primaryKey(),
  seed: text('seed').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

export type VerdictSeedRow = typeof verdict_seeds.$inferSelect;
export type VerdictSeedInsert = typeof verdict_seeds.$inferInsert;
