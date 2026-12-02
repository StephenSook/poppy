# Requirements Document

## Introduction

This document defines the requirements for `core/packages/db`: the Drizzle schema, migrations,
database roles, and retry helper that give the first arena a durable store for workflow
enrollment, round pre-registration, seating, blind voting, seat close and replacement, verdict
computation, and the public export. The requirements below are derived from the approved design
in `.kiro/specs/data-model/design.md` and are consistent with `tech.md`, `database.md`,
`structure.md`, `product.md`, and `evidence.md`.

The database stores rows only. It never stores a serialized `RoundState`; every operation that
needs the engine's rules rebuilds `RoundState` from rows through the engine's own
`RestoreRoundState`, and persists back only what an engine transition changed.
`core/packages/db` never re-implements a rule the engine already encodes.

**Out of scope.** This spec adds no table and no requirement for: credit packs, Stripe
Checkout, Stripe Connect, the credits ledger, listings (sale / not-for-sale state beyond what a
verdict implies), creator earnings, payouts, transfers, or refunds. A round's verdict tells a
future payments spec whether a workflow *may* be listed; this spec does not model a listing or
a sale. These areas are owned by a future payments spec.

Everything described here is **PLANNED**: no migration has been written or applied, no query
has run, no role or grant has been created, and no property test has executed, per
`evidence.md`.

## Glossary

- **System**: `core/packages/db`, the package this specification covers.
- **Engine**: `core/packages/engine`, the package that owns every business rule and the
  `RoundState` type; `System` never duplicates a rule `Engine` already encodes.
- **RoundState**: the engine's in-memory representation of a round, accepted by engine
  transitions only when it was produced by the engine itself or by `RestoreRoundState`.
- **RestoreRoundState**: the engine's exported function (`core/packages/engine/src/restore.ts`)
  that is the sole accepted path from stored rows to a `RoundState`.
- **Advance**: the engine's exported function (`core/packages/engine/src/release.ts`) that
  releases expired seats and closes a round whose conditions are met, called before every
  round operation.
- **Seat_Uuid**: the random `uuid` primary key of a `seats` row (`seats.id`), the only seat key
  used in every foreign key and every export file.
- **Engine_Seat_Id**: the engine's own seat identifier (`seat-<index>` or `<released>-r`),
  stored as `seats.engine_seat_id`, unique per round, never used as a foreign key and never
  exported.
- **Seq**: the per-round, application-assigned ordering column (`seats.seq`, `ballots.seq`,
  `exclusions.seq`) that the rebuild sorts on in application code, because stored rows carry no
  reliable database-assigned order.
- **Ready_At**: `rounds.ready_at`, set only after every seat batch of round creation has
  committed; a round whose `ready_at` is null is not loaded by `RestoreRoundState` and not
  listed by any read path.
- **Task_Set**: a named collection of sealed task bodies belonging to one arena, with a `class`
  of `qualification` or `practice`.
- **Sealed_Body**: the task body text of a row in `sealed.task_bodies`, hidden from every read
  path until the owning `Task_Set` is retired.
- **Fold_Hash**: `sha256(normalizeTaskBody(body))`, where `normalizeTaskBody` is the engine's
  exported case-and-whitespace-folding function (`core/packages/engine/src/index.ts`), the same
  function `redactForCreator` uses.
- **Sealed_Schema**: the `sealed` PostgreSQL schema holding `sealed.task_bodies`,
  `sealed.side_seeds`, `sealed.verdict_seeds`, and `sealed.pairs`. The database itself
  refuses a read of this schema to any role without `USAGE` granted on it; this is a
  database-level grant, not an application filter such as a `closed` check.
  `poppy_round_operation` and `poppy_verdict` both have `USAGE` on this schema; Req 4.4
  specifies which tables each role may read.
- **Counted_Round_Seed**: the engine's `CountedRoundSeed` from
  `core/packages/engine/src/seeds.ts`, stored in `sealed.side_seeds.seed` per round. It is
  used only by `poppy_round_operation` to build the side-assignment generator in V3 and is
  never revealed to any public output.
- **Verdict_Seed**: the seed bound by `rounds.seed_commitment`, stored in
  `sealed.verdict_seeds.seed` per round. It is readable only by `poppy_verdict`, and reaches
  any public-facing output solely as `verdicts.revealed_seed`, written in the same transaction
  that inserts the round's `verdicts` row.
- **Private_Mapping**: the `sealed.pairs` row linking a pair id to its left/right arm, workflow,
  task, and the two run ids whose outputs were shown.
- **Idempotency_Key**: a stored `idempotency_keys` row, scoped to `(actor_id, key)`, where
  `key` is 1 to 128 printable ASCII characters and `actor_id` is the authenticated caller's id.
  The row also carries a `request_hash` over the canonicalized body and path parameters, an
  `in-flight` or `done` state, and is eligible for deletion after 30 days. Routes C1-C3, B3 and
  B5 may carry no `round_id`, so the key scope contains no `round_id` column.
- **Retry_Policy**: the single retry definition in the design's "Retry policy" section,
  implemented as the frozen `RETRY_POLICY` constant and the `withSerializationRetry` helper in
  `core/packages/db/src/retry.ts`: at most 6 attempts total, full-jitter backoff, a 5-second time
  budget measured from the first attempt, and a `RetryExhaustedError` on exhaustion. Every
  requirement in this document that needs retry behavior refers to "the Retry_Policy" rather
  than restating a number.
- **Model_Budget_Ledger**: the append-only `model_budget_ledger` table whose rows are each one
  model run's cost.
- **Model_Budget_Adjustments**: the append-only `model_budget_adjustments` table whose rows are
  signed, nonzero corrections to a `Model_Budget_Ledger` row; lifetime spend is the sum of both
  tables, computed at read time.
- **Model_Budget_Cap**: the single row in `model_budget_cap` that serializes every reservation
  transaction; it is read with `SELECT ... FOR UPDATE` before any model call so that two callers
  cannot both pass the cap check and both commit.
