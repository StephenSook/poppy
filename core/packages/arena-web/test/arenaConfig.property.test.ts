import fc from 'fast-check';
import { describe, it } from 'vitest';
import { ArenaConfigError, validateArenaConfig } from '../src/index.ts';

function headingOk(value: string): boolean {
  return value.trim().length > 0 && value.length <= 80;
}

function statusOk(value: string): boolean {
  return value.trim().length > 0 && value.length <= 160;
}

// Mix of short strings, whitespace-only strings and strings around the length limits.
const text = (max: number) =>
  fc.oneof(
    fc.string({ maxLength: 10 }),
    fc.string({ unit: fc.constantFrom(' ', '\t', '\n'), maxLength: 10 }),
    fc.integer({ min: max - 2, max: max + 2 }).map((n) => 'x'.repeat(n)),
    fc.string({ maxLength: max + 20 }),
  );

describe('arena config validator', () => {
  // Feature: web-foundation, Property 5
  it('Feature: web-foundation, Property 5: accepts exactly the valid range', () => {
    // **Validates: Requirements 5.3, 5.11**
    fc.assert(
      fc.property(text(80), text(160), (heading, statusLine) => {
        const expectedField = !headingOk(heading) ? 'heading' : !statusOk(statusLine) ? 'statusLine' : undefined;
        try {
          validateArenaConfig({ heading, statusLine, outputKind: 'html' });
        } catch (error) {
          return error instanceof ArenaConfigError && error.field === expectedField;
        }
        return expectedField === undefined;
      }),
      { numRuns: 200 },
    );
  });
});
