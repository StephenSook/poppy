# Implementation Plan

## Overview

Every task is required and is one commit. No task is optional. Every task ends with the package's `typecheck`, `lint` and `test` scripts all passing (run from `core/packages/contract`, and from the repo root with `pnpm typecheck`, `pnpm lint` and `pnpm test` for task 1 and any task that adds a script), and then one commit. Stage named paths only (`git add <path>`), use a Conventional Commits subject of at most 100 characters, and show `git show --stat HEAD` after each commit. Every property-test task uses fast-check with `numRuns` of at least 100, a test title tagged `Feature: api-contract, Property <N>`, and runs under Vitest.

All code lives in `core/packages/contract`. This package holds Zod schemas, route declarations (`createRoute` values), `problems.ts`, the forbidden-key guard, the pure `toProblem` mapping, the OpenAPI generator script and the committed `openapi.json`. It holds no handlers, no middleware and no database code. Those belong to the `services/api` spec. Core text names no app, and the repo text scan (`docs/text-scan/app-words.json`) must stay clean. Sealed task text never appears in a test or fixture; fixtures are synthetic and labelled so.

Only the first thin vote slice is implemented: ten public routes and five voter routes. P5 and P12, and the practice, creator, buyer and webhook groups, are PLANNED and are not declared here. The rating-engine work waits for the `engine/rating-engine` merge (task 24).

## Tasks

- [x] 1. Create the contract package
  - Files: `core/packages/contract/package.json`, `tsconfig.json`, `eslint.config.js`, `src/index.ts`, `test/smoke.test.ts`, and `pnpm-lock.yaml`.
  - `package.json`: name `@poppy/contract`, `private`, `type: module`, `engines.node` `>=24`, `exports` pointing at `./src/index.ts`, and scripts `typecheck`, `lint`, `test` named and shaped like the engine's, so the existing turbo tasks and the existing CI steps run them with no CI change.
  - Runtime `dependencies` are exactly four: `zod` `4.6.7`, `@hono/zod-openapi` `1.6.3`, `hono` `4.13.21` (exact, no range) and `@poppy/engine` `workspace:*`. Add the three runtime packages with `pnpm add --save-exact` from the package directory.
  - `devDependencies` reuse the engine package's existing specifiers for `typescript`, `vitest`, `fast-check`, `eslint`, `@typescript-eslint/parser` and `@types/node`. Invent no version.
  - `tsconfig.json` is strict and matches the engine's.
  - ESLint `no-restricted-imports` refuses any `@poppy/engine` specifier other than `@poppy/engine/browser` in `src`. A type-only import of the server entry is allowed only under `test/`.
  - One smoke test so Vitest has a test to run.
  - After install, check that `pnpm-lock.yaml` resolves the three direct dependencies `zod` 4.6.7, `@hono/zod-openapi` 1.6.3 and `hono` 4.13.21. If any resolves to another version, stop and report, and do not commit. Only these three are pinned exactly. Transitive packages (for example `@asteasolutions/zod-to-openapi`, `@hono/zod-validator` and `openapi3-ts`) are fixed by the lockfile and are not pinned, so a range-compatible transitive version (such as `openapi3-ts` 4.6.2, which satisfies the `^4.5.0` range of `@hono/zod-openapi`) is accepted.
  - Proves: the package builds, lints and tests under the existing root scripts, and the dependency set is exact.
  - Commit paths: the package files and `pnpm-lock.yaml`. Suggested subject: `feat(contract): add contract package with pinned dependencies`.
  - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.7_

- [x] 2. Add the dependency pin test
  - File: `core/packages/contract/test/pins.test.ts`.
  - Read the package manifest and `pnpm-lock.yaml`. Fail, naming the package, the expected version and the resolved version, when `zod`, `@hono/zod-openapi` or `hono` is not an exact specifier or resolves to another version.
  - The test checks only the three direct dependencies exactly. It does not list or check transitive packages, whose versions are fixed by the lockfile.
  - Add a failing fixture (a manifest string with a range, a lock string with another version) to prove the check fires.
  - Proves: a drifted pin fails the test with a message that names the package.
  - Suggested subject: `test(contract): fail when a pinned dependency drifts`.
  - _Requirements: 1.1, 1.2, 1.3, 1.6_

