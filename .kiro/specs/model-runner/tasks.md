# Implementation Plan: model-runner

## Overview

This plan builds `core/packages/runner` (`@poppy/runner`) in TypeScript strict, in 12 tasks. It is rewritten from the revised requirements.md and design.md (multi-step workflows, the `ref` command, the State_File and `collect --state`, `countTokens` worst case, and the failed-run rules).

Each top-level task is one commit with one Conventional Commit subject, staged by named paths only. The file lists below are disjoint: no file belongs to two tasks, and a task creates or edits only files it owns. It never edits a file a prior task committed. Shared files are created in the earliest task that needs them: `package.json` (all dependencies, pinned) and `pnpm-lock.yaml` in task 1, and the `src/index.ts` barrel in task 12. Every task leaves typecheck, build, lint and test green. Each task's tests are part of that task's commit, so test sub-tasks are not marked optional, except the one real-Postgres suite in 7.6.

Every test runs against `FakeModelClient`, a local `OUTPUT_DIR` outside the repo, and an in-memory fake of the budget tables. No test calls a live Anthropic endpoint, a production database or a live Stripe key. Property tests use fast-check with `numRuns` of at least 100 and carry the tag `Feature: model-runner, Property N`.

This plan covers only code and tests. It runs no git command. Nothing here has run yet, so all of it is PLANNED.

Prefix `R/` below means `core/packages/runner/`.

## Files per task

| Task | Commit subject | Files owned |
|---|---|---|
| 1 | `feat(runner): scaffold runner package with pinned dependencies` | `R/package.json`, `R/tsconfig.json`, `R/eslint.config.js`, `R/vitest.config.ts`, `pnpm-lock.yaml`, `R/src/errors.ts`, `R/src/logging.ts`, `R/test/pins.test.ts`, `R/test/errors.test.ts`, `R/test/logging.test.ts` |
| 2 | `feat(db): grant update on model budget cap to round operation` | `core/packages/db/drizzle/0156_grant_model_budget_cap_update_round_op.sql`, `core/packages/db/src/model-budget-cap-grant.test.ts` |
| 3 | `feat(runner): add canonical json, sha256 and harness ref helpers` | `R/src/hash.ts`, `R/src/manifest/harness-ref.ts`, `R/test/hash.test.ts`, `R/test/hash.pin.test.ts` |
| 4 | `feat(runner): add rate table, micro-usd cost math and worst case` | `R/src/pricing/rate-table.ts`, `R/src/pricing/cost.ts`, `R/src/pricing/worst-case.ts`, `R/test/pricing/cost.test.ts`, `R/test/pricing/worst-case.test.ts`, `R/test/pricing/cost.property.test.ts` |
| 5 | `feat(runner): add model client interface, fake client and anthropic adapter` | `R/src/model-client/types.ts`, `R/src/model-client/fake-client.ts`, `R/src/model-client/anthropic-client.ts`, `R/src/db/secrets.ts`, `R/test/model-client/fake-client.test.ts`, `R/test/model-client/anthropic-client.test.ts`, `R/test/db/secrets.test.ts` |
| 6 | `feat(runner): add content-addressed output stores and path guard` | `R/src/paths.ts`, `R/src/output-store/types.ts`, `R/src/output-store/key.ts`, `R/src/output-store/dir-store.ts`, `R/src/output-store/s3-store.ts`, `R/src/output-store/select.ts`, `R/test/paths.test.ts`, `R/test/output-store/dir-store.test.ts`, `R/test/output-store/s3-store.test.ts`, `R/test/output-store/output-store.property.test.ts` |
| 7 | `feat(runner): add budget ledger transactions and budget report` | `R/src/budget/ledger.ts`, `R/src/budget/report.ts`, `R/src/db/transactions.ts`, `R/src/commands/budget.ts`, `R/test/helpers/in-memory-budget-db.ts`, `R/test/budget/ledger.test.ts`, `R/test/budget/report.test.ts`, `R/test/budget/ledger.admission.property.test.ts`, `R/test/budget/ledger.settlement.property.test.ts`, `R/test/budget/ledger.pg.test.ts` |
| 8 | `feat(runner): add manifest, envelope, request rendering and ref command` | `R/src/manifest/schema.ts`, `R/src/manifest/load.ts`, `R/src/manifest/validate.ts`, `R/src/manifest/render.ts`, `R/src/envelope/load.ts`, `R/src/commands/ref.ts`, `R/test/fixtures/manifests/valid.json`, `R/test/manifest/load.test.ts`, `R/test/manifest/validate.test.ts`, `R/test/manifest/render.test.ts`, `R/test/envelope/load.test.ts`, `R/test/commands/ref.test.ts` |
| 9 | `feat(runner): add atomic state file and resume point` | `R/src/state/schema.ts`, `R/src/state/store.ts`, `R/src/state/resume.ts`, `R/test/state/store.test.ts`, `R/test/state/resume.test.ts` |
| 10 | `feat(runner): add plan and multi-step run loop with polling` | `R/src/commands/classify.ts`, `R/src/commands/run-loop.ts`, `R/src/commands/plan.ts`, `R/src/commands/run.ts`, `R/test/commands/classify.test.ts`, `R/test/commands/run.test.ts`, `R/test/commands/plan.property.test.ts` |
| 11 | `feat(runner): add collect command that resumes from the state file` | `R/src/commands/collect.ts`, `R/test/commands/collect.test.ts`, `R/test/commands/collect.property.test.ts` |
| 12 | `feat(runner): add poppy-runner cli entry point and package barrel` | `R/src/cli.ts`, `R/src/bin.ts`, `R/src/index.ts`, `R/test/cli.test.ts` |
| 12a | `feat(runner): add database adapters for ledger, plan and envelope` | `R/src/db/adapters.ts`, `R/test/db/adapters.test.ts` |

