# Implementation Plan: judge-door

## Overview

TypeScript, strict. All shared code lands in `core/packages/arena-web` (`src/`, `test/`, `testids.ts`). The two apps (`apps/design-arena`, `apps/writing-arena`) get only dev proxy, scripts and Playwright files. The 7 top-level tasks plus a final checkpoint (task 8) keep the numbering of the task list. Execution order differs from the numbering: task 5 runs before task 1, because the judge door reads the shared `lib/entryParams.ts` module that task 5 creates. The order is 5, 1, 3, 2, 4, 6, 7. Task 3 runs before task 2 because the practice screen calls the rewritten `revealAvailabilityFrom`.

Rules for every task:

- Run package-scoped checks only, one command at a time, with no pipe on the exit path and no repo-wide turbo run.
- Verification commands for tasks that touch `core/packages/arena-web`:
  1. `pnpm --filter @poppy/arena-web typecheck`
  2. `pnpm --filter @poppy/arena-web test`
  3. `pnpm --filter @poppy/arena-web lint`
  4. `node scripts/guards/no-dash.mjs`
- Tasks that touch an app also run, one at a time, the same three commands with `@poppy/app-design` and with `@poppy/app-writing`, then `node scripts/guards/no-dash.mjs`.
- Git: the implementer runs no state-changing git command in this plan. Commits follow the git steering rules and are made by the person running the task, one commit per task, after that task's checks pass.
- No em dash and no en dash in any file. Property tests use `numRuns` of at least 100 and the tag "Feature: judge-door, Property N". Test fixtures parse with the contract's Zod schemas.
- The Playwright suite (task 7) is written but never run here.

## Tasks

- [x] 5. Capture entry params exactly (runs first, task 1 depends on it)
  - Files:
    - `core/packages/arena-web/src/lib/entryParams.ts` (new)
    - `core/packages/arena-web/src/screens/JoinScreen.tsx` (modify)
    - `core/packages/arena-web/test/entryParams.test.ts` (new)
    - `core/packages/arena-web/test/entryParams.property.test.ts` (new)
    - `core/packages/arena-web/test/join.test.tsx` (modify)
    - `core/packages/arena-web/test/join.property.test.tsx` (modify)
  - [x] 5.1 Create `lib/entryParams.ts`
    - Export `EntryParams` (`code: string | null`, `round: string | null`) and `readEntryParams(searchStr)` using `URLSearchParams`; first value wins; absent key is `null`.
    - _Requirements: 8.1, 8.2, 8.6, 8.7_
  - [x] 5.2 Switch `JoinScreen.tsx` to the shared reader
    - Remove its local `readEntryParams`, import the shared one, read once in a `useState` initializer from `searchStr`, and use `entry.code ?? ''` for the controlled input value.
    - Keep stripping `code` and `round` from the address bar with `navigate({ to: '/join', search: {}, replace: true })`.
    - _Requirements: 8.1, 8.2, 8.8, 8.9_
  - [x]* 5.3 Write unit tests for the entry params cases
    - In `entryParams.test.ts`, assert exact strings for `code=0e0`, `code=-0` and `code=true`, a duplicate key (first wins), and an absent key (`null`).
    - In `join.test.tsx`, assert the code field holds `0e0`, `-0` and `true` unchanged when arriving through the router.
    - _Requirements: 8.3, 8.4, 8.5, 8.6, 8.7, 12.4_
  - [x]* 5.4 Write property test for entry params
    - **Property 1: Entry params survive the router's JSON coercion traps**
    - **Validates: Requirements 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 8.7**
  - [x]* 5.5 Write property test for capture once
    - In `join.property.test.tsx`.
    - **Property 2: Entry params are captured once and never drift**
    - **Validates: Requirements 8.9**
  - [x] 5.6 Verify task 5
    - Run `pnpm --filter @poppy/arena-web typecheck`, then `test`, then `lint`, then `node scripts/guards/no-dash.mjs`.

