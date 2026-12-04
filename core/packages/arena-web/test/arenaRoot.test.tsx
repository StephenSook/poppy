// @vitest-environment jsdom
// ui-polish task 1: the routed content sits inside the page frame, inside main.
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
import { ArenaRoot } from '../src/index.ts';

describe('ArenaRoot page frame', () => {
  afterEach(cleanup);

  it('wraps the routed content in the page frame and keeps the root id and footer text', async () => {
    const root = createRootRoute({ component: ArenaRoot });
    const index = createRoute({
      getParentRoute: () => root,
      path: '/',
      component: () => createElement('p', null, 'routed'),
    });
    const router = createRouter({
      routeTree: root.addChildren([index]),
      history: createMemoryHistory({ initialEntries: ['/'] }),
    });
    const { findByTestId, getByText } = render(createElement(RouterProvider, { router }));
    const arenaRoot = await findByTestId('arena-root');
    const frame = await findByTestId('page-frame');
    expect(frame.parentElement?.tagName).toBe('MAIN');
    expect(frame.contains(getByText('routed'))).toBe(true);
    expect(arenaRoot.querySelector('footer')?.textContent).toBe('poppy');
  });
});