## Tasks

- [ ] 1. Scaffold the `@poppy/runner` package
  - Commit: `feat(runner): scaffold runner package with pinned dependencies`
  - Stage: the files listed for task 1 in the table above.
  - [x] 1.1 Create the package files
    - `package.json`: name `@poppy/runner`, `private`, `type: module`, `engines.node >=24`, `main`/`types`/`exports` pointing at `./src/index.ts` (the barrel arrives in task 12), `bin` entry `poppy-runner` pointing at `./src/bin.ts` (arrives in task 12).
    - Scripts: `typecheck` (`tsc --noEmit -p tsconfig.json`), `lint` (`eslint src test`), `test` (`vitest run`), and `build`. Read the root `turbo.json` and the sibling packages first, and match their task names. The siblings run TypeScript source directly, so `build` is the same strict `tsc --noEmit` unless the root pipeline needs more. Do not edit `turbo.json`.
    - All dependencies pinned in this one task, no range on a runtime dependency: `@anthropic-ai/sdk` `1.11.0`, `@aws-sdk/client-ssm` `3.1173.0`, `@aws-sdk/client-s3` `3.1173.0` (the version `core/services/api/package.json` uses), `zod` `4.6.7` (the version `@poppy/contract` pins), `@poppy/db` and `@poppy/contract` as `workspace:*`. No other runtime dependency.
    - Dev dependencies match the siblings' ranges: `@types/node`, `@typescript-eslint/parser`, `eslint`, `fast-check`, `typescript`, `vitest`.
    - `tsconfig.json` is strict and includes `src`, `test` and `vitest.config.ts`, following `core/packages/contract/tsconfig.json`.
    - `eslint.config.js` follows the contract package's flat config and adds `no-restricted-imports` rules: `@anthropic-ai/sdk` only in `src/model-client/anthropic-client.ts`; `@aws-sdk/client-s3` only in `src/output-store/s3-store.ts`; `@aws-sdk/client-ssm` only in `src/db/secrets.ts`; no import from `core/services/*` in `src`, with `test/hash.pin.test.ts` as the one exception. It also forbids `process.exit` in `src` (the CLI sets `process.exitCode`).
    - `vitest.config.ts` includes `test/**/*.test.ts`.
    - `src/errors.ts` holds the `RunnerError` base class and one subclass per row of the design's error table, each with a fixed non-zero exit code, including a distinct code for `BatchStillInProgressError`.
    - `src/logging.ts` holds log helpers that refuse prompt, task, key and database-URL shaped strings.
    - Run `pnpm install` so `pnpm-lock.yaml` is updated, and check that the three named pins resolve unchanged.
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 1.5, 15.5, 16.13_
  - [x] 1.2 Write unit tests
    - `test/pins.test.ts` reads `package.json` and asserts the exact `@anthropic-ai/sdk` and `@aws-sdk/client-ssm` pins, that `@aws-sdk/client-s3` equals the version in `core/services/api/package.json`, and that the runtime dependency set equals the allow-list.
    - `test/errors.test.ts` asserts every error class has a distinct, non-zero exit code.
    - `test/logging.test.ts` asserts that the helpers reject a key-shaped string and a database-URL-shaped string.
    - _Requirements: 5.1, 5.2, 5.3, 1.5_

- [ ] 2. Add the grant migration for the budget cap lock
  - Commit: `feat(db): grant update on model budget cap to round operation`
  - Stage: the files listed for task 2 in the table above.
  - [x] 2.1 Write the migration
    - `0156` is the next free number: the highest existing file is `0155_grant_sealed_pairs_verdict.sql`. Re-check the directory before writing.
    - The file holds exactly one statement: `GRANT UPDATE ON model_budget_cap TO poppy_round_operation;`. The `drizzle` directory has no journal; `loadMigrations` reads the `.sql` files sorted by name, so no other file is needed.
    - Do not edit `0118_grant_model_budget_cap.sql`.
    - The file contains no `arn:aws` string.
    - _Requirements: 10.2, 15.7_
  - [x] 2.2 Write the migration test
    - `core/packages/db/src/model-budget-cap-grant.test.ts` loads the migrations with `loadMigrations` and asserts: the number 0156 is used once; the file holds one statement; it grants only `UPDATE` on `model_budget_cap` to `poppy_round_operation`; it has no `arn:aws`; and the `0118` file still grants only `SELECT`.
    - Run the repo's DSQL lint on the new file before the commit, as the database rules require.
    - _Requirements: 10.2, 15.7_

