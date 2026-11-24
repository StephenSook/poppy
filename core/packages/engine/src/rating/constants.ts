export const DEFAULT_RESAMPLE_COUNT = 1000;
export const MAX_RESAMPLE_COUNT = 100000;

/**
 * The most draws one verdict may ask for: resampleCount times the number of task ids. It bounds
 * the multiplicity table drawMultiplicities builds, which holds one Int32 per draw.
 */
export const MAX_RESAMPLE_DRAWS = 10_000_000;

/**
 * Gate percentiles in basis points (percentage x 100), so every stored number is an integer.
 * Attempt 1 uses 2.5 and 97.5. Attempt 2 uses 1.25 and 98.75.
 */
export const GATE_PERCENTILES_BP = Object.freeze({
  1: Object.freeze({ lower: 250, upper: 9750 }),
  2: Object.freeze({ lower: 125, upper: 9875 }),
} as const);

export const PERCENTILE_METHOD = 'hyndman-fan-1' as const;