- **Model_Budget_Reservations**: the append-only `model_budget_reservations` table whose rows
  each hold one open reservation, keyed by the unique request or batch id that caused the model
  call. A reservation is open until a `model_budget_settlements` row references it.
- **Model_Budget_Settlements**: the append-only `model_budget_settlements` table whose rows
  record the outcome of a reservation: `'settled'` when the model call completed and a ledger
  row was inserted, or `'released'` when the call failed before any spend occurred. The cap
  check counts only reservations that have no settlement row.
- **Export_Release**: one published, immutable bundle of export files (`export_releases` plus
  its `export_files` rows).
- **Export_Id**: the random `uuid` on a `ballots` row (`ballots.export_id`), distinct from
  `ballot_token`, used as the only ballot identifier any export file holds.
- **Voter_Pid**: the one-way, per-release pseudonym for a participant, computed as the first 16
  lowercase hexadecimal characters of `HMAC-SHA256(study_salt, study_id)`.
- **Serialization_Conflict**: a database error with SQLSTATE `40001`, raised when two
  transactions conflict under Repeatable Read with optimistic concurrency.
- **DSQL**: Amazon Aurora DSQL, the production database engine; schema is plain
  PostgreSQL-compatible and runs unchanged on PostgreSQL in test environments.

## Requirements

### Requirement 1: Workflow and version identity

**User Story:** As a creator, I want my enrolled workflow and each of its versions stored
durably and immutably, so that a round can pin to an exact version and a later verdict can
always be traced back to what actually ran.

#### Acceptance Criteria

1. THE System SHALL store one `workflows` row per enrolled workflow, with an
   application-generated random `uuid` as its primary key.
2. THE System SHALL store an `arena_kind` value on each `workflows` row without defining the
   set of valid arena kinds as a database table or check constraint, keeping
   `core/packages/db` free of any app-specific name.
3. WHEN a creator withdraws a workflow from new rounds, THE System SHALL record a
   `retired_at` timestamp on the `workflows` row without deleting or altering any other column.
4. THE System SHALL store each registered workflow version as its own `workflow_versions` row,
   referencing its parent `workflows` row by `workflow_id`, with a `version_number` assigned
   monotonically per `workflow_id` inside the insert transaction.
5. IF a workflow version row has already been committed, THEN THE System SHALL refuse any
   subsequent write that would update or delete a column of that row.
6. THE System SHALL enforce a unique constraint on `(workflow_id, version_number)` for every
   `workflow_versions` row; WHEN a second insert targets an already-used
   `(workflow_id, version_number)` pair, THE System SHALL refuse the insert and SHALL leave the
   existing row unchanged.
7. WHEN a round is created, THE System SHALL reference `workflow_versions.id` values as the
   engine's `workflowId` for that round, so that a round's pre-registration remains frozen even
   if a creator registers a new version after the round is created.

### Requirement 2: Frozen run envelope

**User Story:** As a voter, I want the conditions under which a round's outputs were produced
frozen and content-addressed, so that I can trust the round card's claims were fixed before any
vote was cast.

#### Acceptance Criteria

1. THE System SHALL store each distinct run envelope as an `arena_envelopes` row containing the
   envelope body and an `envelope_hash` column equal to the 64-character lowercase hexadecimal
   SHA-256 digest of the canonical serialization of the envelope.
2. THE System SHALL enforce a unique constraint on `envelope_hash` across all `arena_envelopes`
   rows; WHEN an insert targets an `envelope_hash` already present, THE System SHALL refuse the
   insert and SHALL leave the existing row unchanged.
3. WHEN a round is created, THE System SHALL copy the chosen envelope's `envelope_hash` onto the
   `rounds` row as `rounds.envelope_hash`, so a later change to an `arena_envelopes` row cannot
   retroactively change what a frozen round claims.

### Requirement 3: Sealed task bodies and cross-set duplicate refusal

**User Story:** As an operator, I want every task body sealed in a schema the database itself
keeps unreadable to public and voter routes until its task set is retired, and I want a task set
retirement refused if the same body already exists in another non-retired set, so that
pre-registration is not undermined and tasks are not silently reused across sets.

#### Acceptance Criteria

1. THE System SHALL store each task's public half as a `tasks` row (`id`, `task_set_id`,
   `commitment`) and each task's body as a separate `sealed.task_bodies` row (`task_id`, `body`,
   `commitment_salt`, `fold_hash`), with `commitment` equal to a 64-character lowercase
   hexadecimal SHA-256 digest.
2. THE System SHALL grant no role other than `poppy_round_operation` and `poppy_verdict` `USAGE`
   on the `Sealed_Schema`, so that a query issued by `poppy_public_read` or `poppy_export`
   against `sealed.task_bodies` is refused by the database itself, independent of any `retired_at`
   value or application-level check. Within the `sealed` schema, table-level SELECT grants further
   restrict which of those two roles may read each table (see Req 4.4).
3. THE System SHALL expose retired task bodies through a `SECURITY DEFINER` function named
   `get_retired_task_body(task_id uuid)` that returns `body` only when the owning
   `task_sets.retired_at IS NOT NULL`, owned by the migration owner role and granted EXECUTE to
   `poppy_round_operation` and `poppy_export`. No public or voter role holds direct SELECT on
   `sealed.task_bodies`. The function is verified on a real cluster before migrations are written
   (NOT VERIFIED).
4. THE System SHALL compute and store, for each `sealed.task_bodies` row, a `fold_hash` column
   equal to the 64-character lowercase hexadecimal SHA-256 digest of `normalizeTaskBody(body)`.
5. WHEN a task is registered, THE System SHALL check, within the same transaction as the
   insert, whether any `sealed.task_bodies` row belonging to a different `task_set_id` already
   has the same `fold_hash`, and IF a match is found, THEN THE System SHALL refuse the insert
   with a `task-body-duplicates-another-set` conflict result and SHALL leave no new `tasks` or
   `sealed.task_bodies` row.
