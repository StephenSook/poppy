import { check, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

export const idempotency_keys = pgTable('idempotency_keys', {
  id: uuid('id').primaryKey(),
  actor_id: text('actor_id').notNull(),
  key: text('key').notNull(),
  route_id: text('route_id').notNull(),
  request_hash: text('request_hash').notNull(),
  state: text('state').notNull(),
  response: jsonb('response'),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
}, (t) => [
  check('idempotency_keys_state_check', sql`${t.state} IN ('in-flight', 'done')`),
  check(
    'idempotency_keys_key_check',
    sql`length(${t.key}) >= 1 AND length(${t.key}) <= 128 AND ${t.key} ~ '^[\x20-\x7E]+$'`,
  ),
]);

export type IdempotencyKeyRow = typeof idempotency_keys.$inferSelect;
export type IdempotencyKeyInsert = typeof idempotency_keys.$inferInsert;
