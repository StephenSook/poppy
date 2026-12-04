// @vitest-environment jsdom
import * as fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';
import { revealAvailabilityFrom, useRevealContext } from '../src/hooks/useRevealContext.ts';
import { clearSessionToken, setSessionRole } from '../src/session.ts';

afterEach(clearSessionToken);

/** Independent statement of the rule, written from the requirement text. */
function expectedAvailability(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as { available?: unknown; reveal?: unknown };
  if (v.available === true) return true;
  if (typeof v.reveal !== 'object' || v.reveal === null) return false;
  const id = (v.reveal as { workflowOutputId?: unknown }).workflowOutputId;
  return typeof id === 'string' && id !== '';
}

const documentedShapes = fc.oneof(
  fc.record({ available: fc.boolean(), requestId: fc.string() }),
  fc.record({ available: fc.constant(true), ballots: fc.array(fc.anything()) }),
  fc.record({ reveal: fc.record({ workflowOutputId: fc.string() }) }),
  fc.record({ reveal: fc.anything() }),
);

describe('reveal context properties', () => {
  it('Feature: judge-door, Property 18: availability is computed from the response shape alone', () => {
    // **Validates: Requirements 5.1**
    fc.assert(
      fc.property(fc.oneof(fc.anything(), documentedShapes), (value) => {
        expect(revealAvailabilityFrom(value)).toBe(expectedAvailability(value));
      }),
      { numRuns: 200 },
    );
  });

  it('Feature: judge-door, Property 19: voter kind follows the stored session role', () => {
    // **Validates: Requirements 5.2**
    fc.assert(
      fc.property(fc.constantFrom('judge', 'voter', null), fc.anything(), (role, response) => {
        clearSessionToken();
        if (role !== null) setSessionRole(role);
        const context = useRevealContext(response);
        expect(context.voterKind).toBe(role === 'judge' ? 'practice' : 'counted');
        expect(context.availability).toBe(expectedAvailability(response));
      }),
      { numRuns: 100 },
    );
  });
});
