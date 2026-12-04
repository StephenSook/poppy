# Requirements Document

## Introduction

judge-door is a front-end spec. It adds the judge door and the practice screen to `core/packages/arena-web`, finishes the seat reveal, fixes four vote screen problems, makes the entry parameters exact, adds a dev proxy to both apps, and adds a read-only Playwright suite for deployed URLs. Both apps (`apps/design-arena`, `apps/writing-arena`) mount the same screens, so no app gets a different screen.

Facts checked against the real sources before writing:

- The generated client in `core/packages/api-client/src/generated` already has `postV1InvitationsRedeem` (the `RedeemResponse.role` is `voter` or `judge`), the practice next-pair call and `postV1RoundsRoundIdPracticeBallots`, and `getV1RoundsRoundIdSeatReveal`. This spec adds no API route and no contract field.
- The `vote-ui` spec marked the judge door out of scope and left tasks 14 and 15 (Playwright flows) open. This spec delivers the judge door and the deployed-URL part of those two tasks. It does not add a counted-ballot flow.
- `RevealResponse` is `{ available: false }` or `{ available: true, ballots: [{ choice, pairId, workflowOutputId }] }`. `PracticeBallotResponse.reveal` holds only `workflowOutputId`. `PairView` holds `leftOutputId` and `rightOutputId`, so the workflow side is found by comparing ids.
- `revealAvailabilityFrom` in `useRevealContext.ts` returns false for every response today, and `useRevealContext` always passes `voterKind: 'counted'`. Both are wired to the wire values here.
- The practice next-pair route answers 404 not-found for two cases. The contract comment says the case where the judge session has seen every pair carries the detail "You have seen every practice pair." The Practice_Screen tells the two cases apart by that exact detail only. Design must confirm the string against the contract before relying on it.
- The Join_Screen reads `?code=` and `?round=` from the router's `searchStr`. TanStack Router parses search values as JSON by default, so a value such as `0e0`, `-0` or `true` can be rewritten before the screen reads it.
- The "empty verdict state" in the deployed checks means the empty list state of the Verdict_Screen. The check reads the API answer first and asserts the matching state, so it works whether or not the deployed API holds verdicts.

Working constraints for this spec: no em dash and no en dash in any file; `.kiro/steering/design.md` and `.kiro/steering/evidence.md` apply; every number on a screen comes from the API; "poppy" is lowercase; screens use few words; keyboard focus is visible; reduced motion is respected; checks run package-scoped, one command at a time; no state-changing git command is run by the implementer except the commits the git steering allows.

## Glossary

- **Arena_Web**: The package `core/packages/arena-web`. It holds the shared screens and no app-specific word.
- **App_Shell**: One of the two thin web apps, `apps/design-arena` and `apps/writing-arena`.
- **API**: The poppy HTTP API under `/v1`, reached only through the generated client.
- **Entry_Params**: The `code` and `round` values read from `window.location.search` as raw strings.
- **Session_Store**: The helpers in `core/packages/arena-web/src/session.ts`. They hold the session token and the session role in `sessionStorage` only.
- **Session_Role**: The `role` value (`voter` or `judge`) from the redeem response, kept in the Session_Store beside the token.
- **Judge_Door_Screen**: The screen at `/judge` that redeems a judge invitation code.
- **Join_Screen**: The existing screen at `/join`.
- **Home_Screen**: The existing screen at `/`.
- **Status_Band**: The sticky band with the wordmark "poppy" and the status line. It lives today inside the Home_Screen.
- **Practice_Screen**: The new screen at `/practice/$roundId` that shows practice pairs to a judge.
- **Practice_Ballot**: One call to `POST /v1/rounds/{roundId}/practice/ballots`. It never changes a verdict.
- **Workflow_Side**: The side (left or right) whose output id equals `reveal.workflowOutputId` in a Practice_Ballot response.
- **Vote_Screen**: The existing screen at `/vote/$roundId`.
- **Seat_Done_Screen**: The existing screen at `/seat-done/$roundId`.
- **Reveal_View**: The element with test id `reveal-view` on the Seat_Done_Screen, shown when the reveal link is opened.
- **Key_Hint**: The small `1`, `2` or `T` mark next to a choice button. It is separate from the button label.
- **Output_Pane**: The existing component that renders one side of a pair.
- **Error_Panel**: The existing component that renders a problem+json response in plain words.
- **Testid_Contract**: `core/packages/arena-web/testids.ts`, with its `transition()` function.
- **Dev_Server**: The Vite development server started by the `dev` script of an App_Shell.
- **E2E_Suite**: The Playwright tests run by the `test:e2e` script of an App_Shell.
- **Deployed_Checks**: The read-only part of the E2E_Suite that runs against `E2E_BASE_URL`.
- **Judge_Flow**: The part of the E2E_Suite that opens the link in `E2E_JUDGE_LINK` and walks the practice screen.
- **Delivery**: The commits and files this spec produces.

