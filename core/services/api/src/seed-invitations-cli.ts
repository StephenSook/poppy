/**
 * Creates spare single-use voter invitation codes.
 *
 * Usage: DATABASE_URL=... pnpm --filter @poppy/api seed-invitations <count>
 *
 * A voter invitation is not tied to a round; the voter's link names the round. The codes are
 * printed once to stdout; only their hashes are stored. No round, seat or ballot is made.
 */
import { depsFromEnv } from './config.ts';
import { seedVoterInvitations } from './seed.ts';

async function main(): Promise<void> {
  const raw = process.argv[2];
  if (raw === undefined || !/^\d+$/.test(raw)) {
    throw new Error('Pass how many codes to create, as a whole number.');
  }
  const deps = depsFromEnv();
  try {
    const codes = await seedVoterInvitations(deps, Number(raw));
    console.log(`Voter codes (shown once, one per line): ${String(codes.length)}`);
    for (const code of codes) {
      console.log(code);
    }
  } finally {
    await deps.pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
