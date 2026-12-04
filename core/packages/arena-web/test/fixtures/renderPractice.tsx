// Practice_Screen harness. Every response body is parsed with the contract's generated Zod
// schemas before it is served. The stub sits at fetch, so the screen runs through the real client,
// hooks and mutator. The values are synthetic test data, not real votes, users or results.
import {
  GetV1RoundsRoundIdPracticeNextPair200Response,
  PostV1RoundsRoundIdPracticeBallots200Response,
  PostV1RoundsRoundIdPracticeBallotsBody,
  configureApiClient,
} from '@poppy/api-client';
import { problemSchema } from '@poppy/contract';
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
import {
  PRACTICE_SEEN_EVERY_PAIR_TEXT,
  PracticeScreen,
  setJudgeSessionToken,
  type ArenaConfig,
  type OutputKind,
} from '../../src/index.ts';
import { buildProblem, TEST_BASE_URL } from './problems.ts';

export const PRACTICE_ROUND_ID = 'round-practice-1';
export const JUDGE_MARKER_ID = 'judge-route-marker';
export const HOME_MARKER_ID = 'home-route-marker';
export const PRACTICE_WAIT = { timeout: 10_000 } as const;

export function practiceConfig(outputKind: OutputKind): ArenaConfig {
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

export interface PracticePair {
  readonly pairId: string;
  readonly ballotToken: string;
  readonly leftOutput: string;
  readonly rightOutput: string;
  readonly leftOutputId: string;
  readonly rightOutputId: string;
}

export const SAMPLE_PRACTICE_PAIR: PracticePair = {
  pairId: 'practice-pair-1',
  ballotToken: 'practice-ballot-token-1',
  leftOutput: 'Practice left text',
  rightOutput: 'Practice right text',
  leftOutputId: 'practice-output-left-1',
  rightOutputId: 'practice-output-right-1',
};

export function practicePairBody(pair: PracticePair): unknown {
  return GetV1RoundsRoundIdPracticeNextPair200Response.parse({
    ballotToken: pair.ballotToken,
    pair: {
      leftOutput: pair.leftOutput,
      leftOutputId: pair.leftOutputId,
      pairId: pair.pairId,
      rightOutput: pair.rightOutput,
      rightOutputId: pair.rightOutputId,
    },
    requestId: 'req-practice-pair-1',
  });
}

export function practiceBallotBody(workflowOutputId: string): unknown {
  return PostV1RoundsRoundIdPracticeBallots200Response.parse({
    recorded: true,
    requestId: 'req-practice-ballot-1',
    reveal: { workflowOutputId },
  });
}

/** A not-found problem with a chosen detail, parsed with the contract's problem schema. */
export function notFoundBody(detail: string): unknown {
  const base = buildProblem('not-found', 'req-practice-404', {}) as Record<string, unknown>;
  return problemSchema('not-found').parse({ ...base, detail });
}

export function exhaustedBody(): unknown {
  return notFoundBody(PRACTICE_SEEN_EVERY_PAIR_TEXT);
}

export interface Call {
  readonly method: string;
  readonly path: string;
  readonly headers: Record<string, string>;
  readonly body: unknown;
}

type Route = 'nextPair' | 'ballots';

function routeOf(method: string, path: string): Route | null {
  const base = `/v1/rounds/${PRACTICE_ROUND_ID}/practice/`;
  if (!path.startsWith(base)) return null;
  const rest = path.slice(base.length);
  if (method === 'GET' && rest === 'next-pair') return 'nextPair';
  if (method === 'POST' && rest === 'ballots') return 'ballots';
  return null;
}

/**
 * A scripted server at the fetch boundary. A request with an empty queue is recorded in
 * `unexpected` and never answered.
 */
export class PracticeServer {
  readonly calls: Call[] = [];
  readonly unexpected: string[] = [];
  readonly queues: Record<Route, (Reply | Promise<Reply>)[]> = { nextPair: [], ballots: [] };

  push(route: Route, ...replies: (Reply | Promise<Reply>)[]): this {
    this.queues[route].push(...replies);
    return this;
  }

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

/** Parses a ballot request body with the contract's own schema. */
export function parseBallotBody(body: unknown): unknown {
  return PostV1RoundsRoundIdPracticeBallotsBody.parse(body);
}

/** Renders PracticeScreen at /practice/ROUND beside marker routes for the judge door and Home. */
export function renderPractice(
  config: ArenaConfig,
  token = 'synthetic-session-token',
  client = newPracticeClient(),
) {
  setJudgeSessionToken(token);
  const root = createRootRoute();
  const practice = createRoute({
    getParentRoute: () => root,
    path: '/practice/$roundId',
    component: () =>
      createElement(PracticeScreen, { roundId: practice.useParams().roundId, config }),
  });
  const judge = createRoute({
    getParentRoute: () => root,
    path: '/judge',
    component: () => createElement('p', { 'data-testid': JUDGE_MARKER_ID }, 'judge'),
  });
  const home = createRoute({
    getParentRoute: () => root,
    path: '/',
    component: () => createElement('p', { 'data-testid': HOME_MARKER_ID }, 'home'),
  });
  const router = createRouter({
    routeTree: root.addChildren([practice, judge, home]),
    history: createMemoryHistory({ initialEntries: [`/practice/${PRACTICE_ROUND_ID}`] }),
  });
  const result = render(createElement(QueryClientProvider, { client }, createElement(RouterProvider, { router })));
  return { ...result, router, client };
}

/** A query client like the app's, without retries. Pass one in to share a cache across renders. */
export function newPracticeClient(): QueryClient {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false }, mutations: { retry: false } },
  });
}

export function practiceState(container: HTMLElement): string | null {
  return container.querySelector('[data-testid="practice-screen"]')?.getAttribute('data-state') ?? null;
}

export function pressPracticeKey(key: string): void {
  document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
}
