import { createArenaRouteTree } from '@poppy/arena-web/router';
import { createRouter, type RouterHistory } from '@tanstack/react-router';
import { arenaConfig } from '../arena.config.ts';

export function createAppRouter(history?: RouterHistory) {
  return createRouter({
    routeTree: createArenaRouteTree(arenaConfig),
    ...(history === undefined ? {} : { history }),
  });
}

export const router = createAppRouter();

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
