import type { SeededGenerator } from '../random.js';

/** 2^32 as a literal. The exact-math rule bans the exponent operator. */
const TWO_POW_32 = 4294967296;

/**
 * One task index in [0, taskCount). Rejection sampling on nextUint32 alone, so
 * there is no modulo bias. nextInt is never used. A rejected draw consumes a
 * call and no slot. For taskCount 1 the limit is 2^32 and nothing is rejected.
 */
export function drawTaskIndex(gen: SeededGenerator, taskCount: number): number {
  const limit = TWO_POW_32 - (TWO_POW_32 % taskCount);
  for (;;) {
    const u = gen.nextUint32();
    if (u < limit) return u % taskCount;
  }
}

/**
 * Multiplicities of every resample, flattened as [resample][task] into one
 * Int32Array of length resampleCount x taskCount. Resamples are drawn in
 * ascending index and slots in ascending order, so the draws depend only on
 * the generator, the task count and the resample count.
 */
export function drawMultiplicities(
  gen: SeededGenerator,
  taskCount: number,
  resampleCount: number,
): Int32Array {
  const mult = new Int32Array(resampleCount * taskCount);
  for (let r = 0; r < resampleCount; r++) {
    const base = r * taskCount;
    for (let s = 0; s < taskCount; s++) {
      const index = base + drawTaskIndex(gen, taskCount);
      mult[index] = (mult[index] as number) + 1;
    }
  }
  return mult;
}
