import { pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

export const participants = pgTable('participants', {
  id: uuid('id').primaryKey(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  consent_recorded_at: timestamp('consent_recorded_at', { withTimezone: true }),
});

export type ParticipantRow = typeof participants.$inferSelect;
export type ParticipantInsert = typeof participants.$inferInsert;

export const invitations = pgTable('invitations', {
  id: uuid('id').primaryKey(),
  code_hash: text('code_hash').notNull(),
  participant_id: uuid('participant_id').notNull(),
  redeemed_at: timestamp('redeemed_at', { withTimezone: true }),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

export type InvitationRow = typeof invitations.$inferSelect;
export type InvitationInsert = typeof invitations.$inferInsert;

export const account_links = pgTable('account_links', {
  id: uuid('id').primaryKey(),
  cognito_sub: text('cognito_sub').notNull(),
  participant_id: uuid('participant_id'),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

export type AccountLinkRow = typeof account_links.$inferSelect;
export type AccountLinkInsert = typeof account_links.$inferInsert;

export const voter_sessions = pgTable('voter_sessions', {
  id: uuid('id').primaryKey(),
  token_hash: text('token_hash').notNull(),
  participant_id: uuid('participant_id').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  expires_at: timestamp('expires_at', { withTimezone: true }).notNull(),
});

export type VoterSessionRow = typeof voter_sessions.$inferSelect;
export type VoterSessionInsert = typeof voter_sessions.$inferInsert;
