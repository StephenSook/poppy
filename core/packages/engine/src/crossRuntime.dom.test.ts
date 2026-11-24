// @vitest-environment happy-dom
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ratingOutputs, runFixtures } from './crossRuntime.fixtures.js';

/**
 * Scope of this check: this test runs happy-dom on Node's V8, so it is not evidence for other
 * JavaScript engines. The cross-engine guarantee is the integer-only arithmetic enforced by the
 * purity/exact-math rule. Chromium, WebKit and Firefox checks belong to the front-end end-to-end
 * tests. The rating fixtures are SYNTHETIC: made-up results, not votes.
 */

/**
 * Runs the same fixtures as crossRuntime.node.test.ts in a browser-like environment (happy-dom)
 * and compares the output byte for byte with the same golden file. Node already matched it.
 * This test never writes the golden file. A missing file fails it.
 */

const GOLDEN = join(dirname(fileURLToPath(import.meta.url)), 'crossRuntime.golden.json');

describe('cross-runtime fixtures in a browser-like environment', () => {
  it('runs with browser globals present', () => {
    expect(typeof (globalThis as { window?: unknown }).window).toBe('object');
    expect(typeof (globalThis as { document?: unknown }).document).toBe('object');
  });

  it('the fixture output equals the golden file byte for byte', () => {
    expect(
      existsSync(GOLDEN),
      'crossRuntime.golden.json is missing. Restore it from git, or regenerate it with ' +
        '`pnpm --filter @poppy/engine golden:update` and review the diff.',
    ).toBe(true);
    const actual = new TextEncoder().encode(runFixtures());
    const golden = new Uint8Array(readFileSync(GOLDEN));
    expect(actual.length).toBe(golden.length);
    expect(actual.every((b, i) => b === golden[i])).toBe(true);
  });

  it('each synthetic rating fixture recomputes to the golden bytes', () => {
    expect(existsSync(GOLDEN)).toBe(true);
    const golden = JSON.parse(readFileSync(GOLDEN, 'utf8')) as { rating: { name: string; bytes: string }[] };
    const actual = ratingOutputs();
    expect(actual.length).toBeGreaterThan(0);
    expect(golden.rating.length).toBe(actual.length);
    actual.forEach((fixture, i) => {
      const expected = golden.rating[i] as { name: string; bytes: string };
      expect(fixture.name).toBe(expected.name);
      const a = new TextEncoder().encode(fixture.bytes);
      const b = new TextEncoder().encode(expected.bytes);
      expect(a.length).toBe(b.length);
      expect(a.every((byte, j) => byte === b[j])).toBe(true);
    });
  });
});
