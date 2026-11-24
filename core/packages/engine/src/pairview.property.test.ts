import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { buildPairView, parsePairView, serializePairView } from './blinding.js';
import type { IdSource } from './blinding.js';
import type { PairView } from './types.js';

const NUM_RUNS = 100;
const VIEW_KEYS = ['pairId', 'leftOutputId', 'rightOutputId', 'leftOutput', 'rightOutput'] as const;

// ---------------------------------------------------------------------------------------------
// Generated inputs
//
// Finding: parsePairView accepts an empty string in every field (it only checks the type), and
// buildPairView rejects empty ids from the id source. So the PairView arbitrary includes empty
// strings in all five fields, and the built-view arbitrary uses non-empty ids and any output text.
// ---------------------------------------------------------------------------------------------

const MAX_LEN = 300;
const LONG_LEN = 20_000;

/** Text that looks like JSON, or like the serializer's own output. */
const jsonLike: fc.Arbitrary<string> = fc.oneof(
  fc.constantFrom(
    '{}',
    '[]',
    'null',
    '"',
    '\\',
    '\\"',
    '\\u0000',
    '\\ud800',
    '{"pairId":"x"}',
    '","leftOutput":"',
    '{"pairId":"a","leftOutputId":"b","rightOutputId":"c","leftOutput":"d","rightOutput":"e"}',
    '__proto__',
    '\u2028\u2029',
  ),
  fc.json().map((j) => j),
);

/** Quotes, backslashes, newlines and control characters. */
const controlHeavy: fc.Arbitrary<string> = fc
  .array(fc.constantFrom('"', '\\', '\n', '\r', '\t', '\b', '\f', '\0', '\u001f', '\u007f', '\u0085', "'", '/', ' '), {
    maxLength: 40,
  })
  .map((c) => c.join(''));

/** Every UTF-16 code unit is possible, so lone surrogates occur. */
const binaryText: fc.Arbitrary<string> = fc.string({ unit: 'binary', maxLength: MAX_LEN });

const text: fc.Arbitrary<string> = fc.oneof(
  { arbitrary: fc.constant(''), weight: 1 },
  { arbitrary: fc.string({ unit: 'grapheme', maxLength: MAX_LEN }), weight: 3 },
  { arbitrary: binaryText, weight: 3 },
  { arbitrary: controlHeavy, weight: 2 },
  { arbitrary: jsonLike, weight: 2 },
  { arbitrary: fc.constantFrom('\ud800', '\udfff', '\udc00\ud800', 'a\ud83d'), weight: 1 },
  { arbitrary: fc.string({ unit: 'binary', minLength: 5_000, maxLength: LONG_LEN }), weight: 1 },
);

const pairViewArb: fc.Arbitrary<PairView> = fc.record({
  pairId: text,
  leftOutputId: text,
  rightOutputId: text,
  leftOutput: text,
  rightOutput: text,
});

/** Three distinct non-empty ids, handed out in order by an id source. */
const idTriple: fc.Arbitrary<string[]> = fc.uniqueArray(
  text.filter((s) => s.length > 0),
  { minLength: 3, maxLength: 3 },
);

const armsArb = fc.constantFrom(
  { left: 'workflow', right: 'baseline' } as const,
  { left: 'baseline', right: 'workflow' } as const,
);

function sequenceSource(values: readonly string[]): IdSource {
  let i = 0;
  return () => values[i++] as string;
}

const builtViewArb: fc.Arbitrary<PairView> = fc
  .tuple(idTriple, text, text, armsArb, fc.string({ minLength: 1, maxLength: 10 }), fc.string({ minLength: 1, maxLength: 10 }))
  .map(([idValues, leftOutput, rightOutput, arms, workflowId, taskId]) => {
    const built = buildPairView(
      { ...arms, leftOutput, rightOutput, workflowId, taskId },
      sequenceSource(idValues),
    );
    if (!built.ok) throw new Error(`expected a view, got ${built.error.code}`);
    return built.value.view;
  });

function expectSameView(actual: PairView, expected: PairView): void {
  expect(Object.keys(actual)).toEqual([...VIEW_KEYS]);
  for (const key of VIEW_KEYS) {
    expect(Object.is(actual[key], expected[key])).toBe(true);
  }
  expect(actual).toEqual(expected);
}

function checkRoundTrip(view: PairView): void {
  const parsed = parsePairView(serializePairView(view));
  expect(parsed.ok).toBe(true);
  if (parsed.ok) expectSameView(parsed.value, view);
}

function checkStable(view: PairView): void {
  const first = serializePairView(view);
  const parsed = parsePairView(first);
  if (!parsed.ok) throw new Error('expected the serialized view to parse');
  expect(serializePairView(parsed.value)).toBe(first);
  // The key order of the text is fixed, whatever the values are.
  expect(Object.keys(JSON.parse(first) as Record<string, unknown>)).toEqual([...VIEW_KEYS]);
  const prefixes = VIEW_KEYS.map((k) => `"${k}":`);
  let from = 0;
  for (const prefix of prefixes) {
    const at = first.indexOf(prefix, from);
    expect(at).toBeGreaterThanOrEqual(0);
    from = at + prefix.length;
  }
  expect(first.startsWith(`{"pairId":`)).toBe(true);
}

// ---------------------------------------------------------------------------------------------

describe('pair view round trip', () => {
  // Feature: arena-core, Property 9
  it('Feature: arena-core, Property 9: parsing a serialized view gives an equal view with exactly five keys', () => {
    // Validates: Requirement 1.6
    fc.assert(fc.property(pairViewArb, checkRoundTrip), { numRuns: NUM_RUNS });
  });

  // Feature: arena-core, Property 9
  it('Feature: arena-core, Property 9: serializing, parsing and serializing again gives the same text and a fixed key order', () => {
    // Validates: Requirement 1.6
    fc.assert(fc.property(pairViewArb, checkStable), { numRuns: NUM_RUNS });
  });

  // Feature: arena-core, Property 9
  it('Feature: arena-core, Property 9: views from buildPairView round trip and serialize stably', () => {
    // Validates: Requirement 1.6
    fc.assert(
      fc.property(builtViewArb, (view) => {
        checkRoundTrip(view);
        checkStable(view);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
