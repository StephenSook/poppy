import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
// The one runner file allowed to import the API copies, to catch drift.
// The API sources use `.ts` import suffixes, which this package's tsconfig does not allow
// statically, so they are loaded with a dynamic import and typed here.
type Sha = (text: string) => string;
type Canon = (value: unknown) => string;
const depsPath = '../../../services/api/src/deps.ts';
const seedPath = '../../../services/api/src/seed.ts';
const apiSha256Hex = ((await import(/* @vite-ignore */ depsPath)) as { sha256Hex: Sha }).sha256Hex;
const apiCanonicalJson = ((await import(/* @vite-ignore */ seedPath)) as { canonicalJson: Canon }).canonicalJson;
import { canonicalJson, sha256Hex } from '../src/hash';
import { computeHarnessRef } from '../src/manifest/harness-ref';

const fixed: readonly unknown[] = [
  { b: { d: [1, { y: 2, x: undefined }], c: null }, a: 'x' },
  [3, [2, [1]], { k: 'v' }],
  { u: 'héllo ✓ 😀', e: '' },
  '',
  null,
  0,
  true,
];

describe('runner hash helpers match the API helpers (examples)', () => {
  it.each(fixed.map((value, i) => [i, value] as const))('canonicalJson example %i', (_i, value) => {
    expect(canonicalJson(value)).toBe(apiCanonicalJson(value));
  });

  it.each(['', 'abc', 'héllo ✓ 😀', '  spaced \n'])('sha256Hex of %j', (text) => {
    expect(sha256Hex(text)).toBe(apiSha256Hex(text));
  });
});

// Generator that also produces undefined members, which jsonValue never does.
const { value: valueArb } = fc.letrec((tie) => ({
  value: fc.oneof(
    { depthSize: 'small' },
    fc.constant(null),
    fc.boolean(),
    fc.integer(),
    fc.string({ unit: 'binary' }),
    fc.array(tie('value'), { maxLength: 4 }),
    fc.dictionary(fc.string({ maxLength: 6 }), fc.oneof(tie('value'), fc.constant(undefined)), { maxKeys: 4 }),
  ),
}));

const stepArb = fc.record({ system: fc.string({ unit: 'binary' }), user: fc.string({ unit: 'binary' }) });
const definitionArb = fc.record({ steps: fc.array(stepArb, { minLength: 1, maxLength: 5 }) });

describe('Feature: model-runner, Property 7', () => {
  it('Property 7: runner hash helpers match the API helpers', () => {
    // **Validates: Requirements 3.4, 13.2, 16.11**
    fc.assert(
      fc.property(valueArb, fc.string({ unit: 'binary' }), definitionArb, (value, text, definition) => {
        expect(canonicalJson(value)).toBe(apiCanonicalJson(value));
        expect(sha256Hex(text)).toBe(apiSha256Hex(text));
        expect(computeHarnessRef(definition)).toBe(apiSha256Hex(apiCanonicalJson({ steps: definition.steps })));
      }),
      { numRuns: 200 },
    );
  });
});
