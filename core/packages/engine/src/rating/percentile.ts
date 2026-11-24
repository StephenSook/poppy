import type { WinShare } from './types.js';
import { makeWinShare } from './winShare.js';

/**
 * Hyndman and Fan type 1 (nearest rank): k = ceil(bp x n / 10000), computed in
 * integers. Returns the 0-based index k - 1 into the ascending numerators.
 * Needs 0 < bp < 10000 and n >= 1, so 1 <= k <= n.
 */
export function percentileIndex(bp: number, resampleCount: number): number {
  const x = bp * resampleCount;
  const rem = x % 10000;
  const k = (x - rem) / 10000 + (rem === 0 ? 0 : 1);
  return k - 1;
}

/** The numerator at the percentile, read from ascending numerators. */
export function rankFor(numerators: Int32Array, k: number): number {
  return numerators[k] as number;
}

/**
 * The bound at `bp` as a win share: the type 1 order statistic of the sorted
 * resample numerators over the fixed denominator, with its derived flag.
 */
export function boundFor(sorted: Int32Array, bp: number, denominator: number): WinShare {
  const index = percentileIndex(bp, sorted.length);
  return makeWinShare(rankFor(sorted, index), denominator);
}