- [x] 1. Judge door
  - Files:
    - `core/packages/arena-web/src/session.ts` (modify)
    - `core/packages/arena-web/src/screens/JudgeDoorScreen.tsx` (new)
    - `core/packages/arena-web/src/screens/JoinScreen.tsx` (modify)
    - `core/packages/arena-web/src/router.ts` (modify)
    - `core/packages/arena-web/src/index.ts` (modify, export the new screen if screens are exported there)
    - `core/packages/arena-web/test/session.test.ts` (modify)
    - `core/packages/arena-web/test/judgeDoor.test.tsx` (new)
    - `core/packages/arena-web/test/judgeDoor.property.test.tsx` (new)
    - `core/packages/arena-web/test/join.test.tsx` (modify)
    - `core/packages/arena-web/test/join.property.test.tsx` (modify)
  - [x] 1.1 Add the session role to `session.ts`
    - Add `SESSION_ROLE_KEY`, `SessionRole`, `setSessionRole`, `getSessionRole`; make `clearSessionToken` also remove the role. `authHeader` stays unchanged.
    - _Requirements: 2.1_
  - [x] 1.2 Create `JudgeDoorScreen.tsx`
    - Test ids `judge-door` and `judge-door-enter` come from the existing `JUDGE_DOOR_TEST_IDS` in `testids.ts`; other ids are screen-local in a `JUDGE_DOOR_LOCAL_IDS` object in the screen file, like `JoinScreen`, and are exempt from the contract (Requirement 12.6).
    - Read `{ code, round }` once through the shared `readEntryParams` (task 5), fill the field, strip the address bar, wait for the press of `judge-door-enter`.
    - Redeem with `{ invitationCode }` only; store token and role; route by role and round (`/practice/$roundId`, `/vote/$roundId`, or the "choose a round" line with a Home link); on failure render `ErrorPanel` and keep the field editable.
    - Move focus to the heading through `useHeadingFocus`. No `console.*` call, no `localStorage`, no cookie.
    - Give every focusable element a visible focus indicator of at least 3:1 contrast against its neighbouring colors, using `core/packages/ui` tokens.
    - Under `prefers-reduced-motion: reduce`, add no motion beyond a fade of 120 ms or less.
    - Use only color, font and motion tokens from `core/packages/ui` (no raw color values) and keep text contrast at 4.5:1 or better.
    - _Requirements: 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 1.10, 1.11, 1.12, 11.1, 11.2, 11.3, 11.5, 11.7, 11.8, 11.9_
  - [x] 1.3 Add the `/judge` route in `router.ts`
    - Add `judgeRoute` and include it in `addChildren`.
    - _Requirements: 1.1_
  - [x] 1.4 Add role routing to `JoinScreen.tsx`
    - On redeem success call `setSessionRole`, then route by role when `round` is present.
    - Add the effect that, when `round` is present and a token is stored, navigates by stored role without calling redeem; with no `round` show the code field as before.
    - _Requirements: 2.2, 2.3, 2.4, 2.5, 2.6, 6.4_
  - [x]* 1.5 Write unit tests for the judge door and role routing
    - Cover the screen ids, field fill, redeem body, the three routing branches, error panel with editable field, and Join stored-session branches.
    - _Requirements: 1.2, 1.3, 1.5, 1.7, 1.8, 1.9, 1.10, 2.2, 2.3, 2.4, 2.5, 2.6_
  - [x]* 1.6 Write property test for the code field
    - **Property 3: Judge door fills and holds the code field exactly**
    - **Validates: Requirements 1.3, 1.4**
  - [x]* 1.7 Write property test for the redeem body
    - **Property 4: Redeem sends only the invitation code**
    - **Validates: Requirements 1.5**
  - [x]* 1.8 Write property test for routing by role
    - **Property 5: Successful redeem routes by role and round presence**
    - **Validates: Requirements 1.7, 1.8, 1.9, 2.2, 2.3**
  - [x]* 1.9 Write property test for token and role storage
    - In `session.test.ts` or `judgeDoor.property.test.tsx`.
    - **Property 6: Successful redeem always stores token and role together**
    - **Validates: Requirements 1.6, 2.1**
  - [x]* 1.10 Write property test for stored-session routing
    - **Property 7: A stored session skips redeem and routes by stored role**
    - **Validates: Requirements 2.4, 2.5**
  - [x]* 1.11 Write property test for redeem failure
    - **Property 8: Redeem failure never disables the code field**
    - **Validates: Requirements 1.10**
  - [x]* 1.12 Write property test for no leaks
    - **Property 9: The invitation code and session token never leak**
    - **Validates: Requirements 1.11, 1.12**
  - [x] 1.13 Verify task 1
    - Run `pnpm --filter @poppy/arena-web typecheck`, then `test`, then `lint`, then `node scripts/guards/no-dash.mjs`.

