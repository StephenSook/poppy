# Requirements Document

## Introduction

This spec has two goals. The first is practice for judges: judge sessions, practice pairs (X3) and practice ballots (X4) on the `/v1` API. Practice ballots never change a listing. The second is a reveal for counted voters: a voter who finished a seat can read which output was the workflow's on each of their own ballots, once the API says the reveal is available. The bookmarkable reveal page that shows "pending" until then is PLANNED. The reveal API is in scope.

The spec covers contract routes X3, X4 and the reveal route, the judge branch of V1, `arenaKind` on the arena list, and a seed extension. It follows the PLANNED practice design in `.kiro/specs/api-contract/design.md`.

Scope:

- Judges only. The guest session route X1 stays PLANNED.
- No web layer is built here. Practice screens, the judge door screen and the reveal page are PLANNED.
- Regenerating `core/packages/api-client` with Orval is SKIPPED here by founder decision; it happens on the `web/foundation` branch after merge, and stays labelled PLANNED in this repo.
- Practice outputs come only from stored runs. This spec creates none.

## Glossary

- **Practice_Api**: The `core/services/api` handlers and the `core/packages/contract` routes that this spec adds or changes.
- **Contract**: The `core/packages/contract` package. Zod schemas there are the source of truth.
- **Engine**: The `core/packages/engine` package.
- **Judge_Invitation**: A single-use code with an expiry time, stored only as a hash, redeemed through V1 to open a Judge_Session.
- **Judge_Session**: A session with role `judge`, bound to one arena's round, identified by a stored token hash.
- **Judge_Token**: The opaque bearer token of a Judge_Session.
- **Voter_Token**: The opaque bearer token of a voter session.
- **Practice_Set**: A task set with `retired` status and class `practice`, in the same arena as the caller's round.
- **Counted_Set**: Any task set that is not a Practice_Set, including every task set of an open round.
- **Practice_Pair**: A pair built by the Engine's `buildPracticePair` from a Practice_Set, using the stored runs of that set's tasks, the way counted pairs use `runsFor`.
- **Practice_Ballot**: A row in the `ballots` table with `evidence_class` equal to `judge`, `seat_id` null, and engine seat id `'practice:' + sessionId`.
- **Counted_Ballot**: A row in the `ballots` table that belongs to a filled seat.
- **Reveal_Route**: `GET /v1/rounds/{roundId}/seat/reveal`, called with a Voter_Token.
- **Reveal_Response**: The response schema of the Reveal_Route.
- **Not_Found_Body**: The one `not-found` problem body that V1 returns for an unknown, used or expired invitation code.
- **ArenaKind**: The member `arenaKind` on each item of `ArenaListResponse`, holding the opaque string in `arenas.arena_kind`.
- **Seed_Module**: The existing seed module in the repo.
- **Forbidden_Key_Scanner**: The Contract guard that rejects forbidden keys in blinded response schemas, with its allowlists.

## Requirements

### Requirement 1: Judge session redemption

**User Story:** As a judge, I want to redeem a single-use judge code, so that I can practice voting without paying and without touching any listing.

#### Acceptance Criteria

1. WHEN V1 receives a code that matches an unused, unexpired Judge_Invitation, THE Practice_Api SHALL create a Judge_Session, mark the invitation used, and return `RedeemResponse` with `role` equal to `judge`.
2. THE Practice_Api SHALL bind each Judge_Session to the round of the arena that the Judge_Invitation names.
3. THE Practice_Api SHALL store only a hash of the Judge_Token and return the Judge_Token once, in the redeem response.
4. IF V1 receives a code that is unknown, already used or expired, THEN THE Practice_Api SHALL return the Not_Found_Body with status 404, and the three cases SHALL produce byte-identical response bodies.
5. WHEN a Judge_Invitation is redeemed twice concurrently, THE Practice_Api SHALL create exactly one Judge_Session.
6. WHEN V1 receives a voter invitation code, THE Practice_Api SHALL keep the existing behaviour and return `role` equal to `voter`.

### Requirement 2: Caller class separation

**User Story:** As a founder, I want each caller class kept to its own routes, so that a judge cannot act as a voter and a voter cannot enter practice.

#### Acceptance Criteria

1. THE Practice_Api SHALL accept a Judge_Token on X3 and X4 only.
2. IF a request to V2, V3, V4, V5 or the Reveal_Route carries a Judge_Token, THEN THE Practice_Api SHALL return a `forbidden` problem with status 403.
3. IF a request to X3 or X4 carries a Voter_Token, THEN THE Practice_Api SHALL return a `forbidden` problem with status 403.
4. IF a request to X3 or X4 carries no token or an unrecognised token, THEN THE Practice_Api SHALL return an `unauthorized` problem with status 401.
5. IF a Judge_Session names a round that differs from the round in the request path, THEN THE Practice_Api SHALL return a `forbidden` problem with status 403.

### Requirement 3: Practice pair

