/**
 * Migration runner.
 *
 * Migration files in core/packages/db/drizzle are written in DSQL syntax, one statement per file.
 * Files are applied in name order. Each applied file name is recorded in poppy_migrations, so a
 * second run skips it.
 *
 * Targets:
 * - 'dsql': each file runs as written. DDL and DML never share a transaction on DSQL, so the
 *   statement runs on its own and the record is written after it. An ASYNC statement returns a
 *   job_id; the runner waits on it with sys.wait_for_job before the next file.
 * - 'postgres' (Neon in dev): DSQL-only syntax is rewritten first (see rewriteForPostgres), and
 *   the statement and its record share one transaction.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export type MigrationTarget = 'dsql' | 'postgres';

export interface Migration {
  readonly name: string;
  readonly sql: string;
}

export interface QueryResultLike {
  readonly rows: ReadonlyArray<Record<string, unknown>>;
}

/** The part of a pg Client the runner uses. */
export interface MigrationClient {
  query(text: string, values?: readonly unknown[]): Promise<QueryResultLike>;
}

export const MIGRATIONS_TABLE = 'poppy_migrations';

const POSTGRES_REWRITES: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bCREATE\s+UNIQUE\s+INDEX\s+ASYNC\b/gi, 'CREATE UNIQUE INDEX'],
  [/\bCREATE\s+INDEX\s+ASYNC\b/gi, 'CREATE INDEX'],
  [/\bALTER\s+TABLE\s+ASYNC\b/gi, 'ALTER TABLE'],
];

const WAIT_FOR_JOB = /^\s*(?:SELECT|CALL)\s+sys\.wait_for_job\s*\(/i;

const CREATE_ROLE = /^\s*CREATE\s+ROLE\b/i;
/** SQLSTATE duplicate_object: the role already exists. */
const DUPLICATE_OBJECT = '42710';

function sqlState(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) {
    return undefined;
  }
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : undefined;
}

/**
 * Rewrites DSQL-only syntax so a statement runs on plain PostgreSQL.
 * Only three forms change: CREATE INDEX ASYNC, CREATE UNIQUE INDEX ASYNC and ALTER TABLE ASYNC.
 * A sys.wait_for_job call becomes an empty string, which the runner skips.
 */
export function rewriteForPostgres(sql: string): string {
  if (WAIT_FOR_JOB.test(sql)) {
    return '';
  }
  let out = sql;
  for (const [pattern, replacement] of POSTGRES_REWRITES) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

/** Reads every .sql file in dir, sorted by file name. */
export function loadMigrations(dir: string): Migration[] {
  return readdirSync(dir)
    .filter((name) => name.endsWith('.sql'))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .map((name) => ({ name, sql: readFileSync(join(dir, name), 'utf8') }));
}

function jobIdFrom(result: QueryResultLike): string | undefined {
  const row = result.rows[0];
  if (row === undefined) {
    return undefined;
  }
  const value = row['job_id'];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

export interface RunOptions {
  readonly client: MigrationClient;
  readonly target: MigrationTarget;
  readonly migrations: readonly Migration[];
  readonly log?: (line: string) => void;
}

/** Applies every migration not yet recorded and returns the names it applied, in order. */
export async function runMigrations(options: RunOptions): Promise<string[]> {
  const { client, target, migrations } = options;
  const log = options.log ?? (() => undefined);

  await client.query(
    `CREATE TABLE IF NOT EXISTS ${MIGRATIONS_TABLE} (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`,
  );
  const done = await client.query(`SELECT name FROM ${MIGRATIONS_TABLE}`);
  const applied = new Set(done.rows.map((row) => String(row['name'])));

  const ran: string[] = [];
  for (const migration of migrations) {
    if (applied.has(migration.name)) {
      continue;
    }
    if (target === 'postgres') {
      const sql = rewriteForPostgres(migration.sql);
      await client.query('BEGIN');
      try {
        if (sql.trim().length > 0) {
          if (CREATE_ROLE.test(sql)) {
            // Roles belong to the whole PostgreSQL server, not one database, so a second database
            // on the same server finds them already there. The savepoint keeps the transaction usable.
            await client.query('SAVEPOINT create_role');
            try {
              await client.query(sql);
            } catch (error) {
              if (sqlState(error) !== DUPLICATE_OBJECT) {
                throw error;
              }
              await client.query('ROLLBACK TO SAVEPOINT create_role');
              log(`role already exists, recorded ${migration.name} as applied`);
            }
          } else {
            await client.query(sql);
          }
        }
        await client.query(`INSERT INTO ${MIGRATIONS_TABLE} (name) VALUES ($1)`, [migration.name]);
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw new MigrationError(migration.name, error);
      }
    } else {
      try {
        const result = await client.query(migration.sql);
        const jobId = jobIdFrom(result);
        if (jobId !== undefined) {
          await client.query('SELECT sys.wait_for_job($1)', [jobId]);
        }
        await client.query(`INSERT INTO ${MIGRATIONS_TABLE} (name) VALUES ($1)`, [migration.name]);
      } catch (error) {
        throw new MigrationError(migration.name, error);
      }
    }
    log(`applied ${migration.name}`);
    ran.push(migration.name);
  }
  return ran;
}

export class MigrationError extends Error {
  readonly migration: string;

  constructor(migration: string, cause: unknown) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    super(`migration ${migration} failed: ${reason}`, { cause });
    this.name = 'MigrationError';
    this.migration = migration;
  }
}
