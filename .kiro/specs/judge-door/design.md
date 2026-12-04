# Design Document

## Overview

`judge-door` adds two screens to `core/packages/arena-web` (the judge door at `/judge` and the practice screen at `/practice/$roundId`) and fixes four problems on the existing screens. Concretely, this design:

- Adds `JudgeDoorScreen` at `/judge` and `PracticeScreen` at `/practice/$roundId`, both new files under `core/packages/arena-web/src/screens/`.
- Moves the Status_Band out of `HomeScreen` and into `ArenaRoot`, so it renders once above every route.
- Changes `Session_Store` (`core/packages/arena-web/src/session.ts`) to also hold a `Session_Role`.
- Changes `useRevealContext` to read the real wire shapes (`RevealResponse`, `PracticeBallotResponse.reveal`) instead of always returning `false`/`counted`.
- Changes `VoteScreen` to show a `Finish` button and fixes its button/pane labels to drop the inline key digit.
- Adds a raw-query-string `Entry_Params` reader shared by `JoinScreen` and `JudgeDoorScreen`, replacing `JoinScreen`'s own `readEntryParams`.
- Adds a dev-only proxy to each app's `vite.config.ts` and a `test:e2e` script plus two Playwright spec files per App_Shell.
- Adds two new practice constants, `PRACTICE_SCREEN_TEST_IDS` and `PRACTICE_SCREEN_STATES`, to `core/packages/arena-web/testids.ts`. The judge door ids (`judge-door`, `judge-door-enter`) already exist there.

