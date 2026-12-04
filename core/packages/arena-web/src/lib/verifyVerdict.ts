import type { VerdictResponse } from '@poppy/api-client';
import {
  recomputeRatingVerdict,
  type RatingInput,
} from '@poppy/engine/browser';
import { firstDifference, type ByteDiff } from './diffBytes.ts';
import { sha256Hex } from './hash.ts';

export type VerifyOutcome =
  | { readonly kind: 'same' }
  | { readonly kind: 'different'; readonly diff: ByteDiff }
  | { readonly kind: 'failed' };

/** Maps the response's recompute block to the engine's input. The hash is the only addition. */
export function mapRecomputeToRatingInput(recompute: VerdictResponse['recompute']): RatingInput {
  return {
    plan: recompute.plan,
    workflowIds: recompute.workflowIds,
    taskIds: recompute.taskIds,
    records: recompute.records,
    attempts: recompute.attempts,
    resampleCount: recompute.resampleCount,
    seed: recompute.seed,
    seedCommitment: recompute.seedCommitment,
    hash: sha256Hex,
  };
}

/** Compares two byte arrays and says what the Verify_Check shows. Pure, so a property can drive it. */
export function compareBytes(recomputed: Uint8Array, stored: Uint8Array): VerifyOutcome {
  const diff = firstDifference(recomputed, stored);
  return diff === null ? { kind: 'same' } : { kind: 'different', diff };
}

/**
 * Recomputes the verdict in the browser and compares it with the stored text byte for byte.
 * Any mapping failure, engine error or throw gives `failed`, never `same`.
 */
export function verifyVerdict(response: VerdictResponse): VerifyOutcome {
  try {
    const recomputed = recomputeRatingVerdict(mapRecomputeToRatingInput(response.recompute));
    if (!recomputed.ok) return { kind: 'failed' };
    // recomputeRatingVerdict is the engine's computeRatingVerdict then serializeRatingVerdict.
    return compareBytes(recomputed.value, new TextEncoder().encode(response.ratingVerdictText));
  } catch {
    return { kind: 'failed' };
  }
}
