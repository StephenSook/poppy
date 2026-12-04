# Requirements Document

## Introduction

vote-ui builds the six voter-facing screens once in `core/packages/arena-web`: Home, Join, Vote, Seat done, Verdict and Errors. Both apps (`apps/design-arena`, `apps/writing-arena`) mount the same screens. The only per-app difference is `arena.config.ts`, which gains an output kind (`html` for design, `text` for writing). Screens use the generated client in `core/packages/api-client`, test ids and states from `core/packages/arena-web/testids.ts`, tokens from `core/packages/ui`, and `recomputeRatingVerdict` from `@poppy/engine/browser`.

Scope notes, checked against `core/packages/contract/openapi.json`:

- The Judge door is out of scope. The contract has no judge or guest redeem route (`RedeemResponse.role` is only `voter`). The ids in `JUDGE_DOOR_TEST_IDS` stay unused until a spec adds that route.
- `PairView` has no output kind. The kind comes from the app's arena config.
- The contract has no reveal-availability field. Until the API adds one additively, the Seat done screen passes `availability: false` to `transition()` and shows "pending".
- `VerdictResponse` has no separate n or as-of fields. The Verdict screen reads them from `ratingVerdictText` through `parseRatingVerdict`. Design must confirm that text holds listed state, interval, n and as-of date. If it does not, the gap goes back to the contract spec as an additive change.
- The Playwright counted flow (one ballot cast) runs only against a local API with a test database. The deployed-URL flow covers read-only screens and casts no counted ballot. `@playwright/test` 1.65.0 and `@axe-core/playwright` 4.14.0 are approved, exact pins.
- The API is gaining an additive `arenaKind` on each `GET /v1/arenas` item. Until the generated client carries it, the Home_Screen filters through one helper that treats a missing `arenaKind` as a match.

## Glossary

- **Arena_Web**: The package `core/packages/arena-web`, which holds the six screens and no app-specific words.
- **App_Shell**: One of the two thin web apps that mount Arena_Web screens and supply an Arena_Config.
- **Arena_Config**: The per-app `arena.config.ts` object. It adds `outputKind` (`html` or `text`) and an optional `arenaKind` string to the existing `heading` and `statusLine`.
- **Arena_Kind**: The optional `arenaKind` string on an Arena_Config, and the additive `arenaKind` field on each `GET /v1/arenas` item. Its values live only in the app configs.
- **Arena_Filter**: The function `arenaMatchesConfig(item, config)` in `core/packages/arena-web/src/lib/arenaFilter.ts`.
- **Not_Complete_Seam**: The function `isNotCompleteProblem(problem)` exported from `core/packages/arena-web/src/lib/errorMapping.ts`. It returns false today and is the one place a future additive not-complete field plugs in. It matches no text.
- **Home_Screen**: The screen that lists open rounds, links to past verdicts and offers "Have an invite code?".
- **Join_Screen**: The screen that takes an invitation code and redeems it.
- **Vote_Screen**: The screen that shows one blind pair and records one ballot.
- **Seat_Done_Screen**: The screen shown after the last ballot of a seat, with the reveal link.
- **Verdict_Screen**: The screen that lists stored verdicts and shows one verdict with a Verify button.
- **Error_Panel**: The component that renders a problem+json response in plain words.
- **Session_Token**: The `sessionToken` returned by `POST /v1/invitations/redeem`.
- **Output_Pane**: One side of a pair, rendering `leftOutput` or `rightOutput`.
- **Testid_Contract**: `core/packages/arena-web/testids.ts` and its `transition()` function.
- **Verify_Check**: The Verdict_Screen action that runs `recomputeRatingVerdict` on `VerdictResponse.recompute` and compares the result to `ratingVerdictText`.
- **API**: The poppy HTTP API under `/v1`, reached only through the generated client.

## Requirements

### Requirement 1: Shared screens

**User Story:** As a voter, I want one set of screens in both apps, so that the arenas behave the same way.

#### Acceptance Criteria

