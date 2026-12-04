import { describe, expect, it } from 'vitest';
import { UnpricedResponseError } from '../../src/errors';
import { computeCost, microUsdToCentsCeil, type TokenUsage } from '../../src/pricing/cost';
import { lookupRate, RATE_TABLE } from '../../src/pricing/rate-table';

const MODEL = 'claude-sonnet-5-5';
const rate = lookupRate(MODEL);
const zero: TokenUsage = { inputTokens: 0, outputTokens: 0, cacheWriteTokens: 0, cacheReadTokens: 0 };

describe('rate table', () => {
  it('holds the founder-given Standard_Rate', () => {
    expect(RATE_TABLE[MODEL]).toEqual({
      inputMicroUsdPerMtok: 2_000_000n,
      outputMicroUsdPerMtok: 10_000_000n,
      cacheReadMicroUsdPerMtok: 100_000n,
      cacheWriteMicroUsdPerMtok: 2_500_000n,
    });
  });

  it('returns no rate for an unknown model, including prototype keys', () => {
    expect(lookupRate('claude-unknown')).toBeUndefined();
    expect(lookupRate('toString')).toBeUndefined();
  });
});

describe('computeCost', () => {
  it('prices 1,000,000 input tokens at both rates', () => {
    const usage = { ...zero, inputTokens: 1_000_000 };
    expect(computeCost(usage, rate, 'standard')).toBe(2_000_000n);
    expect(computeCost(usage, rate, 'batch')).toBe(1_000_000n);
  });

  it('prices 1,000,000 output tokens at both rates', () => {
    const usage = { ...zero, outputTokens: 1_000_000 };
    expect(computeCost(usage, rate, 'standard')).toBe(10_000_000n);
    expect(computeCost(usage, rate, 'batch')).toBe(5_000_000n);
  });

  it('prices 1,000,000 cache-read tokens at both rates', () => {
    const usage = { ...zero, cacheReadTokens: 1_000_000 };
    expect(computeCost(usage, rate, 'standard')).toBe(100_000n);
    expect(computeCost(usage, rate, 'batch')).toBe(50_000n);
  });

  it('prices 1,000,000 cache-write tokens at both rates', () => {
    const usage = { ...zero, cacheWriteTokens: 1_000_000 };
    expect(computeCost(usage, rate, 'standard')).toBe(2_500_000n);
    expect(computeCost(usage, rate, 'batch')).toBe(1_250_000n);
  });

  it('rounds one cache-read token up to 1 Micro_USD', () => {
    expect(computeCost({ ...zero, cacheReadTokens: 1 }, rate, 'standard')).toBe(1n);
    expect(computeCost({ ...zero, cacheReadTokens: 1 }, rate, 'batch')).toBe(1n);
  });

  it('rounds once at the end, not per token class', () => {
    // 1 cache-read token (0.1 Micro_USD) plus 1 cache-read token via another class would
    // round to 2 if rounded per class. Summed first: 1 cache-read + 1 input = 2.1 -> 3.
    expect(computeCost({ ...zero, inputTokens: 1, cacheReadTokens: 1 }, rate, 'standard')).toBe(3n);
    // Ten cache-read tokens cost exactly 1 Micro_USD; one rounded sum, not ten roundings.
    expect(computeCost({ ...zero, cacheReadTokens: 10 }, rate, 'standard')).toBe(1n);
  });

  it('costs zero tokens 0', () => {
    expect(computeCost(zero, rate, 'standard')).toBe(0n);
    expect(computeCost(zero, rate, 'batch')).toBe(0n);
  });

  it('throws UnpricedResponseError for an unknown model', () => {
    expect(() => computeCost(zero, lookupRate('claude-unknown'), 'standard')).toThrow(
      UnpricedResponseError,
    );
  });

  it('throws UnpricedResponseError for an unpriceable count', () => {
    for (const bad of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53]) {
      expect(() => computeCost({ ...zero, inputTokens: bad }, rate, 'standard')).toThrow(
        UnpricedResponseError,
      );
    }
  });
});

describe('microUsdToCentsCeil', () => {
  it('rounds up to whole cents', () => {
    expect(microUsdToCentsCeil(0n)).toBe(0n);
    expect(microUsdToCentsCeil(1n)).toBe(1n);
    expect(microUsdToCentsCeil(10_000n)).toBe(1n);
    expect(microUsdToCentsCeil(10_001n)).toBe(2n);
  });

  it('refuses a negative amount', () => {
    expect(() => microUsdToCentsCeil(-1n)).toThrow(UnpricedResponseError);
  });
});
