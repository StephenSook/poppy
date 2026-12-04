/**
 * Seeds one round from a JSON input file that lives outside the repository.
 *
 * Usage: DATABASE_URL=... pnpm --filter @poppy/api seed /absolute/path/outside/repo/round.json
 *
 * The file holds a RoundSeedInput (see src/seed.ts) with roundDeadline and judgeCodeExpiresAt as ISO
 * times. It names task commitments, and may hold practiceTaskBodies, which are read at run time and
 * written only to the database. The invitation and judge codes are printed once to stdout and only
 * their hashes are stored. No ballot is created.
 */
import { readFileSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { depsFromEnv } from './config.ts';
import { seedRound, type RoundSeedInput } from './seed.ts';

const REPO_ROOT = resolve(fileURLToPath(new URL('../../../..', import.meta.url)));

function insideRepo(path: string): boolean {
  const rel = relative(REPO_ROOT, path);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

async function main(): Promise<void> {
  const file = process.argv[2];
  if (file === undefined || !isAbsolute(file)) {
    throw new Error('Pass the absolute path of the round input file.');
  }
  if (insideRepo(resolve(file))) {
    throw new Error('The round input file must live outside the repository.');
  }
  const raw = JSON.parse(readFileSync(file, 'utf8')) as Omit<RoundSeedInput, 'roundDeadline' | 'judgeCodeExpiresAt'> & {
    roundDeadline: string;
    judgeCodeExpiresAt?: string;
  };
  const deadline = Date.parse(raw.roundDeadline);
  const { judgeCodeExpiresAt: judgeExpiry, ...rest } = raw;
  const judgeExpiresAt = judgeExpiry === undefined ? undefined : Date.parse(judgeExpiry);
  const deps = depsFromEnv();
  try {
    const result = await seedRound(deps, {
      ...rest,
      roundDeadline: deadline,
      ...(judgeExpiresAt === undefined ? {} : { judgeCodeExpiresAt: judgeExpiresAt }),
    });
    console.log(JSON.stringify({ arenaId: result.arenaId, roundId: result.roundId }, null, 2));
    console.log('Invitation codes (shown once, one per line):');
    for (const code of result.invitationCodes) {
      console.log(code);
    }
    if (result.judgeInvitationCodes.length > 0) {
      console.log('Judge invitation codes (shown once, one per line):');
      for (const code of result.judgeInvitationCodes) {
        console.log(code);
      }
    }
  } finally {
    await deps.pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
