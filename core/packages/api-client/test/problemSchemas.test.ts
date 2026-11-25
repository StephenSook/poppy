import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as generated from '../src/generated/zod.ts';
import {
  PROBLEM_SCHEMAS,
  PROBLEM_SCHEMA_NAMES,
  PROBLEM_SCHEMA_NAME,
} from '../src/mutator/problemSchemas.ts';

type Operation = { tags?: string[]; responses: Record<string, unknown> };
const openapi = JSON.parse(
  readFileSync(new URL('../../contract/openapi.json', import.meta.url), 'utf8'),
) as { paths: Record<string, Record<string, Operation>> };

const METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'];
const VOTER_STATUSES = ['401', '403', '404', '409', '422', '429', '500'];

function capitalize(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1);
}

/** The Orval schema name for one operation and status. */
function schemaName(method: string, route: string, status: string): string {
  const words = route.split(/[^A-Za-z0-9]+/).filter(Boolean).map(capitalize).join('');
  return `${capitalize(method)}${words}${status}Response`;
}

const operations = Object.entries(openapi.paths).flatMap(([route, item]) =>
  Object.entries(item)
    .filter(([method]) => METHODS.includes(method))
    .map(([method, op]) => ({ method, route, op })),
);
const voterOperations = operations.filter(({ op }) => op.tags?.includes('voter'));

describe('derived problem schema list', () => {
  it('is not empty', () => {
    expect(PROBLEM_SCHEMAS.length).toBeGreaterThan(0);
    expect(PROBLEM_SCHEMA_NAMES).toHaveLength(PROBLEM_SCHEMAS.length);
  });

  it('holds exactly the generated exports named for a 4xx or 5xx Response', () => {
    const expected = Object.keys(generated).filter((name) => /^[A-Z].*[45]\d\dResponse$/.test(name));
    expect([...PROBLEM_SCHEMA_NAMES]).toEqual(expected);
    PROBLEM_SCHEMAS.forEach((schema, index) => {
      expect(schema).toBe((generated as Record<string, unknown>)[PROBLEM_SCHEMA_NAMES[index] as string]);
    });
  });

  it('has a schema for every 4xx and 5xx status the contract declares, on every operation', () => {
    const missing: string[] = [];
    for (const { method, route, op } of operations) {
      for (const status of Object.keys(op.responses)) {
        if (!/^[45]\d\d$/.test(status)) continue;
        const name = schemaName(method, route, status);
        if (!PROBLEM_SCHEMA_NAMES.includes(name)) missing.push(name);
      }
    }
    expect(missing).toEqual([]);
  });

  it('has a schema for each of 401, 403, 404, 409, 422, 429 and 500 that a voter route declares', () => {
    expect(voterOperations.length).toBeGreaterThan(0);
    let checked = 0;
    for (const { method, route, op } of voterOperations) {
      for (const status of VOTER_STATUSES) {
        if (!(status in op.responses)) continue;
        checked += 1;
        expect(PROBLEM_SCHEMA_NAMES, schemaName(method, route, status)).toContain(
          schemaName(method, route, status),
        );
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('holds no 2xx schema and no non-schema export', () => {
    for (const name of PROBLEM_SCHEMA_NAMES) {
      expect(name).toMatch(PROBLEM_SCHEMA_NAME);
      expect(name).not.toMatch(/[^0-9]2\d\dResponse$/);
    }
    const twoXx = Object.keys(generated).filter((name) => /^[A-Z].*2\d\dResponse$/.test(name));
    expect(twoXx.length).toBeGreaterThan(0);
    for (const name of twoXx) expect(PROBLEM_SCHEMA_NAMES).not.toContain(name);
  });
});
