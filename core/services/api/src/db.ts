import pg from 'pg';
import { withSerializationRetry } from '@poppy/db';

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

export function createPool(url: string): pg.Pool {
  return new pg.Pool({ connectionString: url, max: 5 });
}
