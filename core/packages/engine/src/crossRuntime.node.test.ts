import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ratingOutputs, runFixtures } from './crossRuntime.fixtures.js';

/**
 * Scope of the cross-runtime check: the dom test (crossRuntime.dom.test.ts) runs happy-dom on
 * Node's V8, so it is not evidence for other JavaScript engines. The cross-engine guarantee is the
 * integer-only arithmetic enforced by the purity/exact-math rule. Chromium, WebKit and Firefox
 * checks belong to the front-end end-to-end tests.
 *
 * The rating fixtures in crossRuntime.fixtures.ts are SYNTHETIC. They are made-up results, not votes.
 */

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

  it('each synthetic rating fixture recomputes to the golden bytes', () => {
    expect(existsSync(GOLDEN), MISSING).toBe(true);
    const golden = JSON.parse(readFileSync(GOLDEN, 'utf8')) as { rating: { name: string; bytes: string }[] };
    const actual = ratingOutputs();
    expect(actual.length).toBeGreaterThan(0);
    expect(golden.rating.length).toBe(actual.length);
    actual.forEach((fixture, i) => {
      const expected = golden.rating[i] as { name: string; bytes: string };
      expect(fixture.name).toBe(expected.name);
      expect(Buffer.from(fixture.bytes, 'utf8').equals(Buffer.from(expected.bytes, 'utf8'))).toBe(true);
    });
  });
});
