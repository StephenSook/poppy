import { jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

export const arena_envelopes = pgTable('arena_envelopes', {
  id: uuid('id').primaryKey(),
  arena_kind: text('arena_kind').notNull(),
  envelope: jsonb('envelope').notNull(),
  envelope_hash: text('envelope_hash').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

export type ArenaEnvelopeRow = typeof arena_envelopes.$inferSelect;
export type ArenaEnvelopeInsert = typeof arena_envelopes.$inferInsert;
