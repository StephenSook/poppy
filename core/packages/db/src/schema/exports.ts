import { check, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

export const EXPORT_FILE_NAMES = [
  'rounds.json',
  'workflows.json',
  'ballots.csv',
  'evaluations.json',
  'verdicts.json',
] as const;

export type ExportFileName = (typeof EXPORT_FILE_NAMES)[number];

export const export_releases = pgTable('export_releases', {
  id: text('id').primaryKey(),
  manifest: jsonb('manifest').notNull(),
  study_salt_commitment: text('study_salt_commitment').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

export type ExportReleaseRow = typeof export_releases.$inferSelect;
export type ExportReleaseInsert = typeof export_releases.$inferInsert;

export const export_files = pgTable('export_files', {
  id: uuid('id').primaryKey(),
  release_id: text('release_id').notNull(),
  file_name: text('file_name').notNull(),
  content_hash: text('content_hash').notNull(),
  content_type: text('content_type').notNull(),
  s3_key: text('s3_key').notNull(),
}, (t) => [
  check(
    'export_files_file_name_check',
    sql`${t.file_name} IN ('rounds.json', 'workflows.json', 'ballots.csv', 'evaluations.json', 'verdicts.json')`,
  ),
]);

export type ExportFileRow = typeof export_files.$inferSelect;
export type ExportFileInsert = typeof export_files.$inferInsert;