- [ ] 3. Add the hash helpers, the Harness_Ref function and the pin test
  - Commit: `feat(runner): add canonical json, sha256 and harness ref helpers`
  - Stage: the files listed for task 3 in the table above.
  - [x] 3.1 Implement `src/hash.ts` and `src/manifest/harness-ref.ts`
    - `sha256Hex(text)`: SHA-256 over UTF-8, lowercase hex.
    - `canonicalJson(value)`: keys sorted at every depth, no whitespace, `undefined` members left out.
    - `computeHarnessRef(definition)`: `sha256Hex(canonicalJson({ steps }))` over the object as given, with nothing added, removed or reordered.
    - No import from `core/services/api` in `src`.
    - _Requirements: 3.4, 13.2_
  - [x] 3.2 Write unit tests for the helpers
    - `test/hash.test.ts`: key order independence, `undefined` omission, one known SHA-256 vector, and one fixed definition with one fixed expected Harness_Ref.
    - _Requirements: 3.4, 13.2_
  - [x] 3.3 Write the pin test and property test
    - `test/hash.pin.test.ts` imports `canonicalJson` from `core/services/api/src/seed.ts` and `sha256Hex` from `core/services/api/src/deps.ts` by relative path. It is the only runner file that may do so.
    - Fixed examples (nested objects, arrays, `undefined` members, unicode, the empty string) are plain unit tests.
    - **Property 7: Runner hash helpers match the API helpers**
    - For any generated JSON value and any generated Workflow_Definition, the runner's `canonicalJson`, `sha256Hex` and `computeHarnessRef` return what the API copies return. Tag: `Feature: model-runner, Property 7`. `numRuns` of at least 100.
    - **Validates: Requirements 3.4, 13.2, 16.11**

- [ ] 4. Add the rate table, cost math and worst-case bound
  - Commit: `feat(runner): add rate table, micro-usd cost math and worst case`
  - Stage: the files listed for task 4 in the table above.
  - [x] 4.1 Implement the pricing modules
    - `rate-table.ts` is the single source file. It holds the founder-given Standard_Rate for `claude-sonnet-5-5` as integer Micro_USD per million tokens: input 2,000,000, output 10,000,000, cache-read 100,000, cache-write 2,500,000. A comment names the source: Anthropic pricing page, cached 2026-11-03. The lookup returns no rate for an unknown model. No price is read from the network or invented.
    - `cost.ts` exports the `TokenUsage` type (input, output, cache-write, cache-read counts) and `computeCost(usage, rate, mode)`. It uses `bigint` arithmetic only: the sum of tokens times rate, divided by 1,000,000 (Standard_Rate) or 2,000,000 (Batch_Rate), rounded up once at the end. It also exports `microUsdToCentsCeil`. An unknown model or an unpriceable count throws `UnpricedResponseError`. Task 5 imports `TokenUsage` from here.
    - `worst-case.ts` exports `stepWorstCase` and `runWorstCase`. `stepWorstCase` takes the Envelope's `max_tokens`, one count-tokens function (a structural type `(req) => Promise<{ inputTokens: number }>`, so no import from the model-client files) and the already-rendered Step request with every `{{previous}}` replaced by the empty string. The input bound is the counted tokens plus `max_tokens` once as the allowance for `{{previous}}`, and the output bound is `max_tokens`, priced at the Standard_Rate. No UTF-8 byte count is used. `runWorstCase` sums the Step values.
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 9.7, 9.8, 9.9_
  - [x] 4.2 Write unit tests
    - `test/pricing/cost.test.ts`: one hand-computed example per token class at the Standard_Rate and at the Batch_Rate (for example 1,000,000 input tokens cost 2,000,000 Micro_USD at the Standard_Rate and 1,000,000 at the Batch_Rate; one cache-read token costs 1 Micro_USD after rounding up). The four rate values equal the founder-given figures. Zero tokens cost 0. Cents round up. An unknown model throws `UnpricedResponseError`.
    - `test/pricing/worst-case.test.ts`: one fixed Step with a `{{previous}}` placeholder, scripted through a stub count function, gives the scripted count plus `max_tokens` plus the output bound. The count call receives the same model, system text and messages as the request it bounds.
    - _Requirements: 9.1, 9.3, 9.4, 9.6, 9.7, 9.8, 9.9_
  - [x] 4.3 Write property test for cost rounding
    - **Property 1: Cost rounding bounds**
    - For any non-negative usage and any rate, the cost is an integer, is at least the exact rational cost, and is less than the exact rational cost plus 1. Compare with `bigint` cross-multiplication, never floating point.
    - Tag: `Feature: model-runner, Property 1`. `numRuns` of at least 100.
    - **Validates: Requirements 9.2, 9.3, 9.4, 16.5**

