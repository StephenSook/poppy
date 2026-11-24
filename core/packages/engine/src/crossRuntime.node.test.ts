import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { runFixtures } from './crossRuntime.fixtures.js';

/**
 * Runs the fixtures in Node and compares the output byte for byte with the golden file.
 * crossRuntime.dom.test.ts runs the same fixtures in a browser-like environment against the same
 * golden file, so the two runtimes are compared through it.
 *
 * This test never writes the golden file. A missing file fails it. To regenerate the file after
 * an intended engine change, run `pnpm --filter @poppy/engine golden:update` and review the diff.
 */

const GOLDEN = new URL('./crossRuntime.golden.json', import.meta.url);
const MISSING =
  'crossRuntime.golden.json is missing. Restore it from git, or regenerate it with ' +
  '`pnpm --filter @poppy/engine golden:update` and review the diff.';

describe('cross-runtime fixtures in Node', () => {
  it('runs in a Node environment with no browser globals', () => {
    expect(typeof (globalThis as { window?: unknown }).window).toBe('undefined');
    expect(typeof (globalThis as { document?: unknown }).document).toBe('undefined');
  });

  it('the fixtures are repeatable within one runtime', () => {
    expect(runFixtures()).toBe(runFixtures());
  });

  it('the fixture output equals the golden file byte for byte', () => {
    const actual = runFixtures();
    expect(existsSync(GOLDEN), MISSING).toBe(true);
    const golden = readFileSync(GOLDEN);
    expect(Buffer.from(actual, 'utf8').equals(golden)).toBe(true);
  });
});