6. THE System SHALL make the unknown-parent case explicit: WHEN a task is registered against a
   `task_set_id` that does not exist or whose `retired_at` is already non-null, THE System SHALL
   refuse the insert with a `task-set-not-open` conflict result and SHALL leave no new `tasks` or
   `sealed.task_bodies` row.
7. WHEN a task set is retired, THE System SHALL re-check, as the first statement of the
   retirement transaction and under row locks that include every non-retired `task_sets` row,
   whether any non-retired task set other than the one being retired holds a `fold_hash`
   matching any task of the set being retired, and IF a match is found, THEN THE System SHALL
   refuse the retirement with a `task-body-in-another-open-set` conflict result and SHALL leave
   `retired_at` unset on the set being retired.
8. IF the bodies of the set being retired do not match their commitments under the engine's
   `isRetired` check, THEN THE System SHALL refuse the retirement with a
   `bodies-do-not-match-commitments` conflict result and SHALL leave `retired_at` unset.
9. WHEN a task set retirement succeeds, THE System SHALL write exactly one changed row
   (`task_sets.retired_at`) and SHALL NOT change any `tasks` or `sealed.task_bodies` row.
10. THE System SHALL enforce a unique index on `fold_hash` for every `sealed.task_bodies` row,
    so that a duplicate insert of a body with an identical normalized form is refused regardless
    of which task set it targets, leaving the existing row unchanged.
11. WHERE a periodic reconciliation job finds a `fold_hash` present across more than one
    non-retired task set, THE System SHALL expose a query that the operator's job uses to raise
    an operational alert.

### Requirement 4: Sealed schema and database roles

**User Story:** As an operator, I want the database itself, not application logic, to enforce
which role may read sealed data, so that a bug in a route handler cannot leak a seed or a task
body.

#### Acceptance Criteria

1. THE System SHALL define a `sealed` PostgreSQL schema holding `sealed.task_bodies`,
   `sealed.side_seeds`, `sealed.verdict_seeds`, and `sealed.pairs`, created by its own migration
   step before any table in that schema is created.
2. THE System SHALL define exactly five database roles: `poppy_public_read`,
   `poppy_round_operation`, `poppy_verdict`, `poppy_export`, and `poppy_public_state`, each
   created by its own migration step. `poppy_public_state` holds SELECT on `rounds`, `seats`,
   `ballots`, `exclusions`, `verdicts`, `evaluations`, and `ballot_reveals`, has no `USAGE` on
   the `sealed` schema, and is used only to serve derived state that the P7 route handler
   computes from those tables without exposing any personal column.
3. THE System SHALL issue exactly one `GRANT` statement per migration step, with no migration
   step combining a `GRANT` with any DDL that creates or alters a table.
4. THE System SHALL grant `USAGE` on the `sealed` schema only to `poppy_round_operation` and
   `poppy_verdict`, and SHALL NOT grant `USAGE` on the `sealed` schema to `poppy_public_read` or
   `poppy_export`. The `poppy_round_operation` role reads `sealed.side_seeds` to build the
   side-assignment generator; the `poppy_verdict` role reads `sealed.verdict_seeds` to compute
   the verdict. Neither table is accessible to the other role.
5. THE System SHALL grant each role only the table-level privileges listed in the design's
   grants table, and SHALL NOT grant any privilege on any table a role's grants row omits.
6. THE System SHALL NOT grant superuser or role-creation privileges to any of the four roles.

### Requirement 5: Round pre-registration, readiness, and the Verdict_Seed

**User Story:** As a voter, I want a round's plan, task set, and verdict seed committed before
any ballot is cast, and I want the seed itself unreadable to me until the round's verdict
exists, so that nobody can change the rules of a round once voting has started and nobody can
learn the seed early.

#### Acceptance Criteria

1. THE System SHALL store, on each `rounds` row at round creation, the frozen `task_set_id`,
   `task_set_hash`, `envelope_id`, `envelope_hash`, `baseline_version_id`,
   `workflow_version_ids`, `task_ids`, `plan`, `exclusion_rules`, `round_deadline`, and a
   `seed_commitment` column equal to a 64-character lowercase hexadecimal SHA-256 digest.
2. THE System SHALL store the Counted_Round_Seed in `sealed.side_seeds` (keyed by `round_id`,
   readable only by `poppy_round_operation`) and the Verdict_Seed in `sealed.verdict_seeds`
   (keyed by `round_id`, readable only by `poppy_verdict`), and SHALL NOT store either seed on
   the `rounds` row itself.
3. THE System SHALL hide the Verdict_Seed from every read path via the Sealed_Schema's grants:
   only `poppy_verdict` has SELECT on `sealed.verdict_seeds`, so `poppy_public_read`,
   `poppy_export`, and `poppy_round_operation` cannot read it under any round state.
4. THE System SHALL reveal the Verdict_Seed to a public-facing output only as
   `verdicts.revealed_seed`, written in the same transaction that inserts the round's `verdicts`
   row, and SHALL NOT reveal the seed through any query that runs before that row exists.
5. THE System SHALL assign `rounds.ready_at` only as the last step of round creation, after
   every seat-insertion batch has committed and the resulting seat count matches the round's
   planned seat count.
6. WHILE a round's `ready_at` column is null, THE System SHALL refuse to load that round through
   `RestoreRoundState` and SHALL exclude that round from every public and voter listing and
   read path.
7. THE System SHALL set `rounds.closed` to true the first time a persisted `Advance` call
   returns a state with `closed: true`, and SHALL NOT reset `closed` to false afterward.

### Requirement 6: Private pair mapping

**User Story:** As a voter, I want the mapping between a shown pair and the workflow or
baseline behind each side kept private, so that my vote stays blind and only server-side
verdict computation can ever translate a pair back to a workflow.

