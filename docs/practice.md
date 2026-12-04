# Practice arena: what ran and what did not

This page records the state of the practice work (spec task 12.1, requirements 10.7 and 10.8). It states what ran in this session and what has not. Judge and guest votes are practice. They never change a listing.

## IMPLEMENTED (code and tests exist)

- V1 judge branch: a judge caller class is accepted on the voter route and checked by the registry.
- X3, next practice pair: deterministic per-session advance. When a session has seen every pair, the route returns not-found with the text "You have seen every practice pair."
- X4, practice ballot: the response carries `reveal.workflowOutputId` only.
- `GET /v1/rounds/{roundId}/seat/reveal`.
- `arenaKind` on the contract.
- Migrations 0157 to 0161 for the practice tables.
- `openapi.json` regenerated. It includes the three new paths, `judgeBearer` and `arenaKind`.

## Ran in this session, without a database

- Contract package: `pnpm --filter @poppy/contract test`. Last reported result: 29 files, 341 tests passing. It covers the X3, X4 and reveal schemas, the forbidden-key exceptions (Property 8, `test/practice-guard.property.test.ts`), the registry judge caller class, `openapi.json`, and the no-app-names scan.
- Database package: `core/packages/db/src/practice-migrations.test.ts`, 11 tests, for migrations 0157 to 0161.
- API package: `core/services/api/test/practice-coverage.test.ts`, 14 passed and 1 skipped.

## Ran in CI against a database

These files were written without a database in the build session. They then ran in GitHub Actions against a migrated PostgreSQL 17 database on PR 18, and they pass. Before they passed, CI found three problems, each fixed in its own commit: every fixture task body shared one fold_hash (a unique index), the reveal property assumed a seat could outlive the round deadline (the API caps every seat at the round's effective deadline), and two contract tests spelled app names inside core/.

Under `core/services/api/test/`:

- `judge-auth.property.test.ts` (Property 3)
- `judge-redeem-notfound.property.test.ts` (Property 4)
- `judge-redeem.test.ts`
- `practice-next-pair.property.test.ts` (Property 1, repeat and per-session order). The two pure ordering tests in this file do not need a database.
- `practice-provenance.property.test.ts` (Property 2)
- `practice-next-pair.test.ts`
- `practice-ballot.property.test.ts` (Property 5)
- `practice-advance.property.test.ts` (Property 1, advance and exhaustion)
- `practice-ballot.test.ts`
- `reveal.property.test.ts` (Property 6)
- `reveal.test.ts`
- `arena-kind.test.ts`
- `seed-practice.test.ts`
- `practice-isolation.property.test.ts` (Property 7). Its pure `selectVerdictBallots` part does not need a database.

## PLANNED (not built)

- The practice screens.
- The judge door screen.
- The reveal page.
- The guest session route X1.
- The Orval client for the new routes. It is regenerated on the web/foundation branch after merge.
