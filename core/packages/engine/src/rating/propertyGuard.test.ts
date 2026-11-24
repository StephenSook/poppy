import { readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  findSkips,
  resolveAssertRuns,
  stripComments,
  tagHomes,
  tagNumbers,
} from '../../tools/property-guard/scan.ts';

/**
 * Guards the 10 rating-engine properties. This is a second, independent guard from
 * src/propertyGuard.test.ts (which only ever looked at arena-core tags, non-recursively). This
 * one scans src/ recursively, looks for "Feature: rating-engine, Property N" tags, and requires
 * every file carrying one to live under src/rating/.
 */

const RATING_PROPERTY_COUNT = 10;
const FEATURE = 'rating-engine';

const SRC_DIR = fileURLToPath(new URL('../../src/', import.meta.url));
const SELF_PATH = fileURLToPath(new URL('./propertyGuard.test.ts', import.meta.url));

/** Every file under `dir`, recursively, as a path relative to SRC_DIR using forward slashes. */
function listFiles(dir: string): string[] {
  const names: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = `${dir}/${entry}`;
    const stat = statSync(full);
    if (stat.isDirectory()) names.push(...listFiles(full));
    else names.push(full);
  }
  return names;
}

function relative(path: string): string {
  return path.slice(SRC_DIR.length).replace(/\\/g, '/').replace(/^\/+/, '');
}

const allFiles = listFiles(SRC_DIR.replace(/\/$/, ''))
  .filter((p) => p.endsWith('.test.ts'))
  .filter((p) => p !== SELF_PATH)
  .sort();

const records = allFiles.map((path) => ({ name: relative(path), text: readFileSync(path, 'utf8') }));

const taggedRecords = records.filter((r) => tagNumbers(r.text, FEATURE).length > 0);

describe('rating-engine property guard', () => {
  it(`each Property 1 to ${RATING_PROPERTY_COUNT} is tagged in exactly one file, and no higher number appears`, () => {
    expect(taggedRecords.length).toBeGreaterThan(0);

    const homes = tagHomes(taggedRecords, FEATURE);
    const missing: number[] = [];
    const repeated: string[] = [];
    for (let n = 1; n <= RATING_PROPERTY_COUNT; n++) {
      const where = homes.get(n) ?? [];
      if (where.length === 0) missing.push(n);
      if (where.length > 1) repeated.push(`Property ${n}: ${where.join(', ')}`);
    }
    expect(missing, 'properties with no tagged test').toEqual([]);
    expect(repeated, 'properties tagged in more than one file').toEqual([]);

    const tooHigh = [...homes.keys()].filter((n) => n > RATING_PROPERTY_COUNT);
    expect(tooHigh, 'property numbers above the count').toEqual([]);
  });

  it('every rating-tagged file lives under src/rating/', () => {
    const outside = taggedRecords.filter((r) => !r.name.startsWith('rating/')).map((r) => r.name);
    expect(outside, 'rating-engine tagged files outside src/rating/').toEqual([]);
  });

  it('every fc.assert in a rating-tagged file resolves a numRuns of at least 100', () => {
    for (const r of taggedRecords) {
      const text = stripComments(r.text);
      const results = resolveAssertRuns(text);
      expect(results.length, `${r.name}: has fc.assert calls`).toBeGreaterThan(0);
      for (const result of results) {
        if (!result.ok) {
          throw new Error(`${r.name}: numRuns could not be resolved (${result.reason})`);
        }
        expect(result.value, `${r.name}: numRuns ${result.raw}`).toBeGreaterThanOrEqual(100);
      }
    }
  });

  it('no rating-tagged file skips, defers or narrows a test', () => {
    for (const r of taggedRecords) {
      const hits = findSkips(stripComments(r.text));
      expect(hits, `${r.name}: skip, only, todo or similar`).toEqual([]);
    }
  });
});