- [x] 3. Add the common schemas
  - Files: `core/packages/contract/src/common.ts`, `test/common.test.ts`.
  - `RequestIdSchema` (1 to 128 characters), `response()` (adds a required `requestId`, not strict) and `request()` (`z.strictObject`), `IdSchema`, `IsoTimeSchema`, `HashSchema` (SHA-256, lowercase hex, exactly 64 characters), a cursor page query (strict, `limit` 1 to 100), and an idempotency key header schema (1 to 128 printable ASCII, 0x21 to 0x7E).
  - Unit tests: boundary lengths for `RequestIdSchema` and the idempotency key, a space and a control character in the key, uppercase and 63 or 65 character hashes, an extra key on `request()` output, an extra key accepted on `response()` output.
  - Proves: the builders enforce strict requests and `requestId` on every response, and the hash and key formats hold.
  - Suggested subject: `feat(contract): add common schemas and builders`.
  - _Requirements: 6.1, 9.1, 9.5, 13.2, 17.6_

- [x] 4. Add the problem registry
  - Files: `core/packages/contract/problems.ts` (package root, path fixed by the steering), `test/problems.test.ts`.
  - One entry for every problem type in the design table: `validation-error`, `unauthorized`, `forbidden`, `not-found`, `idempotency-key-reused`, `conflict-round-state`, `evaluation-not-ready`, `rate-limited`, `budget-exhausted`, `insufficient-credits`, `model-refused`, `upstream-model-error`, `service-paused`, `dependency-unavailable`, `internal-error`.
  - Each entry has a relative `/v1/problems/<name>` type URI, a fixed title, a fixed detail template per reason, named extensions, headers, a status, and a `reserved` marker for types no shipped route returns yet. `budget-exhausted` and `insufficient-credits` are distinct entries that both use status 402.
  - `ProblemBaseSchema` with `type`, `title`, `detail` and `instance` at most 2,048 characters, `requestId` at most 128, and `instance` equal to `urn:request:<requestId>`.
  - `problemResponses(names)` looks names up in the registry, fills `ProblemType.routes`, and refuses an unregistered name at the type level and at runtime, with an error that names the route and the problem.
  - Unit tests: each entry's status, URI shape and extensions; an unregistered name fails at runtime; a detail template never takes request data; `application/problem+json` is the declared content type.
  - Proves: the registry is the one list of problem types and a route cannot name an unregistered one.
  - Suggested subject: `feat(contract): add problem registry and problemResponses`.
  - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8, 7.9, 9.2_

- [x] 5. Write the property test for Property 4: problem registry consistent
  - File: `core/packages/contract/test/problems.property.test.ts`.
  - For all registry entries: type URIs are unique, status is 400 to 599, every name a route uses exists, each type is returned by a shipped route or is marked `reserved`, and a reserved entry has no shipped route. `insufficient-credits` and `budget-exhausted` are distinct and share status 402. Until routes exist (task 12), the shipped-route check reads the routes the registry records, and tasks 12 and 13 extend the same test through `problemResponses`. The unconditional shipped-route check is added in task 14.
  - Generate arbitrary name lists with `fast-check` to prove `problemResponses` accepts registered names only.
  - _Requirements: 7.2, 7.3, 7.4, 7.5, 7.6_
  - **Property 4: The problem registry is consistent**
  - **Validates: Requirements 7.2, 7.3, 7.4, 7.5, 7.6**
  - Suggested subject: `test(contract): property test for problem registry consistency`.

