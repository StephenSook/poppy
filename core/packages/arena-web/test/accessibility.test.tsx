// @vitest-environment jsdom
// Task 13: focus on headings, live regions, reduced motion and lowercase "poppy".
import type { RatingVerdict } from '@poppy/engine/browser';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router';
import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import fc from 'fast-check';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ArenaRoot,
  REDUCED_MOTION_CLASS,
  SEAT_DONE_TEXT,
  SeatDoneScreen,
  VOTE_LABELS,
  VoteScreen,
  setSessionToken,
} from '../src/index.ts';
import { capitalisedBrand, capitalisedBrandPattern } from './fixtures/brandCase.ts';
import { renderHome, stubArenasResponse, arenasBody } from './fixtures/renderHome.tsx';
import { redeemBody, renderJoin, stubRedeemResponse } from './fixtures/renderJoin.tsx';
import { renderSeatDone } from './fixtures/renderSeatDone.tsx';
import {
  FIXTURE_ROUND_ID,
  jsonReply,
  listBody,
  renderVerdict,
  stubVerdictFetch,
  verdictArb,
  verdictBody,
} from './fixtures/renderVerdict.tsx';
import {
  FakeServer,
  ROUND_ID,
  SAMPLE_PAIR,
  WAIT,
  json,
  pairBody,
  progressBody,
  recordedBody,
  seatBody,
  seatDoneBody,
  stateOf,
  voteConfig,
} from './fixtures/renderVote.tsx';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

function activeHeading(): HTMLElement | null {
  const active = document.activeElement;
  return active instanceof HTMLElement && /^H[1-6]$/.test(active.tagName) ? active : null;
}

function sampleVerdict(): RatingVerdict {
  const [verdict] = fc.sample(verdictArb, { numRuns: 1, seed: 7 });
  if (verdict === undefined) throw new Error('no sample');
  return verdict;
}

/** Vote at /vote/ROUND_ID and the real Seat done screen, so focus can be checked after navigation. */
function renderVoteWithSeatDone() {
  setSessionToken('synthetic-session-token');
  const root = createRootRoute();
  const vote = createRoute({
    getParentRoute: () => root,
    path: '/vote/$roundId',
    component: () => createElement(VoteScreen, { roundId: vote.useParams().roundId, config: voteConfig('text') }),
  });
  const seatDone = createRoute({
    getParentRoute: () => root,
    path: '/seat-done/$roundId',
    component: () => createElement(SeatDoneScreen, { roundId: seatDone.useParams().roundId }),
  });
  const router = createRouter({
    routeTree: root.addChildren([vote, seatDone]),
    history: createMemoryHistory({ initialEntries: [`/vote/${ROUND_ID}`] }),
  });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false }, mutations: { retry: false } },
  });
  return render(createElement(QueryClientProvider, { client }, createElement(RouterProvider, { router })));
}

describe('heading focus', () => {
  it('Home focuses its heading on mount', async () => {
    stubArenasResponse(200, JSON.stringify(arenasBody([])));
    const { container } = renderHome();
    await waitFor(() => expect(container.querySelector('h1')).not.toBeNull());
    expect(document.activeElement).toBe(container.querySelector('h1'));
    expect(container.querySelector('h1')?.getAttribute('tabindex')).toBe('-1');
  });

  it('Join focuses its heading on mount', async () => {
    stubRedeemResponse(200, JSON.stringify(redeemBody('tok-0000000000000001')));
    const { container, findByLabelText } = renderJoin();
    await findByLabelText('Invitation code');
    expect(document.activeElement).toBe(container.querySelector('h1'));
  });

  it('Seat done focuses its heading on mount', async () => {
    const { container } = renderSeatDone();
    await waitFor(() => expect(container.querySelector('h1')).not.toBeNull());
    expect(document.activeElement).toBe(container.querySelector('h1'));
  });

  it('Verdict list and detail focus their heading on mount', async () => {
    stubVerdictFetch(() => jsonReply(listBody([], null)));
    const list = renderVerdict('/verdicts');
    await waitFor(() => expect(list.container.querySelector('h1')).not.toBeNull(), WAIT);
    expect(document.activeElement).toBe(list.container.querySelector('h1'));
    cleanup();

    stubVerdictFetch(() => jsonReply(verdictBody(sampleVerdict())));
    const detail = renderVerdict(`/verdicts/${FIXTURE_ROUND_ID}`);
    await waitFor(() => expect(detail.container.querySelector('h1')).not.toBeNull(), WAIT);
    expect(document.activeElement).toBe(detail.container.querySelector('h1'));
  });

  it('Vote focuses its heading on mount, and the Seat done heading after pair-ready to seat-done', async () => {
    new FakeServer()
      .push('seat', json(200, seatBody()))
      .push('nextPair', json(200, pairBody(SAMPLE_PAIR)), json(200, seatDoneBody()))
      .push('ballots', json(200, recordedBody()))
      .push('progress', json(200, progressBody(1, 4)))
      .install();
    const { container } = renderVoteWithSeatDone();
    await waitFor(() => expect(container.querySelector('h1')).not.toBeNull());
    expect(activeHeading()?.textContent).toBe('Pick the better one');

    await waitFor(() => expect(stateOf(container)).toBe('pair-ready'), WAIT);
    expect(activeHeading()?.textContent).toBe('Pick the better one');

    fireEvent.click(within(container).getByRole('button', { name: new RegExp(VOTE_LABELS.left) }));
    await waitFor(() => expect(stateOf(container)).toBe('recorded'), WAIT);
    expect(activeHeading()?.textContent).toBe('Pick the better one');

    await waitFor(() => expect(container.querySelector('[data-testid="seat-progress-count"]')).not.toBeNull(), WAIT);
    fireEvent.click(within(container).getByRole('button', { name: VOTE_LABELS.next }));
    await waitFor(() => expect(container.querySelector('h1')?.textContent).toBe(SEAT_DONE_TEXT), WAIT);
    await waitFor(() => expect(document.activeElement).toBe(container.querySelector('h1')), WAIT);
  });
});

