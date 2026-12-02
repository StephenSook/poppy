# Design Document: data-model

## Overview

This design adds `core/packages/db`: a Drizzle schema, migrations, a retry helper and the
database roles for the tables the first arena needs end to end: enrollment of a workflow, a
round's pre-registration, seating, blind voting, seat close, verdict, and the public export. It
targets Amazon Aurora DSQL in production and plain PostgreSQL in tests, per `tech.md` and
`database.md`.

**Out of scope**, owned by a future payments spec: credit packs, Stripe Checkout and Connect,
the credits ledger, listings (sale or not-for-sale state beyond what a verdict implies), creator
earnings, payouts, transfers and refunds. This design adds no table for any of those. A
`verdicts` row tells a later payments spec whether a workflow *may* be listed; this spec does
not model a listing or a sale.

`core/packages/db` names no app, per `structure.md`. It is imported by `core/services/api` and
`core/services/worker`, neither of which exists yet. The database stores rows; it never stores a
serialized `RoundState`. A `RoundState` is rebuilt for each operation from `rounds`, `seats`,
`ballots` and `exclusions` through the engine's `restoreRoundState`
(`core/packages/engine/src/restore.ts`), changed by the engine's pure transition functions, and
the result is written back as rows. The database is the single source of truth and the engine is
the single source of rules.

Four decisions shape the schema:

- **Random seat keys.** `seats.id` is a random uuid. The engine's own id (`seat-<index>`,
  `<released>-r`) is a separate column, unique per round, and is never exported.
- **Explicit order.** Rows keep no engine order, so `seats`, `ballots` and `exclusions` each carry
  a per-round `seq`. The rebuild sorts on it in application code.
- **A `sealed` schema.** The two seeds (Counted_Round_Seed and Verdict_Seed), the task bodies
  with their salts, and the pair table live in a separate schema. The public-read database role
  has no `USAGE` on it, so the database itself refuses the read. See Database roles.
- **Verdict gates the reveal.** The seed, the arms of each ballot and the verdict records are
  released only once a `verdicts` row exists for the round. A complete round is never `closed`,
  so `closed` is not the gate.

Everything in this design that has not been run (every table, migration, role, grant and
property) is **PLANNED**, per `evidence.md`. No code in this spec has executed.

## Architecture

```mermaid
graph TD
    A[Route handler in services/api] -->|loadRoundState| B[core/packages/db]
    B -->|restoreRoundState| C[core/packages/engine]
    A -->|advance, requestSeat, recordSeatBallot, closeSeat, ...| C
    C -->|new RoundState| A
    A -->|persist changed rows| B
    B --> D[(public schema)]
    B --> S[(sealed schema)]
    P[public-read role] --> D
    O[round-operation role] --> D
    O --> S
    V[verdict role] --> D
    V --> S
    X[export role] --> D
    E[Export job] -->|allowlisted columns only| B
    E -->|salt from SSM, never DB| F[SSM Parameter Store]
    E -->|file bytes| G[S3]
```

`core/packages/db` never encodes a rule the engine already encodes. It stores and rebuilds the
engine's own types.

## Package layout

```pascal
core/packages/db/
  src/
    schema/
      arenas.ts               arenas
      workflows.ts            workflows, workflow_versions
      envelopes.ts            arena_envelopes
      tasks.ts                task_sets, tasks
      rounds.ts               rounds, round_deadline_extensions
      runs.ts                 runs
      participants.ts         participants, invitations, account_links, voter_sessions
      seats.ts                seats, exclusions
      ballots.ts              ballots, ballot_reveals
      sessions.ts             guest_sessions, judge_sessions
      idempotency.ts          idempotency_keys
      budget.ts               model_budget_cap, model_budget_reservations, model_budget_settlements, model_budget_ledger, model_budget_adjustments
      verdicts.ts             evaluations, verdicts
      exports.ts              export_releases, export_files
      sealed/
        task-bodies.ts        sealed.task_bodies
        side-seeds.ts         sealed.side_seeds
        verdict-seeds.ts      sealed.verdict_seeds
        pairs.ts              sealed.pairs
      index.ts                re-exports every table and its row/insert types
    retry.ts                  withSerializationRetry(db, fn), RETRY_POLICY, RetryExhaustedError
    round-state.ts            loadRoundState, persistSweep, persistSeatChanges, persistNewBallots,
                              persistNewExclusions, nextSeq
    verdict-store.ts          storeVerdict (reveals, evaluations, verdicts)
    client.ts                 Drizzle client factory (DSQL adapter, IAM token refresh)
  drizzle/
    0001_... (one DDL statement per file, see Migrations)
  drizzle.config.ts
  package.json
  tsconfig.json
```

## Conventions used throughout

- **Ids.** Every primary key is an application-generated random id (UUID v4 stored as `uuid`),
  per `database.md`. No `serial` or `bigserial`. The one exception is the natural text keys the
  engine already produces (`pairs.id`, `ballots.ballot_token`), which come from the server's
  `IdSource` (`core/packages/engine/src/blinding.ts`), a cryptographically secure generator.
- **Seat keys.** `seats.id` is a random uuid. The engine's `SeatState.seatId` is stored in
  `seats.engine_seat_id`, unique per round. Every foreign key to a seat (`ballots.seat_id`,
  `exclusions.seat_id`, `sealed.pairs.seat_id`, `seats.replaces_seat_id`) points at the uuid. The
  rebuild maps uuid to engine id on read, and engine id to uuid on write. No export file holds an
  engine seat id.
- **Foreign keys.** `database.md` says foreign keys are supported and used. "FK ->" below is a real
  foreign key. Each FK that cannot be declared inline in `CREATE TABLE` is added as
  `ALTER TABLE t ADD CONSTRAINT c FOREIGN KEY (...) REFERENCES ... NOT VALID`, then validated
  with `ALTER TABLE ASYNC t VALIDATE CONSTRAINT c`. The migration runner calls
  `sys.wait_for_job(job_id)` before marking the step done. FKs declared inline in
  `CREATE TABLE` do not need the NOT VALID path.
- **Time.** Every stored instant is `timestamptz`. The engine works in epoch milliseconds, so the
  service layer converts at the boundary. The server's receive time is the engine's `now`
  (`api-contract.md`), and one handler call uses the same `now` for every retry and restart.
- **Order.** Collation is `C` and the time zone is UTC. The database never decides an engine
  order. The rebuild reads rows with no `ORDER BY` it relies on and sorts in application code on
  `seq`. See Row order and `seq`.
- **Null columns.** A SQL `NULL` is never passed into `restoreRoundState`. A key whose column is
  null is left out of the plain object. See Round-state rebuild.
- **No triggers, no PL/pgSQL.** Every invariant that would be a trigger is enforced inside one
  write transaction in application code, wrapped in `withSerializationRetry`.
- **Unique constraints** are created as `CREATE UNIQUE INDEX ASYNC`, each its own migration.
  Every other index is `CREATE INDEX ASYNC`. Where this document says "unique constraint" it means
  such an index.
- **Check constraints** are written in the `CREATE TABLE` statement.
- **Append-only tables:** `ballots`, `exclusions`, `model_budget_ledger`,
  `model_budget_adjustments`, `ballot_reveals`, `evaluations`, `verdicts`, `runs`,
  `workflow_versions`, `voter_sessions`, `export_releases` and `export_files`. A correction is a new row, never an `UPDATE` or `DELETE`. See Append-only
  tables and corrections for the full list and the mutable exceptions.
- **DDL.** One statement per migration file, each its own transaction. No DDL and DML share a
  transaction. Role creation, schema creation, every `GRANT`, every table and every index is its
  own migration. See Migrations.
- **Write-transaction row cap.** DSQL allows at most 3,000 rows changed per write transaction.
  Every write that can exceed it (round creation seats, the release sweep, ballot reveals,
  evaluations) is written in batches of at most 3,000 rows, each batch its own idempotent
  transaction. Every other write changes a handful of rows.

### Retry policy

One definition, used everywhere this document says "retried" or "exhausted".

| Item | Value |
|---|---|
| Trigger | SQLSTATE `40001` (serialization failure), including a foreign-key conflict and a unique-index conflict at commit |
| Attempts | at most 6 in total (the first try plus 5 retries) |
| Backoff | full jitter: wait is a random value in `[0, min(1000 ms, 20 ms × 2^(retryNumber−1))]` |
| Time budget | 5 seconds from the first try, measured by the db package's own monotonic timer, not the engine's `now` |
| Exhausted | the 6th attempt fails with `40001`, or the next wait would pass the time budget |
| On exhausted | `withSerializationRetry` throws `RetryExhaustedError { attempts, elapsedMs }`. The service layer maps it to the `dependency-unavailable` problem (503). It is never mapped to a 4xx and never to success |
| Restarts | a handler that rolls back to run the release sweep first (see Persisting `advance`) counts that restart against a separate limit of 3 and then also fails as exhausted |

`RETRY_POLICY` is a frozen constant in `retry.ts` holding these numbers, so a test reads the same
values the code runs.

---

## Data Models

### arenas

One row per arena. The row holds values supplied by an app's config at seeding time. This spec
owns the table, so `core/` never names an app: `arena_kind` is an opaque key and no check
constraint lists values.

| column | type | null | notes |
|---|---|---|---|
| `id` | `uuid` | not null, **PK** | equals the contract's `arenaId` |
| `arena_kind` | `text` | not null | opaque config key. The service layer validates it against the app's config. No check constraint |
| `name` | `text` | not null | |
| `summary` | `text` | not null | |
| `seeded` | `boolean` | not null | true when the row was created by seeding. Shown by `GET /v1/arenas` as `seeded` |
| `created_at` | `timestamptz` | not null | |

Unique constraint: `(arena_kind)`.

### workflows

One row per enrolled workflow, the creator-facing identity.

| column | type | null | notes |
|---|---|---|---|
| `id` | `uuid` | not null, **PK** | |
| `creator_account_id` | `uuid` | not null | FK → `account_links.id` |
| `name` | `text` | not null | creator-chosen label, never shown to a voter |
| `arena_kind` | `text` | not null | opaque key, same as `arenas.arena_kind`. No check constraint |
| `created_at` | `timestamptz` | not null | |
| `retired_at` | `timestamptz` | null | mutable: set when a creator withdraws a workflow from new rounds |

Indexes: `CREATE INDEX ASYNC workflows_creator_idx ON workflows (creator_account_id)`.

### workflow_versions

Immutable once inserted.

| column | type | null | notes |
|---|---|---|---|
| `id` | `uuid` | not null, **PK** | the engine `workflowId` for a round |
| `workflow_id` | `uuid` | not null | FK → `workflows.id` |
| `version_number` | `integer` | not null | monotonic per `workflow_id`, assigned in the insert transaction |
| `harness_ref` | `text` | not null | opaque pointer to the workflow's definition |
| `registered_at` | `timestamptz` | not null | |

Unique constraint: `(workflow_id, version_number)`.
Indexes: `CREATE INDEX ASYNC workflow_versions_workflow_idx ON workflow_versions (workflow_id)`.

> **Engine alignment note.** Every round references `workflow_versions.id` values as its engine
> `workflowId`s, so a round is pinned to immutable versions even if a creator registers a new
> version mid-round.

### arena_envelopes

The frozen run envelope and its hash.

| column | type | null | notes |
|---|---|---|---|
| `id` | `uuid` | not null, **PK** | |
| `arena_kind` | `text` | not null | |
| `envelope` | `jsonb` | not null | frozen body, opaque to `core/` |
| `envelope_hash` | `text` | not null | SHA-256 hex of the canonical serialization of `envelope` |
| `created_at` | `timestamptz` | not null | |

Unique constraint: `(envelope_hash)`.
Indexes: `CREATE INDEX ASYNC arena_envelopes_kind_idx ON arena_envelopes (arena_kind)`.

### task_sets

`class` and `retired_at` live here and nowhere else. Retiring a set changes this one row.

| column | type | null | notes |
|---|---|---|---|
| `id` | `uuid` | not null, **PK** | equals the engine's `TaskSet.id` |
| `arena_kind` | `text` | not null | |
| `class` | `text` | not null | `'qualification'` or `'practice'`, check constraint |
| `retired_at` | `timestamptz` | null | set once, in the retirement transaction (see Retirement) |
| `retirement_salt` | `text` | null | the salt recorded for audit. Null until the set is sealed |
| `created_at` | `timestamptz` | not null | |