- [ ] 5. Add the ModelClient interface, the fake, the live adapter and key resolution
  - Commit: `feat(runner): add model client interface, fake client and anthropic adapter`
  - Stage: the files listed for task 5 in the table above.
  - [x] 5.1 Implement the client modules
    - `types.ts` defines `RunOutcome`, `RenderedRequest`, `StepBatchRequest`, `BatchHandle`, `BatchStatus`, `CountTokensRequest` and `ModelClient` with `createStepBatch`, `pollBatch`, `sendDirect` and `countTokens`. `TokenUsage` is imported from `pricing/cost.ts`.
    - `fake-client.ts` serves scripted outcomes keyed by `requestId`: refusals, errored, expired and canceled results with and without billed tokens, in-progress batches, unpriceable usage and a scripted `countTokens` per request. It makes no network call and records every call so tests can count billable calls separately from `countTokens`.
    - `anthropic-client.ts` wraps `@anthropic-ai/sdk` and is the only file that imports it. It passes `maxRetries: 0` on every batch create call, sends `output_config.effort`, sends no sampling parameter, omits `system` when the text is empty, and maps a `refusal` stop reason to `refused` with the text exactly as returned. `countTokens` wraps `client.messages.countTokens`.
    - `secrets.ts` resolves the key from `ANTHROPIC_API_KEY`, else the SSM parameter `/poppy/anthropic-api-key` with decryption, else throws `ApiKeyUnavailableError`. It never echoes a value.
    - _Requirements: 2.5, 2.6, 2.11, 5.4, 5.5, 5.6, 5.7, 7.6, 16.1_
  - [x] 5.2 Write unit tests
    - The fake returns scripted outcomes and counts billable and `countTokens` calls separately.
    - The live adapter, tested with an injected stub SDK object, passes `maxRetries: 0` on batch create, sends no `temperature`, `top_p` or `top_k`, omits an empty `system`, and maps a refusal to `refused`.
    - Key resolution prefers the environment variable, falls back to a stubbed SSM call, and throws without echoing any value when neither source has a key.
    - _Requirements: 2.5, 2.6, 2.11, 5.5, 5.6, 5.7, 7.6_

- [ ] 6. Add the path guard and the output stores
  - Commit: `feat(runner): add content-addressed output stores and path guard`
  - Stage: the files listed for task 6 in the table above.
  - [x] 6.1 Implement the path guard and stores
    - `paths.ts` exports `assertOutsideRepo(path, repoRoot)`: resolves symbolic links and throws `ManifestPathError` when the resolved path lies under the repo root. Tasks 8, 9 and 12 reuse it.
    - `types.ts` mirrors `StoredOutputRef` and `OutputStore` from `core/services/api/src/outputs.ts` without importing it.
    - `key.ts` implements `deriveOutputKey(hash)` as `outputs/<hash>.txt`.
    - `dir-store.ts` writes the exact UTF-8 bytes under an absolute `OUTPUT_DIR`, creating the file only if it does not exist (`wx`), and accepts an existing file only when its SHA-256 equals the hash.
    - `s3-store.ts` sends `PutObject` with `IfNoneMatch: '*'`. On a precondition failure it reads the object back and accepts it only when its SHA-256 equals the hash. Otherwise it throws `OutputIntegrityError` and never overwrites.
    - `select.ts` picks `DirOutputStore` when `OUTPUT_DIR` is set, else `S3OutputStore`. It throws `OutputDirUnsafeError` when `OUTPUT_DIR` is not absolute or is inside the repo tree.
    - _Requirements: 13.1, 13.2, 13.3, 13.4, 13.5, 13.6, 13.7, 13.8, 13.9, 13.10, 13.11, 3.2_
  - [x] 6.2 Write unit tests
    - `test/paths.test.ts`: a path inside the repo is refused, including through a symbolic link, and a path outside is accepted.
    - `test/output-store/s3-store.test.ts` with a stub client: `IfNoneMatch: '*'` is sent, a conflict with a matching hash is accepted, and a conflict with a mismatched hash throws `OutputIntegrityError` with no second write.
    - `test/output-store/dir-store.test.ts` with a temp directory outside the repo: a relative or in-repo `OUTPUT_DIR` is refused, and a stored key reads back with a matching hash.
    - _Requirements: 13.4, 13.5, 13.6, 13.7, 13.8, 13.10, 3.2_
  - [x] 6.3 Write property test for stored bytes
    - **Property 5: Stored output matches its hash exactly**
    - Generate texts including the empty string, multi-byte and astral characters, and leading or trailing whitespace. Assert that the stored bytes equal the text, that the hash equals `sha256Hex(text)`, that the key is derived from the hash, and that equal text gives an equal key.
    - Tag: `Feature: model-runner, Property 5`. `numRuns` of at least 100.
    - **Validates: Requirements 13.1, 13.2, 13.3, 16.9**