#### Acceptance Criteria

1. THE System SHALL store each pair-to-arm mapping as a `sealed.pairs` row containing
   `round_id`, `seat_id`, `entry_index`, `ballot_token`, `left_arm`, `right_arm`, `workflow_id`,
   `task_id`, `left_output_id`, `right_output_id`, `left_run_id`, and `right_run_id`.
2. THE System SHALL enforce a check constraint that `left_arm` and `right_arm` differ on every
   `sealed.pairs` row, and a check constraint that `entry_index` is null exactly when `seat_id`
   is null.
3. THE System SHALL enforce unique constraints on `(seat_id, entry_index)`, `(ballot_token)`,
   `(round_id, left_output_id)`, and `(round_id, right_output_id)` across `sealed.pairs` rows.
4. THE System SHALL grant no role other than `poppy_round_operation` and `poppy_verdict`
   `USAGE` on the `Sealed_Schema`, so that no voter-facing or public query can select
   `sealed.pairs.workflow_id`, `left_arm`, or `right_arm`.
5. THE System SHALL permit the verdict computation path, running as `poppy_verdict`, to read
   `sealed.pairs.left_arm`, `right_arm`, `workflow_id`, and `task_id` to translate a recorded
   choice into an arm result.

### Requirement 7: Participants, invitations, voter sessions, and account links

**User Story:** As an operator, I want study identity, invitation redemption, voter session
authentication, and any personal data stored in separate tables, so that a public export can
never accidentally join personal data into a release.

#### Acceptance Criteria

1. THE System SHALL store one `participants` row per enrolled study identity, with no name,
   email, or other personally identifying column on that row.
2. THE System SHALL store each invitation code only as a 64-character lowercase hexadecimal
   SHA-256 hash in `invitations.code_hash`, and SHALL NOT store the invitation code itself in
   any column.
3. THE System SHALL enforce a unique constraint on `invitations.code_hash`.
4. WHEN an invitation is redeemed, THE System SHALL, within one transaction that locks the
   invitation row, verify `redeemed_at IS NULL`, set `redeemed_at` exactly once, and insert a
   `voter_sessions` row referencing the invitation's `participant_id`.
5. IF an invitation redemption is attempted after `redeemed_at` is already set, or against an
   invitation `code_hash` that does not exist, THEN THE System SHALL refuse the redemption,
   SHALL leave the existing row (if any) unchanged, and SHALL store nothing new.
6. THE System SHALL store each voter session as a `voter_sessions` row containing `token_hash`
   (a SHA-256 hash of the opaque session token, never the token itself), `participant_id`, and
   `expires_at`, and SHALL enforce a unique constraint on `token_hash`.
7. THE System SHALL NOT permit any column of an existing `voter_sessions` row to be updated;
   authentication of an expired row SHALL be refused by the service layer reading
   `expires_at`, never by mutating the row.
8. THE System SHALL store in `account_links` only the Cognito subject (`cognito_sub`) and the
   link to the application's own identifier space, with a unique constraint on
   `account_links.cognito_sub`, and SHALL NOT store a name, email, or any other personally
   identifying column in `account_links`.

### Requirement 8: Seats, exclusions, and the RoundState rebuild

**User Story:** As a voter, I want my seat assignment, schedule, and exclusion history stored
with an explicit order the engine can rebuild exactly, so that the engine's rules about one seat
per identity and deadline handling are enforced even after a crash or restart.

#### Acceptance Criteria

1. THE System SHALL store each seat as a `seats` row with a random `Seat_Uuid` primary key
   (`id`), an `Engine_Seat_Id` column (`engine_seat_id`), a `seq` column equal to the seat's
   position in the engine's `seats` array, `round_id`, `participant_id`, `schedule`, `status`,
   `assigned_at`, `seat_deadline`, and `replaces_seat_id`.
2. THE System SHALL enforce a check constraint that `seat_deadline` is not null whenever
   `participant_id` is not null.
3. THE System SHALL enforce unique constraints on `(round_id, engine_seat_id)`,
   `(round_id, seq)`, and `(round_id, participant_id)` across `seats` rows, so that one study
   identity holds at most one seat per round and two seats never share a position.
4. THE System SHALL store each seat exclusion as its own append-only `exclusions` row
   referencing `seat_id`, `rule_id`, and a `seq` column, and SHALL enforce unique constraints on
   `exclusions.seat_id` and `(round_id, seq)`, so that a seat is excluded at most once.
5. WHEN any route handler needs the engine's rules for a round, THE System SHALL read `rounds`,
   `seats`, `ballots` (rows with `evidence_class = 'counted'` only), and `exclusions` rows for
   that round, sort each result in application code by its `seq` column, omit from the rebuilt
   plain object any key whose source column is null, and pass the result to RestoreRoundState.
6. THE System SHALL NOT construct a RoundState through any path other than RestoreRoundState or
   the engine's own transition functions.
7. WHEN a round operation handler runs, THE System SHALL call Advance before attempting the
   requested operation, and SHALL persist every seat-status change and round-closure change
   Advance produced, in batches of at most 3,000 rows each its own transaction, before the
   requested operation's own transaction begins.
8. IF the requested operation fails after Advance's changes were persisted, THEN THE System
   SHALL leave Advance's persisted seat and closure changes committed, and SHALL return the
   operation's error without rolling back those changes.
9. WHEN a seat request finds no open seat and a released seat with the lowest `seq` has no
   seat referencing it as `replaces_seat_id`, THE System SHALL insert a replacement seat as a
   new `seats` row with a fresh `Seat_Uuid`, an `Engine_Seat_Id` of `<released>-r`,
   `replaces_seat_id` set to the released row's `Seat_Uuid`, and `seq` equal to
   `MAX(seq) + 1` for the round read inside the same transaction.
