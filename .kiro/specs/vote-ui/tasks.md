# Implementation Plan: vote-ui

## Overview

Language is TypeScript (strict). Each task is one commit and leaves typecheck, lint and test green. Tests are written in the same task as the code they test, so no task is optional. Property tests use fast-check with `numRuns` of at least 100 and are titled `Feature: vote-ui, Property N`. Fixtures parse with the contract's Zod schemas before use. No new dependency is added except three approved exact pins: `@noble/hashes` 2.4.0 (owned by arena-web, task 12), and `@playwright/test` 1.65.0 with `@axe-core/playwright` 4.14.0 (tasks 14 and 15). If any other task finds it needs one, it stops and flags the founder.

All screen code goes in `core/packages/arena-web/src` and contains no app name. Apps keep only `arena.config.ts` and a thin router.

Task 4 creates the route tree with heading-only route components for the five screens. Tasks 5, 6, 10 and 11 replace those with the real screens. Task 9 completes the Vote route.

## Tasks

- [x] 1. Add `outputKind` to ArenaConfig
  - Add `OutputKind = 'html' | 'text'` and a required `outputKind` field to `ArenaConfig` in `core/packages/arena-web/src/arenaConfig.ts`.
  - Make `validateArenaConfig` throw `ArenaConfigError('outputKind', ...)` for any value other than exactly `'html'` or `'text'`.
  - Set `outputKind: 'html'` in `apps/design-arena/arena.config.ts` and `outputKind: 'text'` in `apps/writing-arena/arena.config.ts`. Update existing tests that build configs.
  - Export `OutputKind` from the barrel.
  - Property test: **Property 1: outputKind validation is total and precise** (tag "Feature: vote-ui, Property 1").
  - Unit tests: both app configs validate with their expected kind.
  - Commit: `feat(arena-web): add outputKind to ArenaConfig`
  - _Requirements: 1.4, 1.5, 1.6_
  - _Properties: 1_

- [x] 2. Add session storage, auth header and request hooks
  - Create `src/session.ts` with `setSessionToken`, `getSessionToken`, `clearSessionToken` and `authHeader`, using `sessionStorage` under the one key `poppy.sessionToken`.
  - Create `src/lib/idempotency.ts` with a claim-key helper that uses `crypto.randomUUID()` and returns the same key for retries of one claim.
  - Create `src/hooks/useArenas.ts`, `useRedeem.ts`, `useSeat.ts`, `useBallot.ts`, `useVerdictList.ts` and `useVerdict.ts`. Each wraps the matching generated client call one to one and passes `{ headers: authHeader() }` on voter routes.
  - The redeem body is `{ invitationCode }` only. The ballot body is `{ pairId, ballotToken, choice }` only, with no `Idempotency-Key`. The seat claim sends `Idempotency-Key`.
  - Export hooks and session helpers from the barrel.
  - Declare in `core/packages/arena-web/package.json` the workspace and already-pinned dependencies the screens import (`react`, `@tanstack/react-query`, `@tanstack/react-router`, `@poppy/ui`, `@poppy/api-client`, `@poppy/engine`, `@testing-library/react`, `jsdom`), at the same versions the apps use. Add no new package.
  - Property tests (tag each "Feature: vote-ui, Property N"):
    - **Property 4: Redeem request body holds only invitationCode**
    - **Property 6: Idempotency-Key is stable across retries of one claim and fresh per claim** (helper level)
    - **Property 11: Ballot request body and header shape is exact**
  - Unit tests: token is never written to `localStorage` or `document.cookie`; `authHeader` is empty with no token.
  - Commit: `feat(arena-web): add session storage and API request hooks`
  - _Requirements: 3.3, 3.4, 3.5, 4.1, 4.10_
  - _Properties: 4, 6, 11_