- [x] 6. Add the engine-aligned schemas
  - Files: `core/packages/contract/src/engine-aligned.ts`, `test/engine-aligned.test.ts`, `test/engine-aligned.types.test.ts`.
  - `ChoiceSchema`, `EvidenceClassSchema`, `RoundStatusSchema`, `EngineErrorCodeSchema` (built from `ENGINE_ERROR_CODES` of `@poppy/engine/browser`), `RoundPlanSchema`, `PairViewSchema` (strict, five keys, each output at most 262,144 characters), `VoterBallotSubmissionSchema` (strict, three keys), `TaskCommitmentSchema`, `SeatStatusSchema`, `RatingResultSchema` (`workflow`, `baseline`, `tie`).
  - Runtime imports come only from `@poppy/engine/browser`. Type-equality tests import the engine server entry as types only, under `test/`, and prove `z.infer` equals the engine type for `PairView`, `VoterBallotSubmission`, `RoundPlan`, `Choice`, `EvidenceClass`, `RoundStatus`, `EngineErrorCode` and `TaskCommitment`. A test proves `ENGINE_ERROR_CODES` and `EngineErrorCodeSchema` have equal members.
  - The rating type test is not in this task. It is task 24.
  - Unit tests: a sixth key on `PairView` is rejected, a missing key is rejected, a 262,145 character output is rejected, a 262,144 character output is accepted.
  - Proves: the contract schemas equal the engine's public types, so an engine change fails this package's typecheck.
  - Suggested subject: `feat(contract): add engine-aligned schemas with type-equality tests`.
  - _Requirements: 3.6, 8.2, 10.3, 10.15, 17.1_

- [x] 7. Write the property test for Property 6: ballot request accepts exactly three fields
  - File: `core/packages/contract/test/ballot-request.property.test.ts`.
  - For any `pairId`, `ballotToken` and `choice` in `left`, `right`, `tie`, the three-field object is accepted. An object missing one field, with any extra generated key, or with a `choice` outside the enum is rejected. The check on the V4 route declaration (no `Idempotency-Key` header) is added to this same test file in task 13 through the route registry.
  - _Requirements: 6.1, 10.3, 13.7_
  - **Property 6: A ballot request accepts exactly three fields**
  - **Validates: Requirements 6.1, 10.3, 13.7**
  - Suggested subject: `test(contract): property test for the three-field ballot request`.

- [x] 8. Write the property test for Property 7: PairView matches the engine and round-trips
  - File: `core/packages/contract/test/pairview.property.test.ts`.
  - First read the real signatures of `serializePairView` and `parsePairView` in `core/packages/engine/src/blinding.ts`, and use them as they are.
  - For any generated `PairView` with outputs of at most 262,144 characters: `PairViewSchema` accepts it, its key set equals the engine's, and `serializePairView` then `parsePairView` returns an equal value. A value with a sixth key is rejected. An output over the bound is rejected.
  - _Requirements: 3.6, 10.3, 10.15_
  - **Property 7: PairView matches the engine and round-trips**
  - **Validates: Requirements 3.6, 10.3**
  - Suggested subject: `test(contract): property test for PairView engine match and round trip`.

- [x] 9. Add the forbidden-key guard
  - Files: `core/packages/contract/src/guards/forbidden-keys.ts`, `test/forbidden-keys.test.ts`.
  - `FORBIDDEN_KEY_PATTERNS` as in the design, per-schema allowlists, `KEY_EXCEPTIONS` (the key `workflowOutputId` for the schema id `PracticeBallotResponse` only), `collectSchemaKeys(schema)` (uses `z.toJSONSchema(schema, { io: 'output' })` and walks `properties`, `items`, `anyOf`, `oneOf`, `allOf`, `$ref` and `$defs`) and `findForbiddenKeys(value, opts)` (returns key paths only, never a value).
  - Also forbids `seatId` and `taskId` in blinded-class schemas and the tally keys `left`, `right`, `tie`, `workflowWins`, `baselineWins`, `total`, `perWorkflow`, `perTask`.
  - Unit tests: leaks seeded at depth in objects, arrays and union branches, the exception applies to `PracticeBallotResponse` only and `workflowOutputId` stays forbidden in every other schema, `leftOutput` and `rightOutput` are not flagged, the report names paths and never values, a schema with no allowlist entry fails.
  - Proves: one scanner finds a forbidden key at any depth in a schema or a live value.
  - Suggested subject: `feat(contract): add forbidden-key guard`.
  - _Requirements: 10.1, 10.2, 10.4, 10.11_

