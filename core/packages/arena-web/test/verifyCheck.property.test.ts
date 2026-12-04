import type { VerdictResponse } from '@poppy/api-client';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { compareBytes, verifyVerdict } from '../src/index.ts';
import { realRecomputeBody } from './fixtures/renderVerdict.tsx';

/** The reference: a plain byte-by-byte scan, written separately from firstDifference. */
function referenceScan(a: Uint8Array, b: Uint8Array) {
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i += 1) {
    const x = i < a.length ? a[i] : undefined;
    const y = i < b.length ? b[i] : undefined;
    if (x !== y) return { position: i, a: x ?? null, b: y ?? null };
  }
  return null;
}

const base = realRecomputeBody() as VerdictResponse;
const baseBytes = new TextEncoder().encode(base.ratingVerdictText);

// Stored text variants: untouched, one character replaced, truncated, or extended.
const storedTextArb: fc.Arbitrary<string> = fc.oneof(
  fc.constant(base.ratingVerdictText),
  fc
    .tuple(fc.nat(base.ratingVerdictText.length - 1), fc.string({ minLength: 1, maxLength: 3 }))
    .map(([i, s]) => base.ratingVerdictText.slice(0, i) + s + base.ratingVerdictText.slice(i + 1)),
  fc.nat(base.ratingVerdictText.length).map((n) => base.ratingVerdictText.slice(0, n)),
  fc.string({ minLength: 1, maxLength: 4 }).map((s) => base.ratingVerdictText + s),
);

describe('Verify_Check', () => {
  // Feature: vote-ui, Property 20
  it('Feature: vote-ui, Property 20: same bytes exactly on byte equality, else the first difference', () => {
    // **Validates: Requirements 6.5, 6.6, 6.7**
    fc.assert(
      fc.property(storedTextArb, (stored) => {
        const outcome = verifyVerdict({ ...base, ratingVerdictText: stored });
        const expected = referenceScan(baseBytes, new TextEncoder().encode(stored));
        if (expected === null) {
          expect(outcome).toEqual({ kind: 'same' });
        } else {
          expect(outcome).toEqual({ kind: 'different', diff: expected });
        }
      }),
      { numRuns: 100 },
    );
  });

  // Feature: vote-ui, Property 20
  it('Feature: vote-ui, Property 20: compareBytes agrees with the reference scan on any two byte arrays', () => {
    // **Validates: Requirements 6.5, 6.6, 6.7**
    const bytes = fc.uint8Array({ maxLength: 12 });
    fc.assert(
      fc.property(bytes, bytes, fc.boolean(), (a, other, makeEqual) => {
        const b = makeEqual ? new Uint8Array(a) : other;
        const expected = referenceScan(a, b);
        expect(compareBytes(a, b)).toEqual(
          expected === null ? { kind: 'same' } : { kind: 'different', diff: expected },
        );
      }),
      { numRuns: 200 },
    );
  });
});