- [x] 3. Seat reveal page (runs before task 2)
  - Files:
    - `core/packages/arena-web/src/hooks/useRevealContext.ts` (modify)
    - `core/packages/arena-web/src/screens/SeatDoneScreen.tsx` (modify)
    - `core/packages/arena-web/test/useRevealContext.test.ts` (new)
    - `core/packages/arena-web/test/useRevealContext.property.test.ts` (new)
    - `core/packages/arena-web/test/seatDone.test.tsx` (modify)
    - `core/packages/arena-web/test/seatDone.property.test.tsx` (modify)
  - [x] 3.1 Rewrite `revealAvailabilityFrom` and `useRevealContext`
    - `revealAvailabilityFrom(response: unknown)` is true only for `available === true` or a `reveal.workflowOutputId` that is a non-empty string. `useRevealContext(response?)` returns `voterKind: 'practice'` for stored role `judge`, else `'counted'`. Exported names stay the same.
    - _Requirements: 5.1, 5.2_
  - [x] 3.2 Fetch and render the seat reveal in `SeatDoneScreen.tsx`
    - Call `useGetV1RoundsRoundIdSeatReveal` with `authHeader()`, enabled once the reveal link is opened. Pass `reveal.data` to `useRevealContext` and the result to `transition()`.
    - Render pending text with no rows while pending; one row per ballot (choice text and `workflowOutputId`) when shown; `ErrorPanel` with retry on failure, with no pending text.
    - Give new focusable elements a visible focus indicator of at least 3:1 contrast; under `prefers-reduced-motion: reduce` add no motion beyond a fade of 120 ms or less; use only `core/packages/ui` tokens for color, font and motion with text contrast of 4.5:1 or better.
    - _Requirements: 5.3, 5.4, 5.5, 5.6, 5.7, 5.8, 5.9, 11.2, 11.5, 11.7_
  - [x]* 3.3 Write unit tests for the reveal functions and screen
    - Cover shapes `available: false`, `available: true` with and without ballots, an empty `workflowOutputId`, a failed reveal call.
    - _Requirements: 5.1, 5.2, 5.5, 5.6, 5.7, 5.8_
  - [x]* 3.4 Write property test for reveal availability
    - **Property 18: Reveal availability is computed from the response shape alone**
    - **Validates: Requirements 5.1**
  - [x]* 3.5 Write property test for the voter kind
    - **Property 19: Reveal context's voter kind follows the stored session role**
    - **Validates: Requirements 5.2**
  - [x]* 3.6 Write property test for seat reveal rendering
    - **Property 21: Seat reveal rendering is a pure function of its own response**
    - **Validates: Requirements 5.4, 5.5, 5.6, 5.7**
  - [x]* 3.7 Write property test for a failed reveal
    - **Property 22: A failed seat reveal never shows pending**
    - **Validates: Requirements 5.8**
  - [x] 3.8 Verify task 3
    - Run `pnpm --filter @poppy/arena-web typecheck`, then `test`, then `lint`, then `node scripts/guards/no-dash.mjs`.