- [x] 10. Add the engine error mapping
  - Files: `core/packages/contract/src/errors/to-problem.ts`, `test/to-problem.test.ts`.
  - `toProblem(error, ctx)` is a pure function. It selects a row by `code` and one selector only (`details.reason`, or `details.status` for `VerdictGateError`), returns a registered problem, and never copies `message` or any other `details` value. It returns the log fields (`code` and `reason`, or an explicit absent marker) for the caller to log. It does no logging itself.
  - The table covers every member of `ENGINE_ERROR_CODES` and every reason the engine pins today, as in the design mapping table: `PlanError`, `ValidationError`, `SeatError`, `ConflictError`, `ExclusionError`, `VerdictGateError` and `HeldOutError`. `VerdictGateError` with status `open` or `closed` is `not-found` on the verdict and verdict list routes (P8, P9) and `internal-error` on any other route. `ConflictError` reasons give `conflict-round-state` with `engineCode` and `reason`. `HeldOutError` `task-set-not-retired` and `task-not-in-set` give the same `not-found` body.
  - An unknown code, an absent or non-string selector, or an unlisted reason gives `internal-error` and does not throw. The same pair gives the same problem on every call.
  - Table tests: one case for each row. A registry test fails, naming the code or pair, when a code or pair has no row.
  - The two rating codes (`RatingInputError`, `SeedCommitmentError`) are not here. They are task 24.
  - Proves: the mapping is total over the current engine codes and leaks nothing.
  - Suggested subject: `feat(contract): add toProblem engine error mapping`.
  - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 8.7, 8.8, 8.9_

- [x] 11. Write the property test for Property 12: mapping total and leak-free
  - File: `core/packages/contract/test/to-problem.property.test.ts`.
  - For every `ENGINE_ERROR_CODES` member crossed with every known selector and with arbitrary `details` objects and messages holding sentinel strings, `toProblem` returns a registered type, and no sentinel appears in the returned body. A selector not in the table maps to `internal-error`. An unknown code maps to `internal-error` and does not throw. The result is the same on repeat calls. A row-coverage check fails when a code has no row.
  - _Requirements: 8.1, 8.2, 8.3, 8.5, 8.6_
  - **Property 12: The engine error mapping is total and leak-free**
  - **Validates: Requirements 8.1, 8.2, 8.3, 8.4, 8.5**
  - Suggested subject: `test(contract): property test for total leak-free error mapping`.

- [x] 12. Declare the public route group
  - Files: `core/packages/contract/src/routes/public.ts`, `test/routes-public.test.ts`.
  - `createRoute` values for P1 (`GET /v1/health`), P2 (`/v1/health/db`), P3 (`/v1/status`), P4 (`/v1/openapi.json`), P6 (`/v1/arenas`), P7 (`/v1/rounds/{roundId}`), P8 (`/v1/verdicts`), P9 (`/v1/rounds/{roundId}/verdict`), P10 (`/v1/exports/{releaseId}`) and P11 (`/v1/exports/{releaseId}/{fileName}`). P5 and P12 are not declared.
  - Schemas: `StatusResponse` (each row has an `evidence` string, and a numeric field is `null` when the source has no data, never a placeholder zero), `ArenaListResponse` and `RoundCardResponse` with required `seeded`, `RoundCardResponse` carries `seedCommitment` and no `seed`, `VerdictListResponse`, `VerdictResponse` (`roundStatus` fixed to `complete`, `ratingVerdictText`, `recompute` with `plan`, `workflowIds`, `taskIds`, `records`, `attempts`, `resampleCount`, `seed`, `seedCommitment`, no tally, no pair id, ballot token, seat id or side), `ExportManifestResponse`, `EXPORT_FILE_NAMES` (the seven allowlisted names), `ExportParams` (`releaseId` with no path separator, `fileName` an enum).
  - Non-JSON routes (P4, P11) declare the required `X-Request-Id` header. Each route lists its problems through `problemResponses`. Query and path parameters are strict.
  - Declarations only: no handlers.
  - Schema unit tests: a name outside the export list is refused, a `releaseId` with a slash is refused, a verdict with `roundStatus` other than `complete` is refused, `null` is accepted for a number with no data and a placeholder zero is not required, `seeded` is required on arena items and the round card, an unknown query parameter is refused.
  - Proves: the public routes are declared with strict inputs and the blinding and evidence rules at schema level.
  - Suggested subject: `feat(contract): declare the public route group`.
  - _Requirements: 4.2, 5.1, 5.3, 5.12, 5.13, 9.1, 9.3, 10.9, 14.2, 14.6, 17.1, 17.4, 17.6, 17.7_