- [ ] 7. Add the ledger transactions and the budget command
  - Commit: `feat(runner): add budget ledger transactions and budget report`
  - Stage: the files listed for task 7 in the table above.
  - [x] 7.1 Implement the ledger and transactions
    - `ledger.ts` has three functions. `reserve(db, capRowId, amount)` runs in one transaction: `SELECT ... FOR UPDATE` on `model_budget_cap`, then Spend plus Open_Reservation amounts plus the new amount, then `BudgetExceededError` with no insert when the total exceeds the cap, else one `model_budget_reservations` row. `settle(...)` inserts the `runs` row, the `model_budget_ledger` row (with `environment` from `RUNNER_ENVIRONMENT`) and a `settled` settlement in one transaction. `release(...)` inserts one `released` settlement. A unique-index violation on the settlement reservation index means "already settled" and is a no-op.
    - `transactions.ts` wraps each write in `withSerializationRetry` from `@poppy/db`. `RetryExhaustedError` maps to `DatabaseBusyError`, leaving reservations open and the message free of the connection string. A live run without `RUNNER_ENVIRONMENT` throws `MissingEnvironmentError`.
    - Inserts only: no update, delete, trigger, temporary table or DDL. At most 3 rows per transaction.
    - `test/helpers/in-memory-budget-db.ts` is an in-memory model of the budget tables and `runs`, built to the real constraints (unique settlement per reservation, amount greater than 0). Tasks 10 and 11 reuse it.
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.7, 10.8, 10.9, 10.10, 12.6, 15.1, 15.2, 15.3, 15.4, 15.5, 15.6, 15.7_
  - [x] 7.2 Implement the budget report and command
    - `report.ts` recomputes from stored rows the Budget_Cap, Spend, the sum of Open_Reservation amounts and the remaining cap, in Micro_USD and in US dollars.
    - `commands/budget.ts` runs only select statements and writes no row.
    - _Requirements: 10.11, 10.12_
  - [x] 7.3 Write unit tests
    - `test/budget/ledger.test.ts`: a reservation exactly at the cap is admitted; one Micro_USD over is refused with no row; settle writes three rows with the stored environment; release writes one row and no `runs` or ledger row; a second settle or release is a no-op; a serialization conflict is retried once and leaves one set of rows; `RetryExhaustedError` maps to `DatabaseBusyError`; no error message holds the connection string.
    - `test/budget/report.test.ts`: seeded in-memory rows give the expected figures in both units, an open reservation reduces the remaining cap and a released one does not, and the command leaves every table unchanged.
    - _Requirements: 10.4, 10.5, 10.6, 10.7, 10.10, 10.11, 10.12, 15.5, 15.6_
  - [x] 7.4 Write property test for admission
    - **Property 2: Reservation admitted iff within cap**
    - For any Spend, any set of open reservation amounts and any new amount, a reservation row is created if and only if the sum does not exceed the cap.
    - Tag: `Feature: model-runner, Property 2`. `numRuns` of at least 100.
    - **Validates: Requirements 10.3, 10.4, 16.6**
  - [x] 7.5 Write property test for single settlement
    - **Property 3: At most one settlement per reservation**
    - For any sequence of settle and release calls on one reservation, in any order with any repetitions, at most one settlement row exists. The collect-level half of this property is checked again by Property 4 in task 11.
    - Tag: `Feature: model-runner, Property 3`. `numRuns` of at least 100.
    - **Validates: Requirements 10.7, 12.3, 12.4, 16.7**
  - [ ]* 7.6 Write the real-Postgres ledger suite
    - `test/budget/ledger.pg.test.ts` runs the same transitions against `TEST_DATABASE_URL` (the CI job already provides a Postgres service) to confirm that the in-memory model agrees with the real `FOR UPDATE` lock and unique index. It is skipped when `TEST_DATABASE_URL` is unset. It never connects to a production cluster.
    - _Requirements: 10.2, 10.7, 15.1, 16.12_

