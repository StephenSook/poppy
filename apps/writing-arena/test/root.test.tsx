// @vitest-environment jsdom
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { arenaConfig } from '../arena.config.ts';
import { createAppRouter } from '../src/router.tsx';

afterEach(() => {
  cleanup();
});

async function renderRoot() {
  const router = createAppRouter(createMemoryHistory({ initialEntries: ['/'] }));
  await router.load();
  const view = render(<RouterProvider router={router} />);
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

  it('has one route in the route tree', async () => {
    const { router } = await renderRoot();
    expect(Object.keys(router.routesById)).toEqual(['__root__']);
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
