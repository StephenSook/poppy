// @vitest-environment jsdom
import { SESSION_TOKEN_KEY } from '@poppy/arena-web';
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { arenaConfig } from '../arena.config.ts';
import { createAppRouter } from '../src/router.tsx';

afterEach(() => {
  cleanup();
});

// Home reads GET /v1/arenas. The cache holds an empty arena list and never goes stale, so no
// request is made and the screen shows its empty state.
function emptyArenasClient(): QueryClient {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  client.setQueryData(['/v1/arenas'], { arenas: [], requestId: 'req-root-0001' });
  return client;
}

async function renderRoot() {
  const router = createAppRouter(createMemoryHistory({ initialEntries: ['/'] }));
  await router.load();
  const view = render(
    <QueryClientProvider client={emptyArenasClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { router, ...view };
}

describe('writing shell root route', () => {
  it('renders exactly one heading and one status line from the config', async () => {
    const { container } = await renderRoot();
    const headings = container.querySelectorAll('h1,h2,h3,h4,h5,h6');
    expect(headings).toHaveLength(1);
    expect(headings[0]?.tagName).toBe('H1');
    expect(headings[0]?.textContent).toBe(arenaConfig.heading);
    const statuses = container.querySelectorAll('[role="status"]');
    expect(statuses).toHaveLength(1);
    expect(statuses[0]?.textContent).toBe(arenaConfig.statusLine);
  });

  it('shows no digits other than those in the config strings', async () => {
    const { container } = await renderRoot();
    const allowed = new Set(`${arenaConfig.heading}${arenaConfig.statusLine}`.match(/\d/g) ?? []);
    const digits = (container.textContent ?? '').match(/\d/g) ?? [];
    for (const digit of digits) {
      expect(allowed.has(digit)).toBe(true);
    }
  });

  it('renders no debug panel element', async () => {
    const { container } = await renderRoot();
    expect(container.querySelector('[id*="debug" i],[class*="debug" i],[data-testid*="debug" i]')).toBeNull();
  });

  it('has the root and all six shared paths in the route tree', async () => {
    const { router } = await renderRoot();
    expect(Object.keys(router.routesById).sort()).toEqual(
      [
        '__root__',
        '/',
        '/join',
        '/vote/$roundId',
        '/seat-done/$roundId',
        '/verdicts',
        '/verdicts/$roundId',
      ].sort(),
    );
  });

  it('sends Vote without a session token to Join', async () => {
    sessionStorage.clear();
    const router = createAppRouter(createMemoryHistory({ initialEntries: ['/vote/round-1'] }));
    await router.load();
    expect(router.state.location.pathname).toBe('/join');
  });

  it('stays on Vote when a session token exists', async () => {
    sessionStorage.setItem(SESSION_TOKEN_KEY, 'synthetic-token');
    try {
      const router = createAppRouter(createMemoryHistory({ initialEntries: ['/vote/round-1'] }));
      await router.load();
      expect(router.state.location.pathname).toBe('/vote/round-1');
    } finally {
      sessionStorage.clear();
    }
  });

  it('writes every poppy match in lowercase', async () => {
    const { container } = await renderRoot();
    const matches = (container.textContent ?? '').match(/poppy/gi) ?? [];
    expect(matches.length).toBeGreaterThan(0);
    for (const match of matches) {
      expect(match).toBe('poppy');
    }
  });
});
