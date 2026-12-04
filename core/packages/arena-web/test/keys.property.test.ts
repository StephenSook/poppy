import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { choiceForKey } from '../src/index.ts';

const EXPECTED: Record<string, 'left' | 'right' | 'tie'> = {
  '1': 'left',
  '2': 'right',
  t: 'tie',
  T: 'tie',
};

const keyArb = fc.oneof(
  fc.constantFrom('1', '2', 't', 'T', 'x', '3', 'Enter', ' ', 'Tab', 'ArrowLeft', '', '11', 'tt'),
  fc.string({ maxLength: 12 }),
);

describe('Feature: vote-ui, Property 10: Key handling maps only 1, 2 and T to choices, only outside text input', () => {
  // **Validates: Requirements 4.9, 9.3**
  it('Feature: vote-ui, Property 10: a choice is returned iff the key is 1, 2, t or T and no text field has focus', () => {
    fc.assert(
      fc.property(keyArb, fc.boolean(), (key, editable) => {
        const result = choiceForKey(key, editable);
        if (editable) {
          expect(result).toBeNull();
        } else if (Object.hasOwn(EXPECTED, key)) {
          expect(result).toBe(EXPECTED[key]);
        } else {
          expect(result).toBeNull();
        }
      }),
      { numRuns: 200 },
    );
  });
});