- [x] 3. Add Error_Panel and error mapping
  - Create `src/lib/errorMapping.ts` with `NEXT_STEP_BY_TYPE`, `CONFLICT_REASON_MESSAGE` typed as `Record<ProblemConflictRoundStateReason, string>`, and the seam `isNotCompleteProblem(problem)`. The seam returns false today because the server sends the same 404 for not found and not complete. It matches no text and is the one place a future additive not-complete field plugs in.
  - Create `src/components/ErrorPanel.tsx` for `ApiProblemError` and `ApiNonProblemError`. It shows title, detail, `requestId`, next step, validation `errors[].detail`, and `retryAfterSeconds` for rate limits. Non-problem errors show a generic message and a retry control.
  - Add the ghost illustration after the message text with `alt=""` and `aria-hidden="true"`. The message, next step and retry control sit in a sibling element that does not depend on the ghost.
  - Export `ErrorPanel` from the barrel.
  - Property tests (tag each "Feature: vote-ui, Property N"):
    - **Property 22: Error_Panel renders without throwing for any contract-valid problem, and every conflict reason maps to a message**
    - **Property 23: Non-problem responses never throw and always offer retry**
  - Unit tests: every enum member of `ProblemConflictRoundStateReason` has a non-empty message; the ghost can be removed from the DOM and the message, next step and retry remain.
  - Commit: `feat(arena-web): add Error_Panel with problem mapping`
  - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8, 9.3_
  - _Properties: 22, 23_

- [x] 4. Add shared route tree and thin apps
  - Create `src/router.ts` exporting `createArenaRouteTree(config)` with routes for Home, Join, Vote (`/vote/$roundId`), Seat done (`/seat-done/$roundId`) and Verdict (list and `/verdicts/$roundId`). Each route renders a heading-only component from `src/screens/*.tsx` that later tasks fill in.
  - Add a `./router` export to `core/packages/arena-web/package.json`.
  - Add a redirect from the Vote route to Join when `getSessionToken()` is null.
  - Change `apps/design-arena/src/router.tsx` and `apps/writing-arena/src/router.tsx` to import the shared tree and their own config. Delete each app's `routes/__root.tsx` and update the app tests that referenced it.
  - Confirm the core package still has no app name in it.
  - Unit tests: both apps build a router with all six paths; Vote without a token lands on Join.
  - Commit: `feat(arena-web): add shared route tree and mount it in both apps`
  - _Requirements: 1.1, 1.2, 1.3, 1.7, 3.7_

- [x] 5. Build Home_Screen
  - Add an optional `arenaKind?: string` to `ArenaConfig` in `core/packages/arena-web/src/arenaConfig.ts`. When present, `validateArenaConfig` requires a non-empty string equal to its trimmed form, otherwise it throws `ArenaConfigError('arenaKind', ...)`. Absent is valid. Core names no app: set `arenaKind: 'design'` only in `apps/design-arena/arena.config.ts` and `arenaKind: 'writing'` only in `apps/writing-arena/arena.config.ts`.
  - Create `src/lib/arenaFilter.ts` with `arenaMatchesConfig(item, config)`. It returns true when the item has no `arenaKind` or the item's `arenaKind` equals `config.arenaKind`. The generated client has no `arenaKind` on `GET /v1/arenas` items yet (the API is adding it additively), so the helper reads it through a narrow optional-field type and is the one place the field plugs in later.
  - Create `src/screens/HomeScreen.tsx` using `useArenas`. Show only items for which `arenaMatchesConfig(item, config)` is true. List each arena's name and summary, a "seeded" text label when `seeded` is true, and a Join link when `currentRoundId` is not null.
  - Show "No round is open right now." for an empty list, a "Have an invite code?" link to Join, and a link to the verdict list. Render `ErrorPanel` with retry on failure.
  - Replace the Home route placeholder with this screen.
  - Note: the Home empty state may say "Lights out" as a small Halloween touch, in empty and error states only. The required message and the retry control stay visible.
  - Property tests (tag each "Feature: vote-ui, Property N"):
    - **Property 2: Arena list rendering surfaces every arena's fields**
    - **Property 24: arenaMatchesConfig shows an item exactly when it has no arenaKind or its arenaKind equals the config's**
  - Unit tests: empty-state text, both fixed links, failed request shows Error_Panel with retry; `validateArenaConfig` accepts absent `arenaKind` and rejects empty, whitespace-padded and non-string values; both app configs validate with their expected kind.
  - Commit: `feat(arena-web): add Home_Screen`
  - _Requirements: 1.8, 1.9, 1.10, 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8_
  - _Properties: 2, 24_