- [x] 2. Practice screen
  - Files:
    - `core/packages/arena-web/testids.ts` (modify, add `PRACTICE_SCREEN_TEST_IDS` and `PRACTICE_SCREEN_STATES` first)
    - `core/packages/arena-web/src/hooks/usePractice.ts` (new)
    - `core/packages/arena-web/src/components/OutputPane.tsx` (modify, widen the `testId` union)
    - `core/packages/arena-web/src/screens/PracticeScreen.tsx` (new)
    - `core/packages/arena-web/src/router.ts` (modify)
    - `core/packages/arena-web/test/testids.test.ts` (modify)
    - `core/packages/arena-web/test/practice.test.tsx` (new)
    - `core/packages/arena-web/test/practice.property.test.tsx` (new)
  - [x] 2.1 Add the practice test ids and states to `testids.ts`
    - Add `PRACTICE_SCREEN_TEST_IDS` and `PRACTICE_SCREEN_STATES` before any component uses them. Update `testids.test.ts`.
    - `exhausted` is not a member of `PRACTICE_SCREEN_STATES` and has no contract id; `PracticeScreen` tracks it in a separate `useState` and uses screen-local ids for the end-state text and its Home link.
    - _Requirements: 3.7, 12.6_
  - [x] 2.2 Create `hooks/usePractice.ts` and widen `OutputPane`
    - `usePracticeNextPair` and `usePracticeBallot` mirror `useNextPair` and `useBallot`; the ballot call sends `{ pairId, ballotToken, choice }` and no `Idempotency-Key`.
    - Widen `OutputPaneProps.testId` to accept `'practice-option-a' | 'practice-option-b'`.
    - _Requirements: 3.1, 3.5_
  - [x] 2.3 Create `PracticeScreen.tsx`
    - Two `OutputPane`s labelled "Left" and "Right"; buttons "Left", "Right", "Tie" with the key hint in a sibling `<kbd aria-hidden="true">` and `aria-keyshortcuts` of `1`, `2`, `t`; `useChoiceKeys`; one in-flight ballot at a time.
    - Every state change from `transition()`; the line "Practice votes never change a verdict." on pair, submitting and reveal states.
    - Reveal text "Workflow: Left" or "Workflow: Right" by id comparison, an unreadable message for a mismatch; "Next practice pair" button that clears state, sends `NEXT_PAIR` with voter kind `practice` and refetches.
    - Exhausted end state only for a 404 whose `detail` equals "You have seen every practice pair." (Home link, no retry), tracked in a separate `useState` flag outside `PRACTICE_SCREEN_STATES`; other 404s and other errors go to `ErrorPanel`; ballot retry resends the same body; a 401 clears the session and links to `/judge`.
    - Focus the heading on mount and on each content swap; announce reveal, end state and errors through a live region or focus. No decorative motion. None of the words "win", "loss", "listed", "score".
    - Give every focusable element (choice buttons, Next practice pair, links, retry) a visible focus indicator of at least 3:1 contrast, using `core/packages/ui` tokens.
    - Under `prefers-reduced-motion: reduce`, add no motion beyond a fade of 120 ms or less.
    - Use only color, font and motion tokens from `core/packages/ui` (no raw color values) and keep text contrast at 4.5:1 or better.
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9, 3.10, 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 4.9, 4.10, 11.1, 11.2, 11.3, 11.4, 11.5, 11.6, 11.7, 11.8_
  - [x] 2.4 Add the practice route in `router.ts`
    - Add `practiceRoute` at `/practice/$roundId` with a `beforeLoad` that redirects to `/judge` when `getSessionToken() === null`. Include it in `addChildren`.
    - _Requirements: 2.7_
  - [x]* 2.5 Write unit tests for the practice screen
    - Cover the ids and states, the three reveal texts, the end state with the exact sentence, another 404, a 401, and the banned-word scan over the file's own string literals.
    - _Requirements: 3.7, 4.2, 4.3, 4.4, 4.8, 4.9, 4.10, 2.7_
  - [x]* 2.6 Write property test for pane labels
    - **Property 10: Practice next-pair renders both sides under fixed labels**
    - **Validates: Requirements 3.2, 6.7**
  - [x]* 2.7 Write property test for key choices
    - **Property 12: Keyboard choice matches the pure key mapping**
    - **Validates: Requirements 3.4**
  - [x]* 2.8 Write property test for the ballot body
    - **Property 13: A practice ballot body holds exactly three fields and no idempotency header**
    - **Validates: Requirements 3.5**
  - [x]* 2.9 Write property test for in-flight choices
    - **Property 14: An in-flight practice ballot absorbs repeated choices**
    - **Validates: Requirements 3.6**
  - [x]* 2.10 Write property test for the disclaimer
    - **Property 15: The practice disclaimer appears on every pair-showing and reveal state**
    - **Validates: Requirements 3.8**
  - [x]* 2.11 Write property test for ballot retry
    - **Property 16: A failed practice ballot retries with the same ballot token**
    - **Validates: Requirements 3.9**
  - [x]* 2.12 Write property test for 401
    - **Property 17: A 401 from any practice call clears the session and offers the door**
    - **Validates: Requirements 3.10**
  - [x]* 2.13 Write property test for the workflow side
    - **Property 20: Workflow side text follows only the id comparison**
    - **Validates: Requirements 4.2, 4.3, 4.4**
  - [x]* 2.14 Write property test for next practice pair
    - **Property 23: Pressing next practice pair resets state and asks for another pair**
    - **Validates: Requirements 4.7**
  - [x]* 2.15 Write property test for other 404s
    - **Property 24: Any other 404 from next-pair renders its own problem text**
    - **Validates: Requirements 4.9**
  - [x]* 2.16 Write property test for banned words
    - **Property 25: The practice screen never names a verdict outcome**
    - **Validates: Requirements 4.10**
  - [x]* 2.17 Write property tests for focus and announcements
    - **Property 32: Heading focus follows every qualifying state change** (also covers the judge door)
    - **Property 33: Every announced condition carries a live region or a focus move**
    - **Validates: Requirements 11.1, 11.4**
  - [x] 2.18 Verify task 2
    - Run `pnpm --filter @poppy/arena-web typecheck`, then `test`, then `lint`, then `node scripts/guards/no-dash.mjs`.

