/**
 * Database client factory.
 *
 * Picks a driver from the environment:
 * - If DSQL_ENDPOINT is set, creates a DSQL client via @aws/aurora-dsql-drizzle using the
 *   connection config built from DSQL_ENDPOINT, DSQL_USER, and AWS_REGION.
 * - Otherwise falls back to a plain PostgreSQL connection using DATABASE_URL (Neon in dev).
 *
 * The plain-PostgreSQL connection string is read only from the DATABASE_URL environment
 * variable and is never written to any file.
 */
import { drizzle as drizzleDsql } from '@aws/aurora-dsql-drizzle';
import type { AwsDsqlConnectionConfig } from '@aws/aurora-dsql-drizzle';
import { drizzle as drizzlePg } from 'drizzle-orm/node-postgres';
import * as schema from './schema/index.js';

export type DbClient = ReturnType<typeof createDbClient>;

export interface DsqlConfig {
  /**
   * The DSQL cluster endpoint hostname,
   * e.g. "abc123.dsql.us-east-1.on.aws".
   */
  host: string;
  /**
   * The database user to connect as, e.g. "admin".
   */
  user: string;
  /**
   * AWS region, e.g. "us-east-1".
   */
  region?: string;
}

/**
 * Creates a Drizzle database client.
 *
 * When `dsqlConfig` is supplied, connects to Amazon Aurora DSQL using the DSQL adapter with
 * short-lived IAM tokens. Otherwise reads DATABASE_URL from the environment and connects to
 * plain PostgreSQL (Neon in dev). Throws if neither source is available.
 *
 * The connection string is read only from the DATABASE_URL environment variable.
 * It is never written to any file.
 */
export function createDbClient(dsqlConfig?: DsqlConfig) {
  if (dsqlConfig !== undefined) {
    const config: AwsDsqlConnectionConfig = {
      host: dsqlConfig.host,
      user: dsqlConfig.user,
      ...(dsqlConfig.region !== undefined ? { region: dsqlConfig.region } : {}),
    };
    return drizzleDsql({ connection: config, schema });
  }

  const url = process.env['DATABASE_URL'];
  if (!url) {
    throw new Error(
      'DATABASE_URL environment variable is required when no DSQL config is provided.',
    );
  }

  return drizzlePg(url, { schema });
}
