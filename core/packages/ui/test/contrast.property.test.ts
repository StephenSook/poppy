import fc from 'fast-check';
import { describe, it } from 'vitest';
import { checkPairs } from '../src/contrast/checkPairs.ts';
import { MIN_TEXT_RATIO, roundRatio, tokenRatio } from '../src/contrast/contrast.ts';
import { TEXT_TOKEN_PAIRS } from '../src/contrast/pairs.ts';
import type { TextColorToken } from '../src/contrast/types.ts';

const TOKENS: readonly TextColorToken[] = ['paper', 'ink', 'ink-2', 'ink-3', 'poppy', 'poppy-soft'];
const token = fc.constantFrom(...TOKENS);

describe('contrast', () => {
  /**
   * **Validates: Requirements 3.1, 3.2, 3.3, 3.5, 3.6**
   */
  it('Feature: web-foundation, Property 4: every published pair meets 4.5:1 and the checker rejects any pair that does not', () => {
    fc.assert(
      fc.property(fc.constantFrom(...TEXT_TOKEN_PAIRS), token, token, (published, fg, bg) => {
        // Every published pair meets 4.5:1 and passes the checker.
        if (tokenRatio(published.foreground, published.background) < MIN_TEXT_RATIO) return false;
        if (checkPairs([published], []).length !== 0) return false;

        // Any token pair is accepted exactly when it is allowed and meets 4.5:1.
        const computed = tokenRatio(fg, bg);
        const banned = fg === 'poppy' && bg === 'ink';
        const findings = checkPairs([{ foreground: fg, background: bg, ratio: roundRatio(computed) }], []);
        const label = `(${fg}, ${bg})`;
        if (computed < MIN_TEXT_RATIO || banned) {
          return findings.length > 0 && findings.every((f) => f.includes(label));
        }
        return findings.length === 0;
      }),
      { numRuns: 200 },
    );
  });
});