No new dependency except the two already-approved exact pins from the `vote-ui` spec, `@playwright/test` 1.65.0 and `@axe-core/playwright` 4.14.0, now added to `apps/writing-arena` as well (the `vote-ui` spec only wired these into `design-arena`'s task list; `writing-arena` needs its own copies for Requirement 10).

Facts confirmed by reading the real sources, kept here so a reviewer can re-check them without re-reading every file:

- `core/packages/api-client/src/generated/hooks.ts` exports `postV1InvitationsRedeem`, `getV1RoundsRoundIdPracticeNextPair`, `postV1RoundsRoundIdPracticeBallots`, and `getV1RoundsRoundIdSeatReveal`, each already wired through a `use*` React Query hook. `RedeemResponse.role` is `RedeemResponseRole` (`'voter' | 'judge'`). `RevealResponse` is a discriminated union on `available`: `{ available: false, requestId }` or `{ available: true, ballots: RevealBallot[], requestId }`. `RevealBallot` is `{ choice, pairId, workflowOutputId }`. `PracticeBallotResponse.reveal` is `{ workflowOutputId: string }` only. `PairView` (used by both `NextPairResponse` and `NextPracticePairResponse`) is `{ leftOutput, leftOutputId, pairId, rightOutput, rightOutputId }`.
- The practice exhaustion detail is confirmed verbatim in two source files: `core/services/api/src/routes/practice.ts` line 66, `const SEEN_EVERY_PAIR = 'You have seen every practice pair.';`, and `core/packages/contract/src/routes/practice.ts`'s doc comment on `getNextPracticePair`. `core/services/api/test/practice-advance.property.test.ts` asserts `end.detail` equals that same string. The Practice_Screen's end-state check in this design uses that exact string.
- `revealAvailabilityFrom` and `useRevealContext` live in `core/packages/arena-web/src/hooks/useRevealContext.ts` and today return `false` / always `{ voterKind: 'counted', availability: false }`, exactly as `requirements.md` states. This design replaces the body of both functions; the file's exported names are unchanged, so `core/packages/arena-web/src/index.ts`'s re-export list needs no edit.
- `JoinScreen` (`core/packages/arena-web/src/screens/JoinScreen.tsx`) already reads `code`/`round` from `searchStr` via its own local `readEntryParams`, strips them with `navigate({ to: '/join', search: {}, replace: true })`, and keeps the captured values in `useState`. This design factors that function out into a shared `lib/entryParams.ts` used by both `JoinScreen` and the new `JudgeDoorScreen`, and generalizes it to return `{ code: string | null, round: string | null }` (today it defaults `code` to `''`; Requirement 8.7 needs `null` for an absent key, so this is a behavior change to `JoinScreen` as well, covered by Property 1).
- `VoteScreen` (`core/packages/arena-web/src/screens/VoteScreen.tsx`) exports `VOTE_LABELS = { left: 'Left (1)', right: 'Right (2)', tie: 'T', next: 'Next pair', join: '...' }` and renders the key hint both inside the button's text (`VOTE_LABELS[choice]`) and in an adjacent `<kbd>`. Requirement 6.5-6.7 need the inline `(1)`/`(2)` removed from the label text itself (the `<kbd>` sibling already exists and already carries the visual hint) and an `aria-keyshortcuts` attribute added to each button. `OutputPane`'s `label` prop is shared by `VoteScreen` (today passing `'Left (1)'`/`'Right (2)'`) and will be passed by the new `PracticeScreen`; both now pass the bare `'Left'`/`'Right'`.
- `useChoiceKeys`/`choiceForKey`/`isTextEditable` (`core/packages/arena-web/src/lib/keys.ts`, `src/hooks/useChoiceKeys.ts`) are pure and screen-agnostic already; `PracticeScreen` reuses them unchanged.
- `ArenaRoot` (`core/packages/arena-web/src/components/ArenaRoot.tsx`) renders `Outlet` inside a `PageFrame`, with no status band today; `HomeScreen` renders its own sticky band with `data-testid="home-band"` inline. This design moves that band's JSX (and its `useStatus` call) into a new `StatusBand` component rendered by `ArenaRoot` above `Outlet`, and `HomeScreen` drops its own copy. The two testids `home-band`/`home-status` are kept unchanged on the moved component (Requirement 7.6).
- The router (`core/packages/arena-web/src/router.ts`) builds one `rootRoute` and `addChildren`; the existing `voteRoute` already has a `beforeLoad` redirect to `/join` when `getSessionToken() === null`. The new `practiceRoute` copies that exact guard shape, redirecting to `/judge` instead (Requirement 2.7).
- `apps/design-arena` and `apps/writing-arena` have no `src/routes` directory in use (both are empty); all routing is built centrally in `createArenaRouteTree`. Each app's own `vite.config.ts` only wires `arenaConfigPlugin`, `react()`, and `tailwindcss()`; this design adds a `server.proxy` block there, which is dev-server-only and absent from the production `build` config object (Vite does not apply `server.*` during `vite build`), satisfying Requirement 9.4 by construction. Both apps' `test/build.integration.test.ts` already scan build output for `localhost`, and both are extended to also check that the build output holds no `8787` and no proxy target text (task 6.7).
- `.env.example` today holds five lines (`ANTHROPIC_API_KEY`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `AWS_REGION`, `VITE_API_BASE_URL`), each a bare `KEY=` with no value. This design appends three more in the same style: `API_PROXY_TARGET=`, `E2E_BASE_URL=`, `E2E_JUDGE_LINK=`.
- `apps/design-arena/package.json`'s `dev` script does not exist yet (only `typecheck`, `build`, `lint`, `test`); this design adds `"dev": "vite"` to both apps, with the proxy target read from `process.env.API_PROXY_TARGET` inside `vite.config.ts`, never inside the script string itself (Requirement 9.3).
- `ErrorPanel` (`core/packages/arena-web/src/components/ErrorPanel.tsx`) already renders `problem.title`/`problem.detail`/a retry button driven by an optional `onRetry`; `PracticeScreen` and `JudgeDoorScreen` reuse it unchanged, same as `VoteScreen` and `JoinScreen` do today.
- `useHeadingFocus` (`core/packages/arena-web/src/hooks/useHeadingFocus.ts`) takes a `key` that changes to move focus; `PracticeScreen` and `JudgeDoorScreen` pass their own state value the same way `VoteScreen` does.

## Architecture

```
apps/design-arena/                         apps/writing-arena/
  vite.config.ts (+ server.proxy)            vite.config.ts (+ server.proxy)
  package.json (+ dev, test:e2e,             package.json (+ dev, test:e2e,
    playwright/axe-core pins)                  playwright/axe-core pins)
  e2e/deployed.spec.ts                       e2e/deployed.spec.ts
  e2e/judge.spec.ts                          e2e/judge.spec.ts
         │                                          │
         └──────────────────┬───────────────────────┘
                             ▼
         core/packages/arena-web/src/router.ts
         createArenaRouteTree(arenaConfig)
         + judgeRoute ("/judge"), + practiceRoute ("/practice/$roundId")
                             │
    ┌──────────┬──────────┬─┴────────┬──────────┬──────────┬──────────┐
    ▼          ▼          ▼          ▼          ▼          ▼          ▼
  Home       Join      JudgeDoor   Practice     Vote     SeatDone   Verdict
 Screen     Screen      Screen      Screen      Screen    Screen     Screen
    │          │           │            │          │          │          │
    └──────────┴─────┬─────┴────────────┴──────────┴──────────┴──────────┘
                      ▼
       ArenaRoot (new: renders StatusBand once, above Outlet)
                      │
                      ▼
       core/packages/arena-web/src/hooks/*.ts (useRedeem, useSeat, useBallot,
       useRevealContext (rewritten), new usePracticeNextPair/usePracticeBallot)
                      │
                      ▼
       core/packages/api-client (generated, unmodified)
                      │
                      ▼
                   API (/v1)
```

## Components and interfaces

### `lib/entryParams.ts` (new)

```ts
export interface EntryParams {
  readonly code: string | null;
  readonly round: string | null;
}

/**
 * Reads `code` and `round` from a raw query string with URLSearchParams, never from the
 * router's parsed (JSON-coerced) search. The first value wins on a duplicate key. An
 * absent key is null, never the empty string.
 */
export function readEntryParams(searchStr: string): EntryParams {
  const params = new URLSearchParams(searchStr);
  return { code: params.get('code'), round: params.get('round') };
}
```

Both `JoinScreen` and `JudgeDoorScreen` call this once, in a `useState(() => readEntryParams(searchStr))` initializer, exactly as `JoinScreen` already does for its own copy today, so the captured value survives later navigations without re-reading (Requirement 8.9). `JoinScreen`'s call site changes from `entry.code` (previously `''` by default) to `entry.code ?? ''` where a string is required for the controlled input's `value`.

### `session.ts` (changed)

```ts
export const SESSION_TOKEN_KEY = 'poppy.sessionToken';
export const SESSION_ROLE_KEY = 'poppy.sessionRole';
export type SessionRole = 'voter' | 'judge';

export function setSessionToken(token: string): void { ... } // unchanged
export function getSessionToken(): string | null { ... }     // unchanged

/** Stores the role beside the token. Call together with setSessionToken on every redeem. */
export function setSessionRole(role: SessionRole): void {
  sessionStorage.setItem(SESSION_ROLE_KEY, role);
}

/** Returns the stored role, or null when absent (treated as voter by every caller). */
export function getSessionRole(): SessionRole | null {
  const value = sessionStorage.getItem(SESSION_ROLE_KEY);
  return value === 'voter' || value === 'judge' ? value : null;
}

export function clearSessionToken(): void {
  sessionStorage.removeItem(SESSION_TOKEN_KEY);
  sessionStorage.removeItem(SESSION_ROLE_KEY);
}
```

`authHeader()` is unchanged; it reads only the token. Every existing call site of `clearSessionToken` (today only `VoteScreen`'s `signOut`) now also clears the role, satisfying Requirement 2.1 with no call-site edits needed.

### `JudgeDoorScreen` (new, `screens/JudgeDoorScreen.tsx`)

Mirrors `JoinScreen`'s shape closely (same redeem hook, same `ErrorPanel`, same entry-param capture), with its own route target rule:

```ts
export const JUDGE_DOOR_LOCAL_IDS = {
  screen: 'judge-door',
  field: 'judge-door-code-field',
  submit: 'judge-door-enter',
  noRound: 'judge-door-no-round',
  homeLink: 'judge-door-home-link',
} as const;
```

`testids.ts` already exports `JUDGE_DOOR_TEST_IDS = ['judge-door', 'judge-door-enter']`; this design keeps those two string literals exactly (Requirement 1.2) and adds the screen's other ids as local constants in the screen file itself, the same pattern `JoinScreen` uses for `JOIN_TEST_IDS`. The local object is named `JUDGE_DOOR_LOCAL_IDS` so it does not collide with the shared `JUDGE_DOOR_TEST_IDS`. Screen-local ids are exempt from the add-to-the-contract-first rule (Requirement 12.6) (only `judge-door`/`judge-door-enter` are in the shared contract file; the rest are screen-local, matching how `join-code-field` etc. are not in `testids.ts` either).

Behavior:

1. On mount, read `{ code, round } = readEntryParams(searchStr)` once; fill the code field with `code ?? ''`; strip the address bar via `navigate({ to: '/judge', search: {}, replace: true })` when either was present.
2. On submit with a non-empty code, call `redeemRequest(code)` (the existing `useRedeem` hook, unchanged) which sends `{ invitationCode: code }` only.
3. On success: `setSessionToken(response.sessionToken); setSessionRole(response.role);` then branch on `(response.role, round)`:
   - `role === 'judge' && round !== null` → `navigate({ to: '/practice/$roundId', params: { roundId: round } })`
   - `role === 'voter' && round !== null` → `navigate({ to: '/vote/$roundId', params: { roundId: round } })`
   - `round === null` → render the "choose a round on the home page" line and a home link (same shape as `JOIN_NO_ROUND_TEXT`/`JOIN_TEST_IDS.homeLink`).
4. On failure: render `ErrorPanel`, leave the field mounted and editable (no `disabled`/`readOnly`), same as `JoinScreen`.
5. Never logs the code or the token: no `console.*` call is added anywhere in this screen, and the error path renders only `problem.title`/`problem.detail` from the server's own body, never the submitted code (Requirement 1.12).

### Router changes (`router.ts`)

```ts
const judgeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/judge',
  component: JudgeDoorScreen,
});

const practiceRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/practice/$roundId',
  beforeLoad: () => {
    if (getSessionToken() === null) {
      throw redirect({ to: '/judge' });
    }
  },
  component: () =>
    createElement(PracticeScreen, { roundId: practiceRoute.useParams().roundId, config }),
});

return rootRoute.addChildren([
  homeRoute, joinRoute, judgeRoute, voteRoute, practiceRoute,
  seatDoneRoute, verdictListRoute, verdictDetailRoute,
]);
```

### `JoinScreen` changes

- `readEntryParams` is removed from the file; the screen imports the shared one.
- On redeem success, the role branch from Requirement 2.2/2.3 is added next to the existing round-present/absent branch:
  ```ts
  onSuccess: (response) => {
    setSessionToken(response.sessionToken);
    setSessionRole(response.role);
    if (entry.round === null) {
      setJoined(true);
    } else if (response.role === 'judge') {
      navigate({ to: '/practice/$roundId', params: { roundId: entry.round } });
    } else {
      navigate({ to: '/vote/$roundId', params: { roundId: entry.round } });
    }
  }
  ```
- A new effect, run once before the redeem form would otherwise render, covers Requirement 2.4/2.5/2.6:
  ```ts
  useEffect(() => {
    if (entry.round === null || getSessionToken() === null) return;
    const role = getSessionRole();
    navigate({
      to: role === 'judge' ? '/practice/$roundId' : '/vote/$roundId',
      params: { roundId: entry.round },
    });
  }, [entry, navigate]);
  ```
  This runs only when a `round` entry param is present and a token is already stored; it never calls the redeem route. When no `round` param is present, or no token is stored, the screen falls through to the existing code-field form unchanged (Requirement 2.6).

### `useRevealContext.ts` (rewritten)

```ts
import type { PracticeBallotResponse, RevealResponse } from '@poppy/api-client';
import type { RevealContext } from '../../testids.ts';
import { getSessionRole } from '../session.ts';

/**
 * True exactly when the response is a RevealResponse with available === true, or a
 * PracticeBallotResponse whose reveal.workflowOutputId is a non-empty string. False for
 * every other shape, including null, undefined, arrays and partial objects.
 */
export function revealAvailabilityFrom(response: unknown): boolean {
  if (typeof response !== 'object' || response === null) return false;
  const record = response as Record<string, unknown>;
  if (record['available'] === true) return true;
  const reveal = record['reveal'];
  if (typeof reveal !== 'object' || reveal === null) return false;
  const workflowOutputId = (reveal as Record<string, unknown>)['workflowOutputId'];
  return typeof workflowOutputId === 'string' && workflowOutputId.length > 0;
}

/** voterKind is practice for a judge session, counted for a voter session or no stored role. */
export function useRevealContext(response?: unknown): RevealContext {
  return {
    voterKind: getSessionRole() === 'judge' ? 'practice' : 'counted',
    availability: revealAvailabilityFrom(response),
  };
}
```

This keeps both exported names, so `index.ts` needs no edit. `SeatDoneScreen` already calls `useRevealContext()` with no argument; this design changes that one call site to `useRevealContext(reveal.data)` once `SeatDoneScreen` has fetched `GET /v1/rounds/{roundId}/seat/reveal` (see below), and no other file imports these two functions.

### `SeatDoneScreen` changes

Today the screen never calls the reveal endpoint; it only computes `transition('seat-done', { type: 'OPEN_REVEAL_LINK', context })` from a context whose `availability` is always `false`. This design adds the real fetch, gated on the `?reveal=1` link already being opened:

```ts
const reveal = useGetV1RoundsRoundIdSeatReveal(roundId, {
  request: { headers: authHeader() },
  query: { select: unwrap, enabled: opened },
});
const context = useRevealContext(reveal.data);
const revealState = transition('seat-done', { type: 'OPEN_REVEAL_LINK', context });
```

Rendering adds the three branches Requirement 5 needs:

- `revealState === 'reveal-pending'` → the existing `REVEAL_PENDING_TEXT` paragraph (unchanged).
- `revealState === 'reveal-shown'` and `reveal.data.available === true` → one row per entry of `reveal.data.ballots`, each showing `ballot.choice` as text and `ballot.workflowOutputId`.
- `reveal.isError` → `ErrorPanel` with `onRetry={() => void reveal.refetch()}`, and the pending text is not rendered in this branch.

No other number or field is read from anywhere but `reveal.data` (Requirement 5.9).

### `PracticeScreen` (new, `screens/PracticeScreen.tsx`)

New testid and state additions to `testids.ts`:

```ts
export const PRACTICE_SCREEN_TEST_IDS = [
  'practice-screen',
  'practice-option-a',
  'practice-option-b',
  'practice-choice-left',
  'practice-choice-right',
  'practice-choice-tie',
  'practice-next',
] as const;
export const PRACTICE_SCREEN_STATES = [
  'loading',
  'pair-ready',
  'submitting',
  'reveal-shown',
  'error',
] as const;
```

`PracticeScreen` keeps its own small transition wrapper the same way `VoteScreen` does (`asVoteState`/`useArenaState`), narrowing `transition()`'s output to `PRACTICE_SCREEN_STATES` instead, plus one practice-only flag, `exhausted`, which is not in `PRACTICE_SCREEN_STATES` and has no id in the testid contract. It is entered only on the exact-detail 404 (Requirement 4.8) and never by `transition()` itself (which has no such state); it is tracked in a sibling `useState<boolean>` alongside the `ArenaState`, the same way `VoteScreen` tracks `signedOut` alongside its `ArenaState` today. The end-state text and its Home link use screen-local ids in the screen file, exempt from the contract like the judge door's local ids.

Data flow, by requirement:

- **3.1**: on mount, `useGetV1RoundsRoundIdPracticeNextPair(roundId, { request: { headers: authHeader() }, query: { select: unwrap } })`, a new hook `usePracticeNextPair` added to `hooks/usePractice.ts` mirroring `useNextPair`'s shape in `useSeat.ts`.
- **3.2**: once the pair loads, `<OutputPaneGroup><OutputPane kind={config.outputKind} output={pair.leftOutput} testId="practice-option-a" label="Left" /><OutputPane kind={config.outputKind} output={pair.rightOutput} testId="practice-option-b" label="Right" /></OutputPaneGroup>`. `OutputPaneProps.testId` today is typed as the literal union `'vote-option-a' | 'vote-option-b'`; this design widens that union to also accept `'practice-option-a' | 'practice-option-b'`.
- **3.3/3.4**: three buttons labelled "Left"/"Right"/"Tie", each rendering its `Key_Hint` (`1`/`2`/`T`) in a sibling `<kbd aria-hidden="true">`, each carrying `aria-keyshortcuts="1"`/`"2"`/`"t"`, and `useChoiceKeys(choose)` wired exactly as `VoteScreen` wires it today.
- **3.5**: `usePracticeBallot` (new hook, mirrors `useBallot` in shape) calls `postV1RoundsRoundIdPracticeBallots(roundId, { pairId, ballotToken, choice }, { headers: authHeader() })`, no `Idempotency-Key` header (the function signature has no header parameter for one, matching `submitBallotRequest`'s shape for counted ballots).
- **3.6**: the mutation's own `isPending` flag (already how `VoteScreen` guards `choose` via `ref.current !== 'pair-ready'`) blocks a second send; `choose` is a no-op unless the local state is `pair-ready`.
- **3.8**: the fixed line `PRACTICE_NEVER_COUNTS_TEXT = 'Practice votes never change a verdict.'` renders whenever the local state is `pair-ready`, `submitting`, or `reveal-shown`.
- **3.9**: `ballotError` state plus `ErrorPanel` with `onRetry` resending `lastBallot.current` (identical pattern to `VoteScreen.retryBallot`).
- **3.10**: a `signOut` helper identical in shape to `VoteScreen`'s, checked against both the next-pair query's error and the ballot mutation's error; on a 401, `clearSessionToken()` and render a link to `/judge`.
- **4.1-4.4**: on `PracticeBallotResponse` success, build `{ voterKind: 'practice', availability: revealAvailabilityFrom(response) }` and call `transition()`; when the result is `reveal-shown`, compare `response.reveal.workflowOutputId` against the held pair's `leftOutputId`/`rightOutputId` to pick `'Workflow: Left'`, `'Workflow: Right'`, or (match neither) an unreadable-message branch naming no side.
- **4.6/4.7**: a "Next practice pair" button, visible only in `reveal-shown`; pressing it clears the held pair and reveal text, calls `dispatch({ type: 'NEXT_PAIR', voterKind: 'practice' })`, and refetches next-pair.
- **4.8/4.9**: the next-pair query's error is inspected: if it is an `ApiProblemError` with `status === 404` and `problem.detail === 'You have seen every practice pair.'`, set the local `exhausted` flag and render that sentence with a Home link and no retry; any other error (including any other 404) renders `ErrorPanel` with that problem's own title/detail.
- **4.10**: no screen-owned string anywhere in this file contains the words "win", "loss", "listed", or "score" (checked by a banned-word scan test over the file's own literal strings, the same `scanBannedWords` pattern `testids.test.ts` already uses).

## Status band (`StatusBand`, new component + `ArenaRoot`/`HomeScreen` changes)

`StatusBand` is extracted verbatim from `HomeScreen`'s existing JSX block (the `div[data-testid="home-band"]` and its `useStatus()` call), moved to `components/StatusBand.tsx`, and rendered once by `ArenaRoot`:

```tsx
export function ArenaRoot() {
  ...
  return (
    <div data-testid="arena-root" className={...}>
      <StatusBand />
      <main><PageFrame><Outlet /></PageFrame></main>
      <footer><BloomFooter /></footer>
    </div>
  );
}
```

`HomeScreen` drops its inline band block entirely; its own `useStatus()` call is removed since no other part of `HomeScreen` reads it. The testids `home-band`/`home-status` and all existing visible text stay unchanged, so the existing `home.test.tsx`/`home.property.test.tsx` assertions on those ids keep passing once rerun against `ArenaRoot`'s render tree instead of `HomeScreen`'s own.

## Dev proxy (`vite.config.ts`, both apps)

```ts
export default defineConfig({
  plugins: [arenaConfigPlugin(arenaConfig, manifest.name), react(), tailwindcss()],
  server: { proxy: { '/v1': resolveProxyTarget(process.env.API_PROXY_TARGET) } },
  build: { outDir: 'dist' },
});
```

`resolveProxyTarget` is a new pure function, placed in `core/packages/arena-web/src/vite.ts` and exported from the existing `./vite` entry point, so both apps import it from the same place they already import `arenaConfigPlugin`:

```ts
export function resolveProxyTarget(value: string | undefined): string {
  return typeof value === 'string' && value.trim() !== '' ? value : 'http://localhost:8787';
}
```

Both apps' `package.json` gain `"dev": "vite"` (no flag, no address) and a `devDependencies` entry for `@playwright/test`/`@axe-core/playwright` at the pins above. `writing-arena` does not have these today; `design-arena` picks them up for the first time in this delivery too (the `vote-ui` spec listed them only in its own `tasks.md`, which was left unexecuted for tasks 14-15 per `requirements.md`'s own note).

## Data Models

No new persisted or wire schema is introduced; this spec reads existing contract types only (see the facts list above for the exact shapes of `RedeemResponse`, `NextPracticePairResponse`, `PracticeBallotResponse`, `RevealResponse`, `RevealBallot`, and `PairView`). The two client-side additions are:

```ts
// core/packages/arena-web/src/lib/entryParams.ts
export interface EntryParams {
  readonly code: string | null;
  readonly round: string | null;
}

// core/packages/arena-web/src/session.ts
export type SessionRole = 'voter' | 'judge';
```

`SessionRole` mirrors the wire type `RedeemResponseRole` exactly (`'voter' | 'judge'`) but is declared locally in `arena-web` rather than imported from `@poppy/api-client`, matching the existing pattern where `arena-web`'s own `Choice`, `ArenaConfig`, and `RevealContext` types are declared locally even though related wire types exist. Both are held only in memory (`EntryParams`, captured once in component state) or in `sessionStorage` (`SessionRole`, under the new `SESSION_ROLE_KEY`), never in `localStorage`, a cookie, or a database row.

## Error Handling

Every new network call reuses the existing `ApiProblemError` / `ApiNonProblemError` split from `core/packages/api-client/src/mutator/fetchMutator.ts` and the existing `ErrorPanel` component; no new error type is introduced.

| Call | Failure | Handling |
| --- | --- | --- |
| `POST /v1/invitations/redeem` (Judge_Door_Screen, Join_Screen) | any problem | `ErrorPanel` with the problem's own title/detail; code field stays enabled (Property 8) |
| `GET /v1/rounds/{roundId}/practice/next-pair` | 401 | clear Session_Store, show link to `/judge` (Property 17) |
| | 404, detail exactly "You have seen every practice pair." | exhausted end state: that sentence, a Home link, no retry (Requirement 4.8) |
| | 404, any other detail | `ErrorPanel` with that problem's own title/detail (Property 24) |
| | any other problem | `ErrorPanel` with retry, which refetches next-pair |
| `POST /v1/rounds/{roundId}/practice/ballots` | 401 | same as next-pair's 401 handling (Property 17) |
| | any other problem | `ErrorPanel` with retry, which resends the identical body including the same `ballotToken` (Property 16) |
| `GET /v1/rounds/{roundId}/seat/reveal` | any problem | `ErrorPanel` with retry; pending text is not shown (Property 22) |
| `GET /v1/status` (Status_Band) | any problem | `ErrorPanel` with retry, inline in the band; the rest of the screen stays usable (Property 30) |
| non-problem error body (gateway HTML, empty body) on any of the above | n/a | `ApiNonProblemError` renders `ErrorPanel`'s `NON_PROBLEM_MESSAGE` branch, same as every existing screen today |

No new problem type is added to `core/packages/contract`; this spec adds no API route and no contract field, per the requirements document's own note.

## Testing strategy

**Unit tests** (Vitest, `@vitest-environment jsdom` for render tests):

- `entryParams.test.ts`: fixed examples for `0e0`, `-0`, `true`, a duplicate key, and an absent key, each asserted against `readEntryParams` directly (no DOM needed).
- `judgeDoor.test.tsx` / `judgeDoor.property.test.tsx`: mirrors `join.test.tsx`/`join.property.test.tsx`'s existing structure (a `renderJudgeDoor` fixture alongside the existing `renderJoin`).
- `practice.test.tsx` / `practice.property.test.tsx`: mirrors `vote.test.tsx`/`vote.property.test.tsx`'s existing model-based structure, reusing `transition()` as the comparison model the same way `vote.property.test.tsx` already does.
- `useRevealContext.test.ts` / `.property.test.ts`: direct unit + property tests on the two pure functions, no rendering needed.
- `statusBand.test.tsx`: asserts exactly one `home-band` element exists when any route (not just Home) is mounted inside `ArenaRoot`.
- `session.test.ts`: extended with the role get/set/clear round trip.
- `voteLabels.test.tsx`: updated assertions for the new bare `"Left"`/`"Right"`/`"Tie"` labels and the new `aria-keyshortcuts` attribute (this edits the existing `vote.test.tsx` assertions quoted in the facts above).
- `resolveProxyTarget.test.ts` / `.property.test.ts`: pure-function unit + property tests.
- `e2eGuard.test.ts` (one per app, under `apps/*/test/`): spawns the `test:e2e` script with `E2E_BASE_URL` unset and with it set to `''`, asserting a non-zero exit both times, mirroring `vote-ui`'s already-proven `node -e ... && playwright test` shape.

**Integration tests**: `apps/*/test/build.integration.test.ts` (existing) is extended with one assertion that the built output contains neither `API_PROXY_TARGET`'s resolved value text nor the literal string `8787`, alongside the existing `localhost` scan.

**Playwright** (`apps/*/e2e/deployed.spec.ts`, `apps/*/e2e/judge.spec.ts`): three or four `test()` blocks per file, not property-based (see the Property Reflection note below), reading `E2E_BASE_URL`/`E2E_JUDGE_LINK` from `process.env` only inside the spec files, never logging the judge link's value.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system, essentially, a formal statement about what the system should do. Properties serve as the bridge between human readable specifications and machine verifiable correctness guarantees.*

### Property 1: Entry params survive the router's JSON coercion traps

For any raw query string built from arbitrary string values for `code` and `round` (including values that look like numbers, booleans, or scientific notation, such as `0e0`, `-0`, or `true`, and including a duplicate key or an entirely absent key), `readEntryParams` returns the first decoded value for each key exactly as it appears in the query string, or `null` when the key is absent, for both `code` and `round`.

**Validates: Requirements 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 8.7**

### Property 2: Entry params are captured once and never drift

For any initial query string and any sequence of later navigations that change the address bar's search string, the `{ code, round }` pair read by `JudgeDoorScreen` or `JoinScreen` at mount stays equal to the value captured on the first render, regardless of what the address bar holds afterward.

**Validates: Requirements 8.9**

### Property 3: Judge door fills and holds the code field exactly

For any string value supplied as the `code` entry parameter, the Judge_Door_Screen's code field holds that exact string immediately after mount and before any redeem call is sent; and for any string typed into the field afterward, the field's value equals the typed string exactly.

**Validates: Requirements 1.3, 1.4**

### Property 4: Redeem sends only the invitation code

For any non-empty code string, pressing the Judge_Door_Screen's or Join_Screen's submit control sends exactly one `POST /v1/invitations/redeem` request whose JSON body is `{ invitationCode: code }` and holds no other key.

**Validates: Requirements 1.5**

### Property 5: Successful redeem routes by role and round presence

For any successful redeem response (`role` of `voter` or `judge`, any non-empty session token) and any round id string or its absence: when `round` is present and `role` is `judge`, the screen navigates to `/practice/$roundId` for that round; when `round` is present and `role` is `voter`, it navigates to `/vote/$roundId` for that round; when `round` is absent, the screen shows the "choose a round" line and a link to Home and navigates nowhere. This holds for both the Judge_Door_Screen and the Join_Screen.

**Validates: Requirements 1.7, 1.8, 1.9, 2.2, 2.3**

### Property 6: Successful redeem always stores token and role together

For any successful redeem response, after the response resolves, the Session_Store holds exactly that session token and exactly that role, and `clearSessionToken` removes both together, for any prior stored role value.

**Validates: Requirements 1.6, 2.1**

### Property 7: A stored session skips redeem and routes by stored role

For any round id string and any already-stored session token, when the stored role is `judge`, opening the Join_Screen with that round present navigates to `/practice/$roundId` for that round without sending any redeem request; when the stored role is `voter` or absent, it navigates to `/vote/$roundId` for that round without sending any redeem request.

**Validates: Requirements 2.4, 2.5**

### Property 8: Redeem failure never disables the code field

For any problem response returned by the redeem call, after the failure the Error_Panel renders the problem's own title and detail, and the code field remains enabled and not read-only, for either the Judge_Door_Screen or the Join_Screen.

**Validates: Requirements 1.10**

### Property 9: The invitation code and session token never leak

For any non-empty invitation code and any redeem outcome (success with any token, or failure with any problem), after the attempt settles, `localStorage` contains neither the submitted code nor any issued token as a substring of any stored value, `document.cookie` is empty, no `console.error` or `console.warn` call made during the attempt contains the code or the token as a substring, and the address bar's search string is empty.

**Validates: Requirements 1.11, 1.12**

### Property 10: Practice next-pair renders both sides under fixed labels

For any `NextPracticePairResponse` pair (arbitrary left/right output strings, of either `outputKind`) and for the equivalent counted-vote pair on the Vote_Screen, the two Output_Panes render the pair's own `leftOutput`/`rightOutput` content under the fixed captions `"Left"` and `"Right"`, with no key hint text appended to either caption.

**Validates: Requirements 3.2, 6.7**

### Property 11: Choice buttons carry the key hint only in a separate element

For any render of the three choice buttons (Practice_Screen or Vote_Screen), each button's own accessible label text is exactly `"Left"`, `"Right"`, or `"Tie"` with no digit or `"T"` concatenated into it; each button's `aria-keyshortcuts` attribute equals `"1"`, `"2"`, or `"t"` respectively; and the visible key hint renders in a sibling element distinct from the label's text node.

**Validates: Requirements 6.5, 6.6**

### Property 12: Keyboard choice matches the pure key mapping

For any of the keys `1`, `2`, `t`, or `T`, pressing that key while no text-editable element has focus selects the same choice that `choiceForKey` returns for that key; pressing it while a text-editable element has focus selects no choice. This holds on the Practice_Screen the same way it already holds on the Vote_Screen.

**Validates: Requirements 3.4**

### Property 13: A practice ballot body holds exactly three fields and no idempotency header

For any held practice pair (arbitrary `pairId`/`ballotToken` strings) and any of the three choices, pressing that choice sends exactly one `POST /v1/rounds/{roundId}/practice/ballots` request whose JSON body is `{ pairId, ballotToken, choice }` and holds no other key, and whose headers carry no `Idempotency-Key` entry.

**Validates: Requirements 3.5**

### Property 14: An in-flight practice ballot absorbs repeated choices

For any number of additional choice presses (including repeats of the same choice or different choices) fired while a Practice_Ballot request is pending, at most one `POST /v1/rounds/{roundId}/practice/ballots` request is ever sent for that pair.

**Validates: Requirements 3.6**

### Property 15: The practice disclaimer appears on every pair-showing and reveal state

For any of the Practice_Screen's `pair-ready`, `submitting`, and `reveal-shown` states, the exact line `"Practice votes never change a verdict."` is present in the rendered output.

**Validates: Requirements 3.8**

### Property 16: A failed practice ballot retries with the same ballot token

For any problem response returned by a Practice_Ballot call, the Error_Panel renders that problem's title and detail, and pressing its retry control resends a request whose body is identical to the original attempt's body, including the same `ballotToken`.

**Validates: Requirements 3.9**

### Property 17: A 401 from any practice call clears the session and offers the door

For any 401 response returned by either the practice next-pair call or the practice ballot call, the Session_Store's token and role are both cleared and a link to `/judge` is rendered.

**Validates: Requirements 3.10**

### Property 18: Reveal availability is computed from the response shape alone

For any value (arbitrary objects, primitives, arrays, `null`, `undefined`, and the two documented shapes `{ available: true, ... }` and `{ reveal: { workflowOutputId: <string> } }`), `revealAvailabilityFrom` returns `true` exactly when the value is an object with `available` equal to `true`, or an object with a `reveal` object whose `workflowOutputId` is a non-empty string, and returns `false` for every other value, including a present but empty-string `workflowOutputId`.

**Validates: Requirements 5.1**

### Property 19: Reveal context's voter kind follows the stored session role

For any of the three possible stored Session_Role states (`judge`, `voter`, or absent), `useRevealContext` returns `voterKind: 'practice'` exactly when the stored role is `judge`, and `voterKind: 'counted'` otherwise.

**Validates: Requirements 5.2**

### Property 20: Workflow side text follows only the id comparison

For any triple of `leftOutputId`, `rightOutputId`, and `workflowOutputId` strings, the Practice_Screen's reveal shows the text `"Workflow: Left"` exactly when `workflowOutputId` equals `leftOutputId`, shows `"Workflow: Right"` exactly when it equals `rightOutputId` and not `leftOutputId`, and shows an unreadable-reveal message naming neither side when it equals neither.

**Validates: Requirements 4.2, 4.3, 4.4**

### Property 21: Seat reveal rendering is a pure function of its own response

For any `RevealResponse` shape (`available: false`; `available: true` with an arbitrary, possibly empty, array of `RevealBallot` entries), the Seat_Done_Screen's reveal view is in `reveal-pending` showing the pending text and no ballot rows exactly when `revealAvailabilityFrom` of that response is `false`, and is in `reveal-shown` showing exactly one row per entry of `ballots` (each row's choice text and `workflowOutputId` equal to that entry's own fields, in the response's own order) exactly when it is `true`; and this result is unchanged by any unrelated value (such as a round deadline) supplied alongside the response.

**Validates: Requirements 5.4, 5.5, 5.6, 5.7**

### Property 22: A failed seat reveal never shows pending

For any problem response returned by the seat reveal call, the Error_Panel renders with a retry control, and the pending text is not rendered.

**Validates: Requirements 5.8**

### Property 23: Pressing next practice pair resets state and asks for another pair

For any held pair and reveal content, pressing "Next practice pair" clears the held pair and the displayed reveal text, dispatches a `NEXT_PAIR` event with voter kind `practice`, and issues exactly one new `GET /v1/rounds/{roundId}/practice/next-pair` request.

**Validates: Requirements 4.7**

### Property 24: Any other 404 from next-pair renders its own problem text

For any 404 problem returned by the practice next-pair call whose `detail` is not exactly `"You have seen every practice pair."`, the Error_Panel renders with that problem's own title and detail, and the exhaustion end state is not shown.

**Validates: Requirements 4.9**

### Property 25: The practice screen never names a verdict outcome

For any Practice_Screen state and any pair or reveal content rendered within it, the screen's own text contains none of the words "win", "loss", "listed", or "score".

**Validates: Requirements 4.10**

### Property 26: Finish and Next pair are shown by the progress comparison alone

For any non-negative integers `castCount` and `ballotCount` with `castCount` at most `ballotCount`, while the Vote_Screen is in the `recorded` state, the "Finish" button is shown and the "Next pair" button is not shown exactly when `castCount` equals `ballotCount`, and the reverse holds whenever `castCount` is strictly less than `ballotCount`.

**Validates: Requirements 6.1, 6.3**

### Property 27: Finish always navigates to this round's seat-done screen

For any round id string, while the Vote_Screen is in the `recorded` state with `castCount` equal to `ballotCount`, pressing "Finish" dispatches a `SEAT_DONE` event and navigates to `/seat-done/$roundId` for that same round.

**Validates: Requirements 6.2**

### Property 28: The status band renders exactly once above every route's own content

For any of the app's routes (Home, Join, Judge_Door, Vote, Practice, Seat_Done, Verdict list, Verdict detail), mounting that route inside the shared root layout renders exactly one element carrying the `home-band` test id, positioned before that route's own heading in the rendered output.

**Validates: Requirements 7.1, 7.4**

### Property 29: The status line is a pure function of the status response

For any `StatusResponse` shape, the Status_Band's visible status text equals `formatStatusLine` applied to that same response, independent of which route is currently mounted beneath it.

**Validates: Requirements 7.2**

### Property 30: A failed status call leaves the rest of the screen usable

For any problem response returned by `GET /v1/status`, and for any of the app's routes mounted beneath the Status_Band, the band renders the Error_Panel with a retry control, and that route's own heading and primary content are still present in the rendered output.

**Validates: Requirements 7.7**

### Property 31: The dev proxy target follows the environment variable rule

For any value of `API_PROXY_TARGET` (absent, the empty string, a string of only whitespace, or an arbitrary non-empty string), `resolveProxyTarget` returns that value unchanged when it is a non-empty, non-whitespace-only string, and returns `http://localhost:8787` for every other case.

**Validates: Requirements 9.2**

### Property 32: Heading focus follows every qualifying state change

For any sequence of state transitions on the Judge_Door_Screen or the Practice_Screen that swaps the screen's own displayed content (a new pair, a reveal, an error, or the exhausted end state), the document's active element is the screen's heading immediately after each such change, and also immediately after the screen's first mount.

**Validates: Requirements 11.1**

### Property 33: Every announced condition carries a live region or a focus move

For each of the three announced conditions on the Practice_Screen, a reveal being shown, the exhausted end state, and an error, the element carrying that condition's content either has an `aria-live` region role (`alert` or `status`) or receives keyboard focus when it appears.

**Validates: Requirements 11.4**

## Property Reflection

Several properties from the prework were folded together because one test naturally subsumes the others:

- Requirement 1.7/1.8/1.9 and 2.2/2.3 (role times round-presence routing for both screens) became one property (Property 5), since they are the same three-way branch of the same decision, exercised on two screens that must agree.
- Requirement 2.4/2.5 (stored-session routing) became one property (Property 7) with a role-keyed branch, rather than two near-identical properties.
- Requirement 1.6 and 2.1 (store-then-clear round trip) became one property (Property 6): clearing is the inverse of storing, so testing both together is a genuine round-trip property rather than two static assertions.
- Requirement 3.2 and 6.7 (pane caption content and the bare "Left"/"Right" text) became one property (Property 10), since `OutputPane`'s `label` prop is the one shared function both requirements constrain.
- Requirement 6.5 and 6.6 (button label text and the `aria-keyshortcuts`/kbd structure) became one property (Property 11), since both describe the same three buttons' markup.
- Requirement 4.2, 4.3, and 4.4 (the three id-comparison branches) became one property (Property 20), since they are mutually exclusive outcomes of a single comparison function; testing them separately would just be testing the same function three times with different fixed inputs.
- Requirement 5.4, 5.5, 5.6, and 5.7 (reveal rendering branches) became one property (Property 21), since `reveal-pending` and `reveal-shown` (with its row contents) are branches of the same response-to-render function, and 5.9 ("no number not from the response") is implied by 5.7 already pinning every rendered field to the response's own array.
- Requirement 6.1 and 6.3 (Finish-vs-Next-pair visibility) became one property (Property 26) over the full `castCount <= ballotCount` domain, rather than two properties for the two sides of one inequality.
- Requirement 7.1 and 7.4 (one band, above route content) became one property (Property 28), since "renders once" and "no second copy on Home" are the same uniqueness claim checked across the same set of routes.
- Requirement 8.1 through 8.7 (raw read, exact strings, the three coercion-trap examples, duplicate-key, absent-key) became one property (Property 1) over an arbitrary query string generator that includes those exact fixtures as regression cases, rather than five separate fixed-example tests plus a thin property.

Requirements left out of the properties list because the prework classified them as not independently testable (architectural constraints, process requirements, or claims that need real layout/contrast/timing engines Vitest's jsdom cannot provide) are: 1.1, 1.2, 2.6, 2.7, 3.1, 3.3, 3.7, 4.1 (folded into Property 18/20's wiring, not restated separately), 4.5, 4.6, 4.8, 5.3, 5.9, 6.4, 6.8, 7.3, 7.5, 7.6, 8.8, 9.1, 9.3, 9.4, 9.5, 9.6, 10.1 through 10.15, 11.2, 11.3, 11.5 through 11.10, and 12.1 through 12.8. These are covered instead by the example-based unit tests, integration/build-scan tests, and Playwright/axe checks named in the Testing strategy section above.
