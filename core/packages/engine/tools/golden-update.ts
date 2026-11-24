/**
 * Regenerates src/crossRuntime.golden.json from the cross-runtime fixtures, run in Node.
 *
 *   pnpm --filter @poppy/engine golden:update
 *
 * This is the only writer of the golden file. The two cross-runtime tests only read it and fail
 * when it is missing. Run this after an intended engine change, then review the diff.
 * Runs as plain Node with --experimental-transform-types, because the engine sources use
 * constructor parameter properties, which type stripping alone rejects. The engine sources import each other with .js specifiers,
 * so a small resolve hook maps a missing relative .js file to its .ts source.
 */
import { writeFileSync } from 'node:fs';
import { register } from 'node:module';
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

const { runFixtures } = (await import('../src/crossRuntime.fixtures.ts')) as {
  runFixtures: () => string;
};

const target = fileURLToPath(new URL('../src/crossRuntime.golden.json', import.meta.url));
writeFileSync(target, runFixtures(), 'utf8');
console.log(`wrote ${target}`);