- [ ] 8. Add manifest, envelope and request rendering, and the `ref` command
  - Commit: `feat(runner): add manifest, envelope, request rendering and ref command`
  - Stage: the files listed for task 8 in the table above.
  - [x] 8.1 Implement the manifest, envelope and render modules
    - `manifest/schema.ts` holds the strict Zod schema, including the Workflow_Definition (`steps`, at least one, each with `system` and `user`).
    - `manifest/load.ts` reads the JSON file, calls `assertOutsideRepo` for the Manifest path, the Task_Dir and each task file, and reports each invalid field by JSON pointer.
    - `manifest/validate.ts` cross-checks each entry against the database using `computeHarnessRef` from task 3: stored `harness_ref` (both values reported on mismatch), a missing workflow version or task, and `sha256Hex(taskText)` against `tasks.commitment`. No error or log carries the task body.
    - `manifest/render.ts` builds each Step's request: one left-to-right pass replacing `{{task}}` and `{{previous}}` so replaced text is never rescanned; `FirstStepPreviousError` with the Step index when Step 0 contains `{{previous}}`; the Output_Instruction appended after a blank line to the Final_Step system text, or used alone when that text is empty; every other Step's system text unchanged; no `system` when the rendered text is empty.
    - `envelope/load.ts` loads the Envelope by `envelope_hash`, throws `EnvelopeMissingError` when absent, refuses a field set other than `model`, `effort`, `max_tokens`, `output_instruction`, and throws `EnvelopeMismatchError` when the model is not `claude-sonnet-5-5`.
    - Fixtures hold small invented, non-sealed text only.
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.7, 2.8, 2.9, 2.10, 2.11, 2.12, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8_
  - [x] 8.2 Implement the `ref` command
    - `commands/ref.ts` reads the definition file (and, with `--task`, the task file), refuses either path inside the repo, reports invalid fields by JSON pointer, and returns `computeHarnessRef(definition)` and, with `--task`, `sha256Hex` of the exact UTF-8 text. It opens no database connection, reads no key, writes no file, makes no network call, and returns and logs no task or definition text.
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6_
  - [x] 8.3 Write unit tests for manifest, envelope and render
    - A manifest path inside the repo is refused. Malformed JSON is refused. Invalid fields are reported by pointer.
    - A Harness_Ref mismatch reports both values. A commitment mismatch refuses the entry and the error text does not contain the task body. A missing workflow version or task refuses the manifest.
    - A missing envelope, a wrong-model envelope and an envelope with an extra or missing field are each refused.
    - `{{previous}}` on Step 0 is refused with its index. The Output_Instruction placement, the empty-system case, the single-pass replacement (a reply containing `{{task}}` is not expanded) and the unchanged system text of a non-final Step each have a test.
    - _Requirements: 2.2, 2.3, 2.4, 2.7, 2.8, 2.9, 2.10, 2.11, 3.2, 3.3, 3.5, 3.6, 3.7_
  - [x] 8.4 Write unit tests for the `ref` command
    - For one fixed definition and task pair, the output is the expected Harness_Ref and Task_Commitment and nothing else. A path inside the repo is refused. An invalid definition reports pointers. The test asserts no database client, key lookup or network call is made, using injected stubs that fail if touched.
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6_

- [ ] 9. Add the State_File store and resume point
  - Commit: `feat(runner): add atomic state file and resume point`
  - Stage: the files listed for task 9 in the table above.
  - [x] 9.1 Implement the state modules
    - `state/schema.ts` holds the Zod schema: Manifest hash, Envelope hash, per Run_Request the run id and Reservation id, and per Step the index, optional Batch_Id, replies, usage and elapsed seconds. It holds no task body, key or database URL.
    - `state/store.ts` writes atomically (temp file in the same directory, then rename) and reads with the Zod check. Both call `assertOutsideRepo`. An unreadable or invalid file throws `StateFileInvalidError`. A recorded "batch create started" marker with no Batch_Id is kept so the loop can refuse to create a second batch for that Step.
    - `state/resume.ts` returns, per Run_Request, the first Step with no recorded reply.
    - _Requirements: 7.2, 7.9, 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 8.9_
  - [x] 9.2 Write unit tests
    - A write is atomic: a simulated failure between the temp write and the rename leaves the previous complete content.
    - A path inside the repo is refused, a missing file, unreadable file and schema-invalid file each throw `StateFileInvalidError`, and the serialized state contains none of the sentinel task, key or database-URL strings.
    - The resume point is the first Step with no reply for each Run_Request, and a fully recorded Run_Request has none.
    - _Requirements: 8.2, 8.4, 8.5, 8.6, 8.9, 3.2_