- [x] 6. Build Join_Screen
  - Create `src/screens/JoinScreen.tsx` with a labelled code field and submit control.
  - Read `?code=` on mount, fill the field, strip the parameter with `router.navigate({ search: {} })`, and wait for submit.
  - On success store the token with `setSessionToken` and navigate to `/vote/$roundId`. On failure render `ErrorPanel` and keep the field editable. No `console.*` call touches the code or token.
  - Replace the Join route placeholder with this screen.
  - Property tests (tag each "Feature: vote-ui, Property N"):
    - **Property 3: Join code round-trips from URL to field and is stripped**
    - **Property 5: Successful redeem stores exactly the returned token and never leaks it**
  - Unit tests: field and submit are present; redeem failure keeps the field editable.
  - Commit: `feat(arena-web): add Join_Screen`
  - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6_
  - _Properties: 3, 5_

- [x] 7. Add Output_Pane and layout helper
  - Create `src/components/OutputPane.tsx`. For `html` it renders an `iframe` with `srcDoc`, `referrerPolicy="no-referrer"`, a `title` and a `sandbox` value from the pure `buildSandboxAttr()`, which returns a fixed string with neither `allow-scripts` nor `allow-same-origin`. For `text` it renders a `<pre>` with the output as one text node.
  - Create `src/lib/layout.ts` with `layoutFor(width)` returning `'side-by-side'` at 768 and above and `'stacked'` below. Add the container-query CSS using the existing `--breakpoint-desktop` token.
  - Export both from the barrel.
  - Property tests (tag each "Feature: vote-ui, Property N"):
    - **Property 8: Sandbox attribute never grants scripts or same-origin, for any output**
    - **Property 9: Text output is never interpreted as markup**
  - Unit tests: `layoutFor(390)` is stacked, `layoutFor(768)` is side by side; `html` kind renders an iframe and `text` kind renders no iframe.
  - Commit: `feat(arena-web): add sandboxed Output_Pane and layout helper`
  - _Requirements: 4.3, 4.6, 4.7, 9.3_
  - _Properties: 8, 9_

- [x] 8. Add choice key handling
  - Create `src/lib/keys.ts` with a pure `choiceForKey(key, focusIsTextEditable)` returning `'left'`, `'right'`, `'tie'` or `null` (`1`, `2`, `t` or `T` only, and `null` while a text input, textarea or contenteditable element has focus).
  - Create `src/hooks/useChoiceKeys.ts`, a document-level `keydown` listener that is removed on unmount and calls a supplied handler.
  - Export both from the barrel.
  - Property test: **Property 10: Key handling maps only 1, 2 and T to choices, only outside text input** (tag "Feature: vote-ui, Property 10").
  - Unit tests: the listener is removed on unmount.
  - Commit: `feat(arena-web): add choice key handling for vote`
  - _Requirements: 4.9, 9.3_
  - _Properties: 10_