- [x] 4. Vote UX fixes
  - Files:
    - `core/packages/arena-web/src/screens/VoteScreen.tsx` (modify)
    - `core/packages/arena-web/src/components/StatusBand.tsx` (new)
    - `core/packages/arena-web/src/components/ArenaRoot.tsx` (modify)
    - `core/packages/arena-web/src/screens/HomeScreen.tsx` (modify)
    - `core/packages/arena-web/test/vote.test.tsx` (modify)
    - `core/packages/arena-web/test/vote.property.test.tsx` (modify)
    - `core/packages/arena-web/test/statusBand.test.tsx` (new)
    - `core/packages/arena-web/test/statusBand.property.test.tsx` (new)
    - `core/packages/arena-web/test/home.test.tsx` (modify)
    - `core/packages/arena-web/test/home.property.test.tsx` (modify)
    - `core/packages/arena-web/test/arenaRoot.test.tsx` (modify)
  - [x] 4.1 Add Finish and fix labels in `VoteScreen.tsx`
    - In `recorded`, show "Finish" when `castCount === ballotCount` (sends `SEAT_DONE`, navigates to `/seat-done/$roundId`), else "Next pair". Never both.
    - Change `VOTE_LABELS` and the pane labels to bare "Left", "Right", "Tie"; keep the `<kbd>` hint as a sibling; add `aria-keyshortcuts` `1`, `2`, `t`.
    - Keep the ballot body, no `Idempotency-Key`, and the blind labels.
    - _Requirements: 6.1, 6.2, 6.3, 6.5, 6.6, 6.7, 6.8_
  - [x] 4.2 Move the status band into the root
    - Create `StatusBand.tsx` from the existing `HomeScreen` band (same `home-band` and `home-status` ids, sticky, `useStatus`, `ErrorPanel` with retry on failure). Render it once in `ArenaRoot` above `Outlet`. Remove the band and its `useStatus` call from `HomeScreen`.
    - Make sure a focused element is not hidden behind the sticky band (scroll padding using existing tokens).
    - Keep the focus indicator on the band's retry control at 3:1 contrast or better; add no motion beyond a fade of 120 ms or less under `prefers-reduced-motion: reduce`; use only `core/packages/ui` tokens with text contrast of 4.5:1 or better.
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 11.2, 11.5, 11.7_
  - [x]* 4.3 Write unit tests for labels, Finish and the band
    - Update the `vote.test.tsx` label assertions; test the Finish click path; assert one `home-band` under `ArenaRoot` for each route; update the home tests that read the band.
    - _Requirements: 6.1, 6.2, 6.3, 6.5, 6.6, 6.7, 7.1, 7.4, 7.6_
  - [x]* 4.4 Write property test for button markup
    - **Property 11: Choice buttons carry the key hint only in a separate element**
    - **Validates: Requirements 6.5, 6.6**
  - [x]* 4.5 Write property test for Finish and Next pair
    - **Property 26: Finish and Next pair are shown by the progress comparison alone**
    - **Validates: Requirements 6.1, 6.3**
  - [x]* 4.6 Write property test for Finish navigation
    - **Property 27: Finish always navigates to this round's seat-done screen**
    - **Validates: Requirements 6.2**
  - [x]* 4.7 Write property test for one band per route
    - **Property 28: The status band renders exactly once above every route's own content**
    - **Validates: Requirements 7.1, 7.4**
  - [x]* 4.8 Write property test for the status line
    - **Property 29: The status line is a pure function of the status response**
    - **Validates: Requirements 7.2**
  - [x]* 4.9 Write property test for a failed status call
    - **Property 30: A failed status call leaves the rest of the screen usable**
    - **Validates: Requirements 7.7**
  - [x] 4.10 Verify task 4
    - Run `pnpm --filter @poppy/arena-web typecheck`, then `test`, then `lint`, then `node scripts/guards/no-dash.mjs`.