1. THE Arena_Web SHALL export the Home_Screen, Join_Screen, Vote_Screen, Seat_Done_Screen, Verdict_Screen and Error_Panel.
2. THE Arena_Web SHALL contain no word that names an app.
3. THE App_Shell SHALL mount the Arena_Web screens and add only its Arena_Config and routing.
4. THE Arena_Config SHALL hold an `outputKind` field with the value `html` or `text`.
5. WHERE `outputKind` is missing or has any other value, THE `validateArenaConfig` function SHALL throw an `ArenaConfigError` naming `outputKind`.
6. THE design-arena Arena_Config SHALL set `outputKind` to `html`, and THE writing-arena Arena_Config SHALL set `outputKind` to `text`.
7. THE Arena_Web SHALL add no dependency beyond those already pinned in the workspace, except `@noble/hashes` 2.4.0 (exact pin, owned by arena-web) for the Verify_Check hash.
8. WHERE `arenaKind` is present on an Arena_Config, THE `validateArenaConfig` function SHALL accept it only when it is a non-empty string equal to its trimmed form, and SHALL otherwise throw an `ArenaConfigError` naming `arenaKind`.
9. WHERE `arenaKind` is absent from an Arena_Config, THE `validateArenaConfig` function SHALL accept the config.
10. THE design-arena Arena_Config SHALL set `arenaKind` to "design", and THE writing-arena Arena_Config SHALL set `arenaKind` to "writing".

### Requirement 2: Home

**User Story:** As a voter, I want to see which rounds are open, so that I can find one to vote in.

#### Acceptance Criteria

1. WHEN the Home_Screen loads, THE Home_Screen SHALL request `GET /v1/arenas` and list each arena with its name, summary and current round.
2. WHEN an arena has a `currentRoundId`, THE Home_Screen SHALL link to the Join_Screen for that round.
3. WHEN an arena has a `seeded` value of true, THE Home_Screen SHALL label that arena as seeded in text.
4. WHEN the API returns no arenas, THE Home_Screen SHALL show a text message that no round is open.
5. THE Home_Screen SHALL link to the Verdict_Screen list and SHALL show the link text "Have an invite code?" that opens the Join_Screen.
6. IF the arena request fails, THEN THE Home_Screen SHALL render the Error_Panel with a retry control.
7. THE Home_Screen SHALL show an arena item exactly when the Arena_Filter returns true for that item and the Arena_Config.
8. THE Arena_Filter SHALL return true exactly when the item has no `arenaKind` or the item's `arenaKind` equals the Arena_Config's `arenaKind`.

### Requirement 3: Join

**User Story:** As a voter, I want to enter an invitation code, so that I can get a seat.

#### Acceptance Criteria

1. THE Join_Screen SHALL offer a labelled code field and a submit control.
2. WHEN the Join_Screen opens with a `code` query parameter, THE Join_Screen SHALL fill the code field with that value, remove the parameter from the address bar and wait for the voter to submit.
3. WHEN the voter submits a code, THE Join_Screen SHALL send `POST /v1/invitations/redeem` with a body holding only `invitationCode`.
4. WHEN the redeem call succeeds, THE Join_Screen SHALL store the Session_Token in `sessionStorage` and navigate to the Vote_Screen.
5. THE Arena_Web SHALL keep the Session_Token and the invitation code out of `localStorage`, cookies, URLs after redeem, console output and error text.
6. IF the redeem call fails, THEN THE Join_Screen SHALL render the Error_Panel and keep the code field editable.
7. WHEN the Session_Token is absent and the voter opens the Vote_Screen, THE Arena_Web SHALL navigate to the Join_Screen.

### Requirement 4: Vote

**User Story:** As a voter, I want to pick the better of two outputs without knowing the source, so that my vote is blind.

#### Acceptance Criteria

