# Design Document

## Overview

`vote-ui` adds six screens to `core/packages/arena-web` (Home, Join, Vote, Seat done, Verdict,
Error_Panel) plus the `outputKind` field on `ArenaConfig`. Both `apps/design-arena` and
`apps/writing-arena` mount the same screens through a shared router helper; the only per-app
code is `arena.config.ts` and a one-line route-tree wire-up.

No new dependency is added anywhere in this design except three approved exact pins:
`@noble/hashes` 2.4.0 (owned by arena-web), `@playwright/test` 1.65.0 and
`@axe-core/playwright` 4.14.0. `@tanstack/react-router`,
`@tanstack/react-query`, `react`, `@poppy/ui`, `@poppy/api-client`, `@poppy/engine/browser`,
`zod` (already a transitive need through the generated client), `fast-check` and
`@testing-library/react` are all already pinned in the workspace (see `package.json` files read
during design). If the Vote screen or Error_Panel genuinely needs something not on that list
(for example an iframe-measurement helper or an icon not in `lucide-react`), that is a question
for the founder, not an addition made here.

## Resolved Gaps (carried over from requirements.md)

These are restated with the concrete decision this design makes, because requirements.md flagged
them as open and the Fast Task workflow has no separate clarification step after requirements.

1. **Verdict fields (n, interval, as-of date).** Confirmed by reading
   `core/packages/engine/src/rating/serialize.ts` and `types.ts`: `ratingVerdictText` is the
   canonical serialized `RatingVerdict` (compact, key-ordered UTF-8 JSON produced by
   `serializeRatingVerdict`). A `RatingVerdict` holds `workflows[].listed`, `workflows[].lower` /
   `.upper` (the interval, as a `WinShare` numerator/denominator pair), and `plan` (which holds
   `countedBallotsPerTaskPerWorkflow` and `tasksPerWorkflow`, from which n - the count of counted
   ballots - is `2 * countedBallotsPerTaskPerWorkflow * tasksPerWorkflow`, the same formula
   `serialize.ts`'s `checkWriterRules` uses as the shared `denominator`). **It holds no as-of
   date.** `VerdictResponse` (the HTTP envelope) also carries no separate as-of field - only
   `arenaId`, `ratingVerdictText`, `recompute`, `requestId`, `roundId`, `roundStatus`.
   Decision: the Verdict_Screen computes `n` and the interval from the parsed `ratingVerdictText`
   (via `parseRatingVerdict`), and **does not show an as-of date**, because the contract has none
   and `/v1` is additive-only - inventing one client-side would violate the evidence rule that
   every number comes from the API. The additive contract gap (an `asOfTime` field on `VerdictResponse`, filled from the
   round's completion timestamp) is a follow-up spec item against `core/packages/contract`,
   listed under Follow-ups in tasks.md, not work done inside `vote-ui`. Requirement 6.3's as-of
   date stays unmet until that spec lands. The
   design rule "results show n, the as-of date... next to every number" is satisfied for n and
   the interval now, and for the as-of date only once that contract field exists.

2. **Reveal availability.** Confirmed: no route or schema in `core/packages/contract` carries an
   availability flag. `RevealContext.availability` in `testids.ts` is explicitly documented as
   "Supplied by the API layer. A missing signal is passed as false." Decision: the Seat_Done /
   reveal data hook always passes `availability: false` until an additive contract field exists;
   the UI layer performs no availability computation of its own (Requirement 5.2, 5.5).

3. **outputKind.** Added to `ArenaConfig` in `core/packages/arena-web/src/arenaConfig.ts` as a
   required field with value `'html' | 'text'`, checked by `validateArenaConfig` the same way
   `heading`/`statusLine` are checked (throwing `ArenaConfigError('outputKind', ...)`). Each
   app's `arena.config.ts` gains one line.

4. **Not-complete round.** Confirmed by reading `core/packages/contract/src/errors/to-problem.ts`
   and `routes/public.ts`: `GET /v1/rounds/{roundId}/verdict` is a `VERDICT_ROUTE_IDS` route,
   where a `VerdictGateError` (not-complete) maps to a `404 ProblemNotFound`, same status as "no
   such round". There is no separate "not complete" status code or field, and the engine's gate
   message is never sent to clients. Decision: the Verdict_Screen asks one seam,
   `isNotCompleteProblem(problem)` in `lib/errorMapping.ts`, which returns false for every problem
   today. No wording is matched. The separate back-end contract spec adds an additive
   not-complete field, and only then does the seam change.

5. **Idempotency-Key.** Generated once per seat-claim attempt (via `crypto.randomUUID()`, already
   available in every supported browser and Node 24, no new dependency) and reused unchanged for
   every retry of that same claim. A new key is generated only when the voter is claiming a
   *different* seat (new `roundId`/session). Stored in the Vote_Screen's local state (not
   persisted), so a page reload starts a fresh claim with a fresh key - acceptable because the
   server's own `ProblemIdempotencyKeyReused` with `reason: 'in-flight'` or
   `'different-body'` is surfaced through the Error_Panel either way.

6. **Token storage.** `sessionStorage` only, under one key (`poppy.sessionToken`), written once
   by the Join_Screen on a successful redeem and read by `configureApiClient`'s caller (the
   App_Shell's bootstrap) and by the Vote/Seat/Verdict data hooks. Never written to
   `localStorage`, a cookie, or a URL. `configureApiClient` (from the existing mutator) only
   configures the base URL; the bearer token is attached per-request by a second, new
   `authHeader()` helper in `arena-web` that reads `sessionStorage` at call time and is passed as
   `options.headers` into the generated hooks - this keeps `@poppy/api-client` itself ignorant of
   where tokens live, matching its existing "no import from `@poppy/contract`" isolation.

7. **Routes shared via a core router helper.** A new `createArenaRouteTree()` function is added
   to `core/packages/arena-web/src/router.ts`, returning a `RootRoute` with the six screens as
   child routes. Each app's existing `router.tsx` (`createAppRouter`) is changed from building
   its own `rootRoute` to importing `createArenaRouteTree()` from `@poppy/arena-web/router` and
   passing its own `arena.config.ts` in. The apps stay thin: each `__root.tsx` is deleted, and
   `router.tsx` becomes a 6-line file that imports the shared tree and the local config.

See **Components**, **Data Hooks**, **Error Mapping**, **Accessibility**, **Sandboxed iframe
rules**, **Layout** and **Testing Strategy** sections below for the rest.

## Architecture

```
apps/design-arena/              apps/writing-arena/
  arena.config.ts (outputKind:html)  arena.config.ts (outputKind:text)
  src/router.tsx  ───────────┐    src/router.tsx  ───────────┐
                             │                                │
                             ▼                                ▼
                 core/packages/arena-web/src/router.ts
                 createArenaRouteTree(arenaConfig)
                             │
       ┌──────────┬──────────┬──────────┬──────────┬──────────┐
       ▼          ▼          ▼          ▼          ▼          ▼
     Home       Join       Vote     SeatDone    Verdict   (Error_Panel
    Screen     Screen     Screen     Screen      Screen    used by all)
       │          │          │          │          │
       └──────────┴────┬─────┴──────────┴──────────┘
                        ▼
         core/packages/arena-web/src/hooks/*.ts
         (wraps @poppy/api-client generated hooks)
                        │
                        ▼
         core/packages/api-client (generated, unmodified)
                        │
                        ▼
                     API (/v1)
```

`testids.ts` (existing, unmodified except as noted) stays the single source of test ids, states
and the `transition()` function. Screens hold their state as `ArenaState` and call `transition()`
on every event; they never set `data-state` from any other value.

## Components and Interfaces

All under `core/packages/arena-web/src/`, no app name anywhere in this package (Requirement 1.2).

```
src/
  arenaConfig.ts          # existing, gains outputKind
  router.ts               # new: createArenaRouteTree(config)
  vite.ts                 # existing, unmodified
  index.ts                # barrel, gains new exports
  session.ts              # new: sessionStorage token get/set/clear, authHeader()
  hooks/
    useArenas.ts          # GET /v1/arenas
    useRedeem.ts           # POST /v1/invitations/redeem
    useSeat.ts              # POST .../seat (Idempotency-Key), GET .../next-pair
    useBallot.ts            # POST .../ballots, GET .../progress
    useVerdictList.ts        # GET /v1/verdicts (+ cursor)
    useVerdict.ts            # GET /v1/rounds/{roundId}/verdict
  screens/
    HomeScreen.tsx
    JoinScreen.tsx
    VoteScreen.tsx
    SeatDoneScreen.tsx
    VerdictScreen.tsx
  components/
    ErrorPanel.tsx
    OutputPane.tsx          # iframe (html) or <pre> (text), per outputKind
    VerdictBlock.tsx
    SeatProgress.tsx
  lib/
    errorMapping.ts         # problem type/reason -> next-step text (Requirement 7)
    layout.ts               # pure width -> 'stacked' | 'side-by-side' (Requirement 4.3)
    diffBytes.ts             # pure first-difference finder (Requirement 6.7)
test/
  ... one *.test.tsx / *.property.test.ts per file above
```

`screens/*.tsx` are presentational + data-hook glue only; all fetch/parse logic lives in
`hooks/*.ts` so it is unit- and property-testable without rendering React.

### HomeScreen

Calls `useArenas()`. Renders a list item per arena: name, summary, "seeded" text label when
`seeded === true`, and a Join link when `currentRoundId !== null`. Empty list renders "No round is
open right now." Always renders a "Have an invite code?" link to Join, and a link to the verdict
list. A failed query renders `<ErrorPanel error={...} onRetry={refetch} />`. Items are filtered
through `arenaMatchesConfig(item, config)` (see Arena Kind Filter). The empty and error states may
carry the words "Lights out" as a small Halloween touch.

### JoinScreen

A controlled form: `invitationCode` field + submit button. On mount, reads `?code=` from the
router's search params; if present, seeds the field and calls `router.navigate({ search: {} })`
to strip it (Requirement 3.2) without a page reload. Submit calls `useRedeem().mutate({
invitationCode })`; on success writes the token via `session.setSessionToken()` and navigates to
`/vote/$roundId`. On failure renders `ErrorPanel`, field stays editable. The code field and any
rendered error text are passed through a redaction check in tests (Requirement 3.5) - the
component itself never logs the code or token (no `console.*` call touches either variable).

### VoteScreen

State machine driven by `ArenaState` from `testids.ts`, starting at `'loading'`.

1. On mount: generate (or reuse, if this is a retry within the same mounted instance)
   `Idempotency-Key` with `crypto.randomUUID()`, call `useSeat().claim(roundId, idempotencyKey)`.
2. On seat success: call `nextPair(roundId)`. `status: 'pair'` → `transition('loading',
   {type:'PAIR_READY'})` → `'pair-ready'`; `status: 'seat-done'` → `'seat-done'` and navigate to
   `/seat-done/$roundId`.
3. Renders `OutputPane` twice, labelled "Option A" / "Option B" (never any field name from
   `PairView` beyond `leftOutput`/`rightOutput`), side by side at `>=768px` and stacked at `390px`
   via the `layout.ts` pure function feeding a CSS attribute (`data-layout="stacked"` /
   `"side-by-side"`), not a JS-measured breakpoint - implemented with a CSS container query using
   the existing `--breakpoint-desktop: 768px` token, so there is no layout-thrash risk and no new
   dependency.
4. Buttons "Option A", "Option B", "Tie", plus a `keydown` listener (document-level, removed on
   unmount) that maps `'1'→left`, `'2'→right`, `'t'/'T'→tie`, ignored whenever
   `document.activeElement` is an `<input>`, `<textarea>` or any element with `contenteditable`.
5. On choice: `transition('pair-ready', {type:'SUBMIT'})` → `'submitting'`; ignore further
   choice events while in `'submitting'`. POST ballot with body `{ pairId, ballotToken, choice }`
   and no `Idempotency-Key` header (the ballot route takes none - Requirement 4.10, confirmed:
   `postV1RoundsRoundIdBallots` in the generated client takes no idempotency param). On
   `recorded: true` → `'recorded'`, then GET progress and render
   `<span data-testid="seat-progress-count">{castCount} of {ballotCount}</span>`. On failure →
   `'error'`, render `ErrorPanel` with a retry that resubmits the **same** `ballotToken` (stored in
   state from the `next-pair` response, never regenerated).

### SeatDoneScreen

Shows the thank-you text and `<a data-testid="reveal-link" href={revealUrl}>`. Reveal context is
built by a hook that always sets `availability: false` (gap #2 above) and passes `voterKind:
'counted'` always, because no contract response carries a voter kind (`RedeemResponse.role` is
only `voter`). This is the safe default: counted voters never get a per-ballot reveal. A practice
reveal needs an additive contract field first. Calls `transition(priorState, {type:'OPEN_REVEAL_LINK', context})` and renders the
`reveal-view` element with the returned `data-state`; while that state is `'reveal-pending'` it
renders only the text "pending" and no output content.

### VerdictScreen

List mode: `useVerdictList()` renders `arenaId`/`roundId` per item and a "Load more" button
exactly when `nextCursor !== null`, which calls the hook again with that cursor.

Detail mode: `useVerdict(roundId)`.
- On success: parse `ratingVerdictText` with `parseRatingVerdict` (from `@poppy/engine/browser`).
  Render `verdict-block` containing `verdict-label` ("Listed"/"Not listed", from
  `workflows[0].listed` - a round's `RoundPlan.workflowsPerArena` may exceed 1, in which case the
  block repeats per workflow entry, each with its own label/icon/interval), `verdict-icon` (an
  `lucide-react` icon already available through `@poppy/ui`, chosen by listed/not-listed, never
  color alone), the interval (`lower`/`upper` `WinShare`s rendered as a percentage range), n
  (computed as described in gap #1), and no as-of date (gap #1).
- On 404: call `isNotCompleteProblem(problem)` from `lib/errorMapping.ts`. Today the server sends
  the same 404 not-found problem for "no such round" and "not complete", and the engine's gate
  message is never sent to clients, so no wording is matched. The seam returns false until the
  separate back-end contract spec adds an additive not-complete field. When it returns true,
  render "not enough votes yet" as a state (not through `ErrorPanel`, since this is not an error -
  Requirement 6.9); otherwise render `ErrorPanel` with the problem's own title/detail and never
  "Not listed" or loss wording (Requirement 6.8).
- Verify button: calls `recomputeRatingVerdict(mapRecomputeToRatingInput(verdict.recompute))`
  from `@poppy/engine/browser`, serializes with `serializeRatingVerdict`, compares byte-for-byte
  to the original `ratingVerdictText` (encoded consistently via `TextEncoder`). Equal → "same
  bytes". Different → "different" plus the first differing byte position and both values, from
  `lib/diffBytes.ts`.

  `VerdictResponse.recompute` supplies `plan`, `resampleCount`, `seed`, `seedCommitment`,
  `taskIds`, `workflowIds`, `attempts`, `records` - every field `RatingInput` needs except `hash`.
  `RatingInput.hash` is a pure function of text with no server dependency
  (`core/packages/engine/src/rating/types.ts`: `RatingHashFn = (text: string) => string`). The
  hash comes from `@noble/hashes` 2.4.0 (exact pin, owned by arena-web) and is passed into the
  engine recompute as `(s) => bytesToHex(sha256(utf8ToBytes(s)))`. A test shows it equals Node
  crypto SHA-256 hex for several inputs, including non-ASCII text. No pure-JS hash is added to the
  engine. If the `core/packages/checks` pinned-versions check rejects the dependency, a row is
  added in `core/packages/checks/src/pinnedVersions.ts` with arena-web as owner.

### ErrorPanel

Props: `{ error: ApiProblemError | ApiNonProblemError; onRetry?: () => void }`.

- `ApiProblemError`: renders `problem.title`, `problem.detail`, `problem.requestId` as a small
  label, and a next-step string from `lib/errorMapping.ts` keyed by `problem.type`. For
  `/v1/problems/validation-error`, additionally lists every `errors[].detail`. For
  `/v1/problems/rate-limited`, shows `retryAfterSeconds` in seconds. For
  `/v1/problems/conflict-round-state`, maps every value of `ProblemConflictRoundStateReason`
  (from the generated client) to a message - the mapping is exhaustive and a unit test asserts
  every enum member has an entry, so a new reason added to the contract fails CI until mapped.
- `ApiNonProblemError`: generic message + retry control, never fabricates a title/detail.
- A small ghost illustration (SVG, from `@poppy/ui` if available there, else an inline SVG
  committed in `arena-web`) with `alt=""` and `aria-hidden="true"`, placed after the message text
  in DOM order; its presence/absence never hides the message, next-step or retry control (they sit
  in a sibling element, not conditionally rendered based on the illustration).

## Data Models

`vote-ui` introduces no new wire types: every request/response shape is a generated type from
`core/packages/api-client/src/generated/hooks.ts` (`ArenaListResponse`, `RedeemBody`,
`RedeemResponse`, `ClaimSeatBody`, `SeatResponse`, `NextPairResponse`, `PairView`,
`VoterBallotSubmission`, `BallotRecordedResponse`, `SeatProgressResponse`, `VerdictListResponse`,
`VerdictResponse`, and every `Problem*` type), or an engine type from
`core/packages/engine/src/browser.ts` (`RatingVerdict`, `RatingInput`, `RatingWorkflowEntry`,
`WinShare`). The only new local types are:

```ts
// arenaConfig.ts
export type OutputKind = 'html' | 'text';
export interface ArenaConfig {
  readonly heading: string;
  readonly statusLine: string;
  readonly outputKind: OutputKind;
  readonly arenaKind?: string;
}

// lib/errorMapping.ts
export type NextStepMessage = string;

// lib/diffBytes.ts
export interface ByteDiff {
  readonly position: number;
  readonly expected: number; // byte value in ratingVerdictText
  readonly actual: number;   // byte value in the recomputed bytes
}
export function firstDifference(a: Uint8Array, b: Uint8Array): ByteDiff | null;

// lib/layout.ts
export type PaneLayout = 'stacked' | 'side-by-side';
```

Verdict display values (n, interval, listed) are not new types - they are read directly off the
parsed `RatingVerdict`'s existing fields (`plan`, `workflows[].lower`/`.upper`/`.listed`), per gap
#1, with no intermediate DTO that could drift from the engine's own shape.

## Data Hooks and Session

`src/session.ts`:
```ts
const KEY = 'poppy.sessionToken';
export function setSessionToken(token: string): void { sessionStorage.setItem(KEY, token); }
export function getSessionToken(): string | null { return sessionStorage.getItem(KEY); }
export function clearSessionToken(): void { sessionStorage.removeItem(KEY); }
export function authHeader(): Record<string, string> {
  const token = getSessionToken();
  return token === null ? {} : { Authorization: `Bearer ${token}` };
}
```
Every hook that calls a `voterBearer`-secured route passes `{ headers: authHeader() }` as the
generated client's request options. `configureApiClient(baseUrl)` is called once at app bootstrap
(in each app's `main.tsx`, reading `import.meta.env.VITE_API_BASE_URL` - already the pattern
implied by `parseBaseUrl`); it never touches the token.

Hooks wrap the generated `use*`/`get*` functions one-to-one (no caching logic beyond what
`@tanstack/react-query` already provides) so that the Zod-validated generated types flow through
unchanged, and so hook logic (header building, response-shape narrowing) is unit-testable without
React.

## Error Mapping (`lib/errorMapping.ts`)

```ts
export const NEXT_STEP_BY_TYPE: Record<string, string> = {
  '/v1/problems/validation-error': 'Check the highlighted fields and try again.',
  '/v1/problems/unauthorized': 'Your session has ended. Enter your invite code again.',
  '/v1/problems/forbidden': 'This action is not available for your seat.',
  '/v1/problems/not-found': 'This page or round could not be found.',
  '/v1/problems/idempotency-key-reused': 'Reload the page and try again.',
  '/v1/problems/conflict-round-state': 'See the message below for what to do next.',
  '/v1/problems/rate-limited': 'Wait for the time shown, then try again.',
  '/v1/problems/dependency-unavailable': 'The service is temporarily unavailable. Try again shortly.',
  '/v1/problems/internal-error': 'Something went wrong on our side. Try again.',
};

export const CONFLICT_REASON_MESSAGE: Record<ProblemConflictRoundStateReason, string> = {
  'no-seat-available': 'No seat is open for this round right now.',
  'seat-not-assigned': 'You have not claimed a seat in this round yet.',
  'seat-not-open': 'Your seat is not open for voting.',
  'seat-not-closed': 'Your seat has not finished yet.',
  'workflow-cap-reached': 'This workflow has reached its limit for this round.',
  'task-already-shown': 'That task was already shown in your seat.',
  'not-in-seat-schedule': 'That pair is not part of your seat.',
  'round-complete': 'This round is complete.',
  'round-closed': 'This round is closed.',
  'identity-already-seated': 'You already have a seat in this round.',
  'token-recorded-with-different-choice': 'That ballot was already recorded with a different choice.',
  'token-recorded-with-different-record': 'That ballot was already recorded differently.',
};

/**
 * Seam for the not-complete state. The server sends an identical 404 for not-found and
 * not-complete, and the engine's gate message is never sent to clients, so this returns false
 * until the separate back-end contract spec adds an additive not-complete field.
 */
export function isNotCompleteProblem(problem: ClientProblem): boolean;
```
`CONFLICT_REASON_MESSAGE` is declared with a `Record<ProblemConflictRoundStateReason, string>`
type so TypeScript itself fails the build if the generated enum gains a member this map omits -
belt-and-suspenders with the exhaustiveness unit test.

## Sandboxed iframe rules (OutputPane, `outputKind: 'html'`)

```tsx
<iframe
  data-testid="vote-option-a" // or vote-option-b
  srcDoc={output}
  sandbox="" // empty value: every restriction on, so no scripts, no same-origin, no popups
  referrerPolicy="no-referrer"
  title="Option A"
/>
```
The `sandbox` value is built by a pure function `buildSandboxAttr(): string` that returns a fixed,
hardcoded empty string containing no caller-supplied token - so there is no path, for any `output`
string, by which `allow-scripts` or `allow-same-origin` can appear (Requirement 4.6, Requirement
9.3's sandbox property). No `allow-popups`, `allow-forms` or any other token is set, since outputs are read-only.
(An earlier draft used `allow-popups-to-escape-sandbox`; it does nothing without `allow-popups`,
so it was dropped.)

For `outputKind: 'text'`, `OutputPane` renders `<pre>{output}</pre>` - React's default text-node
escaping means no string can ever produce an element, satisfying Requirement 4.7 by construction;
the property test for this (Requirement 9.3) asserts the rendered DOM subtree has exactly one
child (a text node) for any input string, including ones containing `<script>`, `&lt;`, etc.

## Layout (`lib/layout.ts`)

A pure function used only to decide the `data-layout` attribute for tests and for the CSS
container-query fallback class name; actual responsive behavior is CSS (`@container` query at the
existing `--breakpoint-desktop: 768px` token), not JS-measured, so there is no resize-listener
code to test for correctness beyond the pure mapping:
```ts
export function layoutFor(viewportWidthPx: number): 'stacked' | 'side-by-side' {
  return viewportWidthPx >= 768 ? 'side-by-side' : 'stacked';
}
```

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of
a system - a formal statement about what the system should do.*

### Property 1: outputKind validation is total and precise

For any value assigned to `outputKind` on an otherwise-valid `ArenaConfig`, `validateArenaConfig`
throws `ArenaConfigError` naming the field `'outputKind'` if and only if the value is not exactly
the string `'html'` or exactly the string `'text'`.

**Validates: Requirements 1.4, 1.5**

### Property 2: Arena list rendering surfaces every arena's fields

For any `ArenaListResponse`-shaped list of arenas (varying length, names, summaries,
`currentRoundId` nullability, `seeded` booleans), the Home_Screen's rendered output contains each
arena's name and summary, a Join link exactly for arenas with a non-null `currentRoundId`, and the
text "seeded" exactly for arenas with `seeded === true`.

**Validates: Requirements 2.1, 2.2, 2.3**

### Property 3: Join code round-trips from URL to field and is stripped

For any non-empty invitation code string used as the `code` query parameter, after the Join_Screen
mounts, the code field's value equals that string and the address bar's search params no longer
contain `code`.

**Validates: Requirements 3.2**

### Property 4: Redeem request body holds only invitationCode

For any invitation code string the voter submits, the body sent to
`POST /v1/invitations/redeem` is exactly `{ invitationCode: code }`, with no other key.

**Validates: Requirements 3.3**

### Property 5: Successful redeem stores exactly the returned token and never leaks it

For any `RedeemResponse` with any `sessionToken` string, after a successful redeem,
`sessionStorage` holds that exact token under the app's one key, and that token (and the
invitation code submitted) appear in none of: `localStorage`, `document.cookie`, the current URL,
any `console.*` call made during the flow, or any text rendered by `ErrorPanel`.

**Validates: Requirements 3.4, 3.5**

### Property 6: Idempotency-Key is stable across retries of one claim and fresh per claim

For any sequence of retries of the same seat-claim attempt, every `Idempotency-Key` header sent
has the same value; for any two independent seat-claim attempts (different mounted VoteScreen
instances), the two keys are different with overwhelming probability (never equal across 100
generated runs).

**Validates: Requirements 4.1**

### Property 7: Output panes never carry identity, regardless of output content

For any `PairView`-shaped pair (arbitrary `leftOutput`/`rightOutput` strings, including strings
containing the words "arm", "workflow", "creator", "model", "baseline"), the rendered Vote_Screen
shows the labels "Option A" and "Option B" and shows no field named `arm`, `workflowId`,
`creatorId`, `model`, `baseline` or `side` from any data source other than the pair's own output
text.

**Validates: Requirements 4.5**

### Property 8: Sandbox attribute never grants scripts or same-origin, for any output

For any string used as an `html`-kind output (including strings designed to look like sandbox
tokens), the `sandbox` attribute rendered on the output `iframe` never contains the substring
`allow-scripts` or the substring `allow-same-origin`.

**Validates: Requirements 4.6, 9.3**

### Property 9: Text output is never interpreted as markup

For any string used as a `text`-kind output (including strings containing HTML tags, entities, or
script-like content), the rendered output subtree contains no element created from that string's
content - only a single text node whose content equals the input string.

**Validates: Requirements 4.7, 9.3**

### Property 10: Key handling maps only 1, 2 and T to choices, only outside text input

For any keyboard key value and any focus state (a text-editable element focused or not), a
`keydown` event selects a choice if and only if the key is `'1'`, `'2'` or `'t'`/`'T'` and no
text-editable element has focus; the selected choice is left for `'1'`, right for `'2'`, tie for
`'t'`/`'T'`, and no other key ever selects a choice.

**Validates: Requirements 4.9, 9.3**

### Property 11: Ballot request body and header shape is exact

For any valid `pairId`, `ballotToken` and `choice`, the body sent to
`POST /v1/rounds/{roundId}/ballots` is exactly `{ pairId, ballotToken, choice }` and the request
carries no `Idempotency-Key` header.

**Validates: Requirements 4.10**

### Property 12: In-flight ballots absorb further choices

For any sequence of choice events fired while a ballot submission is in flight, exactly one
`POST .../ballots` request is sent for that pair, carrying the first choice made.

**Validates: Requirements 4.11**

### Property 13: Progress label format is exact for any valid counts

For any `SeatProgress` with `castCount <= ballotCount`, both non-negative integers, the rendered
`seat-progress-count` element's text equals exactly `"{castCount} of {ballotCount}"`.

**Validates: Requirements 4.12, 9.3**

### Property 14: Rendered state always equals transition()'s output

For any sequence of `ArenaEvent`s applied to a mounted Vote_Screen or reveal view starting from
its initial state, the `data-state` attribute on the relevant surface after each event equals
`transition()` applied to the same sequence, and every `data-testid`/`data-state` pair used is a
member of the Testid_Contract's lists.

**Validates: Requirements 4.13**

### Property 15: Ballot retry reuses the original ballotToken

For any ballot submission that fails and is retried, the `ballotToken` in the retried request body
equals the `ballotToken` in the original request body.

**Validates: Requirements 4.14**

### Property 16: Reveal availability passed to transition always equals the API's boolean, never computed

For any value received from the API for availability (`true`, `false`, or absent/undefined), the
`RevealContext.availability` passed into `transition()` is `true` exactly when the received value
is strictly `true`, and `false` in every other case (including absent) - and the Seat_Done screen
performs no other computation to derive it. When that value is `false`, the rendered reveal state
shows exactly the text "pending" and renders no output content.

**Validates: Requirements 5.2, 5.3, 5.5**

### Property 17: Reveal view state always equals transition()'s output

For any `RevealContext` (voter kind and availability) used with an `OPEN_REVEAL_LINK` event from
any prior reveal-related state, the `reveal-view` element's `data-state` equals `transition(prior,
{type:'OPEN_REVEAL_LINK', context})`.

**Validates: Requirements 5.4**

### Property 18: Verdict list pagination follows nextCursor exactly when present

For any `VerdictListResponse` with any `items` array and any `nextCursor` (a string or `null`),
the Verdict_Screen renders every item by its arena and round, and renders a "Load more" control if
and only if `nextCursor !== null`; activating it requests the next page with that exact cursor.

**Validates: Requirements 6.1**

### Property 19: Verdict block surfaces exactly the parsed verdict's fields

For any `RatingVerdict` value (generated with the engine's own arbitrary, so it always satisfies
`checkWriterRules`), serialized into a `ratingVerdictText` and passed through the Verdict_Screen's
rendering path, the rendered `verdict-block` contains, for each workflow entry: the text "Listed"
or "Not listed" matching `listed`, a `verdict-icon` element, the interval derived from `lower`/
`upper`, and the count n derived from `plan` - all equal to values computable from that same
`RatingVerdict`, and never equal to a value not derivable from it.

**Validates: Requirements 6.3, 6.4, 6.10**

### Property 20: Verify_Check reports "same bytes" exactly on byte equality

For any `VerdictResponse.recompute`-shaped input and any `ratingVerdictText` string, activating
Verify shows "same bytes" if and only if `serializeRatingVerdict(recomputeRatingVerdict(...))`
is byte-for-byte equal to `ratingVerdictText`; otherwise it shows "different" together with the
correct first differing byte position and the two byte values at that position, as computed by a
reference byte-by-byte scan.

**Validates: Requirements 6.5, 6.6, 6.7**

### Property 21: A 404 on the verdict route never shows loss wording, and distinguishes not-complete from not-found

For any `ProblemNotFound` body returned from `GET /v1/rounds/{roundId}/verdict`, the
Verdict_Screen's rendered output never contains the text "Not listed" and never contains loss
wording; it shows "not enough votes yet" exactly when `isNotCompleteProblem(problem)` returns
true, and otherwise renders the problem's own `title` and `detail` through `ErrorPanel`.

**Validates: Requirements 6.8, 6.9**

### Property 22: Error_Panel renders without throwing for any contract-valid problem, and every conflict reason maps to a message

For any response body that parses successfully against one of the contract's generated problem
Zod schemas, rendering `ErrorPanel` with the resulting `ApiProblemError` does not throw, shows the
problem's `title`, `detail` and `requestId`; for `/v1/problems/validation-error` it shows every
`errors[].detail`; for `/v1/problems/rate-limited` it shows `retryAfterSeconds`; and for
`/v1/problems/conflict-round-state`, for every value of `ProblemConflictRoundStateReason`, it
shows a non-empty mapped message.

**Validates: Requirements 7.1, 7.2, 7.3, 7.4, 7.5, 9.3**

### Property 23: Non-problem responses never throw and always offer retry

For any HTTP error status and any body/content-type combination that fails every contract problem
schema, rendering `ErrorPanel` with the resulting `ApiNonProblemError` does not throw and shows a
generic message plus a retry control.

**Validates: Requirements 7.6**

### Property 24: arenaMatchesConfig shows an item exactly when it has no arenaKind or its arenaKind equals the config's

For any arena list item (with or without `arenaKind`, any string value) and any valid `ArenaConfig`
(with or without `arenaKind`), `arenaMatchesConfig(item, config)` returns true if and only if the
item has no `arenaKind` or the item's `arenaKind` equals the config's `arenaKind`, and the
Home_Screen shows exactly the items for which it returns true.

**Validates: Requirements 1.8, 1.9, 2.7, 2.8**

## Property Reflection

- Properties 16 and 17 both concern the reveal path but test different things (pass-through
  correctness of the availability value vs. general equivalence to `transition()` for any event);
  kept separate since 16 is the security/no-computation guarantee and 17 is the general wiring
  guarantee, and 16 also captures the specific "pending" rendering required by 5.3 which 17 does
  not.
- Property 14 (Vote_Screen general transition equivalence) and Property 17 (reveal-specific
  transition equivalence) are not merged because they exercise different surfaces
  (`vote-screen` vs `reveal-view`) with different event vocabularies; a single property would
  need to branch internally, which is just two properties wearing one name.
  Requirement 4.13's "every testid/state is in the Testid_Contract" clause is folded into Property
  14 rather than kept as a separate property, since any violation of listed-values would already
  make the equality check in Property 14 fail against `transition()`'s own narrow return type.
- Requirement 4.1's "new header on first call" and "reused header on retry" are one property
  (Property 6), not two, since reuse-on-retry and freshness-across-claims are two assertions about
  the same key-generation function.
- Requirements 6.5, 6.6 and 6.7 (Verify_Check outcomes) are merged into Property 20: "same bytes"
  and "different + position + values" are the two branches of one total function over byte arrays,
  so testing them as one property (generating both equal and unequal pairs) is more faithful than
  three partial ones.
- Requirements 7.1 and 7.2 (title/detail and requestId) are merged into Property 22 along with
  7.3-7.5, since all five are different facets of "rendering one contract-valid problem body
  produces the right visible content" and a single generator over the union of problem schemas
  covers all of them without loss of precision.
- Property 2 absorbs what could have been three separate properties (name/summary presence, join
  link presence, seeded label) because all three are assertions about the same rendering function
  applied to the same generated arena list; splitting them would just re-run the same generator
  three times.
- Requirement 6.10 ("no number not from an API response") has no independent test of its own; it
  is subsumed by Property 19, since that property already pins every rendered number to a value
  derivable from the parsed `RatingVerdict` and no other source.

## Error Handling

All errors surface as either `ApiProblemError` (parsed, typed per the problem schemas) or
`ApiNonProblemError` (opaque, status + content-type only) from the existing
`core/packages/api-client` mutator - `vote-ui` adds no new error type, only the rendering
(`ErrorPanel`) and routing (`errorMapping.ts`) layers on top. `ApiConfigError` (missing/invalid
base URL) is a startup-time fatal the app shells handle before rendering any screen (out of scope
for `vote-ui` itself, same as today).

## Accessibility

- Every screen's root heading receives focus (`tabIndex={-1}; ref.current?.focus()`) on mount and
  on state transitions that change the screen's purpose (e.g. pair-ready → seat-done), satisfying
  Requirement 8.5 without a separate live region on every surface. The `seat-progress-count` and
  `verdict-label` elements additionally sit inside an `aria-live="polite"` wrapper, since those
  update without a navigation.
- All interactive elements are native `<button>`/`<a>`/`<input>` elements styled with
  `@poppy/ui`'s `Button`, which already carries the `focus-visible:outline-2
  outline-offset-2 outline-poppy` treatment - poppy red (#C8143C) against paper (#FAFAF7) is
  verified >=3:1 by the existing `core/packages/ui/src/contrast` tooling, reused rather than
  re-derived here.
- Side and verdict labels are always text + icon (lucide-react, already a `@poppy/ui` dependency),
  never color alone, per Property 7/19 and the `design.md` steering rule.
- `prefers-reduced-motion: reduce` is read once via `window.matchMedia`, exposed as a CSS class on
  the root element; the Vote_Screen has no animation at all (steering `design.md`: "no decorative
  motion"), so reduced-motion only affects screen-transition fades elsewhere, which fall back to no
  transition.
- Keyboard-only completion (Requirement 8.2) follows from every action being a native focusable
  element plus the Vote_Screen's documented 1/2/T shortcuts; no custom focus trap is introduced.

## Testing Strategy

- **Unit tests (Vitest, `@testing-library/react`)**: one example-based test per screen for its
  static/structural requirements (presence of fields, specific empty-state text, specific
  redirect-when-no-token behavior) - the cases marked "example" or "no" (procedural) in the
  prework. Component tests look elements up only by the Testid_Contract's ids/states.
- **Property tests (fast-check, `numRuns: 100` minimum)**: one file per property above, each
  tagged exactly `"Feature: vote-ui, Property N"` in its `describe`/`it` title, per the tech
  steering rule. Fixtures for `ArenaListResponse`, `VerdictListResponse`, `VerdictResponse`,
  `PairView`, `SeatProgress` and every `Problem*` shape are generated and then parsed with the
  contract's own Zod schemas (`core/packages/api-client`'s re-exported `generated/zod.ts`) before
  use, so no fixture can silently drift from the contract (Requirement 9.4). `RatingVerdict`
  fixtures for Properties 19-20 reuse the engine's own arbitrary from
  `core/packages/engine/src/rating/serialize.property.test.ts` rather than inventing a new one.
- **Playwright + axe** (`@playwright/test` 1.65.0 and `@axe-core/playwright` 4.14.0, exact pins):
  two flows per app (`apps/design-arena`, `apps/writing-arena`). The counted flow runs Home → Join
  → Vote (one ballot) → progress → Verdict list against a local API with a test database, with an
  axe scan on every screen. The deployed-URL flow visits read-only screens only and casts no
  counted ballot, ever (Requirement 9.9). Neither flow visits the reveal. `test:e2e` reads `E2E_BASE_URL` and the script is:
  ```json
  "test:e2e": "node -e \"if(!process.env.E2E_BASE_URL){process.exit(1)}\" && playwright test"
  ```
  so an unset/empty `E2E_BASE_URL` fails the command with no pipe on its exit path (Requirements
  9.6-9.8), and the command never silently skips.
- **Known coupling point**: Property 21's not-complete branch goes through the one seam
  `isNotCompleteProblem(problem)` in `lib/errorMapping.ts`. It returns false today and matches no
  text, so there is no wording to drift. When the back-end contract spec adds an additive
  not-complete field, only the body of that function changes. Until then the "not enough votes
  yet" branch is tested by stubbing the seam to return true.

## Look and Copy (binding)

- Paper background, ink text. Poppy red only for the one primary action and for focus.
- Schibsted Grotesk for text. JetBrains Mono for numbers and codes.
- The brand is always lowercase "poppy".
- Few words, one job per screen.
- Sides and verdicts are never shown by color alone.
- Focus is always visible. `prefers-reduced-motion` is respected.
- A small Halloween touch appears only in empty and error states, for example "Lights out" for an
  empty list and "Trick or treat?" above the invitation code box. It is never used where it costs
  clarity.
- Every number comes from the API. No placeholder number is ever shown.

## Arena Kind Filter

`ArenaConfig` gains an optional `arenaKind?: string`. `validateArenaConfig` accepts it when absent,
and when present requires a non-empty string equal to its trimmed form, else throws
`ArenaConfigError('arenaKind', ...)`. The values `"design"` and `"writing"` live only in
`apps/design-arena/arena.config.ts` and `apps/writing-arena/arena.config.ts`; `core/` names no app.

The API is gaining an additive `arenaKind` on each `GET /v1/arenas` item. Until the generated
client has it, `lib/arenaFilter.ts` exports the one helper the Home_Screen uses:

```ts
export function arenaMatchesConfig(
  item: { readonly arenaKind?: string },
  config: ArenaConfig,
): boolean {
  return item.arenaKind === undefined || item.arenaKind === config.arenaKind;
}
```

An item with no `arenaKind` is shown; an item with one is shown only when it equals the config's.
When the generated type gains the field, only the parameter type changes.
