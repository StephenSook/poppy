import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { gutterFor } from '../src/lib/gutter.ts';
import { THEME_TOKENS } from '../src/tokens.ts';

const BREAKPOINT = Number.parseInt(THEME_TOKENS['--breakpoint-desktop'], 10);

describe('gutterFor', () => {
  it('Feature: ui-polish, Property 1: gutter choice is a total, threshold-correct function of width', () => {
    // **Validates: Requirements 1.3**
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 4000 }), (width) => {
        const gutter = gutterFor(width);
        expect(gutter).toBe(width < BREAKPOINT ? '--grid-gutter-mobile' : '--grid-gutter-desktop');
      }),
      { numRuns: 200 },
    );
  });

  it('switches exactly at the breakpoint', () => {
    expect(gutterFor(BREAKPOINT - 1)).toBe('--grid-gutter-mobile');
    expect(gutterFor(BREAKPOINT)).toBe('--grid-gutter-desktop');
    expect(gutterFor(390)).toBe('--grid-gutter-mobile');
  });
});
