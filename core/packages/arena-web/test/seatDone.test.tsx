// @vitest-environment jsdom
import { cleanup, fireEvent, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { REVEAL_PENDING_TEXT, SEAT_DONE_TEXT, revealAvailabilityFrom } from '../src/index.ts';
import { SEAT_DONE_ROUND_ID, renderSeatDone } from './fixtures/renderSeatDone.tsx';

const WAIT = { timeout: 10_000 } as const;

afterEach(cleanup);

describe('Seat_Done_Screen', () => {
  it('shows the thank-you text and the reveal link, and no reveal view yet', async () => {
    const { container } = renderSeatDone();
    await waitFor(() => expect(container.textContent).toContain(SEAT_DONE_TEXT), WAIT);
    const link = container.querySelector('[data-testid="reveal-link"]');
    expect(link).not.toBeNull();
    expect(link?.getAttribute('href')).toContain(`/seat-done/${SEAT_DONE_ROUND_ID}`);
    expect(link?.getAttribute('href')).toContain('reveal=1');
    expect(container.querySelector('[data-testid="reveal-view"]')).toBeNull();
  });

  it('gives "pending" when there is no availability signal, after following the link', async () => {
    const { container } = renderSeatDone();
    await waitFor(() => expect(container.querySelector('[data-testid="reveal-link"]')).not.toBeNull(), WAIT);
    fireEvent.click(container.querySelector('[data-testid="reveal-link"]') as HTMLElement);
    await waitFor(() => {
      const view = container.querySelector('[data-testid="reveal-view"]');
      expect(view?.getAttribute('data-state')).toBe('reveal-pending');
      expect(view?.textContent).toBe(REVEAL_PENDING_TEXT);
    }, WAIT);
  });

  it('keeps the reveal view on a reload of the bookmarked address', async () => {
    const { container } = renderSeatDone(`/seat-done/${SEAT_DONE_ROUND_ID}?reveal=1`);
    await waitFor(
      () =>
        expect(container.querySelector('[data-testid="reveal-view"]')?.getAttribute('data-state')).toBe(
          'reveal-pending',
        ),
      WAIT,
    );
  });

  it('revealAvailabilityFrom returns false today', () => {
    expect(revealAvailabilityFrom(undefined)).toBe(false);
    expect(revealAvailabilityFrom({ availability: true })).toBe(false);
  });
});
