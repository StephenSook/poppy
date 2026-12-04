// @vitest-environment jsdom
import { formatStatusLine, SESSION_TOKEN_KEY, type StatusResponse } from '@poppy/arena-web';
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { arenaConfig } from '../arena.config.ts';
import { createAppRouter } from '../src/router.tsx';

afterEach(() => {
  cleanup();
});

// Home reads GET /v1/arenas and GET /v1/status. The cache holds an empty arena list and a status
// body and never goes stale, so no request is made and the screen shows its empty state.
const SEEDED_STATUS: StatusResponse = {
  lastBatchAt: { at: null, evidence: 'test fixture' },
  modelBudget: { capUsd: 50, evidence: 'test fixture', usedUsd: 3.5 },
  requestId: 'req-root-status-0001',
  runsCompleted: { count: 12, evidence: 'test fixture' },
};

function seededStatusText(): string {
  const line = formatStatusLine(SEEDED_STATUS);
  return `${line.spendText} · ${line.runsText}`;
}

function emptyArenasClient(): QueryClient {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  client.setQueryData(['/v1/arenas'], { arenas: [], requestId: 'req-root-0001' });
  client.setQueryData(['/v1/status'], SEEDED_STATUS);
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
  it('renders exactly one heading and one status line from the status endpoint', async () => {
    const { container } = await renderRoot();
    const headings = container.querySelectorAll('h1,h2,h3,h4,h5,h6');
    expect(headings).toHaveLength(1);
    expect(headings[0]?.tagName).toBe('H1');
    expect(headings[0]?.textContent).toBe(arenaConfig.heading);
    const statuses = container.querySelectorAll('[role="status"]');
    expect(statuses).toHaveLength(1);
    expect(statuses[0]?.textContent).toBe(seededStatusText());
  });

  it('shows no digits other than those in the config heading and the seeded status', async () => {
    const { container } = await renderRoot();
    const allowed = new Set(`${arenaConfig.heading}${seededStatusText()}`.match(/\d/g) ?? []);
    const digits = (container.textContent ?? '').match(/\d/g) ?? [];
    for (const digit of digits) {
      expect(allowed.has(digit)).toBe(true);
    }
  });

  it('renders no debug panel element', async () => {
    const { container } = await renderRoot();
    expect(container.querySelector('[id*="debug" i],[class*="debug" i],[data-testid*="debug" i]')).toBeNull();
  });

  it('has the root and all shared paths in the route tree', async () => {
    const { router } = await renderRoot();
    expect(Object.keys(router.routesById).sort()).toEqual(
      [
        '__root__',
        '/',
        '/join',
        '/judge',
        '/practice/$roundId',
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