- [x] 9. Build Vote_Screen state machine
  - Create `src/screens/VoteScreen.tsx`. It starts at `loading`, claims the seat with one `Idempotency-Key` per mounted claim, then calls next-pair.
  - `pair` moves to `pair-ready` through `transition()`. `seat-done` navigates to the Seat done route.
  - Render two `OutputPane`s labelled "Option A" and "Option B", plus buttons with visible text for left, right and tie, wired to `useChoiceKeys`. Show no arm, workflow, creator, model, baseline or side field.
  - Submit moves to `submitting` and ignores further choices. `recorded: true` moves to `recorded`, then fetches progress and renders `seat-progress-count` as `"{castCount} of {ballotCount}"`. Failure moves to `error`, renders `ErrorPanel`, and retry resends the same `ballotToken`.
  - Take every `data-testid` and `data-state` from `testids.ts` and change state only through `transition()`.
  - Replace the Vote route placeholder with this screen.
  - Property tests (tag each "Feature: vote-ui, Property N"):
    - **Property 6: Idempotency-Key is stable across retries of one claim and fresh per claim** (screen level)
    - **Property 7: Output panes never carry identity, regardless of output content**
    - **Property 12: In-flight ballots absorb further choices**
    - **Property 13: Progress label format is exact for any valid counts**
    - **Property 14: Rendered state always equals transition()'s output**
    - **Property 15: Ballot retry reuses the original ballotToken**
  - Unit tests: `seat-done` navigates to the Seat done route; buttons carry visible text labels.
  - Commit: `feat(arena-web): add Vote_Screen state machine`
  - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.8, 4.10, 4.11, 4.12, 4.13, 4.14, 9.1, 9.3_
  - _Properties: 6, 7, 12, 13, 14, 15_

- [x] 10. Build Seat_Done_Screen and reveal view
  - Create `src/hooks/useRevealContext.ts` that passes the API's availability value through unchanged and passes `false` when absent. It always passes `voterKind: 'counted'`, since no contract response carries a voter kind. It computes nothing itself.
  - Create `src/screens/SeatDoneScreen.tsx` with a thank-you message, the `reveal-link` anchor, and the `reveal-view` element whose `data-state` comes from `transition(prior, { type: 'OPEN_REVEAL_LINK', context })`. While the state is `reveal-pending`, show only the text "pending".
  - Replace the Seat done route placeholder with this screen.
  - Property tests (tag each "Feature: vote-ui, Property N"):
    - **Property 16: Reveal availability passed to transition always equals the API's boolean, never computed**
    - **Property 17: Reveal view state always equals transition()'s output**
  - Unit tests: thank-you text and `reveal-link` are present; no availability signal gives "pending".
  - Commit: `feat(arena-web): add Seat_Done_Screen and reveal view`
  - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5_
  - _Properties: 16, 17_