## Requirements

### Requirement 1: Judge door

**User Story:** As a judge, I want a door that takes my invitation code, so that I can start practice without a seat.

#### Acceptance Criteria

1. THE Arena_Web SHALL serve the Judge_Door_Screen at the path `/judge` in both App_Shells.
2. THE Judge_Door_Screen SHALL carry the test id `judge-door`, a labelled code field, and a submit control with the test id `judge-door-enter`.
3. WHEN the Judge_Door_Screen opens with a `code` entry parameter, THE Judge_Door_Screen SHALL fill the code field with that value exactly and wait for the judge to press `judge-door-enter`.
4. WHEN the judge types in the code field, THE Judge_Door_Screen SHALL hold the typed value exactly as entered.
5. WHEN the judge presses `judge-door-enter` with a non-empty code, THE Judge_Door_Screen SHALL send `POST /v1/invitations/redeem` with a body holding only `invitationCode`.
6. WHEN the redeem call succeeds, THE Judge_Door_Screen SHALL store the session token and the Session_Role through the Session_Store.
7. WHEN the redeem call succeeds with role `judge` and a `round` entry parameter is present, THE Judge_Door_Screen SHALL navigate to `/practice/$roundId` for that round.
8. WHEN the redeem call succeeds with role `voter` and a `round` entry parameter is present, THE Judge_Door_Screen SHALL navigate to `/vote/$roundId` for that round.
9. WHEN the redeem call succeeds and no `round` entry parameter is present, THE Judge_Door_Screen SHALL show one line telling the user to choose a round on the home page, and a link to the Home_Screen.
10. IF the redeem call fails, THEN THE Judge_Door_Screen SHALL render the Error_Panel and keep the code field editable.
11. WHEN the Judge_Door_Screen has read the Entry_Params, THE Judge_Door_Screen SHALL remove `code` and `round` from the address bar and keep their values in screen state.
12. THE Judge_Door_Screen SHALL keep the invitation code and the session token out of `localStorage`, cookies, console output, error text and the address bar after redeem.

### Requirement 2: Session role and Join routing

**User Story:** As a judge, I want the Join page to send me to practice, so that I land in the right place from any link.

#### Acceptance Criteria

1. THE Session_Store SHALL keep the Session_Role in `sessionStorage` under one key and SHALL clear the Session_Role when the session token is cleared.
2. WHEN the Join_Screen redeem call succeeds with role `judge` and a `round` entry parameter is present, THE Join_Screen SHALL navigate to `/practice/$roundId` for that round.
3. WHEN the Join_Screen redeem call succeeds with role `voter` and a `round` entry parameter is present, THE Join_Screen SHALL navigate to `/vote/$roundId` for that round.
4. WHEN the Join_Screen opens with a `round` entry parameter and the Session_Store holds a session token and the Session_Role is `voter` or absent, THE Join_Screen SHALL navigate to `/vote/$roundId` for that round without calling the redeem route.
5. WHEN the Join_Screen opens with a `round` entry parameter and the Session_Store holds a session token and the Session_Role is `judge`, THE Join_Screen SHALL navigate to `/practice/$roundId` for that round without calling the redeem route.
6. WHEN the Join_Screen opens with a stored session token and no `round` entry parameter, THE Join_Screen SHALL show the code field as it does without a stored session.
7. WHEN the Practice_Screen route opens and the Session_Store holds no session token, THE Arena_Web SHALL navigate to `/judge`.