- [x] 6. Dev proxy and dev scripts
  - Files:
    - `core/packages/arena-web/src/vite.ts` (modify, add and export `resolveProxyTarget`)
    - `core/packages/arena-web/test/resolveProxyTarget.test.ts` (new)
    - `core/packages/arena-web/test/resolveProxyTarget.property.test.ts` (new)
    - `apps/design-arena/vite.config.ts` (modify)
    - `apps/design-arena/package.json` (modify, add `dev`)
    - `apps/design-arena/test/build.integration.test.ts` (modify)
    - `apps/writing-arena/vite.config.ts` (modify)
    - `apps/writing-arena/package.json` (modify, add `dev`)
    - `apps/writing-arena/test/build.integration.test.ts` (modify)
    - `.env.example` (modify, add `API_PROXY_TARGET=` only)
  - [x] 6.1 Add `resolveProxyTarget` to `core/packages/arena-web/src/vite.ts`
    - Return the value when it is a non-empty, non-whitespace string, else `http://localhost:8787`.
    - _Requirements: 9.2_
  - [x] 6.2 Add the proxy and `dev` script to `apps/design-arena`
    - `server.proxy` for `/v1` in `vite.config.ts`, target from `process.env.API_PROXY_TARGET` through `resolveProxyTarget`. `"dev": "vite"` in `package.json`, with no address or secret. `bootArenaClient` and the `VITE_API_BASE_URL` rule stay unchanged.
    - _Requirements: 9.1, 9.3, 9.5_
  - [x] 6.3 Add the proxy and `dev` script to `apps/writing-arena`
    - Same change as 6.2 in this app's own `vite.config.ts` and `package.json`.
    - _Requirements: 9.1, 9.3, 9.5_
  - [x] 6.4 Add the placeholder name to `.env.example`
    - Append `API_PROXY_TARGET=` with no value. Add nothing else in this task.
    - _Requirements: 9.6_
  - [x]* 6.5 Write unit tests for `resolveProxyTarget`
    - Cover absent, empty, whitespace only and a set value.
    - _Requirements: 9.2_
  - [x]* 6.6 Write property test for the proxy target
    - **Property 31: The dev proxy target follows the environment variable rule**
    - **Validates: Requirements 9.2**
  - [x]* 6.7 Extend both build integration tests
    - Assert the built output holds no `8787` and no proxy target text, beside the existing `localhost` scan.
    - _Requirements: 9.4_
  - [x] 6.8 Verify task 6
    - Run, one at a time: `pnpm --filter @poppy/arena-web typecheck`, `test`, `lint`; then `pnpm --filter @poppy/app-design typecheck`, `test`, `lint`; then `pnpm --filter @poppy/app-writing typecheck`, `test`, `lint`; then `node scripts/guards/no-dash.mjs`.

