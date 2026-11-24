/**
 * The only runner of the rating timing harness (Requirement 10). Node.js only.
 *
 *   pnpm --filter @poppy/engine bench:node --date <YYYY-MM-DD>
 *
 * Passes performance.now and the --date argument to measure.ts, records Node.js and its V8
 * version, and writes docs/rating-engine/verify-timing.json and docs/rating-engine/verify-timing.md
 * from the same entries. The date is never read from the clock.
 * Runs as plain Node with --experimental-transform-types; the resolve hook maps a missing
 * relative .js import to its .ts source, as golden-update.ts does.
 */
import { writeFileSync } from 'node:fs';
import { register } from 'node:module';
import { cpus } from 'node:os';
import { platform, arch } from 'node:process';
import { fileURLToPath } from 'node:url';

const hooks = `
export async function resolve(specifier, context, nextResolve) {
  try {
    return await nextResolve(specifier, context);
  } catch (error) {
    if (specifier.startsWith('.') && specifier.endsWith('.js')) {
      return nextResolve(specifier.slice(0, -3) + '.ts', context);
    }
    throw error;
  }
}
`;
register('data:text/javascript,' + encodeURIComponent(hooks), import.meta.url);

function readDate(argv: readonly string[]): string {
  const index = argv.findIndex((a) => a === '--date' || a.startsWith('--date='));
  const arg = argv[index];
  const value = arg === undefined ? undefined : arg === '--date' ? argv[index + 1] : arg.slice('--date='.length);
  if (value === undefined || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error('pass --date <YYYY-MM-DD>; the date is never read from the clock');
  }
  return value;
}

const date = readDate(process.argv.slice(2));
const { measure, renderTimingDoc, renderTimingJson } = (await import('./measure.ts')) as typeof import('./measure.ts');

const entries = measure(performance.now.bind(performance), date);
const cpuList = cpus();
const info = {
  engine: `Node.js ${process.version}, V8 ${process.versions.v8}`,
  machine: `${cpuList[0]?.model ?? 'unknown CPU'} x${cpuList.length}, ${platform} ${arch}`,
};

const target = fileURLToPath(new URL('../../../../../docs/rating-engine/verify-timing.md', import.meta.url));
const jsonTarget = fileURLToPath(new URL('../../../../../docs/rating-engine/verify-timing.json', import.meta.url));
writeFileSync(jsonTarget, renderTimingJson(entries, info), 'utf8');
writeFileSync(target, renderTimingDoc(entries, info), 'utf8');
console.log(`wrote ${jsonTarget}`);
console.log(`wrote ${target}`);
