import fc from 'fast-check';
import { describe, it } from 'vitest';
import { computeCost, type PriceMode } from '../../src/pricing/cost';
import type { Rate } from '../../src/pricing/rate-table';

const count = fc.integer({ min: 0, max: Number.MAX_SAFE_INTEGER });
const usage = fc.record({
  inputTokens: count,
  outputTokens: count,
  cacheWriteTokens: count,
  cacheReadTokens: count,
});
const price = fc.bigInt({ min: 0n, max: 1_000_000_000n });
const rate: fc.Arbitrary<Rate> = fc.record({
  inputMicroUsdPerMtok: price,
  outputMicroUsdPerMtok: price,
  cacheReadMicroUsdPerMtok: price,
  cacheWriteMicroUsdPerMtok: price,
});
const mode: fc.Arbitrary<PriceMode> = fc.constantFrom('standard', 'batch');

describe('Feature: model-runner, Property 1', () => {
  // Validates: Requirements 9.2, 9.3, 9.4, 16.5
  it('Feature: model-runner, Property 1: cost is the exact cost rounded up to a whole Micro_USD', () => {
    fc.assert(
      fc.property(usage, rate, mode, (u, r, m) => {
        const cost = computeCost(u, r, m);
        const exactNumerator =
          BigInt(u.inputTokens) * r.inputMicroUsdPerMtok +
          BigInt(u.outputTokens) * r.outputMicroUsdPerMtok +
          BigInt(u.cacheReadTokens) * r.cacheReadMicroUsdPerMtok +
          BigInt(u.cacheWriteTokens) * r.cacheWriteMicroUsdPerMtok;
        const divisor = m === 'batch' ? 2_000_000n : 1_000_000n;
        // exact = numerator / divisor. Cross-multiplied: exact <= cost < exact + 1.
        return (
          typeof cost === 'bigint' &&
          cost * divisor >= exactNumerator &&
          cost * divisor < exactNumerator + divisor
        );
      }),
      { numRuns: 200 },
    );
  });
});