1. WHEN the Vote_Screen opens with a Session_Token, THE Vote_Screen SHALL send `POST /v1/rounds/{roundId}/seat` with a new `Idempotency-Key` header and reuse that key for retries of the same claim.
2. WHEN the seat is claimed, THE Vote_Screen SHALL send `GET /v1/rounds/{roundId}/seat/next-pair`.
3. WHEN next-pair returns status `pair`, THE Vote_Screen SHALL show `leftOutput` and `rightOutput` side by side at viewport widths of 768 px and above, and stacked at 390 px.
4. WHEN next-pair returns status `seat-done`, THE Vote_Screen SHALL navigate to the Seat_Done_Screen.
5. THE Vote_Screen SHALL label the two panes "Option A" and "Option B" and SHALL show no arm, workflow, creator, model name, baseline flag or side label from any source.
6. WHERE `outputKind` is `html`, THE Output_Pane SHALL render the output in an `iframe` using `srcdoc` with a `sandbox` attribute that holds neither `allow-scripts` nor `allow-same-origin`.
7. WHERE `outputKind` is `text`, THE Output_Pane SHALL render the output as plain text and SHALL NOT interpret it as markup.
8. THE Vote_Screen SHALL offer buttons for left, right and tie, each with a visible text label.
9. WHEN the voter presses key 1, 2 or T while no text field has focus, THE Vote_Screen SHALL choose left, right or tie respectively.
10. WHEN a choice is made, THE Vote_Screen SHALL send `POST /v1/rounds/{roundId}/ballots` with a body holding only `pairId`, `ballotToken` and `choice`, and SHALL send no `Idempotency-Key` header.
11. WHILE a ballot is in flight, THE Vote_Screen SHALL ignore further choices.
12. WHEN the ballot call returns `recorded: true`, THE Vote_Screen SHALL request `GET /v1/rounds/{roundId}/seat/progress` and show the count as "{castCount} of {ballotCount}" inside the `seat-progress-count` element.
13. THE Vote_Screen SHALL take every `data-testid` and `data-state` value from the Testid_Contract and SHALL change state only through `transition()`.
14. IF the ballot call fails, THEN THE Vote_Screen SHALL move to the `error` state, render the Error_Panel and offer a retry that reuses the same `ballotToken`.

### Requirement 5: Seat done

**User Story:** As a voter, I want a thank-you and a link to the reveal, so that I can come back later.

#### Acceptance Criteria

1. WHEN the seat is done, THE Seat_Done_Screen SHALL show a thank-you message and a bookmarkable reveal link with the test id `reveal-link`.
2. THE Seat_Done_Screen SHALL pass the availability value to `transition()` as received from the API and SHALL NOT compute availability itself.
3. WHILE the reveal state is `reveal-pending`, THE Seat_Done_Screen SHALL show the text "pending" and SHALL NOT show any reveal content.
4. WHEN the voter opens the reveal link, THE Arena_Web SHALL show the `reveal-view` element with the state from `transition()`.
5. WHEN the API sends no availability signal, THE Seat_Done_Screen SHALL pass `availability: false`.

### Requirement 6: Verdict

**User Story:** As a buyer, I want to read each round's verdict and check it myself, so that I can trust it.

#### Acceptance Criteria

1. WHEN the Verdict_Screen list opens, THE Verdict_Screen SHALL request `GET /v1/verdicts`, list each item by arena and round, and follow `nextCursor` while it is not null on a "Load more" control.
2. WHEN a round is chosen, THE Verdict_Screen SHALL request `GET /v1/rounds/{roundId}/verdict`.
3. WHEN a verdict is returned, THE Verdict_Screen SHALL show inside `verdict-block` a `verdict-label` with the text "Listed" or "Not listed", a `verdict-icon`, the interval, the count of counted ballots n, and the as-of date, each taken from the API response.
4. THE Verdict_Screen SHALL show the listed and not-listed states with a text label and an icon in addition to any color.
5. WHEN the voter activates the Verify button, THE Verdict_Screen SHALL run `recomputeRatingVerdict` from `@poppy/engine/browser` on `VerdictResponse.recompute`, serialize the result with `serializeRatingVerdict`, and compare it to `ratingVerdictText`.
6. WHEN the serialized result equals `ratingVerdictText` byte for byte, THE Verdict_Screen SHALL show "same bytes".
7. IF the serialized result differs, THEN THE Verdict_Screen SHALL show "different" and the first position and both values at which they differ.
8. IF the verdict request returns 404, THEN THE Verdict_Screen SHALL show the API's problem title and detail and SHALL NOT show "Not listed" or any loss wording.
9. WHEN the Not_Complete_Seam returns true for a 404 problem, THE Verdict_Screen SHALL show "not enough votes yet" as a state and not as a loss.
10. THE Verdict_Screen SHALL show no number that does not come from an API response.

