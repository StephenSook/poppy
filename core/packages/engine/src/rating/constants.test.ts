import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RESAMPLE_COUNT,
  GATE_PERCENTILES_BP,
  MAX_RESAMPLE_COUNT,
  MAX_RESAMPLE_DRAWS,
  PERCENTILE_METHOD,
} from './constants.js';

describe('rating constants', () => {
  it('has the resample count bounds', () => {
    expect(DEFAULT_RESAMPLE_COUNT).toBe(1000);
    expect(MAX_RESAMPLE_COUNT).toBe(100000);
    expect(MAX_RESAMPLE_DRAWS).toBe(10_000_000);
  });

  it('names the percentile method', () => {
    expect(PERCENTILE_METHOD).toBe('hyndman-fan-1');
  });

  it('uses 250 and 9750 for attempt 1, and 125 and 9875 for attempt 2', () => {
    expect(GATE_PERCENTILES_BP[1]).toEqual({ lower: 250, upper: 9750 });
    expect(GATE_PERCENTILES_BP[2]).toEqual({ lower: 125, upper: 9875 });
  });

  it('has exactly the attempt keys 1 and 2', () => {
    expect(Object.keys(GATE_PERCENTILES_BP)).toEqual(['1', '2']);
  });

  it('keeps every percentile an integer strictly between 0 and 10000', () => {
    for (const { lower, upper } of Object.values(GATE_PERCENTILES_BP)) {
      for (const bp of [lower, upper]) {
        expect(Number.isInteger(bp)).toBe(true);
        expect(bp).toBeGreaterThan(0);
        expect(bp).toBeLessThan(10000);
      }
      expect(lower).toBeLessThan(upper);
    }
  });

  it('is frozen at every level', () => {
    expect(Object.isFrozen(GATE_PERCENTILES_BP)).toBe(true);
    expect(Object.isFrozen(GATE_PERCENTILES_BP[1])).toBe(true);
    expect(Object.isFrozen(GATE_PERCENTILES_BP[2])).toBe(true);
  });
});
