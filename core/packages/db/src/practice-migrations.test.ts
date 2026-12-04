import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const dir = fileURLToPath(new URL('../drizzle/', import.meta.url));

const FILES = {
  table: '0157_create_table_judge_invitations.sql',
  alter: '0158_alter_judge_sessions_add_token_hash.sql',
  invitationsIdx: '0159_idx_judge_invitations_code_hash_uidx.sql',
  sessionsIdx: '0160_idx_judge_sessions_token_hash_uidx.sql',
  grant: '0161_grant_judge_invitations_round_op.sql',
} as const;

const sql = Object.fromEntries(
  Object.entries(FILES).map(([key, name]) => [key, readFileSync(dir + name, 'utf8')]),
) as Record<keyof typeof FILES, string>;

/** Counts statements by stripping line comments and splitting on semicolons. */
function statementCount(text: string): number {
  return text
    .replace(/--.*$/gm, '')
    .split(';')
    .filter((part) => part.trim().length > 0).length;
}

describe('practice migrations 0157-0161', () => {
  it.each(Object.entries(FILES))('%s file holds exactly one statement', (key) => {
    expect(statementCount(sql[key as keyof typeof FILES])).toBe(1);
  });

  it('creates judge_invitations with expires_at NOT NULL', () => {
    expect(sql.table).toMatch(/^\s*CREATE TABLE judge_invitations\s*\(/);
    expect(sql.table).toMatch(/expires_at\s+timestamptz\s+NOT NULL/);
  });

  it('builds both indexes with CREATE UNIQUE INDEX ASYNC', () => {
    expect(sql.invitationsIdx).toMatch(
      /^\s*CREATE UNIQUE INDEX ASYNC \w+ ON judge_invitations \(code_hash\);/,
    );
    expect(sql.sessionsIdx).toMatch(
      /^\s*CREATE UNIQUE INDEX ASYNC \w+ ON judge_sessions \(token_hash\);/,
    );
  });

  it('the grant file is one GRANT statement', () => {
    expect(sql.grant.trim()).toMatch(/^GRANT [A-Z, ]+ ON judge_invitations TO poppy_round_operation;$/);
  });

  it('the only alter is ADD COLUMN token_hash', () => {
    expect(sql.alter.trim()).toBe('ALTER TABLE judge_sessions ADD COLUMN token_hash text;');
    for (const [key, text] of Object.entries(sql)) {
      if (key !== 'alter') expect(text).not.toMatch(/\bALTER\b/i);
    }
  });

  it('no file drops anything or changes a column type', () => {
    for (const text of Object.values(sql)) {
      expect(text).not.toMatch(/\bDROP\b/i);
      expect(text).not.toMatch(/\bALTER\s+COLUMN\b/i);
      expect(text).not.toMatch(/\bSET\s+DATA\s+TYPE\b/i);
      expect(text).not.toMatch(/\bTYPE\b\s+\w+\s+USING\b/i);
    }
  });

  it('no file defines a trigger or names an AWS ARN', () => {
    for (const text of Object.values(sql)) {
      expect(text).not.toMatch(/CREATE\s+(OR\s+REPLACE\s+)?TRIGGER/i);
      expect(text).not.toContain('arn:aws');
    }
  });
});