### Requirement 3: Practice screen

**User Story:** As a judge, I want to pick between two outputs and then see which was the workflow, so that I can try the arena without changing any result.

#### Acceptance Criteria

1. WHEN the Practice_Screen opens, THE Practice_Screen SHALL request `GET /v1/rounds/{roundId}/practice/next-pair` with the session token.
2. WHEN next-pair returns a pair, THE Practice_Screen SHALL render `leftOutput` and `rightOutput` in two Output_Panes using the `outputKind` of the Arena_Config, labelled "Left" and "Right".
3. THE Practice_Screen SHALL offer buttons labelled "Left", "Right" and "Tie", each with a Key_Hint of `1`, `2` and `T`.
4. WHEN the judge presses key 1, 2 or T while no text field has focus, THE Practice_Screen SHALL choose left, right or tie respectively.
5. WHEN a choice is made, THE Practice_Screen SHALL send `POST /v1/rounds/{roundId}/practice/ballots` with a body holding `pairId`, `ballotToken` and `choice` only, and no `Idempotency-Key` header.
6. WHILE a Practice_Ballot is in flight, THE Practice_Screen SHALL ignore further choices.
7. THE Practice_Screen SHALL take every state change from `transition()` in the Testid_Contract and every `data-testid` and `data-state` value from the Testid_Contract.
8. THE Practice_Screen SHALL show the line "Practice votes never change a verdict." on every state that shows a pair or a reveal.
9. IF a Practice_Ballot call fails, THEN THE Practice_Screen SHALL render the Error_Panel with a retry that resends the same `ballotToken`.
10. IF a practice call returns 401, THEN THE Practice_Screen SHALL clear the Session_Store and show a link to `/judge`.

### Requirement 4: Practice reveal and end state

**User Story:** As a judge, I want a plain text reveal after each practice ballot and an honest end when pairs run out, so that I know what happened.

#### Acceptance Criteria

1. WHEN a Practice_Ballot response returns `recorded: true`, THE Practice_Screen SHALL pass the availability of that response to `transition()` through `revealAvailabilityFrom` and show the Reveal_View only when `transition()` returns `reveal-shown`.
2. WHEN `reveal.workflowOutputId` equals `leftOutputId` of the pair on screen, THE Practice_Screen SHALL show the text "Workflow: Left" in the Reveal_View.
3. WHEN `reveal.workflowOutputId` equals `rightOutputId` of the pair on screen, THE Practice_Screen SHALL show the text "Workflow: Right" in the Reveal_View.
4. IF `reveal.workflowOutputId` equals neither `leftOutputId` nor `rightOutputId`, THEN THE Practice_Screen SHALL show a plain message that the reveal could not be read and SHALL name no side.
5. THE Practice_Screen SHALL show the Workflow_Side as text and SHALL NOT show it by color alone.
6. WHILE the Reveal_View is shown, THE Practice_Screen SHALL show a button labelled "Next practice pair".
7. WHEN the judge presses "Next practice pair", THE Practice_Screen SHALL clear the pair and the reveal, send `NEXT_PAIR` with voter kind `practice` to `transition()` and request the next pair.
8. IF next-pair returns a 404 problem whose `detail` equals "You have seen every practice pair.", THEN THE Practice_Screen SHALL show that sentence as an end state with a link to the Home_Screen and no retry control.
9. IF next-pair returns any other 404 problem, THEN THE Practice_Screen SHALL render the Error_Panel with the title and detail of that problem.
10. THE Practice_Screen SHALL NOT show the words "win", "loss", "listed" or "score" for a Practice_Ballot.

