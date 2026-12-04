// @vitest-environment jsdom
// judge-door task 4: the sticky band lives in ArenaRoot and shows on every screen.
import { configureApiClient } from '@poppy/api-client';
import { cleanup, fireEvent, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ERROR_PANEL_TEST_IDS, HOME_TEST_IDS } from '../src/index.ts';
import { buildProblem, TEST_BASE_URL } from './fixtures/problems.ts';
import { statusBody } from './fixtures/renderHome.tsx';
import { renderArenaRoot, stubStatusFetch } from './fixtures/renderRoot.tsx';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function byId(container: HTMLElement, id: string): HTMLElement | null {
  return container.querySelector(`[data-testid="${id}"]`);
}

describe('StatusBand', () => {
  it('keeps the home-band and home-status ids', () => {
    expect(HOME_TEST_IDS.band).toBe('home-band');
    expect(HOME_TEST_IDS.status).toBe('home-status');
  });

  it.each(['/', '/join', '/vote/round-1', '/verdicts'])('renders exactly one band above the content at %s', async (path) => {
    stubStatusFetch();
    const { container, getByText } = renderArenaRoot(['/', '/join', '/vote/$roundId', '/verdicts'], path);
    await waitFor(() => expect(byId(container, HOME_TEST_IDS.status)).not.toBeNull());
    expect(container.querySelectorAll('[data-testid="home-band"]')).toHaveLength(1);
    const band = byId(container, HOME_TEST_IDS.band) as HTMLElement;
    expect(band.className).toContain('sticky');
    expect(band.textContent).toContain('poppy');
    const content = getByText(/^page /);
    expect(band.compareDocumentPosition(content) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(band.contains(content)).toBe(false);
  });

  it('shows the measured status line from the contract fixture', async () => {
    stubStatusFetch();
    const { container } = renderArenaRoot(['/']);
    await waitFor(() => expect(byId(container, HOME_TEST_IDS.status)).not.toBeNull());
    expect(byId(container, HOME_TEST_IDS.status)?.textContent).toContain('model spend $3.5 of $50 cap');
    expect(byId(container, HOME_TEST_IDS.status)?.textContent).toContain('12 runs completed');
  });

  it('shows an error panel with retry in the band, keeps the page, and recovers on retry', async () => {
    configureApiClient(TEST_BASE_URL);
    const problem = JSON.stringify(buildProblem('internal-error', 'req-band-0001', {}));
    let calls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(() => {
        calls += 1;
        return Promise.resolve(
          calls === 1
            ? new Response(problem, { status: 500, headers: { 'content-type': 'application/problem+json' } })
            : new Response(JSON.stringify(statusBody()), { status: 200, headers: { 'content-type': 'application/json' } }),
        );
      }),
    );
    const { container, getByText } = renderArenaRoot(['/']);
    await waitFor(() => expect(byId(container, ERROR_PANEL_TEST_IDS.panel)).not.toBeNull());
    const band = byId(container, HOME_TEST_IDS.band) as HTMLElement;
    expect(band.contains(byId(container, ERROR_PANEL_TEST_IDS.panel))).toBe(true);
    expect(getByText('page /')).toBeTruthy();
    fireEvent.click(byId(container, ERROR_PANEL_TEST_IDS.retry) as HTMLElement);
    await waitFor(() => expect(byId(container, HOME_TEST_IDS.status)).not.toBeNull());
    expect(byId(container, ERROR_PANEL_TEST_IDS.panel)).toBeNull();
  });
});