describe('live regions', () => {
  it('seat-progress-count sits inside an aria-live polite wrapper', async () => {
    new FakeServer()
      .push('seat', json(200, seatBody()))
      .push('nextPair', json(200, pairBody(SAMPLE_PAIR)))
      .push('ballots', json(200, recordedBody()))
      .push('progress', json(200, progressBody(1, 4)))
      .install();
    const { container } = renderVoteWithSeatDone();
    await waitFor(() => expect(stateOf(container)).toBe('pair-ready'), WAIT);
    fireEvent.click(within(container).getByRole('button', { name: new RegExp(VOTE_LABELS.right) }));
    await waitFor(() => expect(container.querySelector('[data-testid="seat-progress-count"]')).not.toBeNull(), WAIT);
    const count = container.querySelector('[data-testid="seat-progress-count"]');
    expect(count?.textContent).toBe('1 of 4');
    expect(count?.closest('[aria-live="polite"]')).not.toBeNull();
  });

  it('verdict-label sits inside an aria-live polite wrapper', async () => {
    stubVerdictFetch(() => jsonReply(verdictBody(sampleVerdict())));
    const { container } = renderVerdict(`/verdicts/${FIXTURE_ROUND_ID}`);
    await waitFor(() => expect(container.querySelector('[data-testid="verdict-label"]')).not.toBeNull(), WAIT);
    for (const label of container.querySelectorAll('[data-testid="verdict-label"]')) {
      expect(label.closest('[aria-live="polite"]')).not.toBeNull();
    }
  });
});

describe('reduced motion', () => {
  function renderRoot() {
    const root = createRootRoute({ component: ArenaRoot });
    const index = createRoute({ getParentRoute: () => root, path: '/', component: () => createElement('p', null, 'x') });
    const router = createRouter({
      routeTree: root.addChildren([index]),
      history: createMemoryHistory({ initialEntries: ['/'] }),
    });
    return render(createElement(RouterProvider, { router }));
  }

  function stubMatchMedia(reduce: boolean): ReturnType<typeof vi.fn> {
    const matchMedia = vi.fn((query: string) => ({ matches: reduce && query.includes('reduce'), media: query }));
    vi.stubGlobal('matchMedia', matchMedia);
    return matchMedia;
  }

  it('sets the root class once when matchMedia reports reduce', async () => {
    const matchMedia = stubMatchMedia(true);
    const { findByTestId } = renderRoot();
    const root = await findByTestId('arena-root');
    expect(root.classList.contains(REDUCED_MOTION_CLASS)).toBe(true);
    expect(matchMedia).toHaveBeenCalledTimes(1);
    expect(matchMedia).toHaveBeenCalledWith('(prefers-reduced-motion: reduce)');
  });

  it('leaves the class off when matchMedia reports no preference', async () => {
    stubMatchMedia(false);
    const { findByTestId } = renderRoot();
    expect((await findByTestId('arena-root')).classList.contains(REDUCED_MOTION_CLASS)).toBe(false);
  });

  it('turns off smooth scroll and transitions under the class', async () => {
    stubMatchMedia(true);
    const { findByTestId } = renderRoot();
    await findByTestId('arena-root');
    const css = document.head.querySelector('style[data-arena-reduced-motion]')?.textContent ?? '';
    expect(css).toContain('scroll-behavior:auto');
    expect(css).toContain('transition-duration');
  });
});

describe('lowercase poppy', () => {
  it(`no screen text contains a capitalised "${capitalisedBrand()}"`, async () => {
    stubArenasResponse(200, JSON.stringify(arenasBody([])));
    const home = renderHome();
    await waitFor(() => expect(home.container.querySelector('[data-testid="home-empty"]')).not.toBeNull());
    expect(home.container.textContent).not.toMatch(capitalisedBrandPattern());
    cleanup();

    const seat = renderSeatDone();
    await waitFor(() => expect(seat.container.querySelector('h1')).not.toBeNull());
    expect(seat.container.textContent).not.toMatch(capitalisedBrandPattern());
    cleanup();

    stubVerdictFetch(() => jsonReply(verdictBody(sampleVerdict())));
    const verdict = renderVerdict(`/verdicts/${FIXTURE_ROUND_ID}`);
    await waitFor(() => expect(verdict.container.querySelector('[data-testid="verdict-block"]')).not.toBeNull(), WAIT);
    expect(verdict.container.textContent).not.toMatch(capitalisedBrandPattern());
  });
});
