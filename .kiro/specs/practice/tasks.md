# Implementation Plan: practice

## Overview

Twelve top-level tasks, each one commit. Each task ends with its own tests passing, so the build stays green after every commit. Sub-tasks are steps inside that one commit, not separate commits. Language is TypeScript strict. Property tests use fast-check with `numRuns` of at least 100 and the tag `Feature: practice, Property N`.

Commit rules for every task (from the git rules):
- Stage the named paths only, with `git add <path>`. Never `git add -A` or `git add .`.
- Commit only after the task's own tests pass.
- Never push, amend, rebase or squash.
- Show `git show --stat HEAD` after each commit.
- PLAN.md status edits are their own commits and are not part of any task here.

Out of scope and PLANNED, with no task: the practice screens, the judge door screen, the reveal page, and the guest session route X1. No web layer is built.

Order note: the `arenaKind` schema member is added in task 8 with its handler, not in task 2. A required schema member with no handler would break the typecheck between the two commits.

## Tasks

- [x] 1. Add the four additive migrations
  - [x] 1.1 Create the migration files in `core/packages/db/drizzle`
    - `0157_create_table_judge_invitations.sql`: one `CREATE TABLE judge_invitations` statement as in the design.
    - `0158_alter_judge_sessions_add_token_hash.sql`: `ALTER TABLE judge_sessions ADD COLUMN token_hash text;`.
    - `0159_idx_judge_invitations_code_hash_uidx.sql`: `CREATE UNIQUE INDEX ASYNC` on `code_hash`.
    - `0160_idx_judge_sessions_token_hash_uidx.sql`: `CREATE UNIQUE INDEX ASYNC` on `token_hash`.
    - `0161_grant_judge_invitations_round_op.sql`: one `GRANT` statement for the new table to the existing round-operation role.
    - `judge_invitations` carries `expires_at timestamptz NOT NULL`, as in the design.
    - Update the drizzle journal or schema file only if the package's existing pattern requires it.
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.7_
  - [x] 1.2 Write the migration test
    - Each new file holds exactly one DDL statement, uses `CREATE INDEX ASYNC` for indexes, defines no trigger, and contains no `arn:aws` string.
    - Assert that no new migration drops a table or column or changes an existing column.
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.7, 11.7_
  - Commit subject: `feat(db): add judge_invitations table and judge_sessions token_hash column`
  - Stage: `core/packages/db/drizzle/0157_create_table_judge_invitations.sql`, `core/packages/db/drizzle/0158_alter_judge_sessions_add_token_hash.sql`, `core/packages/db/drizzle/0159_idx_judge_invitations_code_hash_uidx.sql`, `core/packages/db/drizzle/0160_idx_judge_sessions_token_hash_uidx.sql`, `core/packages/db/drizzle/0161_grant_judge_invitations_round_op.sql`, `core/packages/db/src/practice-migrations.test.ts`, and any journal or schema file the package needs (name it exactly when staging).

- [x] 2. Add the practice and reveal contract schemas and the forbidden-key exceptions
  - [x] 2.1 Create `core/packages/contract/src/routes/practice.ts`
    - `PRACTICE_PATHS`, `JUDGE_SECURITY_SCHEME`, `NextPracticePairResponse`, `PracticeBallotResponse`, X3 `getNextPracticePair`, X4 `submitPracticeBallot`, and `practiceRoutes`.
    - Add no app name to any schema, route, description or example.
    - _Requirements: 10.1, 8.3_
  - [x] 2.2 Extend `core/packages/contract/src/routes/voter.ts` and `core/packages/contract/src/common.ts` if needed
    - Add `VOTER_PATHS.reveal`, `RevealResponse` as a discriminated union on `available`, `getReveal`, and append it to `voterRoutes`.
    - Widen `RedeemResponse.role` from `z.literal('voter')` to `z.enum(['voter', 'judge'])`. This is additive.
    - _Requirements: 5.1, 1.1, 10.1_
  - [x] 2.3 Extend the registry and the guard
    - In `core/packages/contract/src/registry.ts`, add `'judge'` to `CALLER_CLASSES` and a `judge` group built from `practiceRoutes`.
    - In `core/packages/contract/src/guards/forbidden-keys.ts`, add `KEY_EXCEPTIONS`, `SCHEMA_ALLOWLISTS` and `BRANCH_ALLOWLISTS` entries exactly as in the design.
    - Export the new items from `core/packages/contract/src/index.ts`.
    - _Requirements: 10.1, 10.2, 3.7, 5.7_
  - [x] 2.4 Write property test for the forbidden-key exceptions
    - **Property 8: `workflowOutputId` stays forbidden everywhere except its two documented exceptions**
    - Extend the sweep in `guard.property.test.ts` style. Tag `Feature: practice, Property 8`, `numRuns` at least 100.
    - **Validates: Requirements 3.7, 5.7, 10.2**
  - [x] 2.5 Write unit tests for the new schemas and routes
    - Representative valid and invalid instances for X3, X4 and the reveal route, including the `available: false` branch with no `ballots` member and a strict-object rejection of unknown fields.
    - Update the registry test for the third caller class. Do not weaken any existing assertion.
    - _Requirements: 10.1, 4.2, 4.6, 5.4, 11.8_
  - [x] 2.6 Regenerate `core/packages/contract/openapi.json` in this same commit
    - Run the existing generate script. An existing property test asserts the generated document equals the committed file, so the file must change in the same commit as the schemas or the build breaks.
    - _Requirements: 10.3_
  - Commit subject: `feat(contract): add practice X3 X4 and reveal routes with judge caller class`
  - Stage: `core/packages/contract/src/routes/practice.ts`, `core/packages/contract/src/routes/voter.ts`, `core/packages/contract/src/registry.ts`, `core/packages/contract/src/guards/forbidden-keys.ts`, `core/packages/contract/src/index.ts`, `core/packages/contract/openapi.json`, `core/packages/contract/test/practice-routes.test.ts`, `core/packages/contract/test/practice-guard.property.test.ts`, and `core/packages/contract/test/registry.test.ts` if edited. Add `core/packages/contract/src/common.ts` only if it changed.

