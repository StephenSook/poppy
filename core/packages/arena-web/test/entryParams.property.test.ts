import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { readEntryParams } from '../src/lib/entryParams.ts';

// Values that the router's JSON search parsing would rewrite, mixed with arbitrary strings.
const trapValue = fc.oneof(
  fc.constantFrom('0e0', '-0', 'true', 'false', 'null', '1e3', '007', '{"a":1}', '[1]', '1.0'),
  fc.string({ maxLength: 30 }),
);

describe('Feature: judge-door, Property 1: Entry params survive the router JSON coercion traps', () => {
  // **Validates: Requirements 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 8.7**
  it('Feature: judge-door, Property 1: values equal the first decoded query value, or null when absent', () => {
    fc.assert(
      fc.property(
        fc.array(trapValue, { maxLength: 3 }),
        fc.array(trapValue, { maxLength: 3 }),
        (codes, rounds) => {
          const query = new URLSearchParams();
          for (const value of codes) query.append('code', value);
          for (const value of rounds) query.append('round', value);
          const result = readEntryParams(query.toString() === '' ? '' : `?${query.toString()}`);
          expect(result.code).toBe(codes[0] ?? null);
          expect(result.round).toBe(rounds[0] ?? null);
        },
      ),
      { numRuns: 100 },
    );
  });
});
