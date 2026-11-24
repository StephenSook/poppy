import { describe, expect, it } from 'vitest';
import { GATE_PERCENTILES_BP } from './constants.js';
import { isListed } from './compute.js';
import { boundFor, percentileIndex, rankFor } from './percentile.js';
import { makeWinShare } from './winShare.js';

// All fixtures here are synthetic numbers, not real votes or runs.

describe('percentileIndex (Hyndman-Fan type 1)', () => {
  it.each([
    [250, 24],
    [9750, 974],
    [125, 12],
    [9875, 987],
  ])('n = 1000, bp %i gives index %i', (bp, index) => {
    expect(percentileIndex(bp, 1000)).toBe(index);
  });

  it('n = 1 gives index 0 for every gate percentile', () => {
    for (const { lower, upper } of Object.values(GATE_PERCENTILES_BP)) {
      expect(percentileIndex(lower, 1)).toBe(0);
      expect(percentileIndex(upper, 1)).toBe(0);
    }
  });

  it('n = 4 gives lower index 0 and upper index 3', () => {
    expect(percentileIndex(250, 4)).toBe(0);
    expect(percentileIndex(9750, 4)).toBe(3);
    expect(percentileIndex(125, 4)).toBe(0);
    expect(percentileIndex(9875, 4)).toBe(3);
  });

  it('does not round up when bp x n is an exact multiple of 10000', () => {
    expect(percentileIndex(5000, 4)).toBe(1);
  });
});

describe('rankFor and boundFor', () => {
  const sorted = Int32Array.from([0, 2, 4, 6]);

  it('rankFor reads the numerator at the 0-based index', () => {
    expect(rankFor(sorted, 0)).toBe(0);
    expect(rankFor(sorted, 3)).toBe(6);
  });

  it('boundFor returns integers with a derived flag', () => {
    expect(boundFor(sorted, 250, 6)).toEqual({ numerator: 0, denominator: 6, flag: 'lower' });
    expect(boundFor(sorted, 9750, 6)).toEqual({ numerator: 6, denominator: 6, flag: 'upper' });
    expect(boundFor(Int32Array.from([3, 3, 3, 3]), 250, 6)).toEqual({
      numerator: 3,
      denominator: 6,
      flag: 'none',
    });
  });
});

describe('gate', () => {
  it('exactly one half is not listed', () => {
    expect(isListed(makeWinShare(3, 6))).toBe(false);
  });

  it('just above one half is listed', () => {
    expect(isListed(makeWinShare(4, 6))).toBe(true);
  });

  it('zero is not listed and all wins is listed', () => {
    expect(isListed(makeWinShare(0, 6))).toBe(false);
    expect(isListed(makeWinShare(6, 6))).toBe(true);
  });
});