- [ ] 10. Add the plan command and the multi-step run loop
  - Commit: `feat(runner): add plan and multi-step run loop with polling`
  - Stage: the files listed for task 10 in the table above.
  - [x] 10.1 Implement the classifier and the loop
    - `classify.ts` implements the failed-run rule: `ok` or `model-refused` from the Final_Step is recorded and settled; a failure before or at the Final_Step with billed tokens in any Step is an `upstream-error` run with the last reply (or the empty string) and the summed cost; a failure with no billed token anywhere is release-only with no `runs` row; an `ok` is never recorded for a Final_Step with no usable text.
    - `run-loop.ts` is the one loop shared by `run --live` and `collect --state`. For each Run_Request it reserves the Run_Worst_Case summed over all Steps. For each Step index it submits one Step_Batch of all unfinished Run_Requests (or calls `sendDirect` in Step order for `--direct`), writes the Batch_Id to the State_File before polling, polls every 20 seconds until the batch ends or the Wait_Limit (default 90 minutes, `--max-wait-minutes`) is reached, writes replies and usage to the State_File before building the next Step or writing any row, and submits Step N+1 only after Step N has ended. It creates each batch once with `maxRetries: 0`; a failed create settles every affected Run_Request under the classifier and exits non-zero without a second create. The loop starts from a supplied resume point and creates no batch for a Step already in the State_File. The poll interval and clock are injected so tests need no real wait.
    - Only the Final_Step reply is stored and recorded. Each Run_Request is stored through the `OutputStore` first, then the `runs`, ledger and settlement rows are inserted in one transaction with `input_tokens`, `output_tokens` and `wall_seconds` (3 decimals) summed over all Steps, the verified Harness_Ref, `envelope_hash`, model and effort. A response that cannot be priced records no run. If an output is already stored and its rows are missing, the loop completes the rows from the same output and the State_File usage, charging once. At the Wait_Limit it leaves reservations open and the State_File current and raises `BatchStillInProgressError`.
    - The loop never writes `ballots`, `ballot_reveals`, `evaluations` or `verdicts`.
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8, 7.9, 7.10, 7.11, 7.14, 8.3, 9.5, 9.9, 10.1, 10.5, 10.6, 11.1, 11.2, 11.3, 11.4, 11.5, 11.6, 11.7, 12.5, 12.6, 12.7, 12.8, 14.1, 14.2, 14.3, 14.4, 14.5, 14.6, 14.7_
  - [x] 10.2 Implement `plan.ts` and `run.ts`
    - `plan.ts` is the shared Plan_Mode implementation. It validates the manifest, loads the Envelope, renders each Step with `{{previous}}` empty, counts tokens through `ModelClient.countTokens`, and reports the Step count per workflow version, the Step_Batch count, the Run_Request count, the total Run_Worst_Case, the current Spend and the remaining cap. It reads the key only for counting, refuses with `ApiKeyUnavailableError` when none is available, makes no billable call, and writes no row, object or State_File.
    - `run.ts` runs Plan_Mode unless `--live` is given (`--direct` without `--live` also runs Plan_Mode). In live mode it requires `--state`, checks `RUNNER_ENVIRONMENT`, resolves the key, refuses `--direct` with more than 2 Run_Requests before any call, and calls the loop. A reservation that would pass the cap sends no request and exits non-zero with the remaining cap.
    - All collaborators (`ModelClient`, `OutputStore`, database client, clock) are parameters.
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 7.12, 7.13, 8.1, 10.4, 10.10_
  - [x] 10.3 Write unit tests
    - `test/commands/classify.test.ts`: each branch of the failed-run table, including a refusal before the Final_Step after billing, no usable text at the Final_Step, and zero billed tokens.
    - `test/commands/run.test.ts`: a two-Step workflow submits one batch per Step index, Step 1 is built from Step 0 replies and submitted only after Step 0 ended and was written to the State_File; only the Final_Step reply is stored and recorded; the ledger amount is the sum of Step costs; a refusal records `model-refused` with the exact text; a failed create makes exactly one create call; a Wait_Limit leaves reservations open and the state current; `--direct` with 3 requests is refused before any call; `--direct` without `--live` makes no call; a live run without `RUNNER_ENVIRONMENT` or without `--state` refuses to start; a reservation over the cap sends nothing.
    - _Requirements: 6.4, 7.1, 7.4, 7.5, 7.7, 7.8, 7.12, 7.13, 8.1, 8.3, 10.4, 10.10, 11.1, 11.2, 11.5, 14.2_
  - [x] 10.4 Write property test for plan mode
    - **Property 6: Plan mode is a true no-op**
    - For any generated valid manifest, `plan` and `run` without `--live` make zero billable calls to the fake client (the free `countTokens` call is allowed) and write zero database rows, zero stored objects and no State_File.
    - Tag: `Feature: model-runner, Property 6`. `numRuns` of at least 100.
    - **Validates: Requirements 6.2, 6.3, 6.7, 16.10**

- [ ] 11. Add the collect command
  - Commit: `feat(runner): add collect command that resumes from the state file`
  - Stage: the files listed for task 11 in the table above.
  - [x] 11.1 Implement `collect.ts`
    - `collect --state <file>` loads the State_File, refuses with `StateMismatchError` when the Manifest hash or Envelope hash differs, requires `--manifest` (and `--task-dir` where used) when a further Step must be built, and calls the shared loop from the resume point. It reads each unfinished Step_Batch by its Batch_Id, creates no batch for a Step already in the State_File, and leaves a Run_Request that already has a `runs` row unchanged.
    - When every Run_Request has a `runs` row it exits 0 and makes no model call. A batch still running past the Wait_Limit records nothing and exits with the in-progress status.
    - _Requirements: 8.5, 8.6, 8.7, 8.8, 8.9, 8.10, 12.1, 12.2, 12.3, 12.4_
  - [x] 11.2 Write unit tests
    - Resume after Step 0: no Step 0 batch is created, and Step 1 is built from the recorded replies.
    - A changed Manifest hash or Envelope hash is refused.
    - A missing or invalid State_File makes no Anthropic call.
    - Crash recovery: the output is stored and the transaction did not commit; the next collect completes the rows from the same output and State_File usage with one charge.
    - A batch not ended past the Wait_Limit records nothing. All Run_Requests recorded: exit 0, no model call.
    - No `ballots`, `ballot_reveals`, `evaluations` or `verdicts` row is written.
    - _Requirements: 8.5, 8.6, 8.8, 8.9, 8.10, 12.2, 12.3, 12.8, 14.7_
  - [x] 11.3 Write property test for idempotent resume
    - **Property 4: Resume is idempotent**
    - For any workflow of one or more Steps and any interruption point between Steps, running `collect --state` any number of times yields the same `runs` rows (one per Run_Request, holding only the Final_Step reply), ledger rows (amount equal to the sum of Step costs), settlement rows and stored objects as one uninterrupted run, with no batch create call for a Step that already has results.
    - Tag: `Feature: model-runner, Property 4`. `numRuns` of at least 100.
    - **Validates: Requirements 8.5, 8.6, 12.3, 12.4, 12.8, 16.8**