### Requirement 7: Errors

**User Story:** As a voter, I want errors in plain words, so that I know what to do next.

#### Acceptance Criteria

1. WHEN a call returns `application/problem+json`, THE Error_Panel SHALL show the `title` and `detail` and a next step chosen by problem `type`.
2. THE Error_Panel SHALL show the `requestId` as a small label.
3. WHEN the problem is `/v1/problems/validation-error`, THE Error_Panel SHALL list each `errors[].detail`.
4. WHEN the status is 429, THE Error_Panel SHALL show the `Retry-After` value in seconds.
5. WHEN the problem is `/v1/problems/conflict-round-state`, THE Error_Panel SHALL show a message mapped from `reason` for every reason in the contract enum.
6. IF a response is not problem+json, THEN THE Error_Panel SHALL show a generic message and a retry control.
7. THE Error_Panel SHALL include a small ghost illustration that has empty alternative text, carries no meaning and sits after the message text.
8. THE Error_Panel SHALL keep the message, next step and retry control visible with the ghost shown or hidden.

### Requirement 8: Accessibility

**User Story:** As a voter using a keyboard, screen reader or reduced motion, I want the whole flow to work for me, so that I can vote without a mouse.

#### Acceptance Criteria

1. THE Arena_Web SHALL meet WCAG 2.2 level AA on all six screens.
2. THE Arena_Web SHALL let a user complete Home, Join, Vote, Seat done and Verdict with the keyboard alone.
3. THE Arena_Web SHALL show a visible focus indicator on every focusable element with at least 3:1 contrast against its surroundings.
4. THE Arena_Web SHALL convey every side and every verdict with a text label in addition to color.
5. WHEN a screen state changes, THE Arena_Web SHALL announce it to assistive technology through a live region or by moving focus to the new heading.
6. WHILE the user agent reports `prefers-reduced-motion: reduce`, THE Arena_Web SHALL show still versions of every animation and SHALL set smooth scroll off.
7. THE Vote_Screen SHALL use no decorative motion.
8. THE Arena_Web SHALL use only the colors, fonts and motion tokens in `core/packages/ui` and keep text contrast at 4.5:1 or higher.
9. THE Arena_Web SHALL write "poppy" in lowercase.

### Requirement 9: Tests

**User Story:** As a maintainer, I want tests that fail loudly, so that regressions and skipped checks are visible.

#### Acceptance Criteria

1. THE Arena_Web SHALL have Vitest component tests that find elements by the Testid_Contract ids.
2. THE Arena_Web SHALL have fast-check property tests with `numRuns` of at least 100, each tagged "Feature: vote-ui, Property N".
3. THE property tests SHALL cover: the sandbox value never holds `allow-scripts` or `allow-same-origin` for any output string; text output never creates elements for any string; key handling maps only 1, 2 and T to choices; the progress label equals "{castCount} of {ballotCount}" for any valid pair; the Error_Panel renders without throwing for any problem that parses with the contract schemas; and the Verify_Check shows "same bytes" exactly when the strings are equal.
4. THE test fixtures SHALL parse with the contract's Zod schemas.
5. THE repo SHALL have, per app, one Playwright counted flow that runs Home, Join, Vote through one ballot, progress and the Verdict list against a local API with a test database, and one deployed-URL flow that visits read-only screens only, with an axe scan on each screen. `@playwright/test` 1.65.0 and `@axe-core/playwright` 4.14.0 SHALL be exact pins.
6. THE Playwright flows SHALL read the base URL from `E2E_BASE_URL`.
7. THE `test:e2e` script SHALL exit with a failure when `E2E_BASE_URL` is unset or empty, and SHALL NOT skip.
8. THE `test:e2e` script SHALL have no pipe on its exit path.
9. THE Playwright flow that runs against a deployed URL SHALL cast no counted ballot, and THE counted flow SHALL run only against a local API with a test database.
10. THE test code and fixtures SHALL contain no invented vote, user or result presented as real data.
11. THE Arena_Web SHALL have a test showing that the Verify_Check hash `(s) => bytesToHex(sha256(utf8ToBytes(s)))` equals Node crypto SHA-256 hex for several inputs, including non-ASCII text.
