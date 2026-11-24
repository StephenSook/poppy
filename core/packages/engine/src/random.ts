import { engineError } from './errors.js';
import type { EngineError } from './errors.js';
import type { Result } from './types.js';

/** A seed is a non-empty string or a finite number. */
export type Seed = string | number;

/**
 * A small deterministic generator. State lives in the closure and moves only
 * when a method is called. The same seed gives the same sequence everywhere.
 */
export interface SeededGenerator {
  /** Next unsigned 32-bit integer. */
  nextUint32(): number;
  /** Next float in [0, 1). */
  nextFloat(): number;
  /** Next integer in [0, maxExclusive). maxExclusive must be a positive integer up to 2^32. */
  nextInt(maxExclusive: number): number;
}

function isSeed(value: unknown): value is Seed {
  if (typeof value === 'string') return value.length > 0;
  return typeof value === 'number' && Number.isFinite(value);
}

/** Fold a seed into a 32-bit state (FNV-1a over its text form, then a final mix). */
function seedToState(seed: Seed): number {
  const text = typeof seed === 'number' ? `n:${Object.is(seed, -0) ? '0' : String(seed)}` : `s:${seed}`;
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** Build a generator from a seed. A missing or unusable seed is a ValidationError. */
export function createGenerator(seed: unknown): Result<SeededGenerator, EngineError> {
  if (!isSeed(seed)) {
    return {
      ok: false,
      error: engineError('ValidationError', 'A seed is required to build a generator.', {
        field: 'seed',
        received: seed === undefined ? 'undefined' : seed === null ? 'null' : typeof seed,
      }),
    };
  }

  // mulberry32
  let state = seedToState(seed);
  const nextUint32 = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  };

  const generator: SeededGenerator = {
    nextUint32,
    nextFloat: () => nextUint32() / 0x100000000,
    nextInt: (maxExclusive: number) => {
      if (!Number.isInteger(maxExclusive) || maxExclusive < 1 || maxExclusive > 0x100000000) {
        throw new RangeError('maxExclusive must be an integer from 1 to 2^32');
      }
      return Math.floor((nextUint32() / 0x100000000) * maxExclusive);
    },
  };
  return { ok: true, value: generator };
}

/**
 * Operations that draw chance take a generator or a seed. Neither supplied is a
 * ValidationError. A supplied generator is used as is.
 */
export function resolveGenerator(input: {
  generator?: SeededGenerator | undefined;
  seed?: unknown;
}): Result<SeededGenerator, EngineError> {
  if (input.generator !== undefined && input.generator !== null) {
    return { ok: true, value: input.generator };
  }
  return createGenerator(input.seed);
}
