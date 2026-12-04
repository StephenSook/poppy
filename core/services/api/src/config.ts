import { createDsqlPool, createPool } from './db.ts';
import { DEFAULT_SEAT_TTL_MS, DEFAULT_SESSION_TTL_MS, defaultIds, type Deps } from './deps.ts';
import { DirectoryOutputStore, NoOutputStore, S3OutputStore, type OutputStore } from './outputs.ts';

function set(value: string | undefined): value is string {
  return value !== undefined && value.length > 0;
}

function poolFromEnv(env: NodeJS.ProcessEnv): Deps['pool'] {
  const endpoint = env['DSQL_ENDPOINT'];
  if (set(endpoint)) {
    const region = env['AWS_REGION'];
    if (!set(region)) {
      throw new Error('AWS_REGION is not set.');
    }
    const user = env['DSQL_USER'];
    return createDsqlPool({ endpoint, user: set(user) ? user : 'admin', region });
  }
  const url = env['DATABASE_URL'];
  if (!set(url)) {
    throw new Error('DATABASE_URL is not set.');
  }
  return createPool(url);
}

function outputsFromEnv(env: NodeJS.ProcessEnv): OutputStore {
  const bucket = env['OUTPUT_BUCKET'];
  if (set(bucket)) {
    return new S3OutputStore(bucket);
  }
  const dir = env['OUTPUT_DIR'];
  return set(dir) ? new DirectoryOutputStore(dir) : new NoOutputStore();
}

export const MIN_SEAT_TTL_MS = 60_000;
export const MAX_SEAT_TTL_MS = 86_400_000;

function seatTtlFromEnv(env: NodeJS.ProcessEnv): number {
  const raw = env['SEAT_TTL_MS'];
  if (!set(raw)) {
    return DEFAULT_SEAT_TTL_MS;
  }
  const value = /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
  if (!Number.isSafeInteger(value) || value < MIN_SEAT_TTL_MS || value > MAX_SEAT_TTL_MS) {
    throw new Error(
      `SEAT_TTL_MS must be a whole number of milliseconds from ${MIN_SEAT_TTL_MS} to ${MAX_SEAT_TTL_MS}.`,
    );
  }
  return value;
}

/**
 * Builds the real dependencies from the environment (no value is ever logged).
 * - DSQL_ENDPOINT (with DSQL_USER, AWS_REGION): Aurora DSQL with IAM tokens. Otherwise
 *   DATABASE_URL: a plain PostgreSQL URL.
 * - OUTPUT_BUCKET: an S3 bucket holding stored run outputs. Otherwise OUTPUT_DIR: an absolute
 *   directory outside the repo. With neither, no outputs can be shown, so next-pair refuses
 *   instead of inventing one.
 * - SEAT_TTL_MS: seat hold time in whole milliseconds, 60000 to 86400000. Unset or empty keeps the default.
 */
export function depsFromEnv(env: NodeJS.ProcessEnv = process.env): Deps {
  return {
    pool: poolFromEnv(env),
    clock: () => Date.now(),
    ...defaultIds(),
    outputs: outputsFromEnv(env),
    sessionTtlMs: DEFAULT_SESSION_TTL_MS,
    seatTtlMs: seatTtlFromEnv(env),
  };
}