- [x] 13. Declare the voter route group
  - Files: `core/packages/contract/src/routes/voter.ts`, `test/routes-voter.test.ts`.
  - `createRoute` values for V1 (`POST /v1/invitations/redeem`), V2 (`POST /v1/rounds/{roundId}/seat`), V3 (`GET /v1/rounds/{roundId}/seat/next-pair`), V4 (`POST /v1/rounds/{roundId}/ballots`) and V5 (`GET /v1/rounds/{roundId}/seat/progress`).
  - Schemas: `RedeemBody` (strict), `RedeemResponse`, `SeatProgress` (status `open`, `finished` or `expired`, `castCount`, `ballotCount`, `deadlineAt`), `SeatResponse`, `SeatProgressResponse`, `NextPairResponse` (discriminated union on `status`: `pair` with `PairView` and `ballotToken`, or `seat-done`), `BallotRecordedResponse` (`requestId` and `recorded: true` only, no reveal member).
  - V2 requires the `Idempotency-Key` header. V4 declares no `Idempotency-Key` header, because its `ballotToken` is the key. V1 to V5 declare the bearer security requirement for the `voter` class, except V1, which needs none.
  - Each route lists its problems through `problemResponses`. Declarations only: no handlers.
  - Extend `test/ballot-request.property.test.ts` (task 7) with the V4 check that no `Idempotency-Key` header is declared. This is the only edit to a task 7 file.
  - Schema unit tests for each response and request, including the two `NextPairResponse` branches, an extra key on every request, and a `reveal` key refused or absent on `BallotRecordedResponse`.
  - Proves: the voter routes are declared with the blinding shape and the idempotency rule at schema level.
  - Suggested subject: `feat(contract): declare the voter route group`.
  - _Requirements: 4.3, 4.7, 5.2, 9.1, 10.3, 10.8, 10.12, 10.13, 13.1, 13.7_

- [x] 14. Add the route registry and the package index
  - Files: `core/packages/contract/src/registry.ts`, `src/index.ts`, `test/registry.test.ts`.
  - `registry.shippedGroups` lists the public and voter groups and nothing else. Each route is assigned exactly one caller class, and the registry records it. The practice, creator, buyer and webhook groups are not exported as shipped, and are labelled PLANNED in a comment.
  - `src/index.ts` exports the schemas, route values, registry, guard and `toProblem`, and nothing from the engine server entry.
  - Tests: the shipped set is exactly the ten public routes and five voter routes, every route path starts with `/v1`, every route has exactly one caller class, and no PLANNED route (P5, P12, practice, creator, buyer, webhook) is present.
  - Add the unconditional Property 4 test "every non-reserved problem type is returned by at least one shipped route", run against the registry after the public and voter route groups are registered, with `numRuns` of at least 100. It fails if any used type has no route. It has no condition, no skip and no todo. It lives in `test/problems.property.test.ts`, the file of task 5 (the only edit to a task 5 file besides tasks 12 and 13).
  - Proves: the registry lists only routes that exist and ran.
  - Suggested subject: `feat(contract): add route registry and package index`.
  - _Requirements: 2.4, 2.5, 3.1, 4.1, 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7_

