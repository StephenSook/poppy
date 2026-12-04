// @vitest-environment jsdom
import { cleanup, waitFor } from '@testing-library/react';
import * as fc from 'fast-check';
import { afterEach, describe, it, expect } from 'vitest';
import { REVEAL_PENDING_TEXT, revealAvailabilityFrom, transition } from '../src/index.ts';
import { useRevealContext } from '../src/hooks/useRevealContext.ts';
import { SEAT_DONE_ROUND_ID, renderSeatDone } from './fixtures/renderSeatDone.tsx';

const WAIT = { timeout: 10_000 } as const;

afterEach(cleanup);

describe('Seat done properties', () => {
  // Feature: vote-ui, Property 16
  it('Feature: vote-ui, Property 16: availability passed to transition is the API boolean, never computed', () => {
    // **Validates: Requirements 5.1, 5.2, 5.3**
    fc.assert(
      fc.property(fc.anything(), (response) => {
        // No contract response carries availability yet, so the seam yields false for any input.
        expect(revealAvailabilityFrom(response)).toBe(false);
        const context = useRevealContext(response);
        expect(context).toEqual({ voterKind: 'counted', availability: false });
      }),
      { numRuns: 100 },
    );
  });

  // Feature: vote-ui, Property 17
  it('Feature: vote-ui, Property 17: reveal view state equals transition() output', async () => {
    // **Validates: Requirements 5.4, 5.5**
    await fc.assert(
      fc.asyncProperty(fc.constantFrom('1', '1&x=2'), async (query) => {
        const { container, unmount } = renderSeatDone(`/seat-done/${SEAT_DONE_ROUND_ID}?reveal=${query}`);
        try {
          const expected = transition('seat-done', {
            type: 'OPEN_REVEAL_LINK',
            context: useRevealContext(undefined),
          });
          await waitFor(() => {
            const view = container.querySelector('[data-testid="reveal-view"]');
            expect(view?.getAttribute('data-state')).toBe(expected);
            if (expected === 'reveal-pending') expect(view?.textContent).toBe(REVEAL_PENDING_TEXT);
          }, WAIT);
        } finally {
          unmount();
        }
      }),
      { numRuns: 100 },
    );
  }, 600_000);
});
