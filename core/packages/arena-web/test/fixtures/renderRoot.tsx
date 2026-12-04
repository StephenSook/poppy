// ArenaRoot harness. The root now holds the status band, which needs a query client and a status
// reply. The body is parsed with the contract's generated Zod schema before it is served.
import { configureApiClient } from '@poppy/api-client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  type AnyRoute,
} from '@tanstack/react-router';
import { render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { vi } from 'vitest';
import { ArenaRoot } from '../../src/index.ts';
import { TEST_BASE_URL } from './problems.ts';
import { statusBody } from './renderHome.tsx';

/** Answers GET /v1/status with a parsed contract body. Every other request stays pending. */
export function stubStatusFetch(): void {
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
      return new Promise<Response>(() => undefined);
    }),
  );
}

/** Renders ArenaRoot with one page per path, each a paragraph, inside a query client. */
export function renderArenaRoot(paths: readonly string[] = ['/'], initial: string = paths[0] ?? '/') {
  const root = createRootRoute({ component: ArenaRoot });
  const children: AnyRoute[] = paths.map((path) =>
    createRoute({
      getParentRoute: () => root,
      path,
      component: (): ReactNode => createElement('p', null, `page ${path}`),
    }),
  );
  const router = createRouter({
    routeTree: root.addChildren(children),
    history: createMemoryHistory({ initialEntries: [initial] }),
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });
  return render(createElement(QueryClientProvider, { client }, createElement(RouterProvider, { router })));
}