**User Story:** As a judge, I want a practice pair with no hint of which side is the workflow, so that my practice vote is blind.

#### Acceptance Criteria

1. WHEN X3 receives a valid Judge_Token and a Practice_Pair exists for the Judge_Session's arena, THE Practice_Api SHALL return `NextPracticePairResponse` holding a `PairView` and a `ballotToken`.
2. THE Practice_Api SHALL build every Practice_Pair from a Practice_Set of the same arena, and `buildPracticePair` SHALL refuse a task set that is not retired or not of class `practice`.
3. THE Practice_Api SHALL use the stored runs of the Practice_Set's tasks for each Practice_Pair and SHALL create no output of its own.
4. THE Practice_Api SHALL draw no task and no output of a Counted_Set into a Practice_Pair.
5. IF no Practice_Pair exists for the Judge_Session's arena, THEN THE Practice_Api SHALL return a `not-found` problem with status 404.
6. THE Practice_Api SHALL order a Judge_Session's practice pairs by sorting the Practice_Set's tasks by `hash(practiceSeed, sessionId, taskId)`, and X3 SHALL return the next pair in that order for which the Judge_Session holds no Practice_Ballot.
7. WHEN X3 is called repeatedly before the returned pair is answered, THE Practice_Api SHALL return that same pair and the same `ballotToken`.
8. WHEN X4 records a Practice_Ballot for the pair X3 last returned to a Judge_Session, THE Practice_Api SHALL have the next X3 call for that Judge_Session return the following pair in the order of Acceptance Criterion 6.
9. IF a Judge_Session has a Practice_Ballot for every task of the Practice_Set, THEN THE Practice_Api SHALL return a `not-found` problem with status 404 and the plain detail "You have seen every practice pair."
10. THE Practice_Api SHALL run the Forbidden_Key_Scanner on every X3 body before sending.

### Requirement 4: Practice ballot

**User Story:** As a judge, I want to cast a practice ballot and see which output was the workflow's, so that I learn from the practice round.

#### Acceptance Criteria

1. WHEN X4 receives a valid `VoterBallotSubmission` from a Judge_Session, THE Practice_Api SHALL record one Practice_Ballot and return `PracticeBallotResponse` with `recorded` equal to `true` and `reveal.workflowOutputId`.
2. THE Practice_Api SHALL include in `PracticeBallotResponse.reveal` the member `workflowOutputId` and no other member, so that the response carries no workflow id, name, creator or model.
3. WHEN X4 receives a `ballotToken` already recorded with the same choice, THE Practice_Api SHALL return the same `PracticeBallotResponse` and record no second ballot.
4. IF X4 receives a `ballotToken` already recorded with a different choice, THEN THE Practice_Api SHALL return a `conflict-round-state` problem with status 409.
5. IF X4 receives a `ballotToken` or `pairId` that does not match a Practice_Pair of the Judge_Session, THEN THE Practice_Api SHALL return a `not-found` problem with status 404.
6. IF X4 receives a body with an unknown field, THEN THE Practice_Api SHALL return a `validation-error` problem with status 422.

### Requirement 5: Reveal route for counted voters

**User Story:** As a counted voter who finished a seat, I want to read which output was the workflow's on each of my ballots, so that I can see how my choices compare once the round is over.

#### Acceptance Criteria

1. WHEN the Reveal_Route receives a Voter_Token, THE Practice_Api SHALL return a Reveal_Response as an additive `/v1` route.
2. WHILE the round is open, THE Practice_Api SHALL return `{ available: false }` from the Reveal_Route.
3. WHILE the caller holds an unfinished seat in the arena, THE Practice_Api SHALL return `{ available: false }` from the Reveal_Route.
4. WHEN the round has ended and the caller holds no unfinished seat in the arena, THE Practice_Api SHALL return `available` equal to `true` with, for each of the caller's own Counted_Ballots, the pair id, the side the caller chose and the output id that was the workflow's.
5. THE Practice_Api SHALL return in the Reveal_Response no ballot of any other voter and no Practice_Ballot.
6. THE Practice_Api SHALL decide availability in the API, and no client SHALL decide it.
7. THE Practice_Api SHALL run the Forbidden_Key_Scanner on every Reveal_Response body before sending.

### Requirement 6: Practice stays out of listings

**User Story:** As a founder, I want practice votes kept out of every listing, so that only real counted votes decide what can be bought.

#### Acceptance Criteria

1. THE Practice_Api SHALL store each Practice_Ballot with `evidence_class` equal to `judge` and `seat_id` null.
2. THE Practice_Api SHALL exclude every Practice_Ballot from the rows that `loadRound` reads to restore the round state and from the input of `selectVerdictBallots`.
3. WHEN a Practice_Ballot is recorded, THE Practice_Api SHALL leave every seat, round state, verdict and listing unchanged.
4. THE Practice_Api SHALL expose no payment route to a Judge_Session.

### Requirement 7: Additive database changes

