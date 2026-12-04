import type { VerdictResponse } from '@poppy/api-client';

/**
 * Seam for the verdict's as-of date.
 *
 * The contract's VerdictResponse carries no as-of time, and the engine's RatingVerdict holds none
 * either, so this returns null and the screen renders nothing for it. No date is invented.
 *
 * The back-end contract spec adds an additive `asOfTime` field to VerdictResponse. That spec then
 * changes only this function, to return the field as display text.
 */
export function verdictAsOf(_response: VerdictResponse): string | null {
  return null;
}
