/**
 * Adds a retired practice task set and single-use judge codes to an existing round.
 *
 * Usage: DATABASE_URL=... pnpm --filter @poppy/api seed-practice /absolute/path/outside/repo/practice.json
 *
 * The file holds { arenaKind, roundId, practiceTaskBodies, judgeCodeCount, judgeCodeExpiresAt (ISO) }.
 * Practice task bodies are read at run time and written only to the database. The judge codes are
 * printed once to stdout; only their hashes are stored. No round, seat, voter code or ballot is made.
 */
import { readFileSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { depsFromEnv } from './config.ts';
import { seedPracticeForRound, type PracticeSeedInput } from './seed.ts';

const REPO_ROOT = resolve(fileURLToPath(new URL('../../../..', import.meta.url)));

function insideRepo(path: string): boolean {
  const rel = relative(REPO_ROOT, path);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

async function main(): Promise<void> {
  const file = process.argv[2];
  if (file === undefined || !isAbsolute(file)) {
    throw new Error('Pass the absolute path of the practice input file.');
  }
  if (insideRepo(resolve(file))) {
    throw new Error('The practice input file must live outside the repository.');
  }
  const raw = JSON.parse(readFileSync(file, 'utf8')) as Omit<PracticeSeedInput, 'judgeCodeExpiresAt'> & {
    judgeCodeExpiresAt: string;
  };
  const deps = depsFromEnv();
  try {
    const codes = await seedPracticeForRound(deps, { ...raw, judgeCodeExpiresAt: Date.parse(raw.judgeCodeExpiresAt) });
    console.log(JSON.stringify({ arenaKind: raw.arenaKind, roundId: raw.roundId, practiceTasks: raw.practiceTaskBodies.length }, null, 2));
    console.log('Judge codes (shown once, one per line):');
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
