import { createRouter, type RouterHistory } from '@tanstack/react-router';
import { Route as rootRoute } from './routes/__root.tsx';

// The shell has exactly one route: the root route.
export function createAppRouter(history?: RouterHistory) {
  return createRouter({
    routeTree: rootRoute,
    ...(history === undefined ? {} : { history }),
  });
}

export const router = createAppRouter();

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
