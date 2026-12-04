import { DsqlSigner } from '@aws-sdk/dsql-signer';
import pg from 'pg';
import { withSerializationRetry } from '@poppy/db';

/** Idle clients close after this long, so most close before a long idle gap. */
const IDLE_TIMEOUT_MS = 10_000;

export type Queryable = Pick<pg.PoolClient, 'query'>;

/**
 * A unique-index conflict on a write that a fresh read can resolve (a racing seq, pair or
 * idempotency row). It is retried like a serialization failure: the next attempt reloads the
 * state and either finds the winner's row or computes a new value.
 */
class UniqueRace extends Error {
  readonly code = '40001';

  constructor(cause: unknown) {
    super('unique-index race', { cause });
    this.name = 'UniqueRace';
  }
}

function sqlState(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) {
    return undefined;
  }
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : undefined;
}

/**
 * Runs fn in one REPEATABLE READ write transaction (the only isolation level DSQL has) and retries
 * the whole transaction on SQLSTATE 40001 or a unique-index race, per the retry policy.
 */
export async function inTransaction<T>(pool: pg.Pool, fn: (tx: Queryable) => Promise<T>): Promise<T> {
  return withSerializationRetry(async () => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
      try {
        const result = await fn(client);
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined);
        if (sqlState(error) === '23505') {
          throw new UniqueRace(error);
        }
        throw error;
      }
    } finally {
      client.release();
    }
  });
}

export function epochMs(value: unknown): number {
  if (value instanceof Date) {
    return value.getTime();
  }
  if (typeof value === 'string' || typeof value === 'number') {
    return new Date(value).getTime();
  }
  throw new TypeError('not a timestamp');
}

export function epochMsOrNull(value: unknown): number | null {
  return value === null || value === undefined ? null : epochMs(value);
}

export function iso(ms: number): string {
  return new Date(ms).toISOString();
}

/** How the API reaches Aurora DSQL. The user "admin" gets an admin token, any other user a plain one. */
export interface DsqlTarget {
  readonly endpoint: string;
  readonly user: string;
  readonly region: string;
}

/** Returns a fresh short-lived IAM token each time it is called. */
export type TokenSource = () => Promise<string>;

export function dsqlTokenSource(target: DsqlTarget): TokenSource {
  const signer = new DsqlSigner({ hostname: target.endpoint, region: target.region });
  return target.user === 'admin'
    ? () => signer.getDbConnectAdminAuthToken()
    : () => signer.getDbConnectAuthToken();
}

/**
 * The pool settings for DSQL. The password is a function, so pg asks for a token for every new
 * connection and a connection never carries an expired one.
 */
export function dsqlPoolConfig(target: DsqlTarget, token: TokenSource = dsqlTokenSource(target)): pg.PoolConfig {
  return {
    host: target.endpoint,
    port: 5432,
    database: 'postgres',
    user: target.user,
    password: token,
    ssl: true,
    max: 5,
    idleTimeoutMillis: IDLE_TIMEOUT_MS,
  };
}

/**
 * The database can close idle connections (a suspended compute, a one-hour limit). pg-pool drops
 * the broken client itself, but an 'error' event with no listener crashes the process. This
 * listener only stops the crash. It logs the event name and SQLSTATE, never the message, which
 * can hold a host or other connection details.
 */
function attachPoolErrorListener(pool: pg.Pool): pg.Pool {
  pool.on('error', (error: unknown) => {
    const code = sqlState(error) ?? 'unknown';
    console.warn(`pg pool error event on idle client, code ${code}`);
  });
  return pool;
}

export function createPool(url: string): pg.Pool {
  return attachPoolErrorListener(
    new pg.Pool({ connectionString: url, max: 5, idleTimeoutMillis: IDLE_TIMEOUT_MS }),
  );
}

export function createDsqlPool(target: DsqlTarget, token?: TokenSource): pg.Pool {
  return attachPoolErrorListener(new pg.Pool(dsqlPoolConfig(target, token)));
}
