# Back end: run it locally

What is here and what ran. Everything below was run on a laptop against plain PostgreSQL
(Neon) and in CI against a Postgres service container. Nothing here has run on Aurora DSQL or
AWS yet (PLANNED: infra spec).

## Packages
- `core/packages/db`: Drizzle schema, 155 one-statement migrations in DSQL syntax, the migration
  runner, the 40001 retry helper.
- `core/services/api`: the HTTP API. Every route comes from `core/packages/contract`. Every vote,
  seat, blinding and verdict rule comes from `core/packages/engine`.

## Commands
Run from the repo root. Database URLs come from the environment only and are never written to a file.

| Step | Command |
|---|---|
| Apply migrations | `DATABASE_URL=... pnpm --filter @poppy/db migrate` |
| Start the API on PORT (default 8787) | `DATABASE_URL=... pnpm --filter @poppy/api dev` |
| Seed one round | `DATABASE_URL=... pnpm --filter @poppy/api seed /absolute/path/outside/the/repo/round.json` |
| Store a complete round's verdict | `DATABASE_URL=... pnpm --filter @poppy/api verdict <roundId>` |
| Build the Lambda bundle | `pnpm --filter @poppy/api build` (writes `dist/lambda.mjs`) |
| Tests that write rows | `TEST_DATABASE_URL=... pnpm test` (a database used only for tests) |
| Migration lint | `node scripts/hooks/dsql-lint.mjs` |
| No-dash check | `node scripts/guards/no-dash.mjs` |

`OUTPUT_DIR` (optional) is an absolute directory outside the repo that holds stored run outputs by
their `runs.output_s3_key`. Each read is checked against `runs.output_hash`. Without it the API
shows no pair rather than invent one.

## What the tests prove
- Migrations: every file applies in order; a second run applies none; DSQL-only syntax is
  rewritten only where plain PostgreSQL needs it; every Drizzle column matches the migrated table.
- Voter loop: redeem a single-use invitation, claim a seat (Idempotency-Key replay), get each pair
  and its ballot token, record each ballot (wrong token refused, same token idempotent, changed
  choice a conflict), seat-done, seat finished and stored as filled.
- Seeding writes zero ballots, reveals, evaluations and verdicts.
- Verdict and recount: nothing is stored before the round is complete; then one verdict is stored,
  served by the public routes, and recomputing it from the published recompute data gives the
  same bytes.
- Every 200 body parses with its contract schema; every error is problem+json with its problem
  schema; every response carries a request id.

The loop and verdict tests use test-only fixture runs and outputs so pairs can be built. They
write only to `TEST_DATABASE_URL`.

## Not built yet (PLANNED)
- The model runner and the budget ledger with the $50 preflight (needs a spend decision).
- S3 output storage and export files; the export job.
- Deployment: the CDK app, API Gateway and Lambda (needs AWS access).
- Separate database roles per route group on a real DSQL cluster (the grants exist as migrations).
