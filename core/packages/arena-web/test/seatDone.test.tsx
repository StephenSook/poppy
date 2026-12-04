// @vitest-environment jsdom
import { cleanup, fireEvent, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ERROR_PANEL_TEST_IDS,
  REVEAL_PENDING_TEXT,
  SEAT_DONE_TEXT,
  clearSessionToken,
  revealAvailabilityFrom,
  setSessionToken,
} from '../src/index.ts';
import { buildProblem } from './fixtures/problems.ts';
import { SEAT_DONE_ROUND_ID, renderSeatDone, revealBody, revealCalls } from './fixtures/renderSeatDone.tsx';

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

  it('revealAvailabilityFrom is false without an availability signal', () => {
    expect(revealAvailabilityFrom(undefined)).toBe(false);
    expect(revealAvailabilityFrom({ availability: true })).toBe(false);
  });

  it('sends no reveal request before the link is opened, then sends it with the session token', async () => {
    setSessionToken('synthetic-token');
    const { container } = renderSeatDone();
    await waitFor(() => expect(container.textContent).toContain(SEAT_DONE_TEXT), WAIT);
    expect(revealCalls).toHaveLength(0);
    fireEvent.click(container.querySelector('[data-testid="reveal-link"]') as HTMLElement);
    await waitFor(() => expect(revealCalls).toHaveLength(1), WAIT);
    expect(revealCalls[0]?.path).toBe(`/v1/rounds/${SEAT_DONE_ROUND_ID}/seat/reveal`);
    expect(revealCalls[0]?.headers['authorization']).toBe('Bearer synthetic-token');
    clearSessionToken();
  });

  it('keeps pending and shows no row while available is false', async () => {
    const { container } = renderSeatDone(`/seat-done/${SEAT_DONE_ROUND_ID}?reveal=1`);
    await waitFor(() => expect(revealCalls).toHaveLength(1), WAIT);
    const view = container.querySelector('[data-testid="reveal-view"]');
    expect(view?.getAttribute('data-state')).toBe('reveal-pending');
    expect(container.querySelectorAll('[data-testid="reveal-row"]')).toHaveLength(0);
  });

  it('shows one row per ballot, with choice text and workflowOutputId, when available', async () => {
    const ballots = [
      { choice: 'left', pairId: 'pair-a', workflowOutputId: 'wf-a' },
      { choice: 'tie', pairId: 'pair-b', workflowOutputId: 'wf-b' },
    ] as const;
    const { container } = renderSeatDone(
      `/seat-done/${SEAT_DONE_ROUND_ID}?reveal=1`,
      revealBody({ available: true, ballots }),
    );
    await waitFor(() => {
      expect(container.querySelector('[data-testid="reveal-view"]')?.getAttribute('data-state')).toBe(
        'reveal-shown',
      );
    }, WAIT);
    const rows = [...container.querySelectorAll('[data-testid="reveal-row"]')];
    expect(rows.map((row) => row.textContent)).toEqual(['leftwf-a', 'tiewf-b']);
    expect(container.textContent).not.toContain(REVEAL_PENDING_TEXT);
  });

  it('shows the Error_Panel with retry and no pending text when the reveal call fails', async () => {
    const problem = buildProblem('internal-error', 'req-reveal-err', {});
    const { container } = renderSeatDone(`/seat-done/${SEAT_DONE_ROUND_ID}?reveal=1`, {
      status: 500,
      body: JSON.stringify(problem),
      contentType: 'application/problem+json',
    });
    await waitFor(() => expect(container.querySelector(`[data-testid="${ERROR_PANEL_TEST_IDS.panel}"]`)).not.toBeNull(), WAIT);
    expect(container.querySelector(`[data-testid="${ERROR_PANEL_TEST_IDS.retry}"]`)).not.toBeNull();
    expect(container.textContent).not.toContain(REVEAL_PENDING_TEXT);
  });
});