### Requirement 5: Seat reveal

**User Story:** As a voter, I want to see my own picks after the round is complete, so that I can check what I chose.

#### Acceptance Criteria

1. THE `revealAvailabilityFrom` function SHALL return true exactly when its argument is an object with `available` equal to true, or an object with a `reveal` object holding a non-empty string `workflowOutputId`, and SHALL return false for every other argument.
2. THE `useRevealContext` hook SHALL pass `voterKind` as `practice` when the Session_Role is `judge` and as `counted` when the Session_Role is `voter` or absent.
3. WHEN the voter opens the reveal link on the Seat_Done_Screen, THE Seat_Done_Screen SHALL send `GET /v1/rounds/{roundId}/seat/reveal` with the session token.
4. THE Seat_Done_Screen SHALL pass the response of the reveal call to `revealAvailabilityFrom` and the result to `transition()` without computing availability from any other value.
5. WHILE the Reveal_View state is `reveal-pending`, THE Seat_Done_Screen SHALL show the text "pending" and no ballot.
6. WHILE the reveal response has `available` equal to false, THE Seat_Done_Screen SHALL keep the Reveal_View in `reveal-pending`.
7. WHEN the reveal response has `available` equal to true, THE Seat_Done_Screen SHALL show each entry of `ballots` as one row with its choice as text and its `workflowOutputId`.
8. IF the reveal call fails, THEN THE Seat_Done_Screen SHALL render the Error_Panel with a retry control and SHALL NOT show "pending" as the result.
9. THE Seat_Done_Screen SHALL show no number that does not come from the reveal response.

### Requirement 6: Vote screen fixes

**User Story:** As a voter, I want a clear Finish step, a fast rejoin and readable choice buttons, so that voting has no dead ends.

#### Acceptance Criteria

1. WHILE the Vote_Screen state is `recorded` and the progress response has `castCount` equal to `ballotCount`, THE Vote_Screen SHALL show a button labelled "Finish" and SHALL NOT show the "Next pair" button.
2. WHEN the voter presses "Finish", THE Vote_Screen SHALL send `SEAT_DONE` to `transition()` and navigate to `/seat-done/$roundId` for the round.
3. WHILE the Vote_Screen state is `recorded` and `castCount` is less than `ballotCount`, THE Vote_Screen SHALL show the "Next pair" button and SHALL NOT show the "Finish" button.
4. WHEN the Join_Screen opens with a `round` entry parameter and a stored session token with Session_Role `voter` or absent, THE Join_Screen SHALL navigate to the Vote_Screen for that round (see Requirement 2, criterion 4).
5. THE Vote_Screen SHALL label its choice buttons "Left", "Right" and "Tie" with no key text inside the label.
6. THE Vote_Screen SHALL show each Key_Hint in an element separate from the button label, and SHALL expose the key through the `aria-keyshortcuts` attribute of the button.
7. THE Vote_Screen SHALL label its two Output_Panes "Left" and "Right" with no Key_Hint in the pane label.
8. THE Vote_Screen SHALL keep the existing ballot body, the absent `Idempotency-Key` on ballots, and the blind labels that name no arm, workflow, creator, model or baseline.

### Requirement 7: Status band on every screen

**User Story:** As a voter, I want the sticky poppy band on every screen, so that I always see the live status.

#### Acceptance Criteria

