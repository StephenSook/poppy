/**
 * Applies the migrations in ../drizzle to the database named by DATABASE_URL.
 *
 * Usage: DATABASE_URL=... node src/migrate-cli.ts
 * MIGRATION_TARGET picks the dialect: 'postgres' (default, Neon in dev) or 'dsql'.
 * The connection string is read only from the environment and is never printed.
 */
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { loadMigrations, runMigrations, type MigrationTarget } from './migrate.ts';

async function main(): Promise<void> {
  const url = process.env['DATABASE_URL'];
  if (url === undefined || url.length === 0) {
    throw new Error('DATABASE_URL is not set.');
  }
  const target: MigrationTarget = process.env['MIGRATION_TARGET'] === 'dsql' ? 'dsql' : 'postgres';
  const dir = fileURLToPath(new URL('../drizzle', import.meta.url));
  const migrations = loadMigrations(dir);

  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const ran = await runMigrations({
      client,
      target,
      migrations,
      log: (line) => console.log(line),
    });
    console.log(`target ${target}: ${ran.length} applied, ${migrations.length - ran.length} already applied`);
  } finally {
    await client.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