- [x] 7. Playwright e2e (written here, not run here)
  - Files:
    - `apps/design-arena/package.json` (modify, add `test:e2e` and the two pinned dev dependencies)
    - `apps/design-arena/playwright.config.ts` (new)
    - `apps/design-arena/e2e/deployed.spec.ts` (new)
    - `apps/design-arena/e2e/judge.spec.ts` (new)
    - `apps/design-arena/test/e2eGuard.test.ts` (new)
    - `apps/writing-arena/package.json` (modify, same additions)
    - `apps/writing-arena/playwright.config.ts` (new)
    - `apps/writing-arena/e2e/deployed.spec.ts` (new)
    - `apps/writing-arena/e2e/judge.spec.ts` (new)
    - `apps/writing-arena/test/e2eGuard.test.ts` (new)
    - `apps/design-arena/vitest.config.ts` and `apps/writing-arena/vitest.config.ts` (modify only if needed to exclude `e2e/`)
    - `.env.example` (modify, add `E2E_BASE_URL=` and `E2E_JUDGE_LINK=` only)
    - `pnpm-lock.yaml` (modify only by the install that adds the two pins)
  - [x] 7.1 Add the scripts, pins and config for `apps/design-arena`
    - `@playwright/test` at exactly `1.65.0` and `@axe-core/playwright` at exactly `4.14.0`. `test:e2e` fails with a non-zero exit when `E2E_BASE_URL` is unset or empty (a `node -e` guard joined by `&&` to `playwright test`, no pipe). The default `test` script does not run e2e. `playwright.config.ts` reads the base URL only from `E2E_BASE_URL`.
    - _Requirements: 10.1, 10.2, 10.3, 10.12, 10.13_
  - [x] 7.2 Add the scripts, pins and config for `apps/writing-arena`
    - Same as 7.1 for this app.
    - _Requirements: 10.1, 10.2, 10.3, 10.12, 10.13_
  - [x] 7.3 Write `e2e/deployed.spec.ts` in both apps
    - Home heading and status band; `/verdicts` list or empty state chosen from the test's own read of `GET /v1/verdicts`, with the empty state text when there are no items; axe scan of Home and Results at widths 390 and 1280. No counted ballot, no voter redeem, no `/vote` route.
    - _Requirements: 10.4, 10.5, 10.6, 10.7, 10.10_
  - [x] 7.4 Write `e2e/judge.spec.ts` in both apps
    - Skipped with the reason "E2E_JUDGE_LINK is not set" when unset. When set: open the link, press `judge-door-enter`, reach the practice screen, make one practice ballot, assert the reveal view, "Next practice pair" and the line "Practice votes never change a verdict." Never write the link value to the console, a report, a trace name or a file.
    - _Requirements: 10.8, 10.9, 10.10, 10.11_
  - [x] 7.5 Add the placeholder names to `.env.example`
    - Append `E2E_BASE_URL=` and `E2E_JUDGE_LINK=` with no values. Add nothing else in this task.
    - _Requirements: 10.14_
  - [x]* 7.6 Write the e2e guard unit test in both apps
    - `test/e2eGuard.test.ts` spawns the `test:e2e` script with `E2E_BASE_URL` unset and with it empty, and asserts a non-zero exit both times. It never reaches a browser.
    - _Requirements: 10.1, 12.7_
  - [x] 7.7 Verify task 7 without running Playwright
    - Run, one at a time: `pnpm --filter @poppy/app-design typecheck`, `test`, `lint`; then `pnpm --filter @poppy/app-writing typecheck`, `test`, `lint`; then `node scripts/guards/no-dash.mjs`. Do not run `test:e2e`. Any doc text states that the e2e suite has not run.
    - _Requirements: 10.15, 12.8_

