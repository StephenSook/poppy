import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  MIN_NUM_RUNS,
  findSkips,
  resolveAssertRuns,
  stripComments,
  tagHomes,
  tagNumbers,
} from '../tools/property-guard/scan.ts';

/**
 * Guards the 15 arena-core properties. A property that is dropped, renamed away from its tag or
 * run fewer than 100 times fails this suite. The text checks come from tools/property-guard/scan.ts,
 * shared with the other guards.
 */

const DIR = new URL('./', import.meta.url);
const FEATURE = 'arena-core';
const PROPERTY_COUNT = 15;

const files = readdirSync(DIR)
  .filter((f) => f.endsWith('.test.ts') && f !== 'propertyGuard.test.ts')
  .sort();

function source(file: string): string {
  return readFileSync(new URL(file, DIR), 'utf8');
}

const propertyFiles = files.filter((f) => tagNumbers(source(f), FEATURE).length > 0);

/**
 * Problems with the numRuns of one file's text, empty when it is clean. Every fc.assert needs
 * exactly one numRuns that is a number or a named constant of at least MIN_NUM_RUNS, and no numRuns
 * may sit outside an fc.assert.
 */
function runsProblems(raw: string): string[] {
  const text = stripComments(raw);
  const results = resolveAssertRuns(text);
  const problems: string[] = [];
  if (results.length === 0) problems.push('has no fc.assert call');
  const uses = [...text.matchAll(/\bnumRuns\b/g)].length;
  if (uses !== results.length) problems.push(`${uses} numRuns for ${results.length} fc.assert calls`);
  for (const r of results) {
    if (!r.ok) problems.push(r.reason);
    else if (r.value < MIN_NUM_RUNS) problems.push(`numRuns ${r.raw} is ${r.value}, below ${MIN_NUM_RUNS}`);
  }
  return problems;
}

/** Skip, todo, only and similar uses in one file's text, empty when it is clean. */
function skipProblems(raw: string): string[] {
  return findSkips(stripComments(raw));
}

describe('arena-core property guard', () => {
  it(`each Property 1 to ${PROPERTY_COUNT} is tagged in exactly one test file`, () => {
    const homes = tagHomes(
      propertyFiles.map((f) => ({ name: f, text: source(f) })),
      FEATURE,
    );
    const missing: number[] = [];
    const repeated: string[] = [];
    for (let n = 1; n <= PROPERTY_COUNT; n++) {
      const where = homes.get(n) ?? [];
      if (where.length === 0) missing.push(n);
      if (where.length > 1) repeated.push(`Property ${n}: ${where.join(', ')}`);
    }
    expect(missing, 'properties with no tagged test').toEqual([]);
    expect(repeated, 'properties tagged in more than one file').toEqual([]);
    expect([...homes.keys()].sort((a, b) => a - b)).toEqual(Array.from({ length: PROPERTY_COUNT }, (_, i) => i + 1));
  });

  it('every property test file runs every fc.assert at least 100 times', () => {
    expect(propertyFiles.length).toBeGreaterThan(0);
    for (const f of propertyFiles) {
      expect(runsProblems(source(f)), `${f}: numRuns`).toEqual([]);
    }
  });

  it('no property test file skips, defers or narrows a test', () => {
    expect(propertyFiles.length).toBeGreaterThan(0);
    for (const f of propertyFiles) {
      expect(skipProblems(source(f)), `${f}: skip, todo or only`).toEqual([]);
    }
  });
});

// Synthetic text run through the same checks the guard applies to the real files.
describe('arena-core property guard fixtures', () => {
  const header = 'const RUNS = 200;\n';

  it('accepts a clean file', () => {
    expect(runsProblems(`${header}fc.assert(p, { numRuns: RUNS });`)).toEqual([]);
    expect(skipProblems('it("a", f); describe("b", () => {});')).toEqual([]);
  });

  it.each([
    ['a numRuns expression', `${header}fc.assert(p, { numRuns: RUNS - 99 });`],
    ['a value with - 99 on the next line', `${header}fc.assert(p, {\n  numRuns: RUNS\n  - 99,\n});`],
    ['a value below 100', 'fc.assert(p, { numRuns: 99 });'],
    ['a numRuns outside fc.assert', `${header}fc.assert(p, { numRuns: RUNS });\nfc.sample(a, { numRuns: 1 });`],
    ['an assert with no numRuns', 'fc.assert(p);'],
  ])('rejects %s', (_label, code) => {
    expect(runsProblems(code).length).toBeGreaterThan(0);
  });

  it.each([
    ['it.skip', 'it.skip("a", f);'],
    ["it['skip']", "it['skip']('a', f);"],
    ['describe["only"]', 'describe["only"]("a", f);'],
  ])('rejects %s', (_label, code) => {
    expect(skipProblems(code).length).toBeGreaterThan(0);
  });

  it('does not count a commented-out skip', () => {
    expect(skipProblems('// it.skip("a", f);\nit("a", f);')).toEqual([]);
  });
});
