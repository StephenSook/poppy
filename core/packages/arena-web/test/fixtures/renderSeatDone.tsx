// Seat done harness. Renders SeatDoneScreen at its real route address. The reveal call is
// answered at fetch, so the screen runs through the real client, hooks and mutator. Every success
// body is parsed with the contract's generated Zod schema. Values are synthetic test data.
import { GetV1RoundsRoundIdSeatReveal200Response, configureApiClient } from '@poppy/api-client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router';
import { render } from '@testing-library/react';
import { createElement } from 'react';
import { vi } from 'vitest';
import { SeatDoneScreen } from '../../src/index.ts';
import { TEST_BASE_URL } from './problems.ts';

export const SEAT_DONE_ROUND_ID = 'round-test-1';

export interface RevealReply {
  readonly status: number;
  readonly body: string;
  readonly contentType: string;
}

/** A contract-valid reveal body. */
export function revealBody(
  response:
    | { readonly available: false }
    | {
        readonly available: true;
        readonly ballots: readonly { choice: 'left' | 'right' | 'tie'; pairId: string; workflowOutputId: string }[];
      },
): RevealReply {
  const parsed = GetV1RoundsRoundIdSeatReveal200Response.parse({ ...response, requestId: 'req-reveal-0001' });
  return { status: 200, body: JSON.stringify(parsed), contentType: 'application/json' };
}

/** Calls made to the reveal route since the last render. */
export const revealCalls: { method: string; path: string; headers: Record<string, string> }[] = [];

export function renderSeatDone(
  entry = `/seat-done/${SEAT_DONE_ROUND_ID}`,
  reply: RevealReply = revealBody({ available: false }),
  options: { readonly client?: QueryClient; readonly hold?: boolean } = {},
) {
  revealCalls.length = 0;
  configureApiClient(TEST_BASE_URL);
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      revealCalls.push({
        method: init?.method ?? 'GET',
        path: new URL(url).pathname,
        headers: Object.fromEntries(new Headers(init?.headers).entries()),
      });
      // A held reply never answers, so the screen stays on its pending request.
      if (options.hold === true) return new Promise<Response>(() => undefined);
      return Promise.resolve(
        new Response(reply.body, { status: reply.status, headers: { 'content-type': reply.contentType } }),
      );
    }),
  );
  const root = createRootRoute();
  const seatDone = createRoute({
    getParentRoute: () => root,
    path: '/seat-done/$roundId',
    component: () => createElement(SeatDoneScreen, { roundId: seatDone.useParams().roundId }),
  });
  const router = createRouter({
    routeTree: root.addChildren([seatDone]),
    history: createMemoryHistory({ initialEntries: [entry] }),
  });
  const client =
    options.client ??
    new QueryClient({
      defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false }, mutations: { retry: false } },
    });
  return {
    ...render(createElement(QueryClientProvider, { client }, createElement(RouterProvider, { router }))),
    router,
    client,
  };
}
