// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { revealAvailabilityFrom, useRevealContext } from '../src/hooks/useRevealContext.ts';
import { clearSessionToken, setSessionRole } from '../src/session.ts';

afterEach(clearSessionToken);

describe('revealAvailabilityFrom', () => {
  it('is false for available: false', () => {
    expect(revealAvailabilityFrom({ available: false, requestId: 'r' })).toBe(false);
  });

  it('is true for available: true, with and without ballots', () => {
    expect(revealAvailabilityFrom({ available: true, ballots: [], requestId: 'r' })).toBe(true);
    expect(
      revealAvailabilityFrom({
        available: true,
        ballots: [{ choice: 'left', pairId: 'p', workflowOutputId: 'w' }],
        requestId: 'r',
      }),
    ).toBe(true);
  });

  it('is true for a practice reveal with a non-empty workflowOutputId', () => {
    expect(revealAvailabilityFrom({ recorded: true, reveal: { workflowOutputId: 'w' } })).toBe(true);
  });

  it('is false for an empty workflowOutputId and for non-string ids', () => {
    expect(revealAvailabilityFrom({ reveal: { workflowOutputId: '' } })).toBe(false);
    expect(revealAvailabilityFrom({ reveal: { workflowOutputId: 1 } })).toBe(false);
    expect(revealAvailabilityFrom({ reveal: null })).toBe(false);
  });

  it('is false for null, undefined, primitives, arrays and unrelated shapes', () => {
    for (const value of [null, undefined, 0, 'available', true, [], [{ available: true }], { availability: true }]) {
      expect(revealAvailabilityFrom(value)).toBe(false);
    }
  });

  it('is false when available is the string "true"', () => {
    expect(revealAvailabilityFrom({ available: 'true' })).toBe(false);
  });
});

describe('useRevealContext', () => {
  it('is counted when no role is stored', () => {
    expect(useRevealContext(undefined)).toEqual({ voterKind: 'counted', availability: false });
  });

  it('is counted for a voter role and practice for a judge role', () => {
    setSessionRole('voter');
    expect(useRevealContext({ available: true }).voterKind).toBe('counted');
    setSessionRole('judge');
    expect(useRevealContext({ available: true })).toEqual({ voterKind: 'practice', availability: true });
  });
});
