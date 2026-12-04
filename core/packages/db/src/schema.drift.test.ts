/**
 * Schema drift check: every Drizzle table matches the table the migrations create.
 *
 * Runs only when DATABASE_URL points at a database the migrations were applied to
 * (pnpm --filter @poppy/db migrate). It is skipped otherwise, so CI without a database passes.
 */
import { getTableConfig, PgTable } from 'drizzle-orm/pg-core';
import { is } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as schema from './schema/index.js';

const url = process.env['DATABASE_URL'];

interface LiveColumn {
  readonly type: string;
  readonly notNull: boolean;
}

const tables = Object.values(schema).filter((value): value is PgTable => is(value, PgTable));

describe.skipIf(url === undefined || url.length === 0)('schema drift against the migrated database', () => {
  const client = new pg.Client({ connectionString: url });
  const live = new Map<string, Map<string, LiveColumn>>();

  beforeAll(async () => {
    await client.connect();
    const result = await client.query<{
      table_schema: string;
      table_name: string;
      column_name: string;
      data_type: string;
      is_nullable: string;
    }>(
      `SELECT table_schema, table_name, column_name, data_type, is_nullable
       FROM information_schema.columns WHERE table_schema IN ('public', 'sealed')`,
    );
    for (const row of result.rows) {
      const key = `${row.table_schema}.${row.table_name}`;
      const columns = live.get(key) ?? new Map<string, LiveColumn>();
      columns.set(row.column_name, { type: row.data_type, notNull: row.is_nullable === 'NO' });
      live.set(key, columns);
    }
  });

  afterAll(async () => {
    await client.end();
  });

  it('finds every Drizzle table in the database', () => {
    expect(tables.length).toBeGreaterThan(0);
    const missing = tables
      .map((table) => getTableConfig(table))
      .map((config) => `${config.schema ?? 'public'}.${config.name}`)
      .filter((key) => !live.has(key));
    expect(missing).toEqual([]);
  });

  it('matches every column name, type and nullability, in both directions', () => {
    const problems: string[] = [];
    for (const table of tables) {
      const config = getTableConfig(table);
      const key = `${config.schema ?? 'public'}.${config.name}`;
      const columns = live.get(key);
      if (columns === undefined) {
        continue;
      }
      const declared = new Set<string>();
      for (const column of config.columns) {
        declared.add(column.name);
        const actual = columns.get(column.name);
        if (actual === undefined) {
          problems.push(`${key}.${column.name}: in Drizzle, not in the database`);
          continue;
        }
        const sqlType = column.getSQLType().replace(/\(.*\)$/, '');
        if (sqlType !== actual.type) {
          problems.push(`${key}.${column.name}: Drizzle ${sqlType}, database ${actual.type}`);
        }
        if (column.notNull !== actual.notNull) {
          problems.push(`${key}.${column.name}: Drizzle notNull ${column.notNull}, database ${actual.notNull}`);
        }
      }
      for (const name of columns.keys()) {
        if (!declared.has(name)) {
          problems.push(`${key}.${name}: in the database, not in Drizzle`);
        }
      }
    }
    expect(problems).toEqual([]);
  });
});