10. WHEN two replacement-seat insertions race for the same round, THE System SHALL let the
    unique `(round_id, seq)` constraint refuse the later commit, and SHALL retry the refused
    transaction under the Retry_Policy.

### Requirement 9: Append-only ballots, seat locking, and corrections

**User Story:** As a voter, I want my recorded ballot to be immutable and idempotent on resend,
and I want the system to prevent two ballots from racing into the same seat position, so that a
network retry or a race condition can never record a duplicate or conflicting vote.

#### Acceptance Criteria

1. THE System SHALL store each recorded ballot as a `ballots` row with `ballot_token` as its
   primary key, and columns for `export_id` (a random `uuid`, distinct from `ballot_token`),
   `round_id`, `pair_id`, `choice`, `seat_id` (nullable), `entry_index` (nullable),
   `guest_session_id` (nullable), `judge_session_id` (nullable), `evidence_class`, `task_id`,
   `workflow_id`, `seq`, and `recorded_at`.
2. THE System SHALL enforce a check constraint that a `ballots` row with `evidence_class =
   'counted'` has non-null `seat_id` and `entry_index` and null `guest_session_id` and
   `judge_session_id`; that a row with `evidence_class = 'guest'` has non-null
   `guest_session_id` and null `seat_id`, `entry_index`, and `judge_session_id`; and that a row
   with `evidence_class = 'judge'` has non-null `judge_session_id` and null `seat_id`,
   `entry_index`, and `guest_session_id`.
3. THE System SHALL NOT permit any column of an existing `ballots` row to be updated or
   deleted by application code.
4. THE System SHALL enforce a unique constraint on `(seat_id, entry_index)` across `ballots`
   rows, and, before recording a counted ballot, SHALL lock the caller's `seats` row with
   `SELECT ... FOR UPDATE` within the same transaction, so that two submissions for one seat
   cannot both commit.
5. WHEN a ballot is submitted with a `ballot_token` that already exists with identical fields,
   THE System SHALL treat the submission as a no-op, SHALL return the existing row, and SHALL
   leave the table at exactly one row for that token.
6. IF a ballot is submitted with a `ballot_token` that already exists with a different
   `choice` or other differing field, THEN THE System SHALL refuse the submission, naming the
   differing field in the refusal, and SHALL leave the existing row unchanged.
7. IF two ballot submissions for the same `(seat_id, entry_index)` with different
   `ballot_token` values are submitted concurrently, THEN THE System SHALL commit exactly one of
   them, SHALL refuse the other under the unique constraint, and SHALL retry the refused
   transaction under the Retry_Policy.
8. THE System SHALL record `recorded_at` using the server's own receive time passed as the
   engine's `now`, and SHALL NOT accept a client-supplied timestamp for this column.
9. THE System SHALL store `guest_sessions` and `judge_sessions` as session-bookkeeping tables
   separate from `ballots`, recording guest and judge votes as `ballots` rows with
   `evidence_class` of `guest` or `judge` and a null `seat_id`.
10. THE System SHALL NOT provide any operation that updates or deletes a row in `ballots`,
    `exclusions`, `model_budget_ledger`, or `model_budget_adjustments`; every correction to data
    in these tables SHALL take the form of a new row.
11. WHEN a seat's last scheduled ballot is recorded, THE System SHALL evaluate seat closure
    (`closeSeat`, including its `decideSeatExclusion` and `excludeSeat` outcomes) within the
    same transaction as the ballot insert, and SHALL persist the resulting `seats.status`
    change and, where the outcome is exclusion, exactly one new `exclusions` row, in that same
    transaction.

### Requirement 10a: One-time round deadline extension

**User Story:** As an operator, I want a pre-registered 24-hour deadline extension recorded
durably before it takes effect, so that it survives a crash and is applied exactly once by
the state loader without mutating the immutable `rounds.round_deadline` column.

#### Acceptance Criteria

1. THE System SHALL store each pre-registered extension as a `round_deadline_extensions` row
   containing `round_id` (unique), `new_deadline`, `decided_at`, and `reason_code`, and SHALL
   NOT update or delete a row once inserted.
2. THE System SHALL enforce a unique constraint on `round_deadline_extensions.round_id`, so that
   at most one extension exists per round.
3. `loadRoundState` SHALL apply the extension only when the `round_deadline_extensions` row
   exists AND its `decided_at` is before the original `rounds.round_deadline`; otherwise the
   original deadline is used unchanged.
4. THE System SHALL NOT update `rounds.round_deadline`; the extended deadline exists only in
   `round_deadline_extensions`.

### Requirement 10: Idempotency keys

**User Story:** As a client application, I want a retried write request to replay its original
response instead of re-executing side effects, so that network retries never cause duplicate
state changes, and I want this protection scoped to me alone so another caller's retried key can
never read my response.

#### Acceptance Criteria

1. THE System SHALL store each idempotent request as an `idempotency_keys` row containing
   `actor_id` (the authenticated caller's id as text), `key` (1 to 128 printable ASCII
   characters), `route_id` (a short route identifier), `request_hash` (a 64-character lowercase
   hexadecimal SHA-256 digest over the canonicalized body and all path parameters), `state`
   (`'in-flight'` or `'done'`), and a nullable `response` (the stored response body, null while
   in-flight).
2. THE System SHALL enforce a unique constraint on `(actor_id, key)` across `idempotency_keys`
   rows.
3. THE System SHALL canonicalize a request body before hashing by treating an absent body as
   the empty object `{}` and serializing an object with keys sorted at every depth and no
   inserted whitespace, so that an absent body and an explicit `{}` body hash identically. Path
   parameters are appended to the hash input after the body in a fixed, documented order.
4. WHEN a request arrives with a `(actor_id, key)` tuple matching a stored row whose `state` is
   `'done'` and the same `request_hash`, THE System SHALL return the stored `response` without
   re-running the handler's side effects.