1. THE Arena_Web SHALL render the Status_Band once, in the root layout, above every route.
2. THE Status_Band SHALL show the wordmark "poppy" in lowercase and the status line taken from `GET /v1/status`, as the Home_Screen does today.
3. THE Status_Band SHALL stay at the top of the viewport while the page scrolls.
4. THE Home_Screen SHALL NOT render a second Status_Band.
5. WHEN a focusable element receives keyboard focus, THE Arena_Web SHALL keep that element fully visible and not covered by the Status_Band.
6. THE Status_Band SHALL keep the existing test ids `home-band` and `home-status`.
7. IF the status request fails, THEN THE Status_Band SHALL render the Error_Panel with a retry control and the rest of the screen SHALL stay usable.

### Requirement 8: Exact entry parameters

**User Story:** As a user with an unusual code, I want the code in my link to arrive unchanged, so that redeem works.

#### Acceptance Criteria

1. THE Arena_Web SHALL read the Entry_Params from `window.location.search` before the router parses the address.
2. THE Arena_Web SHALL provide the Entry_Params to the Join_Screen and the Judge_Door_Screen as strings exactly equal to the decoded query values.
3. WHEN the query holds `code=0e0`, THE Entry_Params SHALL hold the string `0e0`.
4. WHEN the query holds `code=-0`, THE Entry_Params SHALL hold the string `-0`.
5. WHEN the query holds `code=true`, THE Entry_Params SHALL hold the string `true`.
6. WHEN the query holds the same key twice, THE Entry_Params SHALL hold the first value.
7. WHEN a query key is absent, THE Entry_Params SHALL hold null for that key.
8. THE Join_Screen and the Judge_Door_Screen SHALL NOT read `code` or `round` from the router's parsed search.
9. IF a later navigation changes the address, THEN THE Entry_Params captured at load SHALL stay unchanged for the life of the page.

### Requirement 9: Dev proxy and dev script

**User Story:** As a developer, I want a dev server that reaches the local API, so that I can try the apps without CORS setup.

#### Acceptance Criteria

1. THE Dev_Server of each App_Shell SHALL proxy requests whose path starts with `/v1` to the proxy target.
2. THE proxy target SHALL be the value of the environment variable `API_PROXY_TARGET` when that value is a non-empty string, and `http://localhost:8787` otherwise.
3. THE `dev` script in `apps/design-arena/package.json` and `apps/writing-arena/package.json` SHALL run `vite` with no API address and no secret in the script text.
4. THE production build output of each App_Shell SHALL hold no proxy target and no `localhost` text.
5. THE proxy configuration SHALL apply to the Dev_Server only and SHALL NOT change `bootArenaClient` or the `VITE_API_BASE_URL` rule.
6. THE `.env.example` file SHALL gain only the placeholder name `API_PROXY_TARGET` with no value.

### Requirement 10: Deployed-URL end-to-end suite

**User Story:** As a maintainer, I want a safe browser suite for a deployed URL, so that I can check the live apps without casting a counted vote.

#### Acceptance Criteria

1. THE `test:e2e` script of each App_Shell SHALL run `playwright test` and SHALL exit with a failure when `E2E_BASE_URL` is unset or empty, and SHALL NOT skip.
2. THE `test:e2e` script SHALL have no pipe on its exit path.
3. THE E2E_Suite SHALL read the base URL only from `E2E_BASE_URL`.
4. THE Deployed_Checks SHALL load the Home_Screen and assert its heading and the Status_Band.
5. THE Deployed_Checks SHALL load the Results page at `/verdicts` and assert either the list or the empty state, chosen from the answer of `GET /v1/verdicts` read by the test.
6. WHEN `GET /v1/verdicts` returns no items, THE Deployed_Checks SHALL assert the Verdict_Screen empty state text.
7. THE Deployed_Checks SHALL run an axe scan on the Home_Screen and the Results page at viewport widths 390 px and 1280 px and fail on any violation.
8. WHERE `E2E_JUDGE_LINK` is set, THE Judge_Flow SHALL open that link, press `judge-door-enter`, reach the Practice_Screen, make one Practice_Ballot and assert the Reveal_View, the "Next practice pair" button and the line "Practice votes never change a verdict."
9. WHERE `E2E_JUDGE_LINK` is unset, THE E2E_Suite SHALL report the Judge_Flow as skipped with the reason "E2E_JUDGE_LINK is not set" and SHALL NOT report it as passed.
10. THE E2E_Suite SHALL cast no counted ballot, redeem no voter invitation and open no `/vote` route against a deployed URL.
11. THE E2E_Suite SHALL NOT write the value of `E2E_JUDGE_LINK` to the console, a report, a trace name or a file.
12. THE `@playwright/test` dependency SHALL be pinned exactly to 1.65.0 and THE `@axe-core/playwright` dependency SHALL be pinned exactly to 4.14.0 in each App_Shell.
13. THE Playwright tests SHALL stay out of the default `test` script of each App_Shell.
14. THE `.env.example` file SHALL gain only the placeholder names `E2E_BASE_URL` and `E2E_JUDGE_LINK` with no value.
15. THE Delivery SHALL NOT run `test:e2e`, and any doc text SHALL state that the E2E_Suite has not run until a real run is recorded.