- [x] 15. Write the property test for Property 1: every response carries a request id
  - File: `core/packages/contract/test/request-id.property.test.ts`.
  - For every JSON response schema of every shipped route (every status, every union branch) and every registered problem schema, the output schema has a required `requestId` of at most 128 characters. For every non-JSON response (P4, P11), the route declares the required `X-Request-Id` header. Fast-check generates a response value for each schema and checks `requestId` is present and bounded.
  - _Requirements: 9.1, 9.2, 9.3_
  - **Property 1: Every response carries a request id**
  - **Validates: Requirements 9.1, 9.2, 9.3**
  - Suggested subject: `test(contract): property test for requestId on every response`.

- [x] 16. Write the property test for Property 2: no blinded-class schema holds a forbidden key
  - File: `core/packages/contract/test/blinding.property.test.ts`.
  - For every voter, judge, guest and problem schema, the key set from `collectSchemaKeys` is a subset of its allowlist and matches no `FORBIDDEN_KEY_PATTERNS`. Only `PracticeBallotResponse` (PLANNED, tested through a synthetic schema with that id) may hold `workflowOutputId`, and no other schema may. Fast-check generates arbitrary JSON values with injected forbidden keys at any depth and checks `findForbiddenKeys` finds each.
  - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.11_
  - **Property 2: No blinded-class schema holds a forbidden key**
  - **Validates: Requirements 10.1, 10.2, 10.3, 10.4**
  - Suggested subject: `test(contract): property test for blinded schemas and forbidden keys`.

- [x] 17. Write the property test for Property 3: every request schema refuses unknown fields (schema level)
  - File: `core/packages/contract/test/strict-request.property.test.ts`.
  - Schema-level part only: every request body and query schema of a shipped route is strict (`additionalProperties: false` in the generated JSON Schema), and any valid generated request plus one extra generated key fails the route's request schema.
  - The HTTP 422 `validation-error` response and the "no side effect" part belong to the `services/api` spec, because they need handlers.
  - _Requirements: 6.1, 6.2_
  - **Property 3: Every request schema refuses unknown fields**
  - **Validates: Requirements 6.1, 6.2**
  - Suggested subject: `test(contract): property test for strict request schemas`.

- [x] 18. Write the property test for Property 8: no tally in voter responses (schema level)
  - File: `core/packages/contract/test/no-tally.property.test.ts`.
  - Schema-level part only: the `seat-done` branch of `NextPairResponse`, `BallotRecordedResponse`, `SeatResponse` and `SeatProgressResponse` hold none of `left`, `right`, `tie`, `workflowWins`, `baselineWins`, `total`, `perWorkflow`, `perTask`, and `BallotRecordedResponse` has no member that could depend on `choice` (its only members are `requestId` and `recorded: true`, and it has no `reveal`).
  - The live-body part (the same body for `left`, `right` and `tie` over generated round states) belongs to the `services/api` spec, because it needs handlers.
  - _Requirements: 10.7, 10.8, 10.12_
  - **Property 8: Seat-done, ballot-recorded and progress responses carry no tally**
  - **Validates: Requirements 10.7, 10.8**
  - Suggested subject: `test(contract): property test for tally-free voter response schemas`.

- [x] 19. Write the property test for Property 9: verdict only for a complete round (schema level)
  - File: `core/packages/contract/test/verdict-gate.property.test.ts`.
  - Schema-level part only: `VerdictResponse` requires `roundStatus` to be `complete` and rejects any generated other status. No schema of P7 (the round card) carries `recompute`, `ratingVerdictText` or `seed`. The verdict records carry no pair id, ballot token, seat id or side label at any depth.
  - The 404 `not-found` behavior for an `open`, `closed` or unknown round belongs to the `services/api` spec, because it needs handlers. The engine-error side (`VerdictGateError` to `not-found`) is covered by task 10.
  - _Requirements: 10.9, 10.10, 12.7, 17.4, 17.7_
  - **Property 9: The verdict routes return nothing for a round that is not complete**
  - **Validates: Requirements 10.9, 10.10, 12.7**
  - Suggested subject: `test(contract): property test for verdict schema gate`.

