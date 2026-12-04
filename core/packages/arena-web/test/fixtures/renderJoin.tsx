import { PostV1InvitationsRedeem200Response, configureApiClient } from '@poppy/api-client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  useParams,
} from '@tanstack/react-router';
import { render } from '@testing-library/react';
import { createElement, type ReactElement } from 'react';
import { vi } from 'vitest';
import { JoinScreen, JudgeDoorScreen } from '../../src/index.ts';
import { TEST_BASE_URL } from './problems.ts';

/** A redeem body, parsed with the contract's generated Zod schema first. */
export function redeemBody(sessionToken: string, role: 'voter' | 'judge' = 'voter'): unknown {
  return PostV1InvitationsRedeem200Response.parse({
    expiresAt: '2030-01-01T00:00:00Z',
    requestId: 'req-join-0001',
    role,
    sessionToken,
  });
}

export function stubRedeemResponse(status: number, body: string, contentType = 'application/json'): void {
  configureApiClient(TEST_BASE_URL);
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response(body, { status, headers: { 'content-type': contentType } }))),
  );
}

export const VOTE_MARKER_ID = 'vote-route-marker';
export const PRACTICE_MARKER_ID = 'practice-route-marker';

function VoteMarker() {
  const { roundId } = useParams({ strict: false });
  return createElement('p', { 'data-testid': VOTE_MARKER_ID }, roundId);
}

function PracticeMarker() {
  const { roundId } = useParams({ strict: false });
  return createElement('p', { 'data-testid': PRACTICE_MARKER_ID }, roundId);
}

function renderScreen(path: '/join' | '/judge', screen: () => ReactElement | null, searchStr: string) {
  const root = createRootRoute();
  const entry = createRoute({ getParentRoute: () => root, path, component: screen });
  const vote = createRoute({ getParentRoute: () => root, path: '/vote/$roundId', component: VoteMarker });
  const practice = createRoute({
    getParentRoute: () => root,
    path: '/practice/$roundId',
    component: PracticeMarker,
  });
  const home = createRoute({ getParentRoute: () => root, path: '/', component: () => createElement('p', null, 'home') });
  const history = createMemoryHistory({ initialEntries: [`${path}${searchStr}`] });
  const router = createRouter({ routeTree: root.addChildren([entry, vote, practice, home]), history });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const result = render(createElement(QueryClientProvider, { client }, createElement(RouterProvider, { router })));
  return { ...result, router, history };
}

/** Renders JoinScreen at /join with the given raw query string, beside the vote and practice routes. */
export function renderJoin(searchStr = '') {
  return renderScreen('/join', JoinScreen, searchStr);
}

/** Renders JudgeDoorScreen at /judge with the given raw query string. */
export function renderJudgeDoor(searchStr = '') {
  return renderScreen('/judge', JudgeDoorScreen, searchStr);
}
