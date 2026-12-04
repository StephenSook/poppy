import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  MIGRATIONS_TABLE,
  loadMigrations,
  rewriteForPostgres,
  runMigrations,
  type MigrationClient,
  type QueryResultLike,
} from './migrate.ts';

const migrations = loadMigrations(fileURLToPath(new URL('../drizzle', import.meta.url)));

/** Undoes the three allowed rewrites, so any other change to a file shows up. */
function restoreAsync(original: string, rewritten: string): string {
  let out = rewritten;
  if (/\bCREATE\s+UNIQUE\s+INDEX\s+ASYNC\b/i.test(original)) {
    out = out.replace(/\bCREATE UNIQUE INDEX\b/, 'CREATE UNIQUE INDEX ASYNC');
  } else if (/\bCREATE\s+INDEX\s+ASYNC\b/i.test(original)) {
    out = out.replace(/\bCREATE INDEX\b/, 'CREATE INDEX ASYNC');
  } else if (/\bALTER\s+TABLE\s+ASYNC\b/i.test(original)) {
    out = out.replace(/\bALTER TABLE\b/, 'ALTER TABLE ASYNC');
  }
  return out;
}

describe('rewriteForPostgres', () => {
  it('loads the migration files in name order', () => {
    expect(migrations.length).toBeGreaterThan(0);
    const names = migrations.map((m) => m.name);
    expect([...names].sort()).toEqual(names);
  });

  it('changes nothing in any migration file except the three ASYNC forms', () => {
    for (const migration of migrations) {
      const rewritten = rewriteForPostgres(migration.sql);
      expect(rewritten).not.toMatch(/\bASYNC\b/);
      expect(restoreAsync(migration.sql, rewritten)).toBe(migration.sql);
    }
  });

  it('rewrites each ASYNC form and drops sys.wait_for_job', () => {
    expect(rewriteForPostgres('CREATE INDEX ASYNC a ON t (x);')).toBe('CREATE INDEX a ON t (x);');
    expect(rewriteForPostgres('CREATE UNIQUE INDEX ASYNC a ON t (x);')).toBe('CREATE UNIQUE INDEX a ON t (x);');
    expect(rewriteForPostgres('ALTER TABLE ASYNC t VALIDATE CONSTRAINT c;')).toBe('ALTER TABLE t VALIDATE CONSTRAINT c;');
    expect(rewriteForPostgres("SELECT sys.wait_for_job('j1');")).toBe('');
  });

  it('leaves statements without ASYNC unchanged', () => {
    const sql = 'CREATE TABLE async_notes (id uuid NOT NULL, PRIMARY KEY (id));';
    expect(rewriteForPostgres(sql)).toBe(sql);
  });
});

/** An in-memory client that records statements and keeps the migrations table. */
function fakeClient(options: { jobIdFor?: (sql: string) => string | undefined } = {}) {
  const applied: string[] = [];
  const statements: string[] = [];
  const client: MigrationClient = {
    query(text: string, values?: readonly unknown[]): Promise<QueryResultLike> {
      statements.push(text);
      if (text.startsWith(`SELECT name FROM ${MIGRATIONS_TABLE}`)) {
        return Promise.resolve({ rows: applied.map((name) => ({ name })) });
      }
      if (text.startsWith(`INSERT INTO ${MIGRATIONS_TABLE}`)) {
        applied.push(String(values?.[0]));
        return Promise.resolve({ rows: [] });
      }
      const jobId = options.jobIdFor?.(text);
      return Promise.resolve({ rows: jobId === undefined ? [] : [{ job_id: jobId }] });
    },
  };
  return { client, applied, statements };
}

describe('runMigrations', () => {
  it('applies every file once, and a second run applies zero files', async () => {
    const fake = fakeClient();
    const first = await runMigrations({ client: fake.client, target: 'postgres', migrations });
    expect(first).toEqual(migrations.map((m) => m.name));
    const second = await runMigrations({ client: fake.client, target: 'postgres', migrations });
    expect(second).toEqual([]);
  });

  it('sends no ASYNC statement to plain PostgreSQL', async () => {
    const fake = fakeClient();
    await runMigrations({ client: fake.client, target: 'postgres', migrations });
    expect(fake.statements.filter((s) => /\bASYNC\b/.test(s))).toEqual([]);
  });

  it('waits on the returned job_id for every ASYNC statement on DSQL', async () => {
    const fake = fakeClient({ jobIdFor: (sql) => (/\bASYNC\b/.test(sql) ? 'job-1' : undefined) });
    await runMigrations({ client: fake.client, target: 'dsql', migrations });
    const asyncCount = migrations.filter((m) => /\bASYNC\b/.test(m.sql)).length;
    const waits = fake.statements.filter((s) => s.startsWith('SELECT sys.wait_for_job'));
    expect(asyncCount).toBeGreaterThan(0);
    expect(waits.length).toBe(asyncCount);
    expect(fake.statements.filter((s) => s === 'BEGIN')).toEqual([]);
  });

  it('records a CREATE ROLE that finds the role already there as applied, on plain PostgreSQL only', async () => {
    const fake = fakeClient();
    const roleExists = Object.assign(new Error('role already exists'), { code: '42710' });
    const shared = { ...fake.client };
    shared.query = (text, values) =>
      /^CREATE ROLE/.test(text) ? Promise.reject(roleExists) : fake.client.query(text, values);
    const ran = await runMigrations({ client: shared, target: 'postgres', migrations });
    expect(ran).toEqual(migrations.map((m) => m.name));
    expect(fake.statements.filter((s) => s === 'ROLLBACK TO SAVEPOINT create_role').length).toBe(
      migrations.filter((m) => /^CREATE ROLE/.test(m.sql)).length,
    );

    const fresh = fakeClient();
    const other = { ...fresh.client };
    other.query = (text, values) =>
      /^CREATE ROLE/.test(text) ? Promise.reject(new Error('permission denied')) : fresh.client.query(text, values);
    await expect(runMigrations({ client: other, target: 'postgres', migrations })).rejects.toThrow('permission denied');

    const dsql = fakeClient();
    const dsqlShared = { ...dsql.client };
    dsqlShared.query = (text, values) =>
      /^CREATE ROLE/.test(text) ? Promise.reject(roleExists) : dsql.client.query(text, values);
    await expect(runMigrations({ client: dsqlShared, target: 'dsql', migrations })).rejects.toThrow('role already exists');
  });

  it('stops at a failing file and does not record it', async () => {
    const fake = fakeClient();
    const failing = { ...fake.client };
    const broken = migrations[2];
    if (broken === undefined) {
      throw new Error('need at least three migrations');
    }
    failing.query = (text, values) =>
      text === broken.sql ? Promise.reject(new Error('boom')) : fake.client.query(text, values);
    await expect(runMigrations({ client: failing, target: 'postgres', migrations })).rejects.toThrow(
      `migration ${broken.name} failed: boom`,
    );
    expect(fake.applied).toEqual(migrations.slice(0, 2).map((m) => m.name));
  });
});
