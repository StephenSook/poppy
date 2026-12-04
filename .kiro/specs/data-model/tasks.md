# Tasks: data-model

## Status legend
- [ ] not started
- [x] done

---

## Task 0: createDbClient

**File:** `core/packages/db/src/client.ts`

The factory function accepts either an `@aws/aurora-dsql-drizzle` DSQL config or a plain
PostgreSQL connection string read from `DATABASE_URL`. It never reads the connection string from
any file; the value comes only from the environment variable. Dev runs on Neon (plain PostgreSQL).
The DSQL path is selected when the environment supplies DSQL-specific config; the Neon/plain-
PostgreSQL path is the named fallback and is selected when only `DATABASE_URL` is set.

---

## Task 1: core/packages/db package scaffold

**Files:** `core/packages/db/package.json`, `core/packages/db/tsconfig.json`,
`core/packages/db/drizzle.config.ts`

The package scaffold must mirror `core/packages/engine` in structure:
- `package.json`: name `@poppy/db`, private, type `module`, Node >= 24,
  `typecheck` / `lint` / `test` scripts wired via turbo.
- Dependencies pinned exactly: `drizzle-orm@0.45.4`, `drizzle-kit@0.31.11`,
  `@aws/aurora-dsql-drizzle@0.2.0`, `pg@8.23.1`.
- `tsconfig.json` matching the engine's compiler options.
- `drizzle.config.ts` pointing at `src/schema/index.ts` and `drizzle/`.

---

## Task 2: Drizzle schema

**Files:** all files under `core/packages/db/src/schema/`

Implement the Drizzle schema for every table in `design.md`:
- `arenas`, `workflows`, `workflow_versions`, `arena_envelopes`
- `task_sets`, `tasks`
- `rounds`, `round_deadline_extensions`
- `runs`
- `participants`, `invitations`, `account_links`, `voter_sessions`
- `seats`, `exclusions`
- `ballots`, `ballot_reveals`
- `guest_sessions`, `judge_sessions`
- `idempotency_keys`
- `model_budget_cap`, `model_budget_reservations`, `model_budget_settlements`,
  `model_budget_ledger`, `model_budget_adjustments`
- `evaluations`, `verdicts`
- `export_releases`, `export_files`
- `sealed.task_bodies`, `sealed.side_seeds`, `sealed.verdict_seeds`, `sealed.pairs`

Each schema file exports its table(s) and their Row/Insert types.
`src/schema/index.ts` re-exports everything.

---

## Task 3: Migrations

**Directory:** `core/packages/db/drizzle/`

One DDL statement per migration file. The order:
1. `CREATE SCHEMA sealed`, then each `CREATE ROLE`
2. Each `CREATE TABLE`, parents before children
3. FKs that cannot be inline: `ALTER TABLE ... ADD CONSTRAINT ... NOT VALID`, then
   `ALTER TABLE ASYNC ... VALIDATE CONSTRAINT` (each its own file)
4. Each `CREATE [UNIQUE] INDEX ASYNC`, each its own file
5. Each `GRANT USAGE ON SCHEMA`, then each table `GRANT`

DSQL rules apply: `CREATE INDEX ASYNC`, `CREATE UNIQUE INDEX ASYNC`, `ALTER TABLE ASYNC`,
no triggers, no ARN strings.

The migration runner (in `core/packages/db/src/migrate.ts`) rewrites DSQL-only syntax for
plain PostgreSQL targets:
- `CREATE INDEX ASYNC` -> `CREATE INDEX`
- `CREATE UNIQUE INDEX ASYNC` -> `CREATE UNIQUE INDEX`
- `ALTER TABLE ASYNC` -> `ALTER TABLE`
- Skips `sys.wait_for_job(...)` calls entirely

A test asserts that every migration file passes the rewrite unchanged otherwise (no other text
is altered).

---

## Task 4: dsql-lint hook

**Files:** `.kiro/hooks` entry, `scripts/hooks/dsql-lint.mjs`, `docs/kiro-hook-log.md`

The hook runs `node scripts/hooks/dsql-lint.mjs` on every migration file save.

`dsql-lint.mjs` fails (exit 1) on any migration file that:
- Contains more than one DDL statement
- Uses `CREATE INDEX` without `ASYNC`
- Contains a trigger
- Contains `arn:aws`

Validation: trip the hook once against a planted bad file in a temp folder (not committed).
Log the run as one line in `docs/kiro-hook-log.md`.

---

## Task 5: Retry helper and property test

**Files:** `core/packages/db/src/retry.ts`,
`core/packages/db/src/retry.property.test.ts`

Implement `withSerializationRetry`, `RETRY_POLICY`, and `RetryExhaustedError` per the retry
policy in `design.md`:
- Trigger: SQLSTATE `40001`
- Max 6 attempts total (1 try + 5 retries)
- Full jitter: `random(0, min(1000ms, 20ms * 2^(retryNumber-1)))`
- 5 second time budget from first attempt (monotonic)
- `RetryExhaustedError { attempts, elapsedMs }` on exhaustion

The property test uses fast-check to verify that the helper never exceeds 6 attempts, never
exceeds the 5 s budget, always retries on 40001, and never retries on any other error code.

---

## Task 6: Apply migrations to dev database

Run the migration runner against the dev database (URL from `DATABASE_URL` env var, never
printed). Print the list of tables created.