### Requirement 11: Accessibility and copy

**User Story:** As a keyboard or reduced-motion user, I want every new screen to work for me, so that I can use the judge flow.

#### Acceptance Criteria

1. THE Judge_Door_Screen and THE Practice_Screen SHALL move focus to the screen heading on mount and on each state change that swaps the content.
2. THE Arena_Web SHALL show a visible focus indicator of at least 3:1 contrast on every new focusable element.
3. THE Judge_Door_Screen and THE Practice_Screen SHALL be usable with the keyboard alone.
4. THE Arena_Web SHALL announce the Reveal_View, the end state and each error through a live region or by moving focus.
5. WHILE the user agent reports `prefers-reduced-motion: reduce`, THE Arena_Web SHALL add no motion beyond a fade of 120 ms or less on the new screens.
6. THE Practice_Screen SHALL have no decorative motion.
7. THE Arena_Web SHALL use only color, font and motion tokens from `core/packages/ui` and meet a text contrast of 4.5:1.
8. THE Judge_Door_Screen and THE Practice_Screen SHALL show at most one instruction sentence per state, besides the heading, labels and the line "Practice votes never change a verdict."
9. THE Arena_Web SHALL write "poppy" in lowercase in all new text.
10. THE Arena_Web SHALL contain no word that names an app.

### Requirement 12: Tests

**User Story:** As a maintainer, I want tests that fail loudly, so that a regression in the judge flow is visible.

#### Acceptance Criteria

1. THE Arena_Web SHALL have Vitest component tests that find elements by the Testid_Contract ids.
2. THE Arena_Web SHALL have fast-check property tests with `numRuns` of at least 100, each tagged "Feature: judge-door, Property N".
3. THE property tests SHALL cover: the Entry_Params equal the decoded query strings for any key and value; `revealAvailabilityFrom` is true exactly as stated in Requirement 5; the Workflow_Side text matches the id comparison for any pair ids; the "Finish" and "Next pair" buttons are shown exactly by the `castCount` and `ballotCount` comparison; the role and stored-session routing for Join; and the proxy target resolution for any value of `API_PROXY_TARGET`.
4. THE unit tests SHALL include the Entry_Params cases `0e0`, `-0` and `true`.
5. THE test fixtures SHALL parse with the contract's Zod schemas and SHALL hold no invented vote, user or result presented as real data.
6. THE new test ids that belong to the Testid_Contract SHALL be added to it before any component uses them. Screen-local ids, such as the Judge_Door_Screen's field, no-round line and Home link and the Practice_Screen's end-state text and Home link, are exempt and stay in their screen file.
7. THE Vitest test for the `test:e2e` guard SHALL spawn the script with `E2E_BASE_URL` unset and empty and assert a non-zero exit in both cases.
8. THE Delivery SHALL run only package-scoped checks, one command at a time, and no check that needs a deployed URL or a database.