- [x] 11. Build Verdict_Screen list and detail
  - Create `src/components/VerdictBlock.tsx` and `src/screens/VerdictScreen.tsx` with list and detail modes.
  - List mode: items by arena and round, and a "Load more" control exactly when `nextCursor !== null`, requesting the next page with that cursor.
  - Detail mode: parse `ratingVerdictText` with `parseRatingVerdict`. Render `verdict-block` per workflow entry with `verdict-label` ("Listed" or "Not listed"), `verdict-icon` (text plus icon, never color alone), the interval from `lower` and `upper`, and n from `plan`. Show no as-of date, because the contract carries none (see Follow-ups).
  - On 404, call `isNotCompleteProblem(problem)` from `lib/errorMapping.ts`. When it returns true, show "not enough votes yet" as a state. Otherwise render `ErrorPanel`. The seam returns false today, so every 404 renders `ErrorPanel`. No text is matched. Never show "Not listed" or loss wording on a 404.
  - Replace the Verdict route placeholders with this screen.
  - Property tests (tag each "Feature: vote-ui, Property N"; Property 19 reuses the engine's own `RatingVerdict` arbitrary):
    - **Property 18: Verdict list pagination follows nextCursor exactly when present**
    - **Property 19: Verdict block surfaces exactly the parsed verdict's fields**
    - **Property 21: A 404 on the verdict route never shows loss wording, and distinguishes not-complete from not-found**
  - Unit tests: with the seam stubbed to return true, the screen shows "not enough votes yet"; with the real seam, a 404 renders `ErrorPanel`.
  - Commit: `feat(arena-web): add Verdict_Screen list and detail`
  - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.8, 6.9, 6.10_
  - _Properties: 18, 19, 21_

- [x] 12. Add Verify_Check to Verdict_Screen
  - Create `src/lib/diffBytes.ts` with `firstDifference(a, b): ByteDiff | null`.
  - Add `@noble/hashes` 2.4.0 (exact pin, owned by arena-web) to `core/packages/arena-web/package.json`. If the `core/packages/checks` pinned-versions check rejects it, add a row in `core/packages/checks/src/pinnedVersions.ts` with arena-web as owner.
  - Add a Verify button to the detail view. It maps `VerdictResponse.recompute` to a `RatingInput`, passing `(s) => bytesToHex(sha256(utf8ToBytes(s)))` as `RatingInput.hash` (`sha256` from `@noble/hashes/sha2`, `bytesToHex` and `utf8ToBytes` from `@noble/hashes/utils`). It runs `recomputeRatingVerdict` and `serializeRatingVerdict` from `@poppy/engine/browser`, encodes with `TextEncoder`, and compares to `ratingVerdictText`. Equal shows "same bytes". Different shows "different", the first position and both byte values.
  - Add no pure-JS hash to the engine and import no Node crypto in screen code.
  - Property test: **Property 20: Verify_Check reports "same bytes" exactly on byte equality** (tag "Feature: vote-ui, Property 20"), checked against a reference byte scan.
  - Unit tests: `firstDifference` on equal arrays, differing arrays, and arrays of different length; the hash function equals Node crypto SHA-256 hex (`createHash('sha256')`) for several inputs, including non-ASCII text.
  - Commit: `feat(arena-web): add Verify_Check to Verdict_Screen`
  - _Requirements: 1.7, 6.5, 6.6, 6.7, 9.3, 9.11_
  - _Properties: 20_

- [x] 13. Accessibility pass
  - Move focus to each screen's root heading on mount and on purpose-changing state changes (`tabIndex={-1}`). Put `seat-progress-count` and `verdict-label` inside `aria-live="polite"` wrappers.
  - Read `prefers-reduced-motion` once through `window.matchMedia`, expose it as a root class, and turn off smooth scroll and transitions under it. The Vote_Screen has no decorative motion.
  - Check that all controls are native elements with the `@poppy/ui` focus style, that every side and verdict has a text label, that all color, font and motion values come from `core/packages/ui` tokens, and that "poppy" is lowercase in all UI text.
  - Unit tests: heading has focus after mount and after the pair-ready to seat-done change; live regions exist; the reduced-motion class is set when `matchMedia` reports reduce; the screens contain no capitalised "Poppy".
  - Commit: `feat(arena-web): add focus, live regions and reduced-motion handling`
  - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 8.7, 8.8, 8.9_

- [ ] 14. Add test:e2e script and design-arena Playwright flows
  - Add `@playwright/test` 1.65.0 and `@axe-core/playwright` 4.14.0 as devDependencies of `apps/design-arena`, exact pins (approved). If the pinned-versions check rejects them, add rows in `core/packages/checks/src/pinnedVersions.ts`.
  - Add `test:e2e` to `apps/design-arena/package.json` with no pipe on its exit path. It exits non-zero when `E2E_BASE_URL` is unset or empty, and runs `playwright test` otherwise.
  - Add `apps/design-arena/e2e/counted.spec.ts`: Home, Join, Vote through one ballot, progress and the Verdict list, with an axe scan on each screen. It runs only against a local API with a test database, with the base URL from `E2E_BASE_URL` and the invitation code from an environment variable named in `.env.example` (placeholder name only).
  - Add `apps/design-arena/e2e/deployed.spec.ts`: visits read-only screens only (Home, Join form without submitting, Verdict list and detail), with an axe scan on each. It casts no counted ballot and redeems no invitation, ever.
  - Keep Playwright out of the default `test` script so the unit gate stays green without a URL.
  - Unit test: a Vitest test spawns the script with `E2E_BASE_URL` unset and with it empty, and asserts a non-zero exit in both cases.
  - Commit: `test(design-arena): add e2e flows and test:e2e script`
  - _Requirements: 9.5, 9.6, 9.7, 9.8, 9.9, 9.10, 8.1_

- [ ] 15. Add writing-arena Playwright flows
  - Add `@playwright/test` 1.65.0 and `@axe-core/playwright` 4.14.0 to `apps/writing-arena` as exact pins.
  - Add `test:e2e` to `apps/writing-arena/package.json` with the same guard as task 14, plus `apps/writing-arena/e2e/counted.spec.ts` (local API with a test database only) and `apps/writing-arena/e2e/deployed.spec.ts` (read-only screens only, no counted ballot, ever), each with an axe scan on each screen. The counted Vote step asserts a text output, not an iframe.
  - Unit test: the same unset and empty `E2E_BASE_URL` guard test as task 14.
  - Commit: `test(writing-arena): add e2e flows and test:e2e script`
  - _Requirements: 9.5, 9.6, 9.7, 9.8, 9.9, 9.10, 8.1_

- [ ] 16. Add docs note for vote-ui
  - Add `docs/vote-ui.md` describing only what ran: the screens that exist, the tests that passed with their commands, and the e2e command with its `E2E_BASE_URL` requirement.
  - Label PLANNED: the as-of date on verdicts, reveal availability from the API, and the judge door. State that the e2e flows have not run against a deployed URL unless they have, and say which commands were run.
  - Commit: `docs(vote-ui): record what ran and what is planned`
  - _Requirements: 8.9, 9.5_

## Follow-ups (not tasks in this spec)

- **As-of date on verdicts.** Add an additive `asOfTime` field to `VerdictResponse` in `core/packages/contract`, filled from the round's completion time, then show it in `VerdictBlock`. `/v1` changes only additively, so this needs its own contract spec. Until then the Verdict_Screen shows n and the interval only, and Requirement 6.3's as-of date is unmet.
- **Reveal availability.** Add an additive availability field to the contract. Until then the Seat done screen passes `availability: false`.
- **Judge door.** Needs a judge redeem route in the contract first.
- **Voter kind.** The contract has no practice or counted signal, so Seat done always passes `voterKind: 'counted'`. A practice reveal needs an additive contract field.
- **Raw-runs link.** The design steering says results show a raw-runs link next to every number. Neither the requirements nor the contract has one, so the Verdict screen has none.
- **Not-complete detection.** `isNotCompleteProblem(problem)` is the built seam and returns false today. An additive, distinct not-complete field in the problem body, added by the back-end contract spec, is the one change that makes it return true.

## Notes

- Every property test is part of its task and must pass in that task's commit. None are optional.
- Each task is one commit, staged by named paths only.
- Task 4 uses heading-only placeholders so the build stays green. They are replaced in tasks 5, 6, 9, 10 and 11.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2"] },
    { "id": 2, "tasks": ["3"] },
    { "id": 3, "tasks": ["4"] },
    { "id": 4, "tasks": ["5"] },
    { "id": 5, "tasks": ["6"] },
    { "id": 6, "tasks": ["7"] },
    { "id": 7, "tasks": ["8"] },
    { "id": 8, "tasks": ["9"] },
    { "id": 9, "tasks": ["10"] },
    { "id": 10, "tasks": ["11"] },
    { "id": 11, "tasks": ["12"] },
    { "id": 12, "tasks": ["13"] },
    { "id": 13, "tasks": ["14"] },
    { "id": 14, "tasks": ["15"] },
    { "id": 15, "tasks": ["16"] }
  ]
}
```
