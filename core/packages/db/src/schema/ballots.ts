import { bigint, check, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

export const ballots = pgTable('ballots', {
  ballot_token: text('ballot_token').primaryKey(),
  export_id: uuid('export_id').notNull(),
  round_id: uuid('round_id').notNull(),
  pair_id: text('pair_id').notNull(),
  choice: text('choice').notNull(),
  evidence_class: text('evidence_class').notNull(),
  seat_id: uuid('seat_id'),
  entry_index: integer('entry_index'),
  guest_session_id: uuid('guest_session_id'),
  judge_session_id: uuid('judge_session_id'),
  task_id: text('task_id').notNull(),
  workflow_id: text('workflow_id').notNull(),
  seq: bigint('seq', { mode: 'bigint' }).notNull(),
  recorded_at: timestamp('recorded_at', { withTimezone: true }).notNull(),
}, (t) => [
  check('ballots_choice_check', sql`${t.choice} IN ('left', 'right', 'tie')`),
  check('ballots_evidence_class_check', sql`${t.evidence_class} IN ('counted', 'judge', 'guest')`),
  check(
    'ballots_evidence_consistency_check',
    sql`(
      (${t.evidence_class} = 'counted' AND ${t.seat_id} IS NOT NULL AND ${t.entry_index} IS NOT NULL
        AND ${t.guest_session_id} IS NULL AND ${t.judge_session_id} IS NULL)
      OR (${t.evidence_class} = 'guest' AND ${t.seat_id} IS NULL AND ${t.entry_index} IS NULL
        AND ${t.guest_session_id} IS NOT NULL AND ${t.judge_session_id} IS NULL)
      OR (${t.evidence_class} = 'judge' AND ${t.seat_id} IS NULL AND ${t.entry_index} IS NULL
        AND ${t.judge_session_id} IS NOT NULL AND ${t.guest_session_id} IS NULL)
    )`,
  ),
]);

export type BallotRow = typeof ballots.$inferSelect;
export type BallotInsert = typeof ballots.$inferInsert;

export const ballot_reveals = pgTable('ballot_reveals', {
  id: uuid('id').primaryKey(),
  ballot_token: text('ballot_token').notNull(),
  round_id: uuid('round_id').notNull(),
  left_arm: text('left_arm').notNull(),
  right_arm: text('right_arm').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

export type BallotRevealRow = typeof ballot_reveals.$inferSelect;
export type BallotRevealInsert = typeof ballot_reveals.$inferInsert;
