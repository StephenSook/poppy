import { bigint, check, integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

export const seats = pgTable('seats', {
  id: uuid('id').primaryKey(),
  round_id: uuid('round_id').notNull(),
  engine_seat_id: text('engine_seat_id').notNull(),
  seq: integer('seq').notNull(),
  participant_id: uuid('participant_id'),
  schedule: jsonb('schedule').notNull(),
  status: text('status').notNull(),
  assigned_at: timestamp('assigned_at', { withTimezone: true }),
  seat_deadline: timestamp('seat_deadline', { withTimezone: true }),
  replaces_seat_id: uuid('replaces_seat_id'),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
}, (t) => [
  check('seats_status_check', sql`${t.status} IN ('open', 'filled', 'excluded', 'released')`),
  check(
    'seats_deadline_nn_when_participant_nn',
    sql`(${t.participant_id} IS NULL) OR (${t.seat_deadline} IS NOT NULL)`,
  ),
]);

export type SeatRow = typeof seats.$inferSelect;
export type SeatInsert = typeof seats.$inferInsert;

export const exclusions = pgTable('exclusions', {
  id: uuid('id').primaryKey(),
  round_id: uuid('round_id').notNull(),
  seat_id: uuid('seat_id').notNull(),
  rule_id: text('rule_id').notNull(),
  seq: bigint('seq', { mode: 'bigint' }).notNull(),
  excluded_at: timestamp('excluded_at', { withTimezone: true }).notNull(),
});

export type ExclusionRow = typeof exclusions.$inferSelect;
export type ExclusionInsert = typeof exclusions.$inferInsert;