- [ ] 12. Add the CLI entry point, the bin and the barrel
  - Commit: `feat(runner): add poppy-runner cli entry point and package barrel`
  - Stage: the files listed for task 12 in the table above.
  - [x] 12.1 Implement `cli.ts`, `bin.ts` and `index.ts`
    - `parseCli` uses `node:util` `parseArgs` and supports `plan`, `run`, `collect`, `budget` and `ref`. An unknown command, an unknown option, an option on the wrong command (for example `--live` on `plan`) or `run --live` without `--state` raises `CliUsageError`, prints usage and exits with status 2.
    - `main` is the single catch boundary. It maps each `RunnerError` to its exit code and a one-line, secret-free message, returns 0 only when the command completed, and returns the distinct in-progress status for `BatchStillInProgressError`. It builds the real `createDbClient` connection from the environment, the output store, the live `ModelClient` (live and count modes only) and the clock, and passes them to the command modules. The database URL is read only from the environment and is never printed.
    - `bin.ts` is the `poppy-runner` entry point and sets `process.exitCode` from `main`. Nothing calls `process.exit`.
    - `index.ts` is the barrel for the package's public surface.
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 6.5, 8.1, 15.1, 15.5_
  - [x] 12.2 Write unit tests
    - Each of the five commands dispatches to its module with injected fakes.
    - An unknown command, an unknown option, `plan --live` and `run --live` without `--state` each give a usage message and exit status 2.
    - Exit status is 0 only on success, and `BatchStillInProgressError` gives its own status.
    - Output and logs hold no key, no database URL and no task text, using sentinel secrets set in the test environment.
    - _Requirements: 1.1, 1.3, 1.4, 1.5, 6.5, 8.1_

## Notes

- Each top-level task is one commit. Stage the listed paths by name only, and commit only after the task's own tests, strict typecheck, build and lint pass.
- Check results from inspecting the repo for this rewrite: there is no `core/packages/checks` package and no owners-map or pinned-versions check outside `core/packages/contract/test/pins.test.ts`, so no checks task exists. `0156` is the next free migration number (the highest is `0155`). `core/services/api/package.json` pins `@aws-sdk/client-s3` at `3.1173.0`, which task 1 uses.
- Before task 1, re-check whether a pinned-versions check or owners map has appeared since this plan was written. If one exists, it needs its own task ahead of task 1, and the plan must be revised.
- The `ledger.property.test.ts` file named in the design is split in two files (`ledger.admission.property.test.ts` and `ledger.settlement.property.test.ts`) so that Property 2 and Property 3 each belong to one task step and no file is written twice.
- The rate figures in task 4 are the founder-given Anthropic rates (cached 2026-11-03). They are not read from the network.
- Flagged for the founder, carried from the design: the failed-run storage decision (requirement 11), the shared `poppy_round_operation` role plus the new grant in task 2, and the duplicated hash helpers guarded by the pin test in task 3.
- Applying migration `0156` to a database is outside this plan. It needs the DSQL lint review and a dev apply before any `run --live`.
- Live runs, spending against the 50 US dollar cap, and deployment are outside this plan.
- Property map: Property 1 in 4.3, Property 2 in 7.4, Property 3 in 7.5, Property 4 in 11.3, Property 5 in 6.3, Property 6 in 10.4, Property 7 in 3.3.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2"] },
    { "id": 2, "tasks": ["2.1"] },
    { "id": 3, "tasks": ["2.2"] },
    { "id": 4, "tasks": ["3.1"] },
    { "id": 5, "tasks": ["3.2", "3.3"] },
    { "id": 6, "tasks": ["4.1"] },
    { "id": 7, "tasks": ["4.2", "4.3"] },
    { "id": 8, "tasks": ["5.1"] },
    { "id": 9, "tasks": ["5.2"] },
    { "id": 10, "tasks": ["6.1"] },
    { "id": 11, "tasks": ["6.2", "6.3"] },
    { "id": 12, "tasks": ["7.1"] },
    { "id": 13, "tasks": ["7.2"] },
    { "id": 14, "tasks": ["7.3", "7.4", "7.5", "7.6"] },
    { "id": 15, "tasks": ["8.1"] },
    { "id": 16, "tasks": ["8.2"] },
    { "id": 17, "tasks": ["8.3", "8.4"] },
    { "id": 18, "tasks": ["9.1"] },
    { "id": 19, "tasks": ["9.2"] },
    { "id": 20, "tasks": ["10.1"] },
    { "id": 21, "tasks": ["10.2"] },
    { "id": 22, "tasks": ["10.3", "10.4"] },
    { "id": 23, "tasks": ["11.1"] },
    { "id": 24, "tasks": ["11.2", "11.3"] },
    { "id": 25, "tasks": ["12.1"] },
    { "id": 26, "tasks": ["12.2"] }
  ]
}
```
