import { configureApiClient, GetV1Arenas200Response } from '@poppy/api-client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider, createMemoryHistory, createRootRoute, createRoute, createRouter } from '@tanstack/react-router';
import { render } from '@testing-library/react';
import { createElement } from 'react';
import { vi } from 'vitest';
import { HomeScreen, type ArenaConfig } from '../../src/index.ts';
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
  readonly arenaKind?: string;
}

/**
 * Builds a GET /v1/arenas body. The contract part is parsed with the generated Zod schema first.
 * `arenaKind` is not in the contract yet, so it is added to the items after that parse.
 */
export function arenasBody(items: readonly ArenaFixtureItem[]): unknown {
  const parsed = GetV1Arenas200Response.parse({
    arenas: items.map(({ arenaKind: _kind, ...rest }) => rest),
    requestId: 'req-home-0001',
  });
  return { ...parsed, arenas: parsed.arenas.map((item, i) => ({ ...item, ...(items[i]?.arenaKind === undefined ? {} : { arenaKind: items[i]?.arenaKind }) })) };
}

export function stubArenasResponse(status: number, body: string, contentType = 'application/json'): void {
  configureApiClient(TEST_BASE_URL);
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response(body, { status, headers: { 'content-type': contentType } }))),
  );
}

/** Renders HomeScreen at "/" inside a router that also has /join and /verdicts routes. */
export function renderHome(config: ArenaConfig = TEST_CONFIG) {
  const root = createRootRoute();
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
  const router = createRouter({
    routeTree: root.addChildren([home, join, verdicts]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    createElement(QueryClientProvider, { client }, createElement(RouterProvider, { router })),
  );
}
