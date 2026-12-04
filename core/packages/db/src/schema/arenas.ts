import { boolean, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

export const arenas = pgTable('arenas', {
  id: uuid('id').primaryKey(),
  arena_kind: text('arena_kind').notNull(),
  name: text('name').notNull(),
  summary: text('summary').notNull(),
  seeded: boolean('seeded').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

export type ArenaRow = typeof arenas.$inferSelect;
export type ArenaInsert = typeof arenas.$inferInsert;