**User Story:** As a maintainer, I want additive database changes that follow the DSQL rules, so that migrations run and no existing data changes.

#### Acceptance Criteria

1. THE Practice_Api SHALL add database objects only through new Migration files in `core/packages/db/drizzle`, and no Migration SHALL drop a table, drop a column, or change the type or constraints of an existing column. Adding a nullable column to an existing table is allowed.
2. THE Migration set SHALL hold exactly one DDL statement in each Migration file.
3. WHEN a Migration creates an index, THE Migration SHALL use `CREATE INDEX ASYNC`.
4. THE Migration set SHALL define no trigger.
5. IF a write transaction in this spec would touch more than 3,000 rows, THEN THE Practice_Api SHALL split the work into transactions of at most 3,000 rows each.
6. WHEN a write transaction fails with a serialization error, THE Practice_Api SHALL retry it with the db package's retry helper.
7. THE Migration set SHALL grant each new table and the new column to the existing database roles that read or write them, with no IAM mapping and no `arn:aws` string.

### Requirement 8: Arena kind on the arena list

**User Story:** As a client developer, I want the arena kind on the arena list, so that a client can tell arenas apart while `core/` names no app.

#### Acceptance Criteria

1. THE Contract SHALL add the member `arenaKind` to each item of `ArenaListResponse`, as an additive change within `/v1`.
2. WHEN P6 is called, THE Practice_Api SHALL return for each arena the `arenaKind` value read unchanged from `arenas.arena_kind`.
3. THE Contract SHALL contain no app name in any new schema, route, description or example, and the `arenaKind` value SHALL be data.

### Requirement 9: Seed extension

**User Story:** As a founder, I want one seed input to create practice data and no votes, so that a demo shows the judge door without invented evidence.

#### Acceptance Criteria

1. WHEN the Seed_Module receives one input, THE Seed_Module SHALL create the Practice_Set for the arena, marked retired and of class `practice`.
2. WHEN the input names N judge codes, THE Seed_Module SHALL create N Judge_Invitations, each with an expiry time taken from the input, print each code once, and store only its hash, as it does for voter codes.
3. THE Seed_Module SHALL create zero ballots.
4. THE Seed_Module SHALL label every seeded row so that a user can see it is seeded.
5. WHEN the Seed_Module runs a second time on the same input, THE Seed_Module SHALL create no duplicate Practice_Set.
6. THE Seed_Module SHALL write no judge code into any file in the repo.

### Requirement 10: Contract, generated client and labels

**User Story:** As a founder, I want the contract updated as the source of truth and unbuilt parts labelled, so that no document claims what did not run.

#### Acceptance Criteria

1. THE Contract SHALL add the schemas and routes of X3, X4 and the Reveal_Route.
2. THE Contract SHALL list `workflowOutputId` as an allowed key only in `PracticeBallotResponse` and the Reveal_Response, and the Forbidden_Key_Scanner SHALL still reject that key in every other blinded schema.
3. WHEN the Contract changes, THE Contract SHALL regenerate `core/packages/contract/openapi.json` as OpenAPI 3.1, and the change SHALL remove no existing path, member or problem type.
4. THE spec's documents SHALL label the Orval-generated `core/packages/api-client` client as PLANNED, regenerated on the `web/foundation` branch after that branch merges this spec's contract changes.
5. THE spec SHALL add no Orval dependency and no generated client in this repo.
6. THE spec SHALL add no MSW mock to any production path.
7. THE spec's documents SHALL label the practice screens, the judge door screen, the reveal page and the guest session route X1 as PLANNED.
8. WHEN a document names a route of this spec, THE document SHALL name it only after a test of that route has run.

### Requirement 11: Tests

**User Story:** As a founder, I want tests that prove the rules above, so that a judge can check them from the repo.

#### Acceptance Criteria

1. THE Practice_Api SHALL have a Vitest test for each acceptance criterion of Requirements 1 to 9.
2. THE Practice_Api SHALL have a fast-check property test, with `numRuns` of at least 100 and the tag "Feature: practice, Property N", that no Practice_Ballot appears in the state `loadRound` restores or `selectVerdictBallots`.
3. THE Practice_Api SHALL have fast-check property tests with the same `numRuns` and tag form for these rules: a Judge_Token is refused on V2 to V5 and the Reveal_Route; a Voter_Token is refused on X3 and X4; the Not_Found_Body is identical for unknown, used and expired codes; a repeated `ballotToken` records one ballot.
4. THE Practice_Api SHALL have a test that X3 refuses a pair from a task set that is not retired or not of class `practice`.
5. THE Practice_Api SHALL have a test that the Reveal_Route answers `available` false until the round ends and never shows another voter's ballots.
6. THE Practice_Api SHALL have a test that every new response passes the Forbidden_Key_Scanner.
7. THE Practice_Api SHALL have a test that every new Migration file holds one DDL statement and a test that the Seed_Module creates zero ballots.
8. THE test suite SHALL leave existing tests unweakened.