- [x] 3. Extend the openapi tests
  - [x] 3.1 Confirm the regenerated document
    - Re-run the generate script and confirm it produces no diff against the `openapi.json` committed in task 2, and that the diff in task 2 only added paths, members and the `judgeBearer` scheme.
    - _Requirements: 10.3_
  - [x] 3.2 Extend the openapi tests
    - In `core/packages/contract/test/openapi.test.ts`, assert every previously present path, member and problem type is still present, and the three new paths exist.
    - Assert the document version is 3.1.
    - _Requirements: 10.3, 10.1, 11.8_
  - Commit subject: `test(contract): assert openapi keeps every path and adds practice routes`
  - Stage: `core/packages/contract/test/openapi.test.ts`.

- [x] 4. Add judge auth and the judge branch of V1
  - [x] 4.1 Implement `judgeAuth` and the cross-class checks
    - Add `judgeAuth` in `core/services/api/src/routes/practice.ts` (new) per the design, reading `judge_sessions.token_hash`.
    - Make `voterAuth` return 403 `forbidden` for a token that matches a live judge session, and `judgeAuth` do the same for a live voter session. Unrecognised tokens stay 401.
    - Enforce the round binding: path round differing from the session round gives 403.
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5_
  - [x] 4.2 Add the judge branch to V1 in `core/services/api/src/routes/voter.ts`
    - Look up `judge_invitations` by code hash when no voter invitation matches. Redeem inside one transaction with `FOR UPDATE`, reject a used or expired (`expires_at`) invitation, insert the `judge_sessions` row with `token_hash`, and return `role: 'judge'`.
    - Unknown, used and expired codes all go through the one `notFound()` helper.
    - Use the db package retry helper on serialization errors.
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 7.6_
  - [x] 4.3 Write property test for caller-class separation
    - **Property 3: Caller-class separation holds for every route**
    - Judge token on V2 to V5 gives 403. No token or an unknown token on X3 and X4 gives 401. Round mismatch gives 403. The voter-token-on-X3/X4 case is added in task 10 once the X3 and X4 handlers exist.
    - **Validates: Requirements 2.2, 2.4, 2.5**
  - [x] 4.4 Write property test for byte-identical not-found
    - **Property 4: Not-found is byte-identical across unknown, used and expired codes**
    - **Validates: Requirements 1.4**
  - [x] 4.5 Write unit tests for redemption
    - Voter regression (`role: 'voter'`), judge redeem binds the invitation's round, `token_hash` equals `sha256(token)` with no raw token stored, and concurrent double-redemption creates one session (Docker Postgres suite, two real connections).
    - _Requirements: 1.1, 1.2, 1.3, 1.5, 1.6_
  - Commit subject: `feat(api): add judge session auth and judge branch of invitation redeem`
  - Stage: `core/services/api/src/routes/practice.ts`, `core/services/api/src/routes/voter.ts`, `core/services/api/src/app.ts`, `core/services/api/test/judge-redeem.test.ts`, `core/services/api/test/judge-auth.property.test.ts`, `core/services/api/test/helpers.ts` if edited.

