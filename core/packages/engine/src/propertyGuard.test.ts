import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Guards the 15 arena-core properties. A property that is dropped, renamed away from its tag or
 * run fewer than 100 times fails this suite.
 */

const DIR = new URL('./', import.meta.url);
const PROPERTY_COUNT = 15;
const MIN_RUNS = 100;

const files = readdirSync(DIR)
  .filter((f) => f.endsWith('.test.ts') && f !== 'propertyGuard.test.ts')
  .sort();

function source(file: string): string {
  return readFileSync(new URL(file, DIR), 'utf8');
}

/** The property numbers a file carries, taken from the "Feature: arena-core, Property N" tags. */
function tagsIn(text: string): number[] {
  const found = new Set<number>();
  for (const m of text.matchAll(/Feature: arena-core, Property (\d+)\b/g)) found.add(Number(m[1]));
  return [...found].sort((a, b) => a - b);
}

/** Source with comments removed, so a commented-out assertion or option does not count. */
function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

const propertyFiles = files.filter((f) => tagsIn(source(f)).length > 0);

describe('arena-core property guard', () => {
  it(`each Property 1 to ${PROPERTY_COUNT} is tagged in exactly one test file`, () => {
    const homes = new Map<number, string[]>();
    for (const f of propertyFiles) {
      for (const n of tagsIn(source(f))) homes.set(n, [...(homes.get(n) ?? []), f]);
    }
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
      const text = stripComments(source(f));
      const consts = new Map<string, number>();
      for (const m of text.matchAll(/const\s+([A-Z_][A-Z0-9_]*)\s*=\s*(\d+)\s*;/g)) consts.set(m[1] as string, Number(m[2]));

      const asserts = [...text.matchAll(/\bfc\.assert\(/g)].length;
      // Only `numRuns: <identifier or number>` followed by a comma or a closing brace (spaces or
      // tabs between are allowed), never a line end. Any other use, such as `numRuns: NUM_RUNS - 99`
      // or a value with `- 99` on the next line, fails here instead of being read as NUM_RUNS.
      const uses = [...text.matchAll(/\bnumRuns\b/g)].length;
      const options = [...text.matchAll(/\bnumRuns[ \t]*:[ \t]*([A-Za-z_][A-Za-z0-9_]*|\d+)[ \t]*(?=[,}])/g)];
      expect(asserts, `${f}: has fc.assert calls`).toBeGreaterThan(0);
      expect(options.length, `${f}: every numRuns is a plain identifier or number`).toBe(uses);
      expect(options.length, `${f}: one numRuns per fc.assert`).toBe(asserts);
      for (const m of options) {
        const raw = m[1] as string;
        const value = /^\d+$/.test(raw) ? Number(raw) : consts.get(raw);
        expect(value, `${f}: numRuns ${raw} resolves to a constant`).toBeTypeOf('number');
        expect(value as number, `${f}: numRuns ${raw}`).toBeGreaterThanOrEqual(MIN_RUNS);
      }
    }
  });

  it('no property test file skips, defers or narrows a test', () => {
    expect(propertyFiles.length).toBeGreaterThan(0);
    // it.skip, test.todo, describe.only, it.skipIf, it.concurrent.skip and the like, in dot form
    // or bracket form (it['skip'], describe["only"]), and the xit, xtest, xdescribe, fit and
    // fdescribe forms.
    const names = 'skip|skipIf|runIf|todo|only';
    const quote = '["\'\\x60]';
    const anyMember = `(?:\\s*\\.\\s*[A-Za-z_]\\w*|\\s*\\[\\s*${quote}[^"'\\x60]*${quote}\\s*\\])`;
    const modMember = `(?:\\s*\\.\\s*(?:${names})\\b|\\s*\\[\\s*${quote}\\s*(?:${names})\\s*${quote}\\s*\\])`;
    const modifier = new RegExp(`\\b(?:it|test|describe|suite)\\b${anyMember}*?${modMember}`);
    const prefixed = /\b(?:xit|xtest|xdescribe|fit|fdescribe)\s*[(.]/;
    for (const f of propertyFiles) {
      const text = stripComments(source(f));
      expect(modifier.exec(text)?.[0], `${f}: skip, todo or only`).toBeUndefined();
      expect(prefixed.exec(text)?.[0], `${f}: skip, todo or only`).toBeUndefined();
    }
  });
});
