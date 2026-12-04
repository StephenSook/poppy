import { createRootRoute, createRoute, redirect } from '@tanstack/react-router';
import { createElement } from 'react';
import type { ArenaConfig } from './arenaConfig.ts';
import { ArenaRoot } from './components/ArenaRoot.tsx';
import { HomeScreen } from './screens/HomeScreen.tsx';
import { JoinScreen } from './screens/JoinScreen.tsx';
import { JudgeDoorScreen } from './screens/JudgeDoorScreen.tsx';
import { PracticeScreen } from './screens/PracticeScreen.tsx';
import { SeatDoneScreen } from './screens/SeatDoneScreen.tsx';
import { VerdictScreen } from './screens/VerdictScreen.tsx';
import { VoteScreen } from './screens/VoteScreen.tsx';
import { getJudgeSessionToken, getSessionToken } from './session.ts';

/** Builds the shared route tree: Home, Join, Vote, Seat done, Verdict list and Verdict detail. */
export function createArenaRouteTree(config: ArenaConfig) {
  const rootRoute = createRootRoute({ component: ArenaRoot });

  const homeRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/',
    component: () => createElement(HomeScreen, { config }),
  });

  const joinRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/join',
    component: JoinScreen,
  });

  const judgeRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/judge',
    component: JudgeDoorScreen,
  });

  const voteRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/vote/$roundId',
    beforeLoad: () => {
      if (getSessionToken() === null) {
        throw redirect({ to: '/join' });
      }
    },
    component: () =>
      createElement(VoteScreen, { roundId: voteRoute.useParams().roundId, config }),
  });

  const practiceRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/practice/$roundId',
    beforeLoad: () => {
      if (getJudgeSessionToken() === null) {
        throw redirect({ to: '/judge' });
      }
    },
    component: () =>
      createElement(PracticeScreen, { roundId: practiceRoute.useParams().roundId, config }),
  });

  const seatDoneRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/seat-done/$roundId',
    component: () => createElement(SeatDoneScreen, { roundId: seatDoneRoute.useParams().roundId }),
  });

  const verdictListRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/verdicts',
    component: () => createElement(VerdictScreen, {}),
  });

  const verdictDetailRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/verdicts/$roundId',
    component: () =>
      createElement(VerdictScreen, { roundId: verdictDetailRoute.useParams().roundId }),
  });

  return rootRoute.addChildren([
    homeRoute,
    joinRoute,
    judgeRoute,
    voteRoute,
    practiceRoute,
    seatDoneRoute,
    verdictListRoute,
    verdictDetailRoute,
  ]);
}