- [x] 5. Implement X3, the next practice pair
  - [x] 5.1 Add the X3 handler in `core/services/api/src/routes/practice.ts`
    - Find the arena's one retired `practice`-class task set. Return 404 `not-found` if none.
    - Sort the Practice_Set's task ids by `hash(practiceSeed, judgeSessionId, taskId)` in the engine, in memory; treat no database `ORDER BY` as canonical.
    - Walk that order and take the first task id with no Practice_Ballot recorded for this Judge_Session as "next". If every task has a Practice_Ballot for this session, return 404 `not-found` with detail "You have seen every practice pair."
    - Derive the pair id as `hash(practiceSeed, judgeSessionId, taskId)` for that next task id. Return an existing `sealed.pairs` row unchanged, or call `buildPracticePair` with stored runs and insert it with `seat_id` and `entry_index` null.
    - Pass the arena's counted-round seeds to `createPracticeGenerator` as the exclusion list.
    - Run `guarded('NextPracticePairResponse', ...)` before sending. Mount `judgeAuth` on the path.
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.9, 3.10, 7.5, 7.6_
  - [x] 5.2 Write property test for X3 repeat and per-session order
    - **Property 1 (repeat part): Repeated unanswered X3 calls return the same pair and the same `ballotToken`**
    - Include the two-session-different-order check: for any two distinct Judge_Sessions over the same Practice_Set with at least two tasks, their sorted task orders differ with overwhelming probability.
    - **Validates: Requirements 3.6, 3.7**
  - [x] 5.3 Write property test for pair provenance
    - **Property 2: A practice pair is well-formed and comes only from this arena's practice set**
    - **Validates: Requirements 3.1, 3.2, 3.3, 3.4**
  - [x] 5.4 Write unit tests for X3
    - 404 when the arena has no retired practice set, refusal of a set that is not retired or not of class `practice`, and the scanner passes on the response.
    - _Requirements: 3.2, 3.5, 3.10, 11.4, 11.6_
  - Commit subject: `feat(api): add X3 next practice pair built from retired practice sets`
  - Stage: `core/services/api/src/routes/practice.ts`, `core/services/api/src/app.ts` if edited, `core/services/api/test/practice-next-pair.test.ts`, `core/services/api/test/practice-next-pair.property.test.ts`.

- [x] 6. Implement X4, the practice ballot
  - [x] 6.1 Add the X4 handler in `core/services/api/src/routes/practice.ts`
    - Verify the pair id and `ballotToken` match a stored pair that hash-derives from this session, else 404.
    - Same token and choice returns the same response. Same token and a different choice returns 409 `conflict-round-state`.
    - Insert into `ballots` with `evidence_class = 'judge'`, `seat_id` and `entry_index` null, `judge_session_id` set, and `seq = MAX(seq) + 1` in the same transaction, inside the retry helper.
    - Read `workflowOutputId` from the stored pair, never from the choice. Run `guarded('PracticeBallotResponse', ...)`.
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 6.1, 7.6_
  - [x] 6.2 Write property test for ballot idempotence and reveal
    - **Property 5: A practice ballot is idempotent on its token and reveals the workflow's output**
    - **Validates: Requirements 4.1, 4.2, 4.3, 4.4, 4.5, 6.1**
  - [x] 6.3 Write property test for X3 advance-after-vote and exhaustion
    - **Property 1 (advance and exhausted parts): after X4 records a Practice_Ballot for the pair X3 last returned, the next X3 call for that session returns the following pair in the session's sorted order and never the pair just answered; once a Practice_Ballot exists for every task in that order, X3 returns `not-found` with detail "You have seen every practice pair."**
    - This sub-task needs both X3 (task 5) and X4 (task 6) implemented, so it lives in this commit, after X4's handler, keeping task 5's and task 6's own builds and tests green independently.
    - **Validates: Requirements 3.8, 3.9**
  - [x] 6.4 Write unit tests for X4
    - Unknown body field gives 422, the stored row shape matches the design table, and the response has `reveal.workflowOutputId` and no other reveal member.
    - _Requirements: 4.2, 4.6, 6.1, 11.6_
  - Commit subject: `feat(api): add X4 practice ballot with idempotent token, advance and reveal`
  - Stage: `core/services/api/src/routes/practice.ts`, `core/services/api/test/practice-ballot.test.ts`, `core/services/api/test/practice-ballot.property.test.ts`, `core/services/api/test/practice-next-pair.property.test.ts`.

