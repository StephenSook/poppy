// @vitest-environment jsdom
import { cleanup, waitFor } from '@testing-library/react';
import * as fc from 'fast-check';
import { afterEach, describe, it, expect } from 'vitest';
import { ERROR_PANEL_TEST_IDS, REVEAL_PENDING_TEXT, revealAvailabilityFrom, transition } from '../src/index.ts';
import { useRevealContext } from '../src/hooks/useRevealContext.ts';
import { clearSessionToken } from '../src/session.ts';
import { contractProblemArb } from './fixtures/problems.ts';
import { SEAT_DONE_ROUND_ID, renderSeatDone, revealBody, revealCalls } from './fixtures/renderSeatDone.tsx';

const WAIT = { timeout: 10_000 } as const;

afterEach(() => {
  cleanup();
  clearSessionToken();
});

describe('Seat done properties', () => {
  // Feature: vote-ui, Property 16 (updated for judge-door Requirement 5.1: availability is read from the response shape)
  it('Feature: vote-ui, Property 16: availability passed to transition comes from the response shape, never computed elsewhere', () => {
    // **Validates: Requirements 5.1, 5.2, 5.3**
    fc.assert(
      fc.property(fc.anything(), (response) => {
        const context = useRevealContext(response);
        expect(context.availability).toBe(revealAvailabilityFrom(response));
        expect(context.voterKind).toBe('counted');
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

  const ballotArb = fc.record({
    choice: fc.constantFrom('left', 'right', 'tie'),
    pairId: fc.string({ minLength: 1, maxLength: 20 }),
    workflowOutputId: fc.string({ minLength: 1, maxLength: 20 }),
  });
  const responseArb = fc.oneof(
    fc.constant({ available: false } as const),
    fc.array(ballotArb, { maxLength: 4 }).map((ballots) => ({ available: true, ballots }) as const),
  );

  it('Feature: judge-door, Property 21: seat reveal rendering is a pure function of its response', async () => {
    // **Validates: Requirements 5.4, 5.5, 5.6, 5.7**
    await fc.assert(
      fc.asyncProperty(responseArb, async (response) => {
        const { container, client, unmount } = renderSeatDone(
          `/seat-done/${SEAT_DONE_ROUND_ID}?reveal=1`,
          revealBody(response),
        );
        try {
          await waitFor(() => {
            expect(revealCalls).toHaveLength(1);
            expect(client.isFetching()).toBe(0);
          }, WAIT);
          const view = container.querySelector('[data-testid="reveal-view"]');
          const rows = [...container.querySelectorAll('[data-testid="reveal-row"]')];
          if (!response.available) {
            expect(view?.getAttribute('data-state')).toBe('reveal-pending');
            expect(view?.textContent).toBe(REVEAL_PENDING_TEXT);
            expect(rows).toHaveLength(0);
          } else {
            expect(view?.getAttribute('data-state')).toBe('reveal-shown');
            expect(rows.map((row) => row.textContent)).toEqual(
              response.ballots.map((b) => `${b.choice}${b.workflowOutputId}`),
            );
          }
        } finally {
          unmount();
        }
      }),
      { numRuns: 100 },
    );
  }, 600_000);

  it('Feature: judge-door, Property 22: a failed seat reveal never shows pending', async () => {
    // **Validates: Requirements 5.8**
    await fc.assert(
      fc.asyncProperty(contractProblemArb, async (problem) => {
        const { container, unmount } = renderSeatDone(`/seat-done/${SEAT_DONE_ROUND_ID}?reveal=1`, {
          status: (problem as { status: number }).status,
          body: JSON.stringify(problem),
          contentType: 'application/problem+json',
        });
        try {
          await waitFor(() => {
            expect(container.querySelector(`[data-testid="${ERROR_PANEL_TEST_IDS.panel}"]`)).not.toBeNull();
          }, WAIT);
          expect(container.querySelector(`[data-testid="${ERROR_PANEL_TEST_IDS.retry}"]`)).not.toBeNull();
          expect(container.querySelector('[data-testid="reveal-view"]')).toBeNull();
          expect(container.textContent).not.toContain(REVEAL_PENDING_TEXT);
        } finally {
          unmount();
        }
      }),
      { numRuns: 100 },
    );
  }, 600_000);
});
