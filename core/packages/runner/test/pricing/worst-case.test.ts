import { describe, expect, it } from 'vitest';
import { UnpricedResponseError } from '../../src/errors';
import { runWorstCase, stepWorstCase, type WorstCaseRequest } from '../../src/pricing/worst-case';

const request: WorstCaseRequest = {
  model: 'claude-sonnet-5-5',
  system: 'Be brief.',
  messages: [{ role: 'user', content: 'Summarise: ' }], // {{previous}} replaced by ''
};

describe('stepWorstCase', () => {
  it('adds max_tokens once to the counted input and prices output at max_tokens', async () => {
    const seen: WorstCaseRequest[] = [];
    const value = await stepWorstCase(1_000, async (req) => {
      seen.push(req);
      return { inputTokens: 500 };
    }, request);
    // input (500 + 1,000) * 2 + output 1,000 * 10 = 3,000 + 10,000 Micro_USD per 1,000 tokens
    // = 1,500 * 2,000,000 + 1,000 * 10,000,000 = 13,000,000,000 / 1,000,000 = 13,000.
    expect(value).toBe(13_000n);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toBe(request);
  });

  it('rejects an unpriced model and an unusable count', async () => {
    await expect(
      stepWorstCase(10, async () => ({ inputTokens: 1 }), { ...request, model: 'claude-unknown' }),
    ).rejects.toThrow(UnpricedResponseError);
    await expect(stepWorstCase(10, async () => ({ inputTokens: -1 }), request)).rejects.toThrow(
      UnpricedResponseError,
    );
  });
});

describe('runWorstCase', () => {
  it('sums the Step values', () => {
    expect(runWorstCase([13_000n, 7n, 1n])).toBe(13_008n);
    expect(runWorstCase([])).toBe(0n);
  });
});