- [x] 7. Implement the reveal route
  - [x] 7.1 Add the V6 handler in `core/services/api/src/routes/voter.ts`
    - Return `{ available: false }` while the round has not ended or while any of the caller's seats is unfinished.
    - Otherwise read only `ballots WHERE seat_id` is one of the caller's seats and `evidence_class = 'counted'`, join `sealed.pairs`, and return `pairId`, `choice` and `workflowOutputId` per ballot.
    - Run `guarded('RevealResponse', ...)`. Availability is decided in the API only.
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7_
  - [x] 7.2 Write property test for the reveal
    - **Property 6: The reveal shows exactly the caller's own counted ballots, and only once the round and seats allow it**
    - **Validates: Requirements 5.2, 5.3, 5.4, 5.5**
  - [x] 7.3 Write unit tests for the reveal
    - Well-formed `RevealResponse` for a fresh voter session, `available: false` until the round ends, and no other voter's ballot and no practice ballot ever appear.
    - _Requirements: 5.1, 5.2, 5.5, 11.5, 11.6_
  - Commit subject: `feat(api): add reveal route returning a voter's own counted ballots when ready`
  - Stage: `core/services/api/src/routes/voter.ts`, `core/services/api/test/reveal.test.ts`, `core/services/api/test/reveal.property.test.ts`.

- [x] 8. Add `arenaKind` to the arena list
  - [x] 8.1 Change the contract and the P6 handler together
    - In `core/packages/contract/src/routes/public.ts`, add `arenaKind: z.string().min(1)` to each `ArenaListResponse` item.
    - In `core/services/api/src/routes/public.ts`, select `arena_kind` and map it through unchanged.
    - Regenerate `core/packages/contract/openapi.json` with the existing script. The change is additive.
    - _Requirements: 8.1, 8.2, 8.3, 10.3_
  - [x] 8.2 Write the arenaKind tests
    - P6 returns `arenaKind` equal, byte for byte, to the stored `arenas.arena_kind`, with every existing member still present.
    - The contract contains no app name in any new schema, route, description or example (text scan of the new contract files).
    - Update `routes-public.test.ts` and `openapi.test.ts` expectations additively only.
    - _Requirements: 8.1, 8.2, 8.3, 11.1, 11.8_
  - Commit subject: `feat(api): expose arenaKind on the arena list`
  - Stage: `core/packages/contract/src/routes/public.ts`, `core/packages/contract/openapi.json`, `core/packages/contract/test/routes-public.test.ts`, `core/packages/contract/test/openapi.test.ts`, `core/services/api/src/routes/public.ts`, `core/services/api/test/arena-kind.test.ts`.

- [x] 9. Extend the seed module
  - [x] 9.1 Extend `core/services/api/src/seed.ts` and `core/services/api/src/seed-cli.ts`
    - Add optional `practiceTaskBodies`, `judgeCodeCount` and `judgeCodeExpiresAt` (required when the count is above 0) to `RoundSeedInput`, and `judgeInvitationCodes` to `RoundSeedResult`.
    - Create one retired, `practice`-class task set for the arena, looked up by `(arena_kind, class = 'practice')` first so a second run adds none.
    - Create N `judge_invitations` rows storing only the code hash. The CLI prints each raw code once to stdout and writes no code to any file.
    - Create zero ballots. Label every seeded row as the existing seeding does.
    - Keep each write transaction at 3,000 rows or fewer and use the retry helper.
    - Task bodies come from run-time input only. No sealed task text is committed.
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 7.5, 7.6_
  - [x] 9.2 Write the seed tests
    - One retired `practice` set, N `judge_invitations` rows with only hashes, zero `ballots` rows, and no duplicate set on a second run with the same input.
    - Synthetic task bodies in tests are labelled as test fixtures and are not real tasks.
    - _Requirements: 9.1, 9.2, 9.3, 9.5, 11.7_
  - Commit subject: `feat(api): seed a retired practice set and judge invitations with zero ballots`
  - Stage: `core/services/api/src/seed.ts`, `core/services/api/src/seed-cli.ts`, `core/services/api/test/seed-practice.test.ts`.

