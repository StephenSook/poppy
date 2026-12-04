// @vitest-environment jsdom
// ui-polish task 4: the bloom wordmark footer.
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router';
import { cleanup, render } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { ArenaRoot, BloomFooter, REDUCED_MOTION_CLASS } from '../src/index.ts';

describe('BloomFooter', () => {
  afterEach(cleanup);

  it('renders the text "poppy" exactly, in lowercase, with the lowercase and display classes', () => {
    const { getByTestId } = render(createElement(BloomFooter));
    const el = getByTestId('bloom-footer');
    expect(el.textContent).toBe('poppy');
    expect(el.className).toContain('heading');
    expect(el.className).toContain('lowercase');
    expect(el.className).toContain('text-display');
  });

  it('has no image and no external src or href', () => {
    const { container } = render(createElement(BloomFooter));
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('[src]')).toBeNull();
    expect(container.querySelector('[href]')).toBeNull();
  });

  it('carries no animation or transition class', () => {
    const { getByTestId } = render(createElement(BloomFooter));
    expect(getByTestId('bloom-footer').className).not.toMatch(/animate|transition|duration/);
  });
});

describe('ArenaRoot bloom footer', () => {
  afterEach(cleanup);

  async function renderRoot(reduced: boolean) {
    window.matchMedia = ((query: string) => ({
      matches: reduced,
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    })) as typeof window.matchMedia;
    const root = createRootRoute({ component: ArenaRoot });
    const index = createRoute({ getParentRoute: () => root, path: '/', component: () => createElement('p', null, 'x') });
    const router = createRouter({
      routeTree: root.addChildren([index]),
      history: createMemoryHistory({ initialEntries: ['/'] }),
    });
    const view = render(createElement(RouterProvider, { router }));
    const arenaRoot = await view.findByTestId('arena-root');
    return arenaRoot;
  }

  it('mounts BloomFooter inside a footer element', async () => {
    const arenaRoot = await renderRoot(false);
    const footer = arenaRoot.querySelector('footer');
    expect(footer).not.toBeNull();
    expect(footer?.querySelector('[data-testid="bloom-footer"]')?.textContent).toBe('poppy');
  });

  it('renders the same footer markup with and without the reduced-motion class', async () => {
    const normal = await renderRoot(false);
    const normalHtml = normal.querySelector('footer')?.innerHTML;
    expect(normal.className).not.toContain(REDUCED_MOTION_CLASS);
    cleanup();
    const reduced = await renderRoot(true);
    expect(reduced.className).toContain(REDUCED_MOTION_CLASS);
    expect(reduced.querySelector('footer')?.innerHTML).toBe(normalHtml);
  });
});
