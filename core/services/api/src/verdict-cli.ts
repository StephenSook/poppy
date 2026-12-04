/**
 * Stores the verdict of one complete round. Usage: DATABASE_URL=... pnpm --filter @poppy/api verdict <roundId>
 * Prints the outcome. A round that is not complete is left alone.
 */
import { depsFromEnv } from './config.ts';
import { storeVerdictForRound } from './verdict-job.ts';

async function main(): Promise<void> {
  const roundId = process.argv[2];
  if (roundId === undefined) {
    throw new Error('Pass the round id.');
  }
  const deps = depsFromEnv();
  try {
    console.log(JSON.stringify(await storeVerdictForRound(deps, roundId, deps.clock())));
  } finally {
    await deps.pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
