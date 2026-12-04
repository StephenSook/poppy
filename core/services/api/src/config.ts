import { createPool } from './db.ts';
import { DEFAULT_SEAT_TTL_MS, DEFAULT_SESSION_TTL_MS, defaultIds, type Deps } from './deps.ts';
import { DirectoryOutputStore, NoOutputStore } from './outputs.ts';

/**
 * Builds the real dependencies from the environment.
 * - DATABASE_URL: the database (never logged).
 * - OUTPUT_DIR: an absolute directory outside the repo holding stored run outputs. Unset means
 *   no outputs can be shown, so next-pair refuses instead of inventing one.
 */
export function depsFromEnv(env: NodeJS.ProcessEnv = process.env): Deps {
  const url = env['DATABASE_URL'];
  if (url === undefined || url.length === 0) {
    throw new Error('DATABASE_URL is not set.');
  }
  const outputDir = env['OUTPUT_DIR'];
  return {
    pool: createPool(url),
    clock: () => Date.now(),
    ...defaultIds(),
    outputs: outputDir === undefined || outputDir.length === 0 ? new NoOutputStore() : new DirectoryOutputStore(outputDir),
    sessionTtlMs: DEFAULT_SESSION_TTL_MS,
    seatTtlMs: DEFAULT_SEAT_TTL_MS,
  };
}
