import type { BoundaryFlag, WinShare } from './types.js';

/** The flag comes from the two integers alone. */
export function boundaryFlag(numerator: number, denominator: number): BoundaryFlag {
  if (numerator === 0) return 'lower';
  if (numerator === denominator) return 'upper';
  return 'none';
}

export function makeWinShare(numerator: number, denominator: number): WinShare {
  return Object.freeze({ numerator, denominator, flag: boundaryFlag(numerator, denominator) });
}
