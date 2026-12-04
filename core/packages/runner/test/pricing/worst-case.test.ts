import { describe, expect, it } from 'vitest';
import { UnpricedResponseError } from '../../src/errors';
import {
  countPreviousPlaceholders,
  runWorstCase,
  stepWorstCase,
  type WorstCaseRequest,
} from '../../src/pricing/worst-case';

const request: WorstCaseRequest = {
  model: 'claude-sonnet-5-5',
  system: 'Be brief.',
  messages: [{ role: 'user', content: 'Summarise: ' }], // {{previous}} replaced by ''
};

const none = { occurrences: 0, previousMaxTokens: 1_000 };
const count500 = async (): Promise<{ inputTokens: number }> => ({ inputTokens: 500 });

describe('stepWorstCase', () => {
  it('adds the previous max_tokens once for one {{previous}} and prices output at max_tokens', async () => {
    const seen: WorstCaseRequest[] = [];
    const value = await stepWorstCase(
      1_000,
      async (req) => {
        seen.push(req);
        return { inputTokens: 500 };
      },
      request,
      { occurrences: 1, previousMaxTokens: 1_000 },
    );
    // input (500 + 1 * 1,000) * 2 + output 1,000 * 10 = 3,000 + 10,000 = 13,000 Micro_USD.
    expect(value).toBe(13_000n);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toBe(request);
  });

  it('adds the previous max_tokens for every occurrence of {{previous}}', async () => {
    const three = await stepWorstCase(1_000, count500, request, { occurrences: 3, previousMaxTokens: 1_000 });
    // input (500 + 3 * 1,000) * 2 + output 1,000 * 10 = 7,000 + 10,000.
    expect(three).toBe(17_000n);
    const two = await stepWorstCase(1_000, count500, request, { occurrences: 2, previousMaxTokens: 400 });
    // input (500 + 2 * 400) * 2 + 10,000 = 2,600 + 10,000.
    expect(two).toBe(12_600n);
  });

  it('adds nothing when the step holds no {{previous}}', async () => {
    // input 500 * 2 + output 10,000.
    expect(await stepWorstCase(1_000, count500, request, none)).toBe(11_000n);
  });

  it('rejects an unpriced model, an unusable count and an unusable allowance', async () => {
    await expect(
      stepWorstCase(10, async () => ({ inputTokens: 1 }), { ...request, model: 'claude-unknown' }, none),
    ).rejects.toThrow(UnpricedResponseError);
    await expect(stepWorstCase(10, async () => ({ inputTokens: -1 }), request, none)).rejects.toThrow(
      UnpricedResponseError,
    );
    await expect(
      stepWorstCase(10, count500, request, { occurrences: -1, previousMaxTokens: 1 }),
    ).rejects.toThrow(UnpricedResponseError);
    await expect(
      stepWorstCase(10, count500, request, { occurrences: 1, previousMaxTokens: 1.5 }),
    ).rejects.toThrow(UnpricedResponseError);
  });
});

describe('countPreviousPlaceholders', () => {
  it('counts every occurrence', () => {
    expect(countPreviousPlaceholders('no placeholder {{task}}')).toBe(0);
    expect(countPreviousPlaceholders('Polish {{previous}}')).toBe(1);
    expect(countPreviousPlaceholders('{{previous}} then {{previous}} and {{previous}}')).toBe(3);
  });
});

describe('runWorstCase', () => {
  it('sums the Step values', () => {
    expect(runWorstCase([13_000n, 7n, 1n])).toBe(13_008n);
    expect(runWorstCase([])).toBe(0n);
  });
});
