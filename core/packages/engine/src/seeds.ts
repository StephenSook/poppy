import { engineError } from './errors.js';
import type { EngineError } from './errors.js';
import { createGenerator } from './random.js';
import type { Seed, SeededGenerator } from './random.js';
import type { Result } from './types.js';

declare const countedRoundSeedBrand: unique symbol;
declare const practiceSeedBrand: unique symbol;

/** The seed behind side assignment in a counted round. It stays on the server. */
export type CountedRoundSeed = Seed & { readonly [countedRoundSeedBrand]: true };

/**
 * The seed for practice pairs. It is a different kind from CountedRoundSeed, so
 * the type system rejects one where the other is expected.
 *
 * Caller duty (Requirement 13.3): a practice seed must never be derived from a
 * counted-round seed, by any function, hash or offset. The engine cannot check
 * derivation. It can only reject an exact match, see `createPracticeGenerator`.
 */
export type PracticeSeed = Seed & { readonly [practiceSeedBrand]: true };

function isSeedValue(value: unknown): value is Seed {
  if (typeof value === 'string') return value.length > 0;
  return typeof value === 'number' && Number.isFinite(value);
}

function brand<T>(kind: string, value: unknown): Result<T, EngineError> {
  if (!isSeedValue(value)) {
    return {
      ok: false,
      error: engineError('ValidationError', `A ${kind} is required.`, {
        field: kind,
        received: value === undefined ? 'undefined' : value === null ? 'null' : typeof value,
      }),
    };
  }
  return { ok: true, value: value as T };
}

/** Mark a seed as the seed of a counted round. */
export function countedRoundSeed(value: unknown): Result<CountedRoundSeed, EngineError> {
  return brand<CountedRoundSeed>('countedRoundSeed', value);
}

/** Mark a seed as a practice seed. */
export function practiceSeed(value: unknown): Result<PracticeSeed, EngineError> {
  return brand<PracticeSeed>('practiceSeed', value);
}

/**
 * The practice-pair path takes only a PracticeSeed. A practice seed equal to any
 * counted-round seed supplied for comparison is a ValidationError.
 */
export function createPracticeGenerator(
  seed: PracticeSeed,
  countedSeeds: readonly CountedRoundSeed[] = [],
): Result<SeededGenerator, EngineError> {
  const plain: Seed = seed;
  if (countedSeeds.some((counted) => (counted as Seed) === plain)) {
    return {
      ok: false,
      error: engineError(
        'ValidationError',
        'A practice seed must differ from every counted-round seed.',
        { field: 'practiceSeed' },
      ),
    };
  }
  return createGenerator(seed);
}
