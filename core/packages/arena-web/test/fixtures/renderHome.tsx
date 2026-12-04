import { configureApiClient, GetV1Arenas200Response, GetV1Status200Response } from '@poppy/api-client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider, createMemoryHistory, createRootRoute, createRoute, createRouter } from '@tanstack/react-router';
import { render } from '@testing-library/react';
import { createElement } from 'react';
import { vi } from 'vitest';
import { ArenaRoot, HomeScreen, type ArenaConfig } from '../../src/index.ts';
import { TEST_BASE_URL } from './problems.ts';

export const TEST_CONFIG: ArenaConfig = {
  heading: 'A heading',
  statusLine: 'A status line',
  outputKind: 'html',
  arenaKind: 'design',
};

export interface ArenaFixtureItem {
  readonly arenaId: string;
  readonly currentRoundId: string | null;
  readonly name: string;
  readonly seeded: boolean;
  readonly summary: string;
  readonly arenaKind: string;
}

/** Builds a GET /v1/arenas body, parsed with the generated Zod schema so it matches the contract. */
export function arenasBody(items: readonly ArenaFixtureItem[]): unknown {
  return GetV1Arenas200Response.parse({ arenas: items, requestId: 'req-home-0001' });
}

export function stubArenasResponse(status: number, body: string, contentType = 'application/json'): void {
  configureApiClient(TEST_BASE_URL);
  vi.stubGlobal(
    'fetch',
    vi.fn((input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('/v1/status')) {
        return Promise.resolve(
          new Response(JSON.stringify(statusBody()), { status: 200, headers: { 'content-type': 'application/json' } }),
        );
      }
      return Promise.resolve(new Response(body, { status, headers: { 'content-type': contentType } }));
    }),
  );
}

export interface StatusFixture {
  readonly usedUsd: number | null;
  readonly capUsd: number;
  readonly count: number | null;
}

export const DEFAULT_STATUS_FIXTURE: StatusFixture = { usedUsd: 3.5, capUsd: 50, count: 12 };

/** Builds a GET /v1/status body, parsed with the generated Zod schema first. */
export function statusBody(fixture: StatusFixture = DEFAULT_STATUS_FIXTURE) {
  return GetV1Status200Response.parse({
    lastBatchAt: { at: null, evidence: 'test fixture' },
    modelBudget: { capUsd: fixture.capUsd, evidence: 'test fixture', usedUsd: fixture.usedUsd },
    requestId: 'req-status-0001',
    runsCompleted: { count: fixture.count, evidence: 'test fixture' },
  });
}

/** Renders HomeScreen at "/" under ArenaRoot (which holds the status band), beside /join and /verdicts. */
export function renderHome(config: ArenaConfig = TEST_CONFIG, client?: QueryClient) {
  const root = createRootRoute({ component: ArenaRoot });
  const home = createRoute({
    getParentRoute: () => root,
    path: '/',
    component: () => createElement(HomeScreen, { config }),
  });
  const join = createRoute({ getParentRoute: () => root, path: '/join', component: () => createElement('p', null, 'join') });
  const verdicts = createRoute({
    getParentRoute: () => root,
    path: '/verdicts',
    component: () => createElement('p', null, 'verdicts'),
  });
  const judge = createRoute({ getParentRoute: () => root, path: '/judge', component: () => createElement('p', null, 'judge') });
  const router = createRouter({
    routeTree: root.addChildren([home, join, verdicts, judge]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  });
  const queryClient = client ?? new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    createElement(QueryClientProvider, { client: queryClient }, createElement(RouterProvider, { router })),
  );
}
