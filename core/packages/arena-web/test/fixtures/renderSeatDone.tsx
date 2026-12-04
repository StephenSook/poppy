// Seat done harness. Renders SeatDoneScreen at its real route address.
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router';
import { render } from '@testing-library/react';
import { createElement } from 'react';
import { SeatDoneScreen } from '../../src/index.ts';

export const SEAT_DONE_ROUND_ID = 'round-test-1';

export function renderSeatDone(entry = `/seat-done/${SEAT_DONE_ROUND_ID}`) {
  const root = createRootRoute();
  const seatDone = createRoute({
    getParentRoute: () => root,
    path: '/seat-done/$roundId',
    component: () => createElement(SeatDoneScreen, { roundId: seatDone.useParams().roundId }),
  });
  const router = createRouter({
    routeTree: root.addChildren([seatDone]),
    history: createMemoryHistory({ initialEntries: [entry] }),
  });
  return { ...render(createElement(RouterProvider, { router })), router };
}
