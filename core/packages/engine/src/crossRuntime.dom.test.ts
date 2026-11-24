// @vitest-environment happy-dom
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { runFixtures } from './crossRuntime.fixtures.js';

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
});
