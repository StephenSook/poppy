import { UnpricedResponseError } from '../errors';
import type { Rate } from './rate-table';

export interface TokenUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheWriteTokens: number;
  readonly cacheReadTokens: number;
}

export type PriceMode = 'standard' | 'batch';

const PER_MILLION = 1_000_000n;

/** Converts a token count to bigint, refusing anything that is not a non-negative safe integer. */
function tokens(count: number): bigint {
  if (!Number.isSafeInteger(count) || count < 0) {
    throw new UnpricedResponseError();
  }
  return BigInt(count);
}

/**
 * Step cost in Micro_USD: sum over token classes of tokens times rate, divided by 1,000,000
 * (Standard_Rate) or 2,000,000 (Batch_Rate, 50 percent), rounded up once at the end.
 * Integer arithmetic only. An unknown model (rate undefined) or an unpriceable count throws
 * UnpricedResponseError.
 */
export function computeCost(
  usage: TokenUsage,
  rate: Rate | undefined,
  mode: PriceMode,
): bigint {
  if (rate === undefined) {
    throw new UnpricedResponseError();
  }
  const sum =
    tokens(usage.inputTokens) * rate.inputMicroUsdPerMtok +
    tokens(usage.outputTokens) * rate.outputMicroUsdPerMtok +
    tokens(usage.cacheReadTokens) * rate.cacheReadMicroUsdPerMtok +
    tokens(usage.cacheWriteTokens) * rate.cacheWriteMicroUsdPerMtok;
  const divisor = mode === 'batch' ? PER_MILLION * 2n : PER_MILLION;
  return (sum + divisor - 1n) / divisor;
}

/** Converts Micro_USD to whole cents, rounding up (10,000 Micro_USD per cent). */
export function microUsdToCentsCeil(microUsd: bigint): bigint {
  if (microUsd < 0n) {
    throw new UnpricedResponseError();
  }
  return (microUsd + 9_999n) / 10_000n;
}
