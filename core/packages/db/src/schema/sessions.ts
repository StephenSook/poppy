import { pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

export const guest_sessions = pgTable('guest_sessions', {
  id: uuid('id').primaryKey(),
  round_id: uuid('round_id').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  expires_at: timestamp('expires_at', { withTimezone: true }).notNull(),
});

export type GuestSessionRow = typeof guest_sessions.$inferSelect;
export type GuestSessionInsert = typeof guest_sessions.$inferInsert;

export const judge_sessions = pgTable('judge_sessions', {
  id: uuid('id').primaryKey(),
  round_id: uuid('round_id').notNull(),
  account_link_id: uuid('account_link_id').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  expires_at: timestamp('expires_at', { withTimezone: true }).notNull(),
  token_hash: text('token_hash'),
});

export type JudgeSessionRow = typeof judge_sessions.$inferSelect;
export type JudgeSessionInsert = typeof judge_sessions.$inferInsert;

export const judge_invitations = pgTable('judge_invitations', {
  id: uuid('id').primaryKey(),
  code_hash: text('code_hash').notNull(),
  round_id: uuid('round_id').notNull(),
  account_link_id: uuid('account_link_id').notNull(),
  redeemed_at: timestamp('redeemed_at', { withTimezone: true }),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  expires_at: timestamp('expires_at', { withTimezone: true }).notNull(),
});

export type JudgeInvitationRow = typeof judge_invitations.$inferSelect;
export type JudgeInvitationInsert = typeof judge_invitations.$inferInsert;
