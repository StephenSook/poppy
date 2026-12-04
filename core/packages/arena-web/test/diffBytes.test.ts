import { describe, expect, it } from 'vitest';
import { firstDifference } from '../src/index.ts';

describe('firstDifference', () => {
  it('returns null for equal arrays, including two empty arrays', () => {
    expect(firstDifference(Uint8Array.of(1, 2, 3), Uint8Array.of(1, 2, 3))).toBeNull();
    expect(firstDifference(new Uint8Array(0), new Uint8Array(0))).toBeNull();
  });

  it('reports the first differing position and both bytes', () => {
    expect(firstDifference(Uint8Array.of(1, 2, 3, 4), Uint8Array.of(1, 9, 3, 8))).toEqual({
      position: 1,
      a: 2,
      b: 9,
    });
  });

  it('reports the end of the shorter array when one is a prefix of the other', () => {
    expect(firstDifference(Uint8Array.of(1, 2), Uint8Array.of(1, 2, 7))).toEqual({
      position: 2,
      a: null,
      b: 7,
    });
    expect(firstDifference(Uint8Array.of(1, 2, 5), Uint8Array.of(1, 2))).toEqual({
      position: 2,
      a: 5,
      b: null,
    });
  });

  it('prefers a differing byte inside the shared length over the length difference', () => {
    expect(firstDifference(Uint8Array.of(0, 1), Uint8Array.of(9, 1, 1))).toEqual({
      position: 0,
      a: 0,
      b: 9,
    });
  });
});