- [x] 10. Add the isolation property tests and the remaining caller-class cases
  - [x] 10.1 Write property test for practice isolation
    - **Property 7: Practice ballots never enter round state, verdict selection, or change other rows**
    - Mix generated counted and practice ballots, then assert `loadRound` and `selectVerdictBallots` input hold no `evidence_class = 'judge'` row, and that recording a practice ballot changes no seat, verdict or listing row.
    - Reuse the data-model fixtures. Make no change to `core/services/api/src/round.ts`.
    - **Validates: Requirements 6.2, 6.3**
  - [x] 10.2 Extend Property 3 with the voter-token-on-X3/X4 case
    - Add the voter-token-gives-403 sweep for X3 and X4 to the existing Property 3 test file.
    - **Property 3: Caller-class separation holds for every route**
    - **Validates: Requirements 2.3**
  - [x] 10.3 Write the no-payment and scanner coverage tests
    - A Judge_Token is refused on every payment route (none is exposed to a judge).
    - Every new response (X3, X4, V6 both branches) passes the Forbidden_Key_Scanner.
    - _Requirements: 6.4, 11.6_
  - Commit subject: `test(api): add practice isolation and caller-class property tests`
  - Stage: `core/services/api/test/practice-isolation.property.test.ts`, `core/services/api/test/judge-auth.property.test.ts`, `core/services/api/test/practice-coverage.test.ts`.

- [ ] 11. SKIPPED by founder decision — Orval client regeneration happens on `web/foundation`
  - **SKIPPED.** The founder has decided this task is not done in this spec. The generated client and the web layer live on the `web/foundation` branch; the founder regenerates the Orval client there after merging this spec's contract changes. Leave this task unchecked and take no action on it.
  - _Requirements: 10.4, 10.5_

- [x] 12. Document what ran
  - [x] 12.1 Write `docs/practice.md`
    - Name each route (X3, X4, reveal), the judge branch of V1 and `arenaKind` only after its test has run in this repo. Write what ran, with the test file names.
    - Label the practice screens, the judge door screen, the reveal page and the guest session route X1 as PLANNED.
    - Label the Orval-generated `core/packages/api-client` client as PLANNED, regenerated on `web/foundation` after it merges this spec's contract changes. `core/packages/contract/openapi.json` itself is not PLANNED — it is regenerated and committed in task 2 and task 8 as this spec runs.
    - Include no judge code, no sealed task text and no invented number.
    - _Requirements: 10.4, 10.7, 10.8_
  - [x] 12.2 Write a docs text test
    - Assert `docs/practice.md` contains the PLANNED labels for the four unbuilt items and for the Orval-generated client.
    - _Requirements: 10.7_
  - Commit subject: `docs(practice): record practice and reveal routes that ran and label planned work`
  - Stage: `docs/practice.md`, and the docs test file path chosen under `core/services/api/test/`.

## Notes

- Property and unit test sub-tasks are not marked optional. The git rules require each commit's own tests to pass before committing, so they belong in the task's commit.
- Property tests cover Properties 1 to 8: P8 in task 2, P3 and P4 in task 4, P1 (repeat, two-session-order) and P2 in task 5, P5 and P1 (advance, exhausted) in task 6, P6 in task 7, P7 and the rest of P3 in task 10.
- Requirement 8 tests (`arenaKind`) are in task 8.
- Task 11 is SKIPPED by founder decision: the Orval client and the web layer are built on the `web/foundation` branch after merge. Tasks 1 to 10 and 12 do not depend on it.
- The `api-client` package is not created by this spec.
- No task runs git push, amend or rebase. A founder pushes.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2"] },
    { "id": 2, "tasks": ["2.1"] },
    { "id": 3, "tasks": ["2.2"] },
    { "id": 4, "tasks": ["2.3"] },
    { "id": 5, "tasks": ["2.4", "2.5", "2.6"] },
    { "id": 6, "tasks": ["3.1"] },
    { "id": 7, "tasks": ["3.2"] },
    { "id": 8, "tasks": ["4.1"] },
    { "id": 9, "tasks": ["4.2"] },
    { "id": 10, "tasks": ["4.3", "4.4", "4.5"] },
    { "id": 11, "tasks": ["5.1"] },
    { "id": 12, "tasks": ["5.2", "5.3", "5.4"] },
    { "id": 13, "tasks": ["6.1"] },
    { "id": 14, "tasks": ["6.2", "6.3", "6.4"] },
    { "id": 15, "tasks": ["7.1"] },
    { "id": 16, "tasks": ["7.2", "7.3"] },
    { "id": 17, "tasks": ["8.1"] },
    { "id": 18, "tasks": ["8.2"] },
    { "id": 19, "tasks": ["9.1"] },
    { "id": 20, "tasks": ["9.2"] },
    { "id": 21, "tasks": ["10.1", "10.2", "10.3"] },
    { "id": 22, "tasks": ["11"] },
    { "id": 23, "tasks": ["12.1"] },
    { "id": 24, "tasks": ["12.2"] }
  ]
}
```
