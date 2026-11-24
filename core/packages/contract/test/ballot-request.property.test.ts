import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { ChoiceSchema, VoterBallotSubmissionSchema } from '../src/index.js';
import { submitBallot } from '../src/routes/voter.js';

const NUM_RUNS = 100;

/**
 * Feature: api-contract, Property 6: A ballot request accepts exactly three fields
 *
 * **Validates: Requirements 6.1, 10.3, 13.7**
 *
 * The schema under test is VoterBallotSubmissionSchema, the one the design names for the ballot request.
 * The check that the V4 route declares no Idempotency-Key header is added to this file in task 13.
 */
const FIELDS = ['pairId', 'ballotToken', 'choice'] as const;
type Field = (typeof FIELDS)[number];
const CHOICES = ['left', 'right', 'tie'] as const;

const idArb = fc.string({ minLength: 1, maxLength: 40 });
const choiceArb = fc.constantFrom(...CHOICES);
const ballotArb = fc.record({ pairId: idArb, ballotToken: idArb, choice: choiceArb });

/** Keys that are awkward for object handling, plus arbitrary and unicode strings. None is one of the three real keys. */
const extraKeyArb = fc
  .oneof(
    fc.constantFrom('__proto__', 'constructor', 'toString', 'hasOwnProperty', 'prototype', '', ' ', 'PairId', 'choice ', 'ünï-キー-🙂'),
    fc.string({ maxLength: 20 }),
    fc.string({ unit: 'grapheme', minLength: 1, maxLength: 10 }),
  )
  .filter((k) => !(FIELDS as readonly string[]).includes(k));

const extraValueArb = fc.oneof(fc.string(), fc.integer(), fc.boolean(), fc.constant(null), fc.array(fc.string(), { maxLength: 3 }));

/** Sets an own enumerable property, including '__proto__', which plain assignment would not create. */
function withOwn(base: object, key: string, value: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = { ...base };
  Object.defineProperty(out, key, { value, enumerable: true, writable: true, configurable: true });
  return out;
}

/** Any value that is not one of the three choices: strings outside the enum and non-string values. */
const badChoiceArb = fc.oneof(
  fc.string().filter((s) => !(CHOICES as readonly string[]).includes(s)),
  fc.constantFrom('LEFT', 'Left', 'left ', ' right', 'tied', ''),
  fc.integer(),
  fc.double({ noNaN: false }),
  fc.boolean(),
  fc.constant(null),
  fc.constant(undefined),
  fc.array(fc.string(), { maxLength: 2 }),
  fc.object({ maxDepth: 1 }),
);

const title = 'Feature: api-contract, Property 6: A ballot request accepts exactly three fields';

describe(title, () => {
  it(`${title} (any pairId, ballotToken and choice is accepted unchanged)`, () => {
    fc.assert(
      fc.property(ballotArb, (ballot) => {
        const r = VoterBallotSubmissionSchema.safeParse(ballot);
        expect(r.success).toBe(true);
        if (r.success) {
          expect(r.data).toEqual(ballot);
          expect(Object.keys(r.data).sort()).toEqual([...FIELDS].sort());
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it(`${title} (an object missing any one field is rejected)`, () => {
    fc.assert(
      fc.property(ballotArb, fc.constantFrom<Field>(...FIELDS), (ballot, missing) => {
        const partial: Record<string, unknown> = { ...ballot };
        delete partial[missing];
        expect(Object.keys(partial)).toHaveLength(2);
        expect(VoterBallotSubmissionSchema.safeParse(partial).success).toBe(false);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it(`${title} (an object with any extra own key is rejected)`, () => {
    fc.assert(
      fc.property(ballotArb, extraKeyArb, extraValueArb, (ballot, key, value) => {
        const input = withOwn(ballot, key, value);
        // Guard against a vacuous pass: the extra key must really be an own property.
        expect(Object.hasOwn(input, key)).toBe(true);
        expect(Object.keys(input)).toHaveLength(4);
        expect(VoterBallotSubmissionSchema.safeParse(input).success).toBe(false);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it(`${title} (an extra key named __proto__ built by JSON.parse is rejected)`, () => {
    fc.assert(
      fc.property(ballotArb, extraValueArb, (ballot, value) => {
        const input: unknown = JSON.parse(`${JSON.stringify(ballot).slice(0, -1)},"__proto__":${JSON.stringify(value)}}`);
        expect(Object.hasOwn(input as object, '__proto__')).toBe(true);
        expect(VoterBallotSubmissionSchema.safeParse(input).success).toBe(false);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it(`${title} (a choice outside the enum is rejected)`, () => {
    fc.assert(
      fc.property(ballotArb, badChoiceArb, (ballot, bad) => {
        expect(ChoiceSchema.safeParse(bad).success).toBe(false);
        expect(VoterBallotSubmissionSchema.safeParse({ ...ballot, choice: bad }).success).toBe(false);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it(`${title} (the V4 route declares no Idempotency-Key header and uses this schema as its body)`, () => {
    const declared = (submitBallot.request ?? {}) as { headers?: { shape?: Record<string, unknown> } };
    expect(declared.headers).toBeUndefined();
    expect(Object.keys(declared.headers?.shape ?? {}).map((k) => k.toLowerCase())).not.toContain('idempotency-key');
    expect(submitBallot.request?.body?.content?.['application/json']?.schema).toBe(VoterBallotSubmissionSchema);
  });

  it(`${title} (an empty pairId or ballotToken is rejected)`, () => {
    fc.assert(
      fc.property(ballotArb, fc.constantFrom<Field>('pairId', 'ballotToken'), (ballot, field) => {
        expect(VoterBallotSubmissionSchema.safeParse({ ...ballot, [field]: '' }).success).toBe(false);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
