import { parsePairView, serializePairView } from '@poppy/engine/browser';
import type { PairView } from '@poppy/engine/browser';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { PairViewSchema } from '../src/index.js';

const NUM_RUNS = 100;
const MAX_OUTPUT = 262_144;

/**
 * Feature: api-contract, Property 7: PairView matches the engine and round-trips
 *
 * **Validates: Requirements 3.6, 10.3, 13.3, 13.15**
 *
 * The engine's serializePairView takes a PairView and returns a string. parsePairView takes a string and
 * returns Result<PairView, EngineError>, where a success is { ok: true, value }.
 */
const KEYS = ['pairId', 'leftOutputId', 'rightOutputId', 'leftOutput', 'rightOutput'] as const;

const idArb = fc.string({ minLength: 1, maxLength: 40 });
// Outputs may be empty. 'binary' units include unusual code points such as lone surrogates.
const outputArb = fc.oneof(
  fc.string({ maxLength: 200 }),
  fc.string({ unit: 'binary', maxLength: 200 }),
  fc.string({ unit: 'grapheme', maxLength: 50 }),
);
const pairViewArb: fc.Arbitrary<PairView> = fc.record({
  pairId: idArb,
  leftOutputId: idArb,
  rightOutputId: idArb,
  leftOutput: outputArb,
  rightOutput: outputArb,
});

const extraKeyArb = fc
  .oneof(
    fc.constantFrom('__proto__', 'constructor', 'side', 'arm', 'workflowId', '', ' ', 'ünï-キー-🙂'),
    fc.string({ maxLength: 20 }),
  )
  .filter((k) => !(KEYS as readonly string[]).includes(k));

const extraValueArb = fc.oneof(fc.string(), fc.integer(), fc.boolean(), fc.constant(null));

function withOwn(base: object, key: string, value: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = { ...base };
  Object.defineProperty(out, key, { value, enumerable: true, writable: true, configurable: true });
  return out;
}

const title = 'Feature: api-contract, Property 7: PairView matches the engine and round-trips';

describe(title, () => {
  it(`${title} (the schema accepts any engine PairView and its key set equals the engine's)`, () => {
    fc.assert(
      fc.property(pairViewArb, (view) => {
        const r = PairViewSchema.safeParse(view);
        expect(r.success).toBe(true);
        if (r.success) {
          expect(r.data).toEqual(view);
          expect(Object.keys(r.data).sort()).toEqual([...KEYS].sort());
        }
        // The engine's own serialized key set is the same set.
        const engineKeys = Object.keys(JSON.parse(serializePairView(view)) as object);
        expect(engineKeys.sort()).toEqual([...KEYS].sort());
        expect(Object.keys(PairViewSchema.shape).sort()).toEqual(engineKeys.sort());
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it(`${title} (serializePairView then parsePairView returns an equal value)`, () => {
    fc.assert(
      fc.property(pairViewArb, (view) => {
        const parsed = parsePairView(serializePairView(view));
        expect(parsed.ok).toBe(true);
        if (parsed.ok) {
          expect(parsed.value).toEqual(view);
          expect(PairViewSchema.safeParse(parsed.value).success).toBe(true);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it(`${title} (a value with a sixth key is rejected)`, () => {
    fc.assert(
      fc.property(pairViewArb, extraKeyArb, extraValueArb, (view, key, value) => {
        const input = withOwn(view, key, value);
        expect(Object.hasOwn(input, key)).toBe(true);
        expect(Object.keys(input)).toHaveLength(6);
        expect(PairViewSchema.safeParse(input).success).toBe(false);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it(`${title} (a value missing any one key is rejected)`, () => {
    fc.assert(
      fc.property(pairViewArb, fc.constantFrom(...KEYS), (view, missing) => {
        const partial: Record<string, unknown> = { ...view };
        delete partial[missing];
        expect(PairViewSchema.safeParse(partial).success).toBe(false);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it(`${title} (an output over 262,144 characters is rejected, at the bound it is accepted)`, () => {
    fc.assert(
      fc.property(
        pairViewArb,
        fc.constantFrom('leftOutput', 'rightOutput'),
        fc.integer({ min: 1, max: 50 }),
        fc.constantFrom('a', 'キ', ' '),
        (view, side, extra, ch) => {
          const atBound = ch.repeat(MAX_OUTPUT);
          const over = ch.repeat(MAX_OUTPUT + extra);
          expect(PairViewSchema.safeParse({ ...view, [side]: atBound }).success).toBe(true);
          expect(PairViewSchema.safeParse({ ...view, [side]: over }).success).toBe(false);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });
});