- [x] 20. Write the property test for Property 14: the guard finds every leak (contract level)
  - File: `core/packages/contract/test/guard.property.test.ts`.
  - Contract-level part only: for any generated body with a forbidden key injected at any depth, `findForbiddenKeys` returns the path of every injected key, and the returned strings never contain a value.
  - The response replacement part (the API returns `internal-error` and sends none of the body) belongs to the `services/api` spec, because it needs middleware.
  - _Requirements: 10.5, 10.6_
  - **Property 14: The blinded-class guard blocks a leaking body**
  - **Validates: Requirements 10.5, 10.6**
  - Suggested subject: `test(contract): property test for forbidden-key detection at depth`.

- [x] 21. Add the OpenAPI generator and commit the document
  - Files: `core/packages/contract/scripts/generate-openapi.ts`, `core/packages/contract/openapi.json`, `core/packages/contract/package.json` (script `generate:openapi`), `test/openapi.test.ts`.
  - The script registers `registry.shippedGroups` into an `OpenAPIHono` registry with no handlers and calls the OpenAPI 3.1 document function. It writes `core/packages/contract/openapi.json` with keys sorted at every depth, two-space indent, LF line endings, exactly one trailing newline, no timestamp and no absolute path. On a failure it exits non-zero, names the failing route or file, and leaves the committed file unchanged.
  - If registering route values into `OpenAPIHono.openAPIRegistry` and calling `getOpenAPI31Document` does not work in `@hono/zod-openapi` 1.6.3, use the design's fallback (`OpenAPIRegistry` with its generator) and record in a comment and in the commit body which path ran.
  - Run the script and commit the generated `openapi.json`.
  - The generated document depends on transitive versions fixed by `pnpm-lock.yaml`. No transitive package is pinned in `package.json`, and the committed `openapi.json` is the check on their output.
  - Test: the document's `openapi` field matches `3.1.<patch>`, and the set of (method, path) pairs equals exactly the set of registered shipped routes, with a failure message naming each pair present in only one set. No PLANNED route appears.
  - Proves: the committed document lists exactly the shipped routes.
  - Suggested subject: `feat(contract): add OpenAPI generator and committed openapi.json`.
  - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.9_

- [x] 22. Write the property test for Property 5: generated OpenAPI equals the committed file
  - File: `core/packages/contract/test/openapi.property.test.ts`.
  - Running the generator twice gives identical bytes, and the bytes equal the committed `openapi.json`. The document declares `openapi: 3.1.x`, every path starts with `/v1`, and the (method, path) set equals the registered routes. Fast-check varies the registration order of the route groups and checks the bytes stay equal.
  - _Requirements: 2.1, 2.2, 2.3, 3.1_
  - **Property 5: Generated OpenAPI equals the committed file**
  - **Validates: Requirements 2.1, 2.2, 2.3, 3.1**
  - Suggested subject: `test(contract): property test for deterministic OpenAPI generation`.

- [x] 23. Add the CI regenerate-and-diff step
  - File: `.github/workflows/ci.yml`.
  - Add one step after Test: run `pnpm --filter @poppy/contract generate:openapi`, then `git diff --exit-code -- core/packages/contract/openapi.json`, as two commands in one `run` block with no pipe on the exit path. The step fails when the committed file differs from the generated one by one byte.
  - Own commit. Run the generator locally and confirm `git diff --exit-code` passes before committing.
  - Proves: a route change that is not reflected in the committed document fails CI.
  - Suggested subject: `ci: fail when openapi.json differs from the generated document`.
  - _Requirements: 2.7_

