// Vote_Screen harness. Every response body is parsed with the contract's generated Zod schemas
// before it is served. The stub sits at fetch, so the screen runs through the real client, hooks
// and mutator. The values are synthetic test data, not real votes, users or results.
import {
  GetV1RoundsRoundIdSeatNextPair200Response,
  GetV1RoundsRoundIdSeatProgress200Response,
  PostV1RoundsRoundIdBallots200Response,
  PostV1RoundsRoundIdSeat200Response,
  configureApiClient,
} from '@poppy/api-client';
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
import { VoteScreen, setSessionToken, type ArenaConfig, type OutputKind } from '../../src/index.ts';
import { TEST_BASE_URL } from './problems.ts';

export const ROUND_ID = 'round-test-1';
export const SEAT_DONE_MARKER_ID = 'seat-done-route-marker';
export const JOIN_MARKER_ID = 'join-route-marker';

/** Generous wait for every async assertion, so slow machines do not flake. */
export const WAIT = { timeout: 10_000 } as const;

export function voteConfig(outputKind: OutputKind): ArenaConfig {
  return { heading: 'A heading', statusLine: 'A status line', outputKind };
}

export interface Reply {
  readonly status: number;
  readonly body: string;
  readonly contentType: string;
}

export function json(status: number, body: unknown, contentType = 'application/json'): Reply {
  return { status, body: JSON.stringify(body), contentType };
}

export function seatBody(): unknown {
  return PostV1RoundsRoundIdSeat200Response.parse({
    requestId: 'req-seat-0001',
    seat: { ballotCount: 4, castCount: 0, deadlineAt: '2030-01-01T00:00:00Z', status: 'open' },
  });
}

export interface PairFixture {
  readonly pairId: string;
  readonly ballotToken: string;
  readonly leftOutput: string;
  readonly rightOutput: string;
  readonly leftOutputId: string;
  readonly rightOutputId: string;
}

export function pairBody(pair: PairFixture): unknown {
  return GetV1RoundsRoundIdSeatNextPair200Response.parse({
    ballotToken: pair.ballotToken,
    pair: {
      leftOutput: pair.leftOutput,
      leftOutputId: pair.leftOutputId,
      pairId: pair.pairId,
      rightOutput: pair.rightOutput,
      rightOutputId: pair.rightOutputId,
    },
    requestId: 'req-pair-0001',
    status: 'pair',
  });
}

export function seatDoneBody(): unknown {
  return GetV1RoundsRoundIdSeatNextPair200Response.parse({ requestId: 'req-pair-0002', status: 'seat-done' });
}

export function recordedBody(): unknown {
  return PostV1RoundsRoundIdBallots200Response.parse({ recorded: true, requestId: 'req-ballot-0001' });
}

export function progressBody(castCount: number, ballotCount: number): unknown {
  return GetV1RoundsRoundIdSeatProgress200Response.parse({
    requestId: 'req-progress-0001',
    seat: { ballotCount, castCount, deadlineAt: '2030-01-01T00:00:00Z', status: 'open' },
  });
}

export const SAMPLE_PAIR: PairFixture = {
  pairId: 'pair-sample-1',
  ballotToken: 'ballot-token-sample-1',
  leftOutput: 'Left output text',
  rightOutput: 'Right output text',
  leftOutputId: 'output-id-left-1',
  rightOutputId: 'output-id-right-1',
};

export interface Call {
  readonly method: string;
  readonly path: string;
  readonly headers: Record<string, string>;
  readonly body: unknown;
}

type Route = 'seat' | 'nextPair' | 'ballots' | 'progress';

function routeOf(method: string, path: string): Route | null {
  const base = `/v1/rounds/${ROUND_ID}/`;
  if (!path.startsWith(base)) return null;
  const rest = path.slice(base.length);
  if (method === 'POST' && rest === 'seat') return 'seat';
  if (method === 'GET' && rest === 'seat/next-pair') return 'nextPair';
  if (method === 'POST' && rest === 'ballots') return 'ballots';
  if (method === 'GET' && rest === 'seat/progress') return 'progress';
  return null;
}

/**
 * A scripted server at the fetch boundary. Each route answers from its queue. A request with an
 * empty queue is recorded in `unexpected` and never answered, so a stray request changes nothing
 * on screen and fails the test that checks `unexpected`.
 */
export class FakeServer {
  readonly calls: Call[] = [];
  readonly unexpected: string[] = [];
  readonly queues: Record<Route, (Reply | Promise<Reply>)[]> = { seat: [], nextPair: [], ballots: [], progress: [] };

  push(route: Route, ...replies: (Reply | Promise<Reply>)[]): this {
    this.queues[route].push(...replies);
    return this;
  }

  /** Queues a reply that is sent only when the returned function is called. */
  hold(route: Route): (reply: Reply) => void {
    let release: (reply: Reply) => void = () => undefined;
    this.queues[route].push(
      new Promise<Reply>((resolve) => {
        release = resolve;
      }),
    );
    return (reply) => {
      release(reply);
    };
  }

  callsTo(route: Route): Call[] {
    return this.calls.filter((call) => routeOf(call.method, call.path) === route);
  }

  install(): void {
    configureApiClient(TEST_BASE_URL);
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init?: RequestInit) => {
        const method = init?.method ?? 'GET';
        const path = new URL(url).pathname;
        this.calls.push({
          method,
          path,
          headers: Object.fromEntries(new Headers(init?.headers).entries()),
          body: typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined,
        });
        const route = routeOf(method, path);
        const reply = route === null ? undefined : this.queues[route].shift();
        if (reply === undefined) {
          this.unexpected.push(`${method} ${path}`);
          return new Promise<Response>(() => undefined);
        }
        return Promise.resolve(reply).then(
          (r) => new Response(r.body, { status: r.status, headers: { 'content-type': r.contentType } }),
        );
      }),
    );
  }
}

/** Renders VoteScreen at /vote/ROUND_ID beside marker routes for Seat done and Join. */
export function renderVote(config: ArenaConfig, token = 'synthetic-session-token') {
  setSessionToken(token);
  const root = createRootRoute();
  const vote = createRoute({
    getParentRoute: () => root,
    path: '/vote/$roundId',
    component: () => createElement(VoteScreen, { roundId: vote.useParams().roundId, config }),
  });
  const seatDone = createRoute({
    getParentRoute: () => root,
    path: '/seat-done/$roundId',
    component: () => createElement('p', { 'data-testid': SEAT_DONE_MARKER_ID }, seatDone.useParams().roundId),
  });
  const join = createRoute({
    getParentRoute: () => root,
    path: '/join',
    component: () => createElement('p', { 'data-testid': JOIN_MARKER_ID }, 'join'),
  });
  const router = createRouter({
    routeTree: root.addChildren([vote, seatDone, join]),
    history: createMemoryHistory({ initialEntries: [`/vote/${ROUND_ID}`] }),
  });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false }, mutations: { retry: false } },
  });
  const result = render(createElement(QueryClientProvider, { client }, createElement(RouterProvider, { router })));
  return { ...result, router, client };
}

export function voteScreen(container: HTMLElement): HTMLElement | null {
  return container.querySelector('[data-testid="vote-screen"]');
}

export function stateOf(container: HTMLElement): string | null {
  return voteScreen(container)?.getAttribute('data-state') ?? null;
}

export function pressKey(key: string): void {
  document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
}