5. IF a request arrives with a `(actor_id, key)` tuple matching a stored row but a different
   `request_hash`, THEN THE System SHALL refuse the request as `idempotency-key-reused` with
   reason `different-body`, and SHALL leave the existing row unchanged.
6. IF a different `actor_id` submits the same `key` as an existing row, THEN THE System SHALL
   treat it as a distinct key scope, SHALL run the handler's side effects, and SHALL store a
   separate row keyed by that `actor_id`.
7. THE System SHALL delete `idempotency_keys` rows whose `created_at` is older than 30 days, in
   a retention job that deletes in batches of at most 3,000 rows per transaction.

### Requirement 11: Model budget ledger, adjustments, and reservations

**User Story:** As an operator, I want every model run's cost recorded as an append-only ledger
entry, with corrections recorded as separate append-only adjustment rows, and with every
pre-call reservation serialized through a single cap row so that two concurrent callers can
never both pass the fifty-dollar cap check and both commit.

#### Acceptance Criteria

1. THE System SHALL store each model run's cost as one `model_budget_ledger` row referencing
   `run_id`, with `amount_micro_usd` as a positive bigint (check `> 0`) and an `environment`
   column.
2. THE System SHALL enforce a unique constraint on `model_budget_ledger.run_id`, so that exactly
   one ledger row exists per run; WHEN a second insert targets a `run_id` already present, THE
   System SHALL refuse the insert and SHALL leave the existing row unchanged.
3. THE System SHALL store each correction to a ledger row as a `model_budget_adjustments` row
   referencing `ledger_id`, with a signed, nonzero `amount_micro_usd` bigint (check `<> 0`) and
   a `reason_code`.
4. THE System SHALL compute the running lifetime spend total at read time as
   `SUM(model_budget_ledger.amount_micro_usd) + SUM(model_budget_adjustments.amount_micro_usd)`
   spanning all environments, and SHALL NOT store or increment a separate running-total column
   anywhere.
5. THE System SHALL NOT permit any column of an existing `model_budget_ledger` or
   `model_budget_adjustments` row to be updated or deleted by application code.
6. THE System SHALL define a single `model_budget_cap` row in the budget-ledger cluster that
   every reservation transaction reads with `SELECT ... FOR UPDATE` before any model call,
   serializing concurrent callers so that at most one transaction at a time can check and claim
   headroom against the cap.
7. THE System SHALL store each pre-call reservation as a `model_budget_reservations` row keyed
   by a unique request or batch id, with `amount_micro_usd` as a positive bigint rounded up and
   a reference to the `model_budget_cap` row it was reserved against; the reservation
   transaction SHALL check that open reservations (those with no `model_budget_settlements` row)
   plus settled spend does not exceed the fifty-US-dollar cap before inserting. Settlement and
   ledger insertion SHALL happen in one transaction: a `model_budget_settlements` row with
   `state = 'settled'` is inserted together with the `model_budget_ledger` row that records the
   actual spend. When a model call fails before any spend, a `model_budget_settlements` row with
   `state = 'released'` is inserted instead, so the reserved amount no longer counts toward the
   cap. `model_budget_settlements` is append-only and enforces a unique constraint on
   `reservation_id`.
8. IF a write to `model_budget_ledger` or `model_budget_adjustments` would bring the computed
   lifetime spend total above the fifty-US-dollar cap, THEN THE System SHALL expose the
   pre-write computed total to the caller so the caller can refuse the write before it commits;
   THE System itself SHALL NOT silently cap or truncate a stored `amount_micro_usd` value.

### Requirement 12: Evaluations and verdicts

**User Story:** As a buyer, I want a round's verdict computed once from the round's own ballots
and stored so it can be served quickly, while remaining exactly reproducible from the
underlying rows, so that nobody has to trust an opaque cached number.

#### Acceptance Criteria

1. THE System SHALL store one `evaluations` row per `(round_id, workflow_version_id)` pair,
   with `attempt_number` (1 or 2) as the single stored attempt field for that pair; no other
   column in this schema SHALL duplicate the attempt number.
2. THE System SHALL enforce a unique constraint on `(round_id, workflow_version_id)` across
   `evaluations` rows.