- [x] 24. Add the rating checks after the rating-engine merge
  - BLOCKING PRECONDITION: do not start this task until `engine/rating-engine` has merged into the branch this spec works on. If `RatingRecord`, `AttemptEntry`, `RatingResult`, `RatingInput`, `RatingInputError` and `SeedCommitmentError` are not exported by the engine, stop and report.
  - Files: `core/packages/contract/test/rating.types.test.ts`, `src/errors/to-problem.ts`, `test/to-problem.test.ts`, `test/to-problem.property.test.ts`, and `openapi.json` only if it changes.
  - Type-only tests (server entry imported as types under `test/`). The comparison ignores only the `readonly` modifier: a `DeepMutable<T>` helper removes `readonly` at every depth, arrays included, and the schema types are compared with `DeepMutable` of the engine types. The `records` item schema of `recompute` equals `DeepMutable<RatingRecord>`. The `attempts` item schema equals `DeepMutable<Omit<AttemptEntry, 'attemptNumber'>> & { attemptNumber: 1 | 2 }` and is assignable to `DeepMutable<AttemptEntry>`: the contract narrows `attemptNumber` to 1 or 2, which the engine refuses at runtime with `not-1-or-2`. `RatingResultSchema` equals `RatingResult`, and `z.infer` of `recompute` is assignable to `Omit<RatingInput, 'hash'>`. One negative check proves the helper is not vacuous: a type with `workflowId: number` does not equal `DeepMutable<RatingRecord>`.
  - Add the `RatingInputError` and `SeedCommitmentError` rows to `toProblem`, both `internal-error`, with table tests. Extend the Property 12 test (task 11) to cover the two new codes. The totality test now runs over the engine's extended `ENGINE_ERROR_CODES`.
  - Regenerate `openapi.json` and commit it only if it changes.
  - Proves: the verdict schemas equal the rating engine's types and the mapping stays total.
  - Suggested subject: `feat(contract): check rating types and map rating errors`.
  - _Requirements: 8.10, 17.3_

## Not covered by this spec

- Property 10 (round operation time and stored state), Property 11 (idempotency) and Property 13 (no problem body or log line holds a sentinel) belong to the `services/api` spec, because they need handlers, middleware and a store.
- Property 15 (creator output holds no body of a set that is not retired) is PLANNED for the creator spec. Property 16 (webhook events apply once) is PLANNED for the payments spec. Property 17 (browser verification equals the server bytes) is PLANNED until the rating merge and the arena-web verify screen exist.
- Split of properties between this spec and `services/api`:
  - Property 3: schema strictness is here (task 17). The HTTP 422 response and no side effect are in `services/api`.
  - Property 8: the schemas hold no tally here (task 18). The live body, equal for every choice, is in `services/api`.
  - Property 9: the verdict schema gate is here (task 19). The 404 for an open, closed or unknown round is in `services/api`.
  - Property 14: detection of an injected key is here (task 20). The replacement of the response with `internal-error` is in `services/api`.
- Requirements handled only at handler level and left to `services/api`: 2.8, 4.4 to 4.6, 4.8 to 4.11, 5.8 to 5.11, 5.14, 6.2 to 6.9 (the HTTP behavior), 7.1 at runtime, 9.4 to 9.7, 10.5, 10.6, 10.13 and 10.14 at runtime, 11, 12, 13.2 to 13.9, 14.1, 14.3 to 14.5, 15 and 17.5. Requirement 3.2 to 3.5 (additive-only checks and `oasdiff`) is PLANNED. Requirement 16 is PLANNED for the payments spec.

## Notes

- Every task is one commit, with its own tests passing first. Tasks run in numeric order, so every dependency points to a lower-numbered task.
- Each property-test task carries a `**Property N: <name>**` line and a `**Validates: Requirements ...**` line, matching design.md.
- The dependency graph below groups tasks into logical waves by the files and functions each task uses. It does not allow two commits at once in one working tree; commits still land in numeric order.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2", "3"] },
    { "id": 2, "tasks": ["4", "6", "9"] },
    { "id": 3, "tasks": ["5", "7", "8", "10"] },
    { "id": 4, "tasks": ["11", "12", "13"] },
    { "id": 5, "tasks": ["14"] },
    { "id": 6, "tasks": ["15", "16", "17", "18", "19", "20"] },
    { "id": 7, "tasks": ["21"] },
    { "id": 8, "tasks": ["22", "23"] },
    { "id": 9, "tasks": ["24"] }
  ]
}
```