Indexes: `CREATE INDEX ASYNC task_sets_arena_class_idx ON task_sets (arena_kind, class)`.

### tasks

The public, non-secret half of a task. Bodies are not here.

| column | type | null | notes |
|---|---|---|---|
| `id` | `uuid` | not null, **PK** | equals the engine's `TaskCommitment.taskId` |
| `task_set_id` | `uuid` | not null | FK → `task_sets.id` |
| `commitment` | `text` | not null | `hash(body)` exactly as the engine computes it (64 hex characters, the contract's `HashSchema`) |
| `created_at` | `timestamptz` | not null | |

There is no `class` column and no `retired_at` column here. Any read that needs either joins
`task_sets` on `task_set_id`. This removes the mirrored copies that could drift, and means a
retirement writes one row.

Indexes: `CREATE INDEX ASYNC tasks_task_set_idx ON tasks (task_set_id)`.

### sealed.task_bodies

| column | type | null | notes |
|---|---|---|---|
| `task_id` | `uuid` | not null, **PK** | FK → `tasks.id` |
| `task_set_id` | `uuid` | not null | FK → `task_sets.id` |
| `body` | `text` | not null | the sealed task body |
| `commitment_salt` | `text` | not null | per-task random salt kept for audit. The engine's `HashFn` (`core/packages/engine/src/heldout.ts`) takes one argument, so the salt is **not** an input to the commitment the engine checks and `isRetired` never reads it |
| `fold_hash` | `text` | not null | SHA-256 hex of `normalizeTaskBody(body)` (see below) |
| `created_at` | `timestamptz` | not null | |

Unique constraint: `(fold_hash)`. A body whose fold-hash matches any existing row in
`sealed.task_bodies`, regardless of `task_set_id`, is refused at commit. The retirement re-check
(below) uses this index to assert that the second-insert scenario is impossible after retirement.
Indexes: `CREATE INDEX ASYNC task_bodies_task_set_idx ON sealed.task_bodies (task_set_id)`.

**Reads of `body` and `commitment_salt`** go only through the `get_retired_task_body(task_id)`
`SECURITY DEFINER` function, which joins `task_sets` and returns `body` only when
`task_sets.retired_at IS NOT NULL`. The function is owned by the migration owner role and granted
EXECUTE to `poppy_round_operation` and `poppy_export`. The registration and retirement
transactions select `sealed.task_bodies` directly because they run as `poppy_round_operation`,
which holds SELECT on the table. No public or voter role holds direct SELECT on this table.
Verification on a real cluster (plain SQL functions, SECURITY DEFINER, EXECUTE grant) is NOT
VERIFIED and is listed in the NOT VERIFIED table.

**Fold-hash and the one algorithm.** The engine's body fold is `normalizedBody(body)` in
`core/packages/engine/src/heldout.ts`: `normalize(body).norm.trim()`, where `normalize` folds each
code point through `toLowerCase().toUpperCase().toLowerCase()` and collapses each run of
`/\s/u` whitespace to one space. It is not exported today. **Engine change (its own later task):**
the engine exports this existing fold as `normalizeTaskBody(body: string): string` from
`core/packages/engine/src/index.ts`, with no change in behavior, and `redactForCreator` keeps
using the same function. Task registration calls `normalizeTaskBody`, so the redactor and the
duplicate check run one algorithm. There is no vendored copy and no fallback.

`fold_hash = sha256(normalizeTaskBody(body))`.

**Registration** (`registerTask`), one task per transaction:

```pascal
PROCEDURE registerTask(taskSetId, taskId, body, hash)
  BEGIN TRANSACTION                       // retried per Retry policy
    ownSet <- SELECT id, retired_at FROM task_sets WHERE id = taskSetId FOR UPDATE
    IF ownSet IS NULL OR ownSet.retired_at IS NOT NULL THEN
      ROLLBACK; RETURN ConflictError('task-set-not-open')
    END IF
    foldHash <- sha256(normalizeTaskBody(body))
    INSERT INTO tasks (id, task_set_id, commitment, created_at) VALUES (taskId, taskSetId, hash(body), ...)
    INSERT INTO sealed.task_bodies (task_id, task_set_id, body, commitment_salt, fold_hash, created_at) VALUES (...)
    // The UNIQUE index on fold_hash refuses any duplicate at commit, surfacing as a 40001.
    // A conflict is resolved by reading the existing row and returning ConflictError('task-body-duplicates-another-set').
    COMMIT
  END TRANSACTION
END PROCEDURE
```

A plain `SELECT` never conflicts in DSQL. Two registrations of one body into two different sets
each lock only their own `task_sets` row, so both can pass the read and both commit. Registration
alone therefore cannot guarantee uniqueness across sets. The guarantee comes from retirement:

1. Registration closes the common case (one set already holds the body).
2. A scheduled reconciliation query finds any `fold_hash` present in more than one non-retired
   set: `SELECT b.fold_hash FROM sealed.task_bodies b JOIN task_sets s ON s.id = b.task_set_id
   WHERE s.retired_at IS NULL GROUP BY b.fold_hash HAVING COUNT(DISTINCT b.task_set_id) > 1`. The
   alert wiring is PLANNED and outside this package.
3. **Retirement re-checks and locks** (below). This is the check that must hold.

**Retirement** (`retireTaskSet`), one set per transaction, writing exactly one row:

```pascal
PROCEDURE retireTaskSet(retiringSetId, hash, now)
  BEGIN TRANSACTION                       // retried per Retry policy
    // Lock the retiring row and every other non-retired set, so a concurrent registerTask
    // (which locks its own set row) conflicts with this transaction and one of them retries.
    locked ← SELECT id, retired_at FROM task_sets
             WHERE id = retiringSetId OR retired_at IS NULL
             FOR UPDATE
    IF the row for retiringSetId has retired_at IS NOT NULL THEN COMMIT; RETURN AlreadyRetired END IF

    collision ← SELECT 1 FROM sealed.task_bodies b JOIN task_sets s ON s.id = b.task_set_id
                WHERE s.retired_at IS NULL
                  AND b.task_set_id <> retiringSetId
                  AND b.fold_hash IN (SELECT fold_hash FROM sealed.task_bodies WHERE task_set_id = retiringSetId)
                LIMIT 1
    IF collision IS NOT NULL THEN ROLLBACK; RETURN ConflictError('task-body-in-another-open-set') END IF

    // Read the bodies and check them with the engine's own isRetired.
    rows   ← SELECT t.id, t.commitment, b.body FROM tasks t JOIN sealed.task_bodies b ON b.task_id = t.id
             WHERE t.task_set_id = retiringSetId
    marker ← { taskSetId: retiringSetId, revealed: rows.map(r → { taskId: r.id, body: r.body }) }
    IF NOT isRetired({ id: retiringSetId, commitments: rows.map(commitmentOf), retirement: marker }, hash) THEN
      ROLLBACK; RETURN ConflictError('bodies-do-not-match-commitments')
    END IF

    UPDATE task_sets SET retired_at = now WHERE id = retiringSetId     // the only write
    COMMIT
  END TRANSACTION
END PROCEDURE
```

The `task_set_id <> retiringSetId` term is required. Without it the sub-select matches the
retiring set's own rows, because that set is still non-retired inside the transaction, and every
retirement would be refused. The 3,000-row cap is not a concern here: the transaction reads up to
`PLAN_SIZE_LIMITS.tasksPerWorkflow` (10,000) rows and writes one.

### rounds

The pre-registration. Neither seed is here; the Counted_Round_Seed is in `sealed.side_seeds` and
the Verdict_Seed is in `sealed.verdict_seeds`.

| column | type | null | notes |
|---|---|---|---|
| `id` | `uuid` | not null, **PK** | equals `RoundCardResponse.roundId` |
| `arena_id` | `uuid` | not null | FK → `arenas.id` |
| `task_set_id` | `uuid` | not null | FK → `task_sets.id` |
| `task_set_hash` | `text` | not null | frozen at round creation, shown on the round card |
| `envelope_id` | `uuid` | not null | FK → `arena_envelopes.id` |
| `envelope_hash` | `text` | not null | frozen copy of `arena_envelopes.envelope_hash` |
| `baseline_version_id` | `uuid` | not null | FK → `workflow_versions.id` |
| `workflow_version_ids` | `jsonb` | not null | ordered array. Array index is the engine `workflowIndex`, and the array is `createRoundState`'s `workflowIds` |
| `task_ids` | `jsonb` | not null | ordered array. Array index is the engine `taskIndex`, and the array is `createRoundState`'s `taskIds` |
| `plan` | `jsonb` | not null | the full `RoundPlan` as validated by `validatePlan` |
| `exclusion_rules` | `jsonb` | null | the frozen `ExclusionRule[]`. Null when the round was created with none. Left out of the restore object when null |
| `round_deadline` | `timestamptz` | not null | the engine's `roundDeadline` |
| `seed_commitment` | `text` | not null | `RoundCardResponse.seedCommitment`, a hash of the Verdict_Seed, public from creation |
| `closed` | `boolean` | not null, default `false` | mirrors `RoundState.closed`. Set only when the sweep closes an incomplete round. It is not the seed gate |
| `seeded` | `boolean` | not null | true when the round was created by seeding. Shown as `RoundCardResponse.seeded` |
| `ready_at` | `timestamptz` | null | set by the last step of round creation, after every seat batch. A round with `ready_at IS NULL` is not loaded and not listed |
| `created_at` | `timestamptz` | not null | |

There is no `gate_percentile_attempt` column. The attempt number lives on `evaluations`
(`evaluations.attempt_number`), once per workflow, because the engine's `RatingInput.attempts` is
one entry per workflow.

Check constraint: `seed_commitment` is 64 hex characters.
Indexes: `CREATE INDEX ASYNC rounds_arena_idx ON rounds (arena_id)`;
`CREATE INDEX ASYNC rounds_task_set_idx ON rounds (task_set_id)`.

**Round creation** (`createRound`, round-operation role) in order, each step its own transaction:

```pascal
PROCEDURE createRound(roundId, arenaId, ..., seatPlans, countedRoundSeed, verdictSeed, now)
  1. INSERT rounds (..., ready_at = NULL)
     INSERT sealed.side_seeds (round_id, seed = countedRoundSeed)     // one small transaction
     INSERT sealed.verdict_seeds (round_id, seed = verdictSeed)       // one small transaction
  2. FOR EACH batch of at most 3000 seats (in seatIndex order) DO
       BEGIN TRANSACTION
         INSERT INTO seats (id = fresh uuid, round_id, engine_seat_id = 'seat-' + index, seq = index, ...)
         ON CONFLICT (round_id, engine_seat_id) DO NOTHING      // a resumed creation inserts only the rest
       COMMIT
  3. BEGIN TRANSACTION
       count ← SELECT COUNT(*) FROM seats WHERE round_id = roundId
       IF count <> plan.seats THEN ROLLBACK; RETURN error END IF
       UPDATE rounds SET ready_at = now WHERE id = roundId AND ready_at IS NULL
     COMMIT
END PROCEDURE
```

A crash after step 1 leaves a round with no `ready_at`. It is invisible to every read and is
resumed by calling `createRound` again with the same ids. Seat `seq` equals the seat index, so a
fresh round's seat order is the engine's.

### round_deadline_extensions

Append-only. At most one row per round. Applied by `loadRoundState` to extend the effective
deadline without mutating `rounds.round_deadline`.

| column | type | null | notes |
|---|---|---|---|
| `id` | `uuid` | not null, **PK** | |
| `round_id` | `uuid` | not null | FK -> `rounds.id` |
| `new_deadline` | `timestamptz` | not null | the extended deadline |
| `decided_at` | `timestamptz` | not null | when the extension was recorded; must be before `rounds.round_deadline` for `loadRoundState` to apply it |
| `reason_code` | `text` | not null | a short operator-supplied code |
| `created_at` | `timestamptz` | not null | |

Unique constraint: `(round_id)`. One extension per round.
Indexes: `CREATE INDEX ASYNC round_deadline_extensions_round_uidx ON round_deadline_extensions (round_id)`.

`loadRoundState` reads this table alongside `rounds`. If a row exists and `decided_at < rounds.round_deadline`,
the effective deadline passed to `restoreRoundState` is `new_deadline` instead of `round_deadline`.
No other path reads or writes this table.

### sealed.side_seeds

Holds the Counted_Round_Seed used by V3 to build the side-assignment generator. This seed
is never revealed to any public output.

| column | type | null | notes |
|---|---|---|---|
| `round_id` | `uuid` | not null, **PK** | FK -> `rounds.id` |
| `seed` | `text` | not null | the Counted_Round_Seed (`core/packages/engine/src/seeds.ts`) |
| `created_at` | `timestamptz` | not null | |

Readers: `poppy_round_operation` only. `poppy_verdict`, `poppy_public_read` and `poppy_export`
have no SELECT on this table. The seed never reaches any public route.

### sealed.verdict_seeds

Holds the Verdict_Seed bound by `rounds.seed_commitment`. This is the seed the rating engine
uses for bootstrap resampling.

| column | type | null | notes |
|---|---|---|---|
| `round_id` | `uuid` | not null, **PK** | FK -> `rounds.id` |
| `seed` | `text` | not null | the Verdict_Seed, distinct from the Counted_Round_Seed |
| `created_at` | `timestamptz` | not null | |

Readers: `poppy_verdict` only. `poppy_round_operation` has no SELECT on this table. The seed
reaches the public only as `verdicts.revealed_seed`, copied in the same transaction that inserts
the `verdicts` row. No query that runs before a `verdicts` row exists returns the seed to a
public route.

### runs

One model run. A run row is never changed after insert.

| column | type | null | notes |
|---|---|---|---|
| `id` | `uuid` | not null, **PK** | |
| `workflow_version_id` | `uuid` | not null | FK → `workflow_versions.id` |
| `task_id` | `uuid` | not null | FK → `tasks.id` |
| `envelope_hash` | `text` | not null | |
| `model` | `text` | not null | e.g. `'claude-sonnet-5-5'`, per `tech.md` |
| `effort` | `text` | not null | |
| `harness_ref` | `text` | not null | |
| `input_tokens` | `integer` | not null | |
| `output_tokens` | `integer` | not null | |
| `cost_usd_cents` | `integer` | not null | integer cents |
| `wall_seconds` | `numeric(10,3)` | not null | |
| `output_hash` | `text` | not null | |
| `output_s3_key` | `text` | not null | pointer, never the text |
| `status` | `text` | not null | `'ok'`, `'model-refused'` or `'upstream-error'`, check constraint |
| `created_at` | `timestamptz` | not null | |

Indexes: `CREATE INDEX ASYNC runs_workflow_version_idx ON runs (workflow_version_id)`;
`CREATE INDEX ASYNC runs_task_idx ON runs (task_id)`.

### sealed.pairs

The private pair-to-workflow mapping, the database copy of the engine's `PrivateMapping`. Never
read by a voter route directly. V3 writes it, V3 and V4 read it to serve and check a pair, and the
verdict role reads it to translate ballots.

| column | type | null | notes |
|---|---|---|---|
| `id` | `text` | not null, **PK** | the engine `PairView.pairId` |
| `round_id` | `uuid` | not null | FK → `rounds.id` |
| `seat_id` | `uuid` | null | FK → `seats.id`. The seat the pair was issued to. Null only for a practice pair |
| `entry_index` | `integer` | null | index into that seat's `schedule` array. Null exactly when `seat_id` is null (check constraint) |
| `ballot_token` | `text` | not null | the token V3 issued with this pair, so V3 can serve the same pair again and V4 can check the submitted token |
| `left_arm` | `text` | not null | `'workflow'` or `'baseline'` |
| `right_arm` | `text` | not null | check `left_arm <> right_arm` |
| `workflow_id` | `text` | not null | one of `rounds.workflow_version_ids` |
| `task_id` | `text` | not null | one of `rounds.task_ids` |
| `left_output_id` | `text` | not null | |
| `right_output_id` | `text` | not null | |
| `left_run_id` | `uuid` | not null | FK → `runs.id` |
| `right_run_id` | `uuid` | not null | FK → `runs.id` |
| `created_at` | `timestamptz` | not null | |

Unique constraints: `(seat_id, entry_index)`; `(ballot_token)`; `(round_id, left_output_id)`;
`(round_id, right_output_id)`. The last two rebuild the engine's `issuedIds` after a crash. The
first lets V3 find the pair already issued for a scheduled entry and lets two racing V3 calls for
one entry conflict instead of issuing two pairs.
Indexes: `CREATE INDEX ASYNC pairs_round_idx ON sealed.pairs (round_id)`.

### participants

| column | type | null | notes |
|---|---|---|---|
| `id` | `uuid` | not null, **PK** | the engine `studyIdentity` |
| `created_at` | `timestamptz` | not null | |
| `consent_recorded_at` | `timestamptz` | null | |

No name, email or other personal data. Those live only in `account_links`.

### invitations

Single use, stored only as a hash, bound to one existing participant at issue time.

| column | type | null | notes |
|---|---|---|---|
| `id` | `uuid` | not null, **PK** | |
| `code_hash` | `text` | not null | SHA-256 of the code. The code is never stored |
| `participant_id` | `uuid` | not null | FK → `participants.id`. The participant exists before the invitation does |
| `redeemed_at` | `timestamptz` | null | null until V1 succeeds, then set once |
| `created_at` | `timestamptz` | not null | |

Unique constraint: `(code_hash)`.
Indexes: `CREATE INDEX ASYNC invitations_participant_idx ON invitations (participant_id)`.

The path that creates a participant and its invitation (issuing) is not a route in
`core/packages/contract` and is PLANNED, outside this spec. V1 reads the participant. It does not
create one.

### voter_sessions

What V1 returns and V2 to V5 authenticate against.

| column | type | null | notes |
|---|---|---|---|
| `id` | `uuid` | not null, **PK** | |
| `token_hash` | `text` | not null | SHA-256 hex of the opaque 256-bit session token. The token is never stored. A hash without a salt is enough because the token has 256 bits of randomness |
| `participant_id` | `uuid` | not null | FK → `participants.id` |
| `created_at` | `timestamptz` | not null | |
| `expires_at` | `timestamptz` | not null | the `expiresAt` V1 returns |

Unique constraint: `(token_hash)`. No column changes after insert; a session ends by expiring.
Authentication hashes the bearer token, reads by `token_hash`, and refuses an expired row.

### account_links

| column | type | null | notes |
|---|---|---|---|
| `id` | `uuid` | not null, **PK** | |
| `cognito_sub` | `text` | not null | |
| `participant_id` | `uuid` | null | FK → `participants.id` |
| `created_at` | `timestamptz` | not null | |

Unique constraint: `(cognito_sub)`.

### seats

| column | type | null | notes |
|---|---|---|---|
| `id` | `uuid` | not null, **PK** | random. The only seat key in every foreign key and every export |
| `round_id` | `uuid` | not null | FK → `rounds.id` |
| `engine_seat_id` | `text` | not null | the engine's `SeatState.seatId`: `seat-<index>` or `<released>-r` |
| `seq` | `integer` | not null | the seat's position in the engine's `seats` array. Assigned in the write transaction |
| `participant_id` | `uuid` | null | FK → `participants.id`. Null while unassigned |
| `schedule` | `jsonb` | not null | the frozen `SeatScheduleEntry[]` |
| `status` | `text` | not null | `'open'`, `'filled'`, `'excluded'` or `'released'`, check constraint |
| `assigned_at` | `timestamptz` | null | |
| `seat_deadline` | `timestamptz` | null | check: not null whenever `participant_id` is not null |
| `replaces_seat_id` | `uuid` | null | FK → `seats.id`, self-referencing, the uuid of the released seat |
| `created_at` | `timestamptz` | not null | |

Unique constraints: `(round_id, engine_seat_id)`; `(round_id, seq)`; `(round_id, participant_id)`.
The third relies on `NULL`s being distinct in a unique index, so unassigned seats do not collide
(see NOT VERIFIED).

**Row order and `seq`.** Stored rows have no engine order and `recorded_at` values can tie.
Round creation sets seat `seq` to the seat index. `createReplacementSeat` appends a seat, so its
`seq` is `MAX(seq) + 1` for the round, read in the same transaction. The unique `(round_id, seq)`
turns two racing appends into a conflict at commit, and the loser retries. The engine requires a
replacement to come after the seat it replaces, which `seq` order guarantees.

Indexes: `CREATE INDEX ASYNC seats_round_idx ON seats (round_id)`;
`CREATE INDEX ASYNC seats_participant_idx ON seats (participant_id)`.

### exclusions

Append-only record of each `ExclusionRecord { seatId, ruleId }`.

| column | type | null | notes |
|---|---|---|---|
| `id` | `uuid` | not null, **PK** | |
| `round_id` | `uuid` | not null | FK → `rounds.id` |
| `seat_id` | `uuid` | not null | FK → `seats.id` |
| `rule_id` | `text` | not null | one of `rounds.exclusion_rules[].id` |
| `seq` | `bigint` | not null | position in `state.exclusions`, assigned as described for `ballots.seq` |
| `excluded_at` | `timestamptz` | not null | |

Unique constraints: `(seat_id)` (the engine excludes a seat once); `(round_id, seq)`.
Indexes: `CREATE INDEX ASYNC exclusions_round_idx ON exclusions (round_id)`.

### ballots

Append-only. One row per `RecordedBallot`, counted, judge or guest.

| column | type | null | notes |
|---|---|---|---|
| `ballot_token` | `text` | not null, **PK** | the engine's idempotency key for a ballot. It is never exported and never returned after V3 |
| `export_id` | `uuid` | not null | random, separate from the token. This is the only ballot id any export file holds. A token in an export would be a receipt a voter could use to prove how they voted |
| `round_id` | `uuid` | not null | FK → `rounds.id` |
| `pair_id` | `text` | not null | FK → `sealed.pairs.id` |
| `choice` | `text` | not null | `'left'`, `'right'` or `'tie'` |
| `evidence_class` | `text` | not null | `'counted'`, `'judge'` or `'guest'` |
| `seat_id` | `uuid` | null | FK → `seats.id`. Not null for a counted ballot, null for a practice ballot |
| `entry_index` | `integer` | null | index of the scheduled entry this ballot used. Not null for a counted ballot, null otherwise |
| `guest_session_id` | `uuid` | null | FK → `guest_sessions.id` |
| `judge_session_id` | `uuid` | null | FK → `judge_sessions.id` |
| `task_id` | `text` | not null | |
| `workflow_id` | `text` | not null | |
| `seq` | `bigint` | not null | per-round order, see below |
| `recorded_at` | `timestamptz` | not null | the server receive time passed as `now` |

Check constraint, written in `CREATE TABLE`:

```pascal
( evidence_class = 'counted' AND seat_id IS NOT NULL AND entry_index IS NOT NULL
    AND guest_session_id IS NULL AND judge_session_id IS NULL )
OR ( evidence_class = 'guest' AND seat_id IS NULL AND entry_index IS NULL
    AND guest_session_id IS NOT NULL AND judge_session_id IS NULL )
OR ( evidence_class = 'judge' AND seat_id IS NULL AND entry_index IS NULL
    AND judge_session_id IS NOT NULL AND guest_session_id IS NULL )
```

So a counted ballot always has a seat and a scheduled entry, and a practice ballot always has
exactly one session.

Unique constraints: `(export_id)`; `(round_id, seq)`; `(seat_id, entry_index)`. The last is the
per-scheduled-entry key: a second counted ballot for the same entry of the same seat is refused at
commit even if it carries a different token. Practice rows have null `seat_id`, so they never
collide.

**`seq` assignment.** Inside the write transaction: `seq = max(MAX(seq) + 1, receiveMs × 1000)`
over the round's rows. The `seq` column is `bigint` because the time-derived term does not fit in
`integer`. Two ballots committed at different milliseconds get different `seq` values without
touching each other, so concurrent voters in one round do not all contend on the same next number.
Two that collide fail the unique index at commit and the loser retries. `seq` is a sort key, not a
count, so gaps are allowed. `exclusions.seq` is assigned the same way.

**Rebuild of ballots.** `loadRoundState` reads only `evidence_class = 'counted'` rows. Practice
ballots never change any engine rule of the round (`selectVerdictBallots` already drops them, and
`restoreRoundState` ignores non-counted ballots when checking seats). The practice write path
builds its transient engine `Ballot` with `seatId = 'practice:' + sessionId`, because the engine
requires a non-empty `seatId` on every ballot. That string is never stored.

Indexes: `CREATE INDEX ASYNC ballots_round_idx ON ballots (round_id)`;
`CREATE INDEX ASYNC ballots_seat_idx ON ballots (seat_id)`;
`CREATE INDEX ASYNC ballots_pair_idx ON ballots (pair_id)`.

### ballot_reveals

The arms of each verdict ballot, written only as part of the verdict write path (see Verdict write
path). It exists so the export role can publish arms after the reveal without any access to the
`sealed` schema.

| column | type | null | notes |
|---|---|---|---|
| `id` | `uuid` | not null, **PK** | |
| `ballot_token` | `text` | not null | FK → `ballots.ballot_token` |
| `round_id` | `uuid` | not null | FK → `rounds.id` |
| `left_arm` | `text` | not null | the arm shown on the left |
| `right_arm` | `text` | not null | the arm shown on the right. Left and right together are the side shown |
| `created_at` | `timestamptz` | not null | |

Unique constraint: `(ballot_token)`.
Indexes: `CREATE INDEX ASYNC ballot_reveals_round_idx ON ballot_reveals (round_id)`.

Only the verdict role writes this table, and only the export role reads it. The public-read role
has no grant on it. The export job reads reveals only for rounds that have a `verdicts` row.

### guest_sessions and judge_sessions

Session bookkeeping for practice. Their votes are `ballots` rows with `evidence_class` `'guest'` or
`'judge'`, so `selectVerdictBallots` leaves them out with no extra filter.

**guest_sessions**: `id uuid PK`, `round_id uuid` (FK → `rounds.id`), `created_at timestamptz`,
`expires_at timestamptz`.

**judge_sessions**: `id uuid PK`, `round_id uuid` (FK → `rounds.id`), `account_link_id uuid`
(FK → `account_links.id`), `created_at timestamptz`, `expires_at timestamptz`. Judges never pay, per
`product.md`.

Indexes: `CREATE INDEX ASYNC guest_sessions_round_idx ON guest_sessions (round_id)`;
`CREATE INDEX ASYNC judge_sessions_round_idx ON judge_sessions (round_id)`.

### idempotency_keys

| column | type | null | notes |
|---|---|---|---|
| `id` | `uuid` | not null, **PK** | |
| `actor_id` | `text` | not null | the authenticated caller's id |
| `key` | `text` | not null | the `Idempotency-Key` header value, 1 to 128 printable ASCII characters, check constraint |
| `route_id` | `text` | not null | a short route identifier, e.g. `'post /v1/rounds/{roundId}/seat'` |
| `request_hash` | `text` | not null | SHA-256 of the canonicalized body plus path parameters, in a fixed order |
| `state` | `text` | not null | `'in-flight'` or `'done'`, check constraint |
| `response` | `jsonb` | null | null while in-flight; set to the full response object when `state` becomes `'done'` |
| `created_at` | `timestamptz` | not null | |

Unique constraint: `(actor_id, key)`. Keying on `key` alone would let a second actor send another
actor's key and read back that actor's response.

**Canonical body.** Before hashing, the body is canonicalized: an absent body becomes the empty
object `{}`; an object is serialized with keys sorted at every depth, no whitespace, and strings
as JSON escapes them. Path parameters (such as `roundId`) are appended after the body in a fixed,
documented order. V2's body schema is the strict empty object, so an absent body and `{}` produce
the same hash. A reused `(actor_id, key)` with a different hash is refused as
`idempotency-key-reused` with `reason: 'different-body'`.

**Retention.** A job deletes rows whose `created_at` is older than 30 days, in batches of at
most 3,000 rows per transaction. The `poppy_round_operation` role holds DELETE on this table for
the retention job.

### model_budget_cap

One row per cluster (the same row in every environment). Every reservation transaction reads this
row with `SELECT ... FOR UPDATE`, so concurrent callers serialize at this point and cannot both
pass the cap check.

| column | type | null | notes |
|---|---|---|---|
| `id` | `uuid` | not null, **PK** | a fixed application-generated uuid, the same value in every environment. There is exactly one row |
| `cap_micro_usd` | `bigint` | not null | the fifty-US-dollar lifetime cap in micro-USD (50,000,000) |
| `created_at` | `timestamptz` | not null | |

No row in this table is ever inserted or deleted by application code after seeding. The value of
`cap_micro_usd` is set once and treated as immutable.

### model_budget_reservations

Append-only. One row per pre-call reservation, keyed by the unique request or batch id.

| column | type | null | notes |
|---|---|---|---|
| `id` | `uuid` | not null, **PK** | the unique request or batch id that caused the model call |
| `cap_id` | `uuid` | not null | FK -> `model_budget_cap.id`. The cap row this reservation was checked against |
| `amount_micro_usd` | `bigint` | not null | positive micro-USD rounded up, check `> 0` |
| `created_at` | `timestamptz` | not null | |

The reservation transaction reads `model_budget_cap` with `SELECT ... FOR UPDATE`, counts open
reservations (those with no `model_budget_settlements` row) plus settled spend, checks the total
against `cap_micro_usd`, then inserts this row in the same transaction. No column on this table
is ever updated.

### model_budget_settlements

Append-only. One row per settled or released reservation.

| column | type | null | notes |
|---|---|---|---|
| `id` | `uuid` | not null, **PK** | |
| `reservation_id` | `uuid` | not null | FK -> `model_budget_reservations.id`. The reservation this row closes |
| `state` | `text` | not null | `'settled'` when a ledger row was inserted in the same transaction, or `'released'` when the model call failed before any spend |
| `created_at` | `timestamptz` | not null | |

Unique constraint: `(reservation_id)`. One settlement per reservation.

A `'settled'` row is inserted in the same transaction that inserts the `model_budget_ledger`
row for the run. A `'released'` row is inserted when the call that held the reservation fails
before any model spend, freeing that amount for future callers. The cap check counts only
reservations that have no row here.

Indexes: `CREATE INDEX ASYNC model_budget_settlements_reservation_uidx ON model_budget_settlements (reservation_id)`.

### model_budget_ledger

Append-only spend rows against the fifty US dollar lifetime cap (`evidence.md`).

| column | type | null | notes |
|---|---|---|---|
| `id` | `uuid` | not null, **PK** | |
| `run_id` | `uuid` | not null | FK -> `runs.id` |
| `amount_micro_usd` | `bigint` | not null | positive micro-USD rounded up, check `> 0` |
| `environment` | `text` | not null | the cap spans all environments, so one `SUM` covers them |
| `created_at` | `timestamptz` | not null | |

Unique constraint: `(run_id)`: one ledger row per run. The ledger row and its `'settled'`
`model_budget_settlements` row are inserted together in one transaction.

### model_budget_adjustments

Append-only corrections to the ledger. A run row and a ledger row are never changed. A correction
is a row here.

| column | type | null | notes |
|---|---|---|---|
| `id` | `uuid` | not null, **PK** | |
| `ledger_id` | `uuid` | not null | FK -> `model_budget_ledger.id`, the row this corrects |
| `amount_micro_usd` | `bigint` | not null | signed, check `<> 0` |
| `reason_code` | `text` | not null | a short code, e.g. `'provider-credit'` or `'miscounted-tokens'` |
| `created_at` | `timestamptz` | not null | |

Indexes: `CREATE INDEX ASYNC model_budget_adjustments_ledger_idx ON model_budget_adjustments (ledger_id)`.

Spend is `SUM(model_budget_ledger.amount_micro_usd) + SUM(model_budget_adjustments.amount_micro_usd)`,
recomputed on every read, never held as a counter. `StatusResponse.modelBudget.usedUsd` is that
sum divided by 1,000,000. This closes the earlier open question about billing corrections.

### evaluations

One row per (round, workflow) evaluated by the rating engine.

| column | type | null | notes |
|---|---|---|---|
| `id` | `uuid` | not null, **PK** | |
| `round_id` | `uuid` | not null | FK → `rounds.id` |
| `workflow_version_id` | `uuid` | not null | FK → `workflow_versions.id` |
| `attempt_number` | `smallint` | not null | `1` or `2`, exactly `AttemptEntry.attemptNumber`. This is the only place the attempt is stored |
| `created_at` | `timestamptz` | not null | |

Unique constraint: `(round_id, workflow_version_id)`.
Indexes: `CREATE INDEX ASYNC evaluations_round_idx ON evaluations (round_id)`.

### verdicts

One row per round, written once by the verdict write path, and written last.

| column | type | null | notes |
|---|---|---|---|
| `id` | `uuid` | not null, **PK** | |
| `round_id` | `uuid` | not null | FK → `rounds.id` |
| `verdict_bytes` | `bytea` | not null | the exact bytes `serializeRatingVerdict` returns |
| `verdict_hash` | `text` | not null | SHA-256 hex of `verdict_bytes` |
| `resample_count` | `integer` | not null | the `resampleCount` the verdict used, so a recount can repeat it |
| `revealed_seed` | `text` | not null | a copy of `sealed.verdict_seeds.seed`, made in this row's transaction. This is the seed's only public form |
| `computed_at` | `timestamptz` | not null | |

Unique constraint: `(round_id)`. The existence of this row is the gate for the seed, the arms and
the verdict records. A `verdicts` row means the round was complete and the verdict was computed
once.

`verdict_bytes` is a checkpoint of a pure function, not a running total: the frozen `rounds`,
`evaluations` and `ballots` rows let anyone call `recomputeRatingVerdict` and obtain the same bytes
(Property 4).

### export_releases and export_files

**export_releases**: `id text PK` (the `releaseId`, matching `ReleaseIdSchema`),
`manifest jsonb`, `study_salt_commitment text` (SHA-256 of the 256-bit study salt; the salt is
never stored here and lives in SSM Parameter Store), `created_at timestamptz`.

**export_files**: `id uuid PK`, `release_id text` (FK → `export_releases.id`), `file_name text`
(one of `EXPORT_FILE_NAMES`, check constraint), `content_hash text`, `content_type text`
(`'application/json'` or `'text/csv'`), `s3_key text`.

Unique constraint: `(release_id, file_name)`.
Indexes: `CREATE INDEX ASYNC export_files_release_idx ON export_files (release_id)`.

---

## Database roles

DSQL supports custom database roles, `GRANT USAGE ON SCHEMA` and table-level grants. Every role,
the `sealed` schema, and every `GRANT` is its own migration step (one statement per migration).
The service layer connects as a different role per handler group, each with its own IAM mapping.
No role is a superuser, and no role is granted anything on a table it does not need.

| Role | Used by | `USAGE` on `public` | `USAGE` on `sealed` |
|---|---|---|---|
| `poppy_public_read` | every unauthenticated read route (P3, P6, P8, P10, P11) | yes | **no** |
| `poppy_public_state` | P7 round-state rebuild (seats, ballots, exclusions reads) | yes | **no** |
| `poppy_round_operation` | V1 to V5, round creation, task registration and retirement, run and budget writes, practice ballots | yes | yes |
| `poppy_verdict` | the verdict write path (worker only) | yes | yes |
| `poppy_export` | the export job | yes | **no** |

Grants, one `GRANT` per migration. Anything not listed is not granted.

| Table | public_read | public_state | round_operation | verdict | export |
|---|---|---|---|---|---|
| `arenas` | SELECT | | SELECT, INSERT | | SELECT |
| `workflows`, `workflow_versions` | | | SELECT, INSERT | SELECT | |
| `arena_envelopes` | SELECT | | SELECT, INSERT | | |
| `task_sets` | SELECT | | SELECT, INSERT, UPDATE (retirement) | | SELECT |
| `tasks` | SELECT | | SELECT, INSERT | | SELECT |
| `rounds` | SELECT | SELECT | SELECT, INSERT, UPDATE (`closed`, `ready_at`) | SELECT | SELECT |
| `round_deadline_extensions` | SELECT | SELECT | SELECT, INSERT | SELECT | |
| `runs` | SELECT | | SELECT, INSERT | | |
| `model_budget_cap` | SELECT | | SELECT | | |
| `model_budget_reservations` | | | SELECT, INSERT | | |
| `model_budget_settlements` | | | SELECT, INSERT | | |
| `model_budget_ledger`, `model_budget_adjustments` | SELECT | | SELECT, INSERT | | |
| `participants`, `invitations`, `voter_sessions` | | | SELECT, INSERT, UPDATE (`invitations.redeemed_at`) | | |
| `account_links`, `guest_sessions`, `judge_sessions` | | | SELECT, INSERT | | |
| `seats` | | SELECT | SELECT, INSERT, UPDATE | SELECT | SELECT |
| `exclusions` | | SELECT | SELECT, INSERT | SELECT | SELECT |
| `ballots` | | SELECT | SELECT, INSERT | SELECT | SELECT |
| `ballot_reveals` | | SELECT | | INSERT | SELECT |
| `idempotency_keys` | | | SELECT, INSERT, UPDATE (`state`, `response`), DELETE (retention) | | |
| `evaluations` | SELECT | SELECT | | SELECT, INSERT | SELECT |
| `verdicts` | SELECT | SELECT | | SELECT, INSERT | SELECT |
| `export_releases`, `export_files` | SELECT | | | | SELECT, INSERT |
| `sealed.task_bodies` | | | SELECT, INSERT | | |
| `sealed.side_seeds` | | | SELECT, INSERT | | |
| `sealed.verdict_seeds` | | | | SELECT, INSERT | |
| `sealed.pairs` | | | SELECT, INSERT | SELECT | |

Design points:

- The seed is unreadable by `poppy_public_read` and `poppy_export` at the database level. Both lack
  `USAGE` on `sealed`. The export reads the seed from `verdicts.revealed_seed`, which exists only
  after the verdict.
- `poppy_round_operation` can read `sealed.side_seeds` because V3 needs the Counted_Round_Seed to
  build the side-assignment generator. It is a server role. No route returns either seed from this
  connection.
- The budget cap check counts reservations with no `model_budget_settlements` row as open. A
  `'settled'` settlement and the matching ledger row are inserted together. A `'released'`
  settlement frees the reserved amount for future callers without inserting a ledger row.
- P7's round-state rebuild reads `seats`, `ballots`, and `exclusions`. Those tables are granted to
  `poppy_public_state`, not to `poppy_public_read`, so the rebuild runs on the
  `poppy_public_state` connection. P7 returns only derived state (the computed `'open'`,
  `'complete'` or `'closed'` value) and never exposes `seats.participant_id` or any other personal
  column.
- P9 is a public read route. Its records come from `ballot_reveals` joined to `ballots`, plus
  `verdicts` and `evaluations`, all readable by `poppy_public_state`. It never reads
  `sealed.pairs` and never runs as `poppy_verdict`. `poppy_verdict` is used only by the verdict
  worker. P9's queries are limited in code to rounds that already have a `verdicts` row, and the
  seed is read only as `verdicts.revealed_seed`.
- The export role reads arms from `ballot_reveals`, not from `sealed.pairs`.
- The database enforces schema-level separation for the public-read, public-state and export roles.
  It does not enforce "only after the verdict" for the `poppy_verdict` and `poppy_round_operation`
  roles. That part is code, covered by Property 2.

### NOT VERIFIED on a real cluster

None of this has run. Each item below needs one check on a real DSQL cluster in the development
account before a migration that depends on it is written (all PLANNED):

| Item | Check to run |
|---|---|
| `CREATE SCHEMA sealed`, `CREATE ROLE`, `GRANT USAGE ON SCHEMA`, per-table `GRANT` all accepted, and each role is mapped to an IAM role | Create the schema and five roles. Connect as `poppy_public_read` through IAM. Run `SELECT 1 FROM sealed.side_seeds`: expect `permission denied for schema sealed`. Run a `SELECT` on `rounds`: expect success. Repeat for `poppy_export`. Confirm `poppy_public_state` can read `seats` and `ballots` but not `sealed.*`. Connect as `poppy_round_operation` and confirm `sealed.side_seeds` is readable but `sealed.verdict_seeds` is not. Connect as `poppy_verdict` and confirm `sealed.verdict_seeds` is readable but `sealed.side_seeds` is not |
| Column-level grants are not needed | The design uses table-level grants only. If a role must see fewer columns of a table, add a view in a later spec. Check that `GRANT SELECT` on a table without `USAGE` on its schema is refused |
| A unique index treats `NULL`s as distinct | Create `CREATE UNIQUE INDEX ASYNC` on `(round_id, participant_id)` of a scratch table. Insert two rows with a null `participant_id`: expect both to succeed. Needed for `seats` and `ballots (seat_id, entry_index)` |
| Cross-schema FK `ballots.pair_id -> sealed.pairs.id` is accepted | Add a FK from `ballots.pair_id` to `sealed.pairs.id` using NOT VALID, then validate it. Confirm the migration runner can wait on the job_id from `ALTER TABLE ASYNC VALIDATE CONSTRAINT` via `sys.wait_for_job` |
| `SECURITY DEFINER` plain SQL function accepted and EXECUTE grant works | Create `get_retired_task_body` as a plain SQL function with `SECURITY DEFINER`. Grant EXECUTE to `poppy_round_operation`. Connect as `poppy_round_operation` and call it. Confirm the function refuses to return a body when `retired_at IS NULL` |
| `SELECT ... FOR UPDATE` makes two concurrent transactions on one row conflict | Open two sessions, lock the same row in both, commit both: expect one `40001` |
| Check constraints in `CREATE TABLE` (the `ballots` evidence check) | Create the table and insert a row that violates the check: expect refusal |
| The index job wait (see Migrations) | See Migrations |

## Migrations

One statement per migration file. The order of groups:

1. `CREATE SCHEMA sealed`, then each `CREATE ROLE`.
2. Each `CREATE TABLE`, parents before children.
3. Each FK that cannot be inline: `ALTER TABLE t ADD CONSTRAINT c FOREIGN KEY (...) REFERENCES ...
   NOT VALID`, then `ALTER TABLE ASYNC t VALIDATE CONSTRAINT c`. The migration runner waits on
   the returned job_id with `sys.wait_for_job(job_id)`. The cross-schema FK
   `ballots.pair_id -> sealed.pairs.id` is included here and is added to the real-cluster spike
   in the NOT VERIFIED table as an item to confirm.
4. Each `CREATE [UNIQUE] INDEX ASYNC`, listed in Index list below.
5. Each `GRANT USAGE ON SCHEMA`, then each table `GRANT`.

**Index jobs.** A `CREATE INDEX ASYNC` statement returns before the index is built. The migration
runner issues the statement, takes the job id it returns, polls DSQL's job status view
(`sys.jobs`) until the job is `completed`, and only then records the migration as done. A job that
ends `failed` fails the migration and the runner stops. Until the index is complete, no later
migration and no application query that relies on its uniqueness runs. **NOT VERIFIED:** that the
statement returns a job id in that form, that `sys.jobs` is the view, its column names, and its
status values. The check on a real cluster: create a table, issue `CREATE INDEX ASYNC`, read the
returned job id, query `sys.jobs` for it, and record the exact columns and status strings. If the
check fails, the fallback is to poll `pg_indexes` for the index name until it appears and
`indisvalid` is true.

## Index list

All indexes are created `ASYNC`, each in its own migration, after the table that carries it.
Unique indexes are marked.

| Index | Table and columns |
|---|---|
| `arenas_kind_uidx` (unique) | `arenas (arena_kind)` |
| `workflows_creator_idx` | `workflows (creator_account_id)` |
| `workflow_versions_workflow_version_uidx` (unique) | `workflow_versions (workflow_id, version_number)` |
| `workflow_versions_workflow_idx` | `workflow_versions (workflow_id)` |
| `arena_envelopes_hash_uidx` (unique) | `arena_envelopes (envelope_hash)` |
| `arena_envelopes_kind_idx` | `arena_envelopes (arena_kind)` |
| `task_sets_arena_class_idx` | `task_sets (arena_kind, class)` |
| `tasks_task_set_idx` | `tasks (task_set_id)` |
| `task_bodies_fold_hash_uidx` (unique) | `sealed.task_bodies (fold_hash)` |
| `task_bodies_task_set_idx` | `sealed.task_bodies (task_set_id)` |
| `rounds_arena_idx` | `rounds (arena_id)` |
| `rounds_task_set_idx` | `rounds (task_set_id)` |
| `round_deadline_extensions_round_uidx` (unique) | `round_deadline_extensions (round_id)` |
| `runs_workflow_version_idx` | `runs (workflow_version_id)` |
| `runs_task_idx` | `runs (task_id)` |
| `pairs_seat_entry_uidx` (unique) | `sealed.pairs (seat_id, entry_index)` |
| `pairs_ballot_token_uidx` (unique) | `sealed.pairs (ballot_token)` |
| `pairs_round_left_uidx` (unique) | `sealed.pairs (round_id, left_output_id)` |
| `pairs_round_right_uidx` (unique) | `sealed.pairs (round_id, right_output_id)` |
| `pairs_round_idx` | `sealed.pairs (round_id)` |
| `invitations_code_hash_uidx` (unique) | `invitations (code_hash)` |
| `invitations_participant_idx` | `invitations (participant_id)` |
| `voter_sessions_token_hash_uidx` (unique) | `voter_sessions (token_hash)` |
| `account_links_sub_uidx` (unique) | `account_links (cognito_sub)` |
| `seats_round_engine_uidx` (unique) | `seats (round_id, engine_seat_id)` |
| `seats_round_seq_uidx` (unique) | `seats (round_id, seq)` |
| `seats_round_participant_uidx` (unique) | `seats (round_id, participant_id)` |
| `seats_round_idx` | `seats (round_id)` |
| `seats_participant_idx` | `seats (participant_id)` |
| `exclusions_seat_uidx` (unique) | `exclusions (seat_id)` |
| `exclusions_round_seq_uidx` (unique) | `exclusions (round_id, seq)` |
| `exclusions_round_idx` | `exclusions (round_id)` |
| `ballots_export_id_uidx` (unique) | `ballots (export_id)` |
| `ballots_round_seq_uidx` (unique) | `ballots (round_id, seq)` |
| `ballots_seat_entry_uidx` (unique) | `ballots (seat_id, entry_index)` |
| `ballots_round_idx` | `ballots (round_id)` |
| `ballots_seat_idx` | `ballots (seat_id)` |
| `ballots_pair_idx` | `ballots (pair_id)` |
| `ballot_reveals_token_uidx` (unique) | `ballot_reveals (ballot_token)` |
| `ballot_reveals_round_idx` | `ballot_reveals (round_id)` |
| `guest_sessions_round_idx` | `guest_sessions (round_id)` |
| `judge_sessions_round_idx` | `judge_sessions (round_id)` |
| `idempotency_keys_scope_uidx` (unique) | `idempotency_keys (actor_id, key)` |
| `model_budget_reservations_state_idx` | `model_budget_reservations (state)` |
| `model_budget_settlements_reservation_uidx` (unique) | `model_budget_settlements (reservation_id)` |
| `model_budget_ledger_run_uidx` (unique) | `model_budget_ledger (run_id)` |
| `model_budget_adjustments_ledger_idx` | `model_budget_adjustments (ledger_id)` |
| `evaluations_round_workflow_uidx` (unique) | `evaluations (round_id, workflow_version_id)` |
| `evaluations_round_idx` | `evaluations (round_id)` |
| `verdicts_round_uidx` (unique) | `verdicts (round_id)` |
| `export_files_release_file_uidx` (unique) | `export_files (release_id, file_name)` |
| `export_files_release_idx` | `export_files (release_id)` |

---

## Components and Interfaces

```pascal
// core/packages/db/src/retry.ts
CONST RETRY_POLICY                       // the numbers in the Retry policy section
FUNCTION withSerializationRetry<T>(db, fn: (tx) -> Promise<T>) -> Promise<T>
  // Retries fn on 40001 per RETRY_POLICY. Throws RetryExhaustedError when exhausted.

// core/packages/db/src/round-state.ts
FUNCTION loadRoundState(db, roundId) -> Promise<Result<RoundState, EngineError | RoundNotReady>>
  // Refuses a round whose ready_at is null. Otherwise rebuilds through restoreRoundState.
FUNCTION nextSeq(tx, table, roundId, receiveMs) -> Promise<bigint>
FUNCTION persistSweep(db, roundId, before, after) -> Promise<void>
  // Writes release/exclusion status changes in batches of at most 3000 rows, each its own transaction.
FUNCTION persistSeatChanges(tx, before, after) -> Promise<void>
  // Diffs two seat arrays by engineSeatId and writes only changed rows. Inserts a new seat row with the next seq.
FUNCTION persistNewBallots(tx, before, after, context) -> Promise<void>
FUNCTION persistNewExclusions(tx, before, after) -> Promise<void>

// core/packages/db/src/verdict-store.ts
FUNCTION storeVerdict(db, roundId, state, verdictBytes, resampleCount, attempts) -> Promise<void>

// core/packages/db/src/client.ts
FUNCTION createDbClient(config) -> DrizzleClient
  // DSQL adapter, IAM token refresh in under one hour.
```

**Responsibilities**
- `schema/*` holds table definitions, one file per table group.
- `round-state.ts` is the only bridge between stored rows and a `RoundState`.
- `retry.ts` is the only place a `40001` is caught.

## Access patterns per contract route

"TX" marks a write transaction, wrapped in `withSerializationRetry` (see Retry policy).

### public.ts

All public routes read as `poppy_public_read`, except P9.

| Route | Tables | Index used | TX? |
|---|---|---|---|
| `GET /v1/health` (P1) | none | none | no |
| `GET /v1/health/db` (P2) | `SELECT 1` | none | no |
| `GET /v1/status` (P3) | `model_budget_ledger` and `model_budget_adjustments` (two `SUM`s added together), `runs` (`COUNT`, `MAX(created_at)`). Both sums are over `amount_micro_usd` | PK scans | one read-only transaction |
| `GET /v1/openapi.json` (P4) | none | none | no |
| `GET /v1/arenas` (P6) | `arenas` (`name`, `summary`, `seeded`), `rounds` where `ready_at IS NOT NULL` for `currentRoundId`: the application picks the latest `created_at` per arena, ties broken by `id` | `rounds_arena_idx` | read-only |
| `GET /v1/rounds/{roundId}` (P7) | `rounds` where `ready_at IS NOT NULL` (runs as `poppy_public_read`); for the state rebuild: `seats`, `ballots` (counted only), `exclusions`, `verdicts` (runs as `poppy_public_state`) | `rounds` PK, `verdicts_round_uidx` | read-only |
| `GET /v1/verdicts` (P8) | `verdicts` joined to `rounds` for `arena_id`, cursor-paginated | `verdicts_round_uidx`, `rounds` PK | read-only |
| `GET /v1/rounds/{roundId}/verdict` (P9) | **runs as `poppy_public_state`.** `verdicts` first; if no row, `not-found`. Then `rounds` (`plan`, `workflow_version_ids`, `task_ids`, `seed_commitment`), `verdicts` (`verdict_bytes`, `resample_count`, `revealed_seed`), `evaluations`, and `ballot_reveals` joined to `ballots` for records (filtered to counted ballots of filled seats via `selectVerdictBallots` logic), translated with `translateRecordedBallot`, in `seq` order | `verdicts_round_uidx`, `evaluations_round_idx`, `ballot_reveals_round_idx`, `ballots_round_idx` | one read-only transaction |
| `GET /v1/exports/{releaseId}` (P10) | `export_releases`, `export_files` | PK, `export_files_release_idx` | read-only |
| `GET /v1/exports/{releaseId}/{fileName}` (P11) | `export_files` by `(release_id, file_name)`, bytes from S3 | `export_files_release_file_uidx` | read-only |

**P7 `state`.** The `state` field (`'open'`, `'complete'` or `'closed'`) comes from the engine's
`roundStatus`, not from a stored value. Short cuts, in order: a `verdicts` row means `complete`;
`rounds.closed = true` means `closed`; otherwise the handler calls `loadRoundState` (so the state
is built from `seats`, `ballots` and `exclusions`) and `roundStatus(state, now)`. The call is
read-only. It runs `advance` in memory and persists nothing, so a read never writes. Rebuilding up to
100,000 seats per public read is costly, so a response cache in the API layer is PLANNED and is not
a database concern. **P7 `seeded`** is `rounds.seeded`. **P6 `seeded`** is `arenas.seeded`.

### voter.ts

V2 to V5 authenticate first: hash the bearer token with SHA-256, read `voter_sessions` by
`token_hash`, refuse a missing or expired row (`unauthorized`), and take `participant_id` as the
principal. All V-routes run as `poppy_round_operation`.

| Route | Tables read or written | TX? |
|---|---|---|
| `POST /v1/invitations/redeem` (V1) | read `invitations` by `code_hash`; insert `voter_sessions` | **TX**, see V1 |
| `POST /v1/rounds/{roundId}/seat` (V2) | `idempotency_keys`, `rounds`, `seats`, `ballots`, `exclusions`; writes `seats` (and `idempotency_keys`) | **TX**, see V2 |
| `GET /v1/rounds/{roundId}/seat/next-pair` (V3) | `seats`, `ballots`, `sealed.pairs`, `sealed.side_seeds`, `runs`, `tasks`; may insert `sealed.pairs` | **TX** only when a pair is created |
| `POST /v1/rounds/{roundId}/ballots` (V4) | `seats` (locked), `sealed.pairs`, `ballots`, `exclusions`; writes `ballots`, `seats`, `exclusions` | **TX**, see V4 |
| `GET /v1/rounds/{roundId}/seat/progress` (V5) | the caller's `seats` row; `COUNT` of its counted `ballots` | read-only |

**V1: redeem.** One transaction: `SELECT ... FOR UPDATE` the invitation by `code_hash`. If there
is no row, or `redeemed_at` is set, return `not-found` (the code is never echoed). Otherwise set
`redeemed_at`, generate a random 256-bit token, insert `voter_sessions (token_hash,
participant_id = invitation.participant_id, expires_at)`, commit, and return the token once. V1
reads the participant and never creates one, because `invitations.participant_id` is not null: the
participant exists when the invitation is issued.

**V2: claim seat.**

```pascal
PROCEDURE claimSeat(roundId, participant, idempotencyKey, body, now)
  canonical ← canonicalBody(body)                         // absent body = {}
  bodyHash  ← sha256(canonical + roundId)                 // path param appended after body
  existing  ← SELECT ... FROM idempotency_keys WHERE actor_id = participant AND key = idempotencyKey
  IF existing IS NOT NULL THEN
    IF existing.request_hash <> bodyHash THEN RETURN problem('idempotency-key-reused', 'different-body') END IF
    IF existing.state = 'done' THEN RETURN existing.response END IF
    RETURN problem('idempotency-key-in-flight')
  END IF

  result ← runRoundOperation(roundId, now, (state) →
      seat ← requestSeat(state, participant, now, seatDeadlineFor(now))
      IF seat is SeatError('no-seat-available') THEN
        released ← lowest-seq seat of state with status = 'released' and no seat that replaces it
        IF released IS NOT NULL THEN
          RETURN createReplacementSeat(state, released.seatId, participant, seatDeadlineFor(now), now)
        END IF
      END IF
      RETURN seat)
  // within the same transaction: INSERT idempotency_keys (principal, key, route, round_id, bodyHash, status, body)
END PROCEDURE
```

This is the answer to "which route calls `createReplacementSeat`": **V2**, when `requestSeat`
finds no open seat and a released seat still has no replacement. No other route calls it, and no
new route is added. A scheduled job that proactively fills replacements is PLANNED and not part of
this spec. A replacement seat is inserted as a new `seats` row with a fresh uuid, `engine_seat_id`
`<released>-r`, `replaces_seat_id` set to the released row's uuid, and `seq = MAX(seq) + 1`.

**V3: next pair.** Find the caller's seat. The next entry is the lowest `entry_index` in the seat's
`schedule` that has no counted `ballots` row. If none, return `seat-done`. If `sealed.pairs` already
has a row for `(seat_id, entry_index)`, serve that pair and its stored `ballot_token`, read-only.
Otherwise build one with `buildPairView` (the seed from `sealed.side_seeds` feeds the
side-assignment generator, whose construction the API spec owns) and insert it with `seat_id`,
`entry_index` and the issued `ballot_token`. Two racing V3 calls for one entry conflict on the
unique `(seat_id, entry_index)` index and the loser retries and re-serves the winner's pair.

**V4: record ballot.**

```pascal
PROCEDURE submitBallot(roundId, participant, submission, now)       // submission = pairId, ballotToken, choice
  runRoundOperation(roundId, now, (state, tx) →
    seatRow ← SELECT * FROM seats WHERE round_id = roundId AND participant_id = participant FOR UPDATE
    // FOR UPDATE: a plain SELECT never conflicts in DSQL, so two ballots for one seat would both commit.
    pair ← SELECT * FROM sealed.pairs WHERE id = submission.pairId
    IF pair IS NULL OR pair.seat_id <> seatRow.id OR pair.ballot_token <> submission.ballotToken THEN
      RETURN problem('not-found')              // never says which part failed
    END IF
    ballot ← { ballotToken, pairId, choice, seatId = seatRow.engine_seat_id,
               evidenceClass = 'counted', taskId = pair.task_id, workflowId = pair.workflow_id }
    after ← recordSeatBallot(state, ballot, now)
    IF after is error THEN RETURN error END IF
    persistNewBallots(tx, ...)                 // entry_index = pair.entry_index, seq = nextSeq(...)
    // Seat close: the caller's last scheduled ballot closes the seat in the same transaction.
    counted ← number of counted ballots of this seat in after
    IF counted = seatRow.schedule.length THEN
      closed ← closeSeat(after, seatRow.engine_seat_id, now)
      IF closed is error THEN RETURN closed.error END IF
      persistSeatChanges(tx, after.seats, closed.state.seats)       // 'filled', 'excluded', 'released' or no change
      persistNewExclusions(tx, after.exclusions, closed.state.exclusions)
    END IF)
END PROCEDURE
```

The ballot token submitted must equal the one V3 issued for that pair and seat. Because the
issued token is the only accepted token and `(seat_id, entry_index)` is unique, a second ballot
for one entry with a different token is refused at commit, and the round can always be restored.
Resubmitting the same token with the same fields returns the stored result with no new row.

**Closing seats and exclusions: the write path.** `closeSeat` is called by V4 only, after the
seat's last scheduled ballot. `closeSeat` itself runs `decideSeatExclusion` and `excludeSeat`, so
no route calls `excludeSeat` directly. Its outcomes map to rows:

| `closeSeat` outcome | Rows written |
|---|---|
| `filled` | `seats.status = 'filled'` |
| `excluded` | `seats.status = 'excluded'`, plus one `exclusions` row for the new `state.exclusions` entry (`seat_id`, `rule_id`, `seq`) |
| `not-filled` | nothing |
| `released` | `seats.status = 'released'` |
| `already-closed` | nothing |

The next sweep turns an `excluded` seat into `released` and keeps its `exclusions` row, as the
engine does. A seat whose voter never finishes is released by the sweep when its deadline passes.
Without this write path no seat would ever be `filled` and no round could complete.

---

## Round-state rebuild and `advance` persistence

```pascal
FUNCTION loadRoundState(db, roundId) -> Result<RoundState, EngineError>
  round     <- SELECT plan, round_deadline, exclusion_rules, closed, ready_at FROM rounds WHERE id = roundId
  extension <- SELECT new_deadline, decided_at FROM round_deadline_extensions WHERE round_id = roundId
  IF round.ready_at IS NULL THEN RETURN RoundNotReady END IF      // a half-created round is never loaded

  effectiveDeadline <- round.round_deadline
  IF extension IS NOT NULL AND extension.decided_at < round.round_deadline THEN
    effectiveDeadline <- extension.new_deadline
  END IF

  seatRows      ← SELECT * FROM seats      WHERE round_id = roundId
  ballotRows    ← SELECT * FROM ballots    WHERE round_id = roundId AND evidence_class = 'counted'
  exclusionRows ← SELECT * FROM exclusions WHERE round_id = roundId

  // Sort in application code. The database result order is not used.
  seatRows      ← sortBy(seatRows,      row → row.seq)
  ballotRows    ← sortBy(ballotRows,    row → row.seq)
  exclusionRows ← sortBy(exclusionRows, row → row.seq)

  engineIdOf ← map seatRows: seats.id (uuid) → seats.engine_seat_id

  plain ← {
    ballots: ballotRows.map(r → { ballot: { ballotToken, pairId, choice, seatId: engineIdOf[r.seat_id],
                                            evidenceClass, taskId, workflowId },
                                  recordedAt: epochMs(r.recorded_at) }),
    seats:   seatRows.map(toSeatPlain),          // see below
    plan:    round.plan,
    roundDeadline: epochMs(effectiveDeadline),
    exclusions: exclusionRows.map(r → { seatId: engineIdOf[r.seat_id], ruleId: r.rule_id })
  }
  IF round.exclusion_rules IS NOT NULL THEN plain.exclusionRules ← round.exclusion_rules END IF
  IF round.closed THEN plain.closed ← true END IF
  RETURN restoreRoundState(plain)
END FUNCTION

FUNCTION toSeatPlain(row)
  seat ← { seatId: row.engine_seat_id, studyIdentity: row.participant_id,   // null is allowed here
           ballots: row.schedule, status: row.status, assignedAt: epochMsOrNull(row.assigned_at) }
  IF row.seat_deadline IS NOT NULL THEN seat.seatDeadline ← epochMs(row.seat_deadline) END IF
  IF row.replaces_seat_id IS NOT NULL THEN seat.replacesSeatId ← engineIdOf[row.replaces_seat_id] END IF
  RETURN seat
END FUNCTION
```

**Null columns.** `restoreRoundState` accepts `null` only for `studyIdentity` and `assignedAt`. It
refuses a `null` `seatDeadline` (`not-a-finite-number`), a `null` `replacesSeatId`
(`not-a-non-empty-string`) and a `null` `exclusionRules` (`not-an-array`). So the rebuild leaves
those keys out when the column is null, as above. `exclusions` is always an array, empty when none.

`restoreRoundState` is the only path from rows to a `RoundState`. The state it returns is the only
one the engine's transitions accept (`state-not-frozen` otherwise).

### Persisting `advance`

`advance` can release up to every open seat in one call, and a round can have up to 100,000 seats,
so one transaction may need to change more than 3,000 rows. The sweep is therefore written
separately, in batches, before the operation transaction.

```pascal
FUNCTION runRoundOperation(db, roundId, now, operation)
  restarts ← 0
  LOOP
    loaded ← loadRoundState(db, roundId)                    // read-only
    IF NOT loaded.ok THEN RETURN loaded.error END IF
    advanced ← advance(loaded.value, now)
    IF NOT advanced.ok THEN RETURN advanced.error END IF

    // Step 1: persist the sweep in batches. Idempotent. Committed even if the operation then fails.
    changed ← seats whose status differs between loaded and advanced      // open→released, excluded→released
    FOR EACH batch OF changed (at most 3000 rows per batch, in seq order) DO
      BEGIN TRANSACTION                                                    // retried per Retry policy
        UPDATE seats SET status = 'released'
        WHERE id IN (batch) AND status IN ('open', 'excluded')           // a later run changes nothing already released
      COMMIT
    END FOR
    IF advanced.value.closed AND NOT loaded.value.closed THEN
      BEGIN TRANSACTION
        UPDATE rounds SET closed = true WHERE id = roundId AND closed = false
      COMMIT
    END IF

    // Step 2: the operation, in one transaction that reloads the state.
    BEGIN TRANSACTION                                                      // retried per Retry policy
      reloaded ← loadRoundState(tx, roundId)
      again    ← advance(reloaded.value, now)                              // same now
      IF again changed any row THEN ROLLBACK; restarts ← restarts + 1; CONTINUE LOOP END IF
      result ← operation(again.value, tx)
      IF result is error THEN COMMIT; RETURN result.error END IF           // the sweep is already committed
      persist the operation's changes (seats, ballots, exclusions, idempotency row)
    COMMIT
    RETURN result
  END LOOP                                  // restarts above 3 end as exhausted (Retry policy)
END FUNCTION
```

Why this keeps `api-contract.md`'s rule: the sweep and the `closed` flag are committed in step 1,
before the operation can refuse, so no release or close is ever lost. Step 2's rows stay bounded
(one ballot, a few seat rows, an exclusion, an idempotency row), far under 3,000. A re-run of step 1
with the same `now` changes nothing, because its `UPDATE`s are guarded by the expected old status.
A round that crashes between batches is valid for `restoreRoundState` (a released seat with no
replacement and an exclusion record on a released seat are both allowed), and the next call
finishes the sweep.

### Verdict write path

Run by the verdict job (a `services/worker` job, PLANNED) as `poppy_verdict`, for a round with no
`verdicts` row.

```pascal
PROCEDURE storeVerdictForRound(roundId, now)
  loaded ← loadRoundState(roundId)                         // read-only
  status ← roundStatus(loaded.value, now)
  IF status <> 'complete' THEN RETURN NotComplete END IF   // a complete round releases no seat, so nothing to persist
  gate   ← requestVerdictInput(loaded.value, now)          // the engine's Verdict gate
  chosen ← selectVerdictBallots(loaded.value)              // counted ballots of filled seats only

  seed <- SELECT seed FROM sealed.verdict_seeds WHERE round_id = roundId
  verify hash(seed) = rounds.seed_commitment               // else SeedCommitmentError, nothing is written
  records ← translate each ballot of chosen.ballots through sealed.pairs with translateRecordedBallot
  attempts ← one AttemptEntry per workflow (attempt number 1 unless a retry rule applies, owned by the rating spec)
  verdict ← computeRatingVerdict({ plan, workflowIds, taskIds, records, attempts, seed, resampleCount, ... })
  bytes ← serializeRatingVerdict(verdict)

  // 1. reveals, in batches of at most 3000 rows, each its own transaction, idempotent on ballot_token
  FOR EACH batch OF chosen.ballots DO
    INSERT INTO ballot_reveals (ballot_token, round_id, left_arm, right_arm) ... ON CONFLICT (ballot_token) DO NOTHING
  END FOR
  // 2. evaluations, batches of at most 3000, idempotent on (round_id, workflow_version_id)
  // 3. the verdict row, written LAST, in its own transaction
  INSERT INTO verdicts (round_id, verdict_bytes, verdict_hash, resample_count, revealed_seed, computed_at)
END PROCEDURE
```

The verdict records come from `selectVerdictBallots` (counted ballots of seats with status
`filled`), not from all ballots joined to pairs. A ballot of an open, released or excluded seat, or
a practice ballot, is never read as a record. The `verdicts` row is written last, so "a verdict
exists" means the reveals and evaluations are complete. A crash before step 3 is repaired by running
the procedure again: the result is the same bytes and the earlier batches are no-ops. The
public-read role cannot read `ballot_reveals`, so a partial reveal is invisible until the verdict
row exists.

## Append-only tables and corrections

| Table | Append-only | How a correction is recorded |
|---|---|---|
| `ballots` | yes | never corrected. The engine has no undo for a ballot |
| `exclusions` | yes | a mistaken exclusion is not reversible at the row level. A new round or a documented manual process is needed, PLANNED and outside this spec |
| `model_budget_ledger` | yes | a correction is a new row in `model_budget_adjustments` that names the ledger row |
| `model_budget_reservations` | yes | no column changes after insert |
| `model_budget_settlements` | yes | no column changes after insert |
| `model_budget_adjustments` | yes | a correction of an adjustment is another adjustment |
| `runs` | yes | a bad run is never edited. A new run is attempted |
| `workflow_versions` | yes | a new version is a new row |
| `voter_sessions` | yes | a session ends by expiring. No column changes |
| `ballot_reveals` | yes | rewritten only by running the verdict write path again, which inserts nothing new |
| `evaluations` | yes | |
| `verdicts` | yes | one row per round, never updated. A computation bug is fixed by a new round |
| `export_releases`, `export_files` | yes | a new release id for a corrected export |
| `invitations` | `redeemed_at` is set exactly once | write-once-then-one-mutation |
| `task_sets` | `retired_at` is set exactly once | a typo found before retirement is fixed by registering a new task. After retirement, bodies are immutable (`evidence.md`) |
| `rounds` | `closed` (false to true), `ready_at` (null to a time) | the engine's own close, and the creation step |
| `seats` | `status`, `participant_id`, `assigned_at`, `seat_deadline` | exactly the fields the engine's transitions change. A new seat is an insert |
| `tasks`, `sealed.task_bodies`, `sealed.pairs`, `sealed.side_seeds`, `sealed.verdict_seeds` | insert only | no column changes after insert |

---

## Public export

Built from named, allowlisted columns only. Never `SELECT *`, per `database.md`. The export job
runs as `poppy_export`. It exports only rounds that have a `verdicts` row.

**Never exported, in any file:** names, emails, `participants.id`, invitation codes or hashes,
account ids, session ids, IP addresses, user agents, free task or output text, sealed task bodies,
the ballot token, `ballots.seat_id` as a join key to a person, the engine seat id, `pair_id`, and
exact timestamps (time is a coarse bucket, width set by the export spec, PLANNED).

| File | Columns (source → export column) |
|---|---|
| `manifest.json` | `export_releases.manifest` served verbatim, plus `export_files.file_name` and `content_type`, exactly `ExportManifestResponse` |
| `rounds.csv` | `rounds.id → round_id`, `rounds.arena_id → arena_id`, `rounds.task_set_hash`, `rounds.envelope_hash`, `rounds.seed_commitment`, `rounds.plan` flattened to its six named fields, bucketed `rounds.round_deadline → round_deadline_bucket`, `rounds.closed`, `verdicts.verdict_hash`, `verdicts.resample_count`, **`verdicts.revealed_seed → verdict_seed`** (present because the row exists only after the verdict) |
| `evaluations.csv` | `evaluations.round_id`, `evaluations.workflow_version_id → workflow_id`, `evaluations.attempt_number`, and `workflow_index` (the position in `rounds.workflow_version_ids`). No creator and no model name |
| `tasks.csv` | one row per task of each exported round: `tasks.id → task_id`, `tasks.task_set_id`, `task_sets.class` (join), `tasks.commitment`, `task_sets.retired_at IS NOT NULL → retired` (join, boolean), `round_id`, `task_index` (the position in `rounds.task_ids`). Never a body |
| `seats.csv` | `seats.id → seat_id` (the random uuid), `seats.round_id`, `seats.status`, bucketed `seats.assigned_at`. Never `engine_seat_id`, never `participant_id` |
| `ballots.csv` | one row per verdict ballot (counted, filled seat): `ballots.export_id → ballot_id`, `ballots.round_id`, `voter_pid` (below), `ballots.choice`, **`ballot_reveals.left_arm`, `ballot_reveals.right_arm`** (the arms and the side shown), `ballots.evidence_class`, `ballots.task_id`, `ballots.workflow_id`, bucketed `ballots.recorded_at`. Never `ballot_token`, `seat_id` or `pair_id` |
| `voters.csv` | one row per distinct participant with at least one verdict ballot in the release: `voter_pid`, and a bucketed participation count and date. Never `participants.id` |

**Recount from the files alone.** `ballots.csv` holds the choice, both arms and the task and
workflow, so `translateRecordedBallot`'s rule (choice and arms to workflow, baseline or tie) can be
applied row by row. `rounds.csv` holds the plan fields, the seed, the commitment and the resample
count. `evaluations.csv` holds the workflow order and the attempt numbers, and `tasks.csv` holds the
task order. With these, `recomputeRatingVerdict` can be run on the export (Property 4). The
`ballot_id` is a random uuid unrelated to the token, so no voter can use the file as a receipt.

**`voter_pid`.** `voter_pid` is the first 16 hex characters of `HMAC-SHA256(study_salt, study_id)`,
where `study_id` is the participant uuid as text and `study_salt` is the 256-bit secret whose
commitment is `export_releases.study_salt_commitment`. It is computed only inside the export job,
with the salt read from SSM Parameter Store. The job joins `ballots.seat_id → seats.participant_id`
in memory and never stores the pair. It computes the full HMAC for every participant, checks that
the 16-character prefixes are pairwise distinct, and **refuses to publish** the release when two
collide: no `export_releases` row and no `export_files` row are written, and the job fails with an
operational error. A re-run with a new per-release salt is the fallback.

---

## Error Handling

Every error this package returns or throws is one of:

- **The engine's `EngineError`**, returned unchanged by `loadRoundState` and by any transition. The
  db package never turns it into an HTTP problem. `core/services/api` does that through
  `conflict-round-state` (`engineCode`, `reason`).
- **`RoundNotReady`**, from `loadRoundState` when `ready_at` is null. The service layer returns
  `not-found` on public and voter routes. Round creation retries are internal.
- **`RetryExhaustedError`**, thrown when the Retry policy is exhausted. The service layer maps it
  to `dependency-unavailable` (503).
- **A unique-constraint violation on a natural idempotency key** (`ballots` PK, `idempotency_keys`
  scope index, `invitations (code_hash)`, `sealed.pairs` unique indexes, `ballots (seat_id,
  entry_index)`): handled by a read-after-conflict in the same transaction. The retry reads the
  winner's row and returns it or a conflict.
- **A cross-set body collision** from `registerTask` or `retireTaskSet`: the explicit
  `ConflictError`-shaped results above, not a raw constraint error.
- **A seed commitment mismatch** in the verdict write path: the engine's `SeedCommitmentError`, with
  nothing written.
- **A sealed value in scope of a public query**: not a runtime error. The public-read role cannot
  read `sealed`, and Property 2 and Property 12 are the tests.

## Testing Strategy

### Unit and integration testing approach

Each table module has a round-trip insert and read test on plain PostgreSQL in Docker.
`loadRoundState` is tested by building a `RoundState` through the engine's exported functions,
persisting it, reloading it and comparing (Property 1). Every access-pattern query has at least one
integration test. Index use is checked with `EXPLAIN` in the real-cluster suite only.

### Property-based testing approach

fast-check, `numRuns` at least 100, each test tagged `"Feature: data-model, Property N"`. Suite
placement is fixed in Test placement below.

### Integration testing approach

Route-level behavior is tested end to end only after `core/services/api` exists. This spec's tests
stop at the `core/packages/db` boundary.

## Correctness Properties

PLANNED. fast-check, `numRuns` at least 100, tagged `"Feature: data-model, Property N"`.

### Property 1: Round-state round-trip

For any sequence of valid engine operations (`createRoundState`, `requestSeat`, `recordSeatBallot`,
`closeSeat`, `excludeSeat`, `createReplacementSeat`, `advance`) applied in memory, persisting the
rows (seat uuids random, engine ids and `seq` assigned as the write path assigns them) and calling
`loadRoundState` yields a `RoundState` equal to the in-memory one, compared on counted ballots
only. Two extensions are tested in the same property: (a) shuffling the order in which the stored
rows are returned does not change the result, because the rebuild sorts on `seq`; (b) rows whose
`seat_deadline`, `replaces_seat_id` or `exclusion_rules` is null restore without error, because
the keys are left out. Two rounds created from the same plan, each holding a `seat-0`, both persist
without a key collision.

### Property 2: No sealed value leaks

Fixtures hold sentinel strings in `sealed.task_bodies.body`, `commitment_salt`,
`sealed.side_seeds.seed`, `sealed.verdict_seeds.seed`,
and in the arms of `sealed.pairs`, with `task_sets.retired_at` null and no `verdicts` row. The
real query functions behind every public and voter route are run against the fixture, and the full
serialized output of each is searched for each sentinel. None may appear. The same test then adds a
`verdicts` row and asserts the seed appears only as `verdicts.revealed_seed` and only in the P9 and
export functions, and that a retired set's body is returned only through the retired-gated reader.
The test does not compare a column list with itself.

### Property 3: Write transactions stay under the row cap

For any round plan within `PLAN_SIZE_LIMITS` (`core/packages/engine/src/plan.ts`), every write
transaction this design defines changes at most 3,000 rows: seat insertion at round creation, one
release-sweep batch, one reveal batch, one evaluation batch, a ballot write, a seat close, and a
retirement. The sweep case: for any state in which `advance` releases N seats (N up to 100,000),
`persistSweep` writes ⌈N/3000⌉ transactions of at most 3,000 rows. Running the sweep a second time
with the same `now` changes zero rows, and a later `advance` changes nothing that is already
released. A refused operation after the sweep leaves the sweep committed.

### Property 4: Export recount equals the verdict's own numbers

For any complete round fixture: run the verdict write path, run the export job, then rebuild
`RatingInput` from the exported files alone (`ballots.csv` arms and choices, `rounds.csv` plan,
seed and resample count, `evaluations.csv` workflow order and attempts, `tasks.csv` task order) and
call `recomputeRatingVerdict`. The bytes equal `verdicts.verdict_bytes`. The files contain no
`ballot_token`, no `engine_seat_id`, no `pair_id` and no participant uuid. **Suite: plain
PostgreSQL.**

### Property 5: Fold-hash is a faithful image of the engine's fold

For any task body, and for generated case and whitespace variants of one body (random case changes,
runs of spaces, tabs and newlines, and the sharp-s and sigma forms `heldout.ts` documents), every
variant yields the same `sealed.task_bodies.fold_hash`, equal to `sha256(normalizeTaskBody(body))`.
A variant of a body already in another set is refused by `registerTask`, and a body that
`normalizeTaskBody` treats as different is accepted.

### Property 6: Cross-set duplicate guard

Fixture rows are inserted directly into `task_sets`, `tasks` and `sealed.task_bodies`, bypassing
`registerTask`, so the precondition is not blocked by the guard under test. Both outcomes are
tested. (a) Refusal: a body already exists in `sealed.task_bodies`; a second insert of a body
with the same `fold_hash` (into any task set) is refused by the unique index on `fold_hash`,
leaving the table at exactly one row for that hash. (b) Success: no row with a colliding hash
exists; `retireTaskSet(B)` succeeds and writes exactly one row. A set whose bodies do not match
its commitments is refused even with no collision. **Suite: plain PostgreSQL** for the outcomes.
The locking behavior is tested by the race test (number 11 below).

### Property 7: advance effects are never lost

For any operation preceded by an `advance` that releases seats or closes the round, followed by an
operation that fails (for example `requestSeat` finding no open seat), the rows after the call
still hold the released seats and the `closed` flag. **Suite: plain PostgreSQL.** This is the
`advance` persistence property. It is not the `40001` test.

### Property 8: Idempotency-key replay is scoped to the caller

For any `(principal, key, route, roundId, body)`, a second call by the same principal with a
byte-equal body, or with an absent body versus `{}`, or with the same keys in another order,
returns the stored response and runs no side effect. A different body is refused as
`idempotency-key-reused` (`different-body`). A different principal sending the same key, route and
round gets its own result and never the first principal's response.

### Property 9: Ballot token and entry idempotency

A token submitted twice with identical fields leaves one row and returns success. The same token
with a different `choice` is refused and the first row is unchanged, mirroring `recordBallot`'s
`token-recorded-with-different-choice` and `token-recorded-with-different-record`. A second counted
ballot for the same `(seat_id, entry_index)` with a different token is refused, and
`loadRoundState` still succeeds afterward.

### Property 10: voter_pid collisions refuse the release

For any set of participants, the computed 16-hex-character prefixes are pairwise distinct when the
real HMAC is used. With the HMAC stubbed to return the same prefix for two different `study_id`
values, the export job refuses to publish: no `export_releases` row and no `export_files` row exist
afterward. **Suite: plain PostgreSQL** (the stub makes the collision certain).

### Property 11: Write races resolve to one winner

Run concurrently on a real cluster: (a) two ballots for one seat and entry with different tokens,
exactly one commits; (b) two `seats` appends with the same `seq`, exactly one commits and the
other retries with a new `seq`; (c) a `registerTask` into set X racing a `retireTaskSet` of set R,
where X's task collides with R's body: either the registration commits first and the retirement is
refused, or the retirement commits first and the registration is refused, never both; (d) two V3
calls for one entry produce one `sealed.pairs` row. Every loser retries per the Retry policy, and a
round with any outcome restores. **Suite: real cluster.** This is the `40001` test.

### Property 12: The public roles cannot read the `sealed` schema

Connected as `poppy_public_read` and as `poppy_export`, any `SELECT` from a `sealed` table is
refused, while `SELECT` from each granted `public` table succeeds. Connected as
`poppy_public_state`, `seats`, `ballots`, `exclusions`, `verdicts`, `evaluations`, and
`ballot_reveals` are readable but `sealed.*` is refused. Connected as
`poppy_round_operation`, `sealed.side_seeds` and `sealed.pairs` are readable but
`sealed.verdict_seeds` is not. Connected as `poppy_verdict`, `sealed.verdict_seeds` and
`sealed.pairs` are readable but `sealed.side_seeds` is not. **Suite: real cluster.**

## Test placement

| Suite | Runs against |
|---|---|
| Schema shape, Drizzle query builders, all access-pattern queries, rebuild and `advance` persistence, verdict write path, export projections | plain PostgreSQL in Docker (Properties 1, 2, 3, 4, 5, 6, 7, 8, 9, 10) |
| The `40001` retry path and every race, the one-DDL-per-transaction runner and the index-job wait, the 3,000-row cap, role and grant behavior | the small real-cluster DSQL suite (Properties 11 and 12, and the sweep and creation batches of Property 3) |

Plain PostgreSQL runs without the `sealed` role split unless the test creates the same roles, so
Property 2 asserts query output rather than grants, and Property 12 asserts grants.

All of the above is **PLANNED**. No migration has been written or applied, no query has run, and no
property test in this list has executed.

## Open questions / follow-ups for the requirements phase

- The export manifest's exact member shape is owned by an export spec. This design stores it as
  `jsonb` so the schema does not block.
- The coarse bucket width for exported timestamps is a product decision. The columns exist. The
  bucketing function is PLANNED.
- The `attempts` rule for the verdict (when attempt 2 applies) belongs to the rating spec. This
  design only stores `evaluations.attempt_number`.
- The side-assignment generator that V3 builds from the round seed is owned by the API spec.
- A job that fills replacement seats ahead of a voter's V2 call is PLANNED, not required here.

---

## Open review items

These items were raised in the spec review and are deferred pending decisions or input from
other spec owners. No migration or code should be written for these until each item is resolved.

**Item 12: Invitation expiry and judge role**

`invitations` has no `expires_at` column and no `role` column. The contract needs an `expired`
state to give a not-found response on a stale code, and judge invitations require a distinct
role. Needed before V1 is implemented:

- Add `invitations.expires_at timestamptz not null` and `invitations.role text not null` with a
  check constraint limiting values to `'voter'` and `'judge'`.
- Document which path creates a judge session on redemption: a redeemed judge invitation inserts
  a `judge_sessions` row (referencing `account_links.id`) instead of a `voter_sessions` row,
  and V1 returns a judge token rather than a voter token.
- V1 must check `expires_at` before setting `redeemed_at`; an expired code returns `not-found`.

Decision needed from: api-contract owner (whether `expired` is a distinct response code or
mapped to `not-found`).

**Item 14: Commitment salts and offline body guessing**

`task_sets.retirement_salt` and `sealed.task_bodies.commitment_salt` are stored but never read
by any application path. `tasks.csv` publishes the unsalted SHA-256 of still-sealed bodies
(`tasks.commitment`), so a short body can be guessed offline against the published commitment.

Two options under consideration:

1. Drop both salt columns (they serve no current purpose) and leave commitments as `hash(body)`.
2. Change commitments to `hash(salt + body)`, reveal the salt at retirement, and verify against
   that form. This requires a change to the engine's `HashFn` contract.

Decision needed from: arena-core owner, on whether commitments should become `hash(salt + body)`
with the salt revealed at retirement. Until that decision lands, the columns remain and no task
body is published in any export file.

**Item 15: evaluations naming, lastBatchAt source, and seeding invariant**

Three related issues with no blocking dependency on each other:

1. The `evaluations` table name collides with the contract's creator-evaluation concept. A
   rename to `round_attempts` would avoid the collision but requires updating every reference in
   this spec, the export files, and any downstream code.
2. `StatusResponse.lastBatchAt` has no source table in this design. The field's backing table is
   marked PLANNED; it cannot be served until that table exists.
3. There is no requirement or property test asserting that the seeding path writes zero rows to
   `ballots`, `ballot_reveals`, `evaluations`, and `verdicts`, and reads no task body from a
   sealed repo path. This invariant should be a named property test before seeding code is
   written.

Decision needed from: api-contract owner (rename scope), arena-core owner (batch table design).