- [x] 8. Final checkpoint
  - Ensure all tests pass, ask the user if questions arise.
  - Run, one at a time and with no pipe: the three `@poppy/arena-web` commands, the three `@poppy/app-design` commands, the three `@poppy/app-writing` commands, then `node scripts/guards/no-dash.mjs`.

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster MVP.
- Execution order is 5, 1, 3, 2, 4, 6, 7, 8. Numbering follows the user's task list; the order follows the dependencies (entry params before the judge door, the reveal rewrite before the practice screen).
- Property 32 and Property 33 cover both new screens; the judge door part of Property 32 is checked in `judgeDoor.property.test.tsx` when task 1 is done, and the practice part in task 2.17.
- Tasks 1, 2 and 5 all edit `router.ts` or `JoinScreen.tsx`. They run in separate waves, never in parallel.
- No repo-wide turbo run, no pipe on any exit path, no state-changing git command during implementation.
- Requirements 10.15 and 11.x docs rules: the e2e suite is reported as not run until a real run is recorded.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["5.1"] },
    { "id": 1, "tasks": ["5.2"] },
    { "id": 2, "tasks": ["5.3", "5.4", "5.5"] },
    { "id": 3, "tasks": ["5.6"] },
    { "id": 4, "tasks": ["1.1"] },
    { "id": 5, "tasks": ["1.2"] },
    { "id": 6, "tasks": ["1.3"] },
    { "id": 7, "tasks": ["1.4"] },
    { "id": 8, "tasks": ["1.5", "1.6", "1.7", "1.8", "1.9", "1.10", "1.11", "1.12"] },
    { "id": 9, "tasks": ["1.13"] },
    { "id": 10, "tasks": ["3.1"] },
    { "id": 11, "tasks": ["3.2"] },
    { "id": 12, "tasks": ["3.3", "3.4", "3.5", "3.6", "3.7"] },
    { "id": 13, "tasks": ["3.8"] },
    { "id": 14, "tasks": ["2.1"] },
    { "id": 15, "tasks": ["2.2"] },
    { "id": 16, "tasks": ["2.3"] },
    { "id": 17, "tasks": ["2.4"] },
    { "id": 18, "tasks": ["2.5", "2.6", "2.7", "2.8", "2.9", "2.10", "2.11", "2.12", "2.13", "2.14", "2.15", "2.16", "2.17"] },
    { "id": 19, "tasks": ["2.18"] },
    { "id": 20, "tasks": ["4.1"] },
    { "id": 21, "tasks": ["4.2"] },
    { "id": 22, "tasks": ["4.3", "4.4", "4.5", "4.6", "4.7", "4.8", "4.9"] },
    { "id": 23, "tasks": ["4.10"] },
    { "id": 24, "tasks": ["6.1"] },
    { "id": 25, "tasks": ["6.2", "6.3", "6.4"] },
    { "id": 26, "tasks": ["6.5", "6.6", "6.7"] },
    { "id": 27, "tasks": ["6.8"] },
    { "id": 28, "tasks": ["7.1", "7.2"] },
    { "id": 29, "tasks": ["7.3", "7.4", "7.5"] },
    { "id": 30, "tasks": ["7.6"] },
    { "id": 31, "tasks": ["7.7"] },
    { "id": 32, "tasks": ["8"] }
  ]
}
```