3. WHEN a round is complete (per the engine's `roundStatus`) and no `verdicts` row exists for
   it, THE System SHALL permit the verdict computation path, running as `poppy_verdict`, to
   select verdict ballots through `selectVerdictBallots`, compute, and insert exactly one
   `verdicts` row containing `verdict_bytes`, a `verdict_hash` equal to the 64-character
   lowercase hexadecimal SHA-256 digest of `verdict_bytes`, `resample_count`, and
   `revealed_seed`.
4. THE System SHALL enforce a unique constraint on `verdicts.round_id`.
5. IF a second verdict computation for the same round is attempted after a `verdicts` row
   already exists, THEN THE System SHALL refuse the insert, and the table SHALL hold exactly one
   `verdicts` row for that round afterward.
6. WHEN a complete round's verdict is requested a second time, THE System SHALL return the
   stored `verdicts` row without recomputing it.
7. THE System SHALL NOT permit any column of an existing `verdicts` row to be updated after
   insert.
8. THE System SHALL write the `verdicts` row last in the verdict write path, after every
   `ballot_reveals` batch and every `evaluations` batch for that round has committed, so that
   the existence of the `verdicts` row implies the reveals and evaluations are complete.

### Requirement 13: Export releases and files

**User Story:** As a researcher, I want each published export release and its files stored with
content hashes and pointers to their bytes in object storage, so that a release is immutable
and independently verifiable.

#### Acceptance Criteria

1. THE System SHALL store each export release as an `export_releases` row containing `id`
   (text, the `releaseId`), `manifest`, and `study_salt_commitment`, and SHALL NOT persist the
   study salt itself to any column in any table.
2. THE System SHALL store each file belonging to a release as an `export_files` row containing
   `release_id`, `file_name`, `content_hash`, `content_type`, and `s3_key`, with the file's
   bytes stored in S3 and never in the database.
3. THE System SHALL enforce a unique constraint on `(release_id, file_name)` across
   `export_files` rows.
4. THE System SHALL enforce a check constraint restricting `export_files.file_name` to the set
   `manifest.json`, `rounds.csv`, `evaluations.csv`, `tasks.csv`, `seats.csv`, `ballots.csv`,
   and `voters.csv`.
5. THE System SHALL export only rounds that have a `verdicts` row, and SHALL grant
   `poppy_export` no `USAGE` on the `Sealed_Schema`.

### Requirement 14: Public export content and the never-exported list

**User Story:** As an operator, I want the public export built only from named, allowlisted
source columns, so that no personal data or sealed content can ever leak into a release.

#### Acceptance Criteria

1. THE System SHALL build every export file from a named, allowlisted set of source columns,
   and SHALL NOT build any export file from an unrestricted row dump of any table.
2. THE System SHALL exclude names, emails, `participants.id`, invitation codes or their hashes,
   account ids, session ids, IP addresses, user agents, free task or output text, sealed task
   bodies, `ballot_token`, `engine_seat_id`, `pair_id`, and exact timestamps from every export
   file.
3. THE System SHALL export `rounds.csv` using only `rounds.id → round_id`, `rounds.arena_id →
   arena_id`, `task_set_hash`, `envelope_hash`, `seed_commitment`, the plan's named fields,
   a coarse-bucketed `round_deadline`, `closed`, `verdicts.verdict_hash`,
   `verdicts.resample_count`, and `verdicts.revealed_seed → verdict_seed`.
4. THE System SHALL export `evaluations.csv` using only `round_id`, `workflow_version_id →
   workflow_id`, `attempt_number`, and `workflow_index` (the position in
   `rounds.workflow_version_ids`), and SHALL NOT include a creator name or model name in any
   export file.
5. THE System SHALL export `tasks.csv` using only `tasks.id → task_id`, `task_set_id`,
   `task_sets.class` (joined), `commitment`, a boolean `task_sets.retired_at IS NOT NULL →
   retired` (joined), `round_id`, and `task_index` (the position in `rounds.task_ids`), and
   SHALL NOT include a task body in any export file.
6. THE System SHALL export `seats.csv` using only `seats.id → seat_id`, `round_id`, `status`,
   and a coarse-bucketed `assigned_at`, and SHALL NOT include `engine_seat_id` or
   `participant_id` in any export file.
7. THE System SHALL export `ballots.csv` using only `ballots.export_id → ballot_id`, `round_id`,
   a computed `voter_pid`, `choice`, `ballot_reveals.left_arm`, `ballot_reveals.right_arm`,
   `evidence_class`, `task_id`, `workflow_id`, and a coarse-bucketed `recorded_at`, with one row
   per verdict ballot (a counted ballot of a seat with status `filled`), and SHALL NOT include
   `ballot_token`, `seat_id`, or `pair_id` in any export file.
8. THE System SHALL export `voters.csv` with one row per distinct participant who cast at least
   one verdict ballot in the release's rounds, containing only a computed `voter_pid` and a
   coarse-bucketed participation count and date, and SHALL NOT include `participants.id`.
9. THE System SHALL compute each `voter_pid` as the first 16 lowercase hexadecimal characters
   of `HMAC-SHA256(study_salt, study_id)`, reading `study_salt` only from outside this database
   (SSM Parameter Store) at export generation time, and using the participant `uuid` as text
   for `study_id`.
10. WHEN an export release is generated, THE System SHALL verify that every computed
    `voter_pid` in that release is pairwise distinct across all participants in the release,
    and IF a collision is found, THEN THE System SHALL write zero `export_releases` rows and
    zero `export_files` rows and SHALL raise an operational error instead of publishing the
    release.
11. IF export generation finds a hash collision on `content_hash`, a missing or empty
    `study_salt`, or a source column not present on its file's allowlist, THEN THE System SHALL
    write zero `export_releases` rows and zero `export_files` rows for that release.

### Requirement 15: DSQL transaction and migration rules

**User Story:** As an operator, I want every schema change and every write transaction to
respect Aurora DSQL's constraints, so that the schema runs correctly in production without
silent violations.

#### Acceptance Criteria

1. THE System SHALL define each schema migration as exactly one DDL statement per migration
   file, with DDL and DML never sharing one transaction.
2. THE System SHALL define every index-creation migration using `CREATE INDEX ASYNC` (or
   `CREATE UNIQUE INDEX ASYNC` for a unique index), as its own migration file, applied after the
   migration that creates the owning table.
3. THE System SHALL add every foreign key that cannot be declared inline in `CREATE TABLE` using
   `ALTER TABLE t ADD CONSTRAINT c FOREIGN KEY (...) REFERENCES ... NOT VALID`, immediately
   followed by `ALTER TABLE ASYNC t VALIDATE CONSTRAINT c`; the migration runner SHALL wait on
   the returned job_id with `sys.wait_for_job(job_id)` before recording the step as done.
4. THE System SHALL bound every write transaction it defines to at most 3,000 inserted, updated,
   or deleted rows.
5. WHEN a round's seat count at creation, a release sweep, a `ballot_reveals` write, or an
   `evaluations` write would exceed 3,000 rows in one transaction, THE System SHALL split the
   write into multiple batches of at most 3,000 rows each, with each batch its own transaction
   and each batch idempotent under retry.
6. THE System SHALL NOT define any trigger or any PL/pgSQL function on any table in this
   schema.
7. THE System SHALL retry every write transaction that encounters a Serialization_Conflict
   under the Retry_Policy, and SHALL NOT surface the conflict to the caller unless the
   Retry_Policy is exhausted; WHEN the Retry_Policy is exhausted, THE System SHALL raise a
   `RetryExhaustedError` that the service layer maps to a `dependency-unavailable` result, never
   to a successful result and never to a 4xx result.
8. THE System SHALL use an application-generated random `uuid` as the primary key of every
   table in this schema except `sealed.pairs.id` and `ballots.ballot_token`, which use the
   engine's own text identifiers, and SHALL NOT use a sequential identifier for any primary key.
9. THE System SHALL NOT pass any database-assigned row order to the engine as an authoritative
   ordering; the rebuild SHALL sort exclusively on each table's `seq` column in application
   code.
10. THE System SHALL implement the migration runner so that, after issuing a
    `CREATE INDEX ASYNC` statement, the runner polls the index-build job's status and records the
    migration as done only once that job reports completion; the exact job-status mechanism
    (`sys.jobs` or an `indisvalid` fallback) is flagged **NOT VERIFIED** in the design pending a
    check on a real cluster, and the runner SHALL fail the migration and stop if the job reports
    failure.

### Requirement 16: Access patterns for public and voter routes

**User Story:** As an API developer, I want each contract route's data access documented and
bounded by an index, so that every route has a known, efficient read or write path.

#### Acceptance Criteria

1. THE System SHALL provide a read path for each route in
   `core/packages/contract/src/routes/public.ts` using only the tables and indexes identified
   for that route in the design, running as `poppy_public_read` except the verdict-detail route
   (P9) and the round-state rebuild within P7, both of which run as `poppy_public_state`, with
   every multi-table read for a single response executed within one read-only transaction when
   consistency across tables is required. `poppy_verdict` is used only by the verdict worker,
   not by any public route.
2. THE System SHALL provide a read-and-write path for each route in
   `core/packages/contract/src/routes/voter.ts` using only the tables and indexes identified for
   that route in the design, running as `poppy_round_operation`, with every write wrapped in a
   transaction retried under the Retry_Policy.
3. WHEN a seat request, ballot submission, or invitation redemption is processed, THE System
   SHALL perform its row reads and writes inside one transaction bounded by the row caps and
   idempotency rules defined elsewhere in this document.
4. THE System SHALL NOT define any check constraint, enum, or lookup table that lists specific
   `arena_kind` values, treating `arena_kind` as an opaque key validated only by the service
   layer against an app's config.

### Requirement 17: Error handling

**User Story:** As an API developer, I want database-level errors distinguished from engine
rule violations, so that the service layer can map each to the correct problem response without
guessing.

#### Acceptance Criteria

1. WHEN an engine transition rejects an operation, THE System SHALL return the engine's own
   error value unchanged, and SHALL NOT translate it into an HTTP problem itself.
2. WHEN recording a ballot or processing an idempotency key, THE System SHALL resolve a
   potential unique-constraint conflict by reading the existing row before attempting the insert
   (`SELECT` first, then `INSERT ... ON CONFLICT DO NOTHING`), so that on a 40001 the retry's
   pre-read returns the winning row without attempting a second insert; THE System SHALL NOT
   read the conflicting row inside the same transaction that received the conflict error, and
   SHALL NOT surface a raw constraint error to the caller. Natural idempotency keys covered by
   this rule: `ballots.ballot_token`, `idempotency_keys (actor_id, key)`,
   `invitations.code_hash`, and all unique constraints on `sealed.pairs`.
3. IF a task body collision across task sets occurs, THEN THE System SHALL return the explicit
   conflict result defined in Requirement 3, and SHALL NOT surface a raw constraint error.
4. WHEN a round whose `ready_at` column is null is requested by any read path, THE System SHALL
   return a `RoundNotReady` result, which the service layer maps to `not-found` on public and
   voter routes.

### Requirement 18: Test environment split

**User Story:** As a developer, I want most tests to run quickly against plain PostgreSQL while
the DSQL-specific behaviors are verified against a real cluster, so that the test suite stays
fast without losing coverage of DSQL-only guarantees, and I want the suites kept strictly
separate so a DSQL-only guarantee is never assumed to hold on PostgreSQL.

#### Acceptance Criteria

1. THE System SHALL run schema shape tests, query-builder tests, every access-pattern query,
   the RoundState rebuild and Advance-persistence tests, the verdict write path test, export
   projection tests, the fold-hash reproducibility test, and the idempotency-key replay test
   against plain PostgreSQL in Docker.
2. THE System SHALL run the Serialization_Conflict retry path test, every write-race test, the
   one-DDL-per-transaction migration-runner test, the index-job-wait test, the 3,000-row
   write-cap batching test for round creation and the release sweep, and the role-and-grant
   behavior test (including that `poppy_public_read` and `poppy_export` cannot read the
   `Sealed_Schema`) against a real Aurora DSQL cluster reserved for testing.
3. THE System SHALL NOT connect any test to a production database cluster.
4. IF the real-cluster DSQL test suite cannot reach its reserved cluster within 30 seconds, THEN
   THE System SHALL fail that suite's run and SHALL NOT fall back to running any of its tests
   against PostgreSQL.
5. THE System SHALL abort every test, before opening any database connection, if the configured
   connection target is not a designated test cluster or a Dockerized PostgreSQL instance.
6. THE System SHALL keep `CREATE ROLE` and `GRANT` statements in migration files and SHALL NOT
   include any IAM role ARN or AWS account id in any migration file. IAM role mappings SHALL be
   applied by the deploy step, reading ARNs from deploy-time parameters. The build SHALL fail if
   any migration file contains the string `arn:aws`.

### Requirement 19: Out-of-scope boundary

**User Story:** As a technical lead, I want this spec's boundary with the future payments spec
stated explicitly, so that no payments-related table or rule is assumed to exist from this
work.

#### Acceptance Criteria

1. THE System SHALL NOT define a table or column for credit packs, Stripe Checkout sessions, the
   credits ledger, a listing's sale state, creator earnings, payouts, transfers, or refunds.
2. THE System SHALL expose a round's `verdicts` row as the only signal a future payments spec
   reads to decide whether a workflow may be listed, without this spec defining what a listing
   or a sale is.
</content>
