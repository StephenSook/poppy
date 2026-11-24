# Implementation Plan

## Overview

Every task is required and is one commit. Every task ends with its own tests passing before the commit, and every property-test task uses fast-check with `numRuns` of at least 100 and the tag `Feature: rating-engine, Property <N>`. All code lives in `core/packages/engine` unless a task says otherwise. The engine does no I/O: no network, no database, no clock and no `Math.random`. Every test fixture is labelled synthetic in its source. Rating source goes under `src/rating/`. The purity exact-math rule lands first, so every later rating file is linted. The property guard lands after the last property task, because it fails until all 10 properties exist.

## Tasks

- [x] 1. Add the purity/exact-math rule
  - In `tools/purity`, add the `purity/exact-math` rule in `rule.ts`. It reports `Math.log`, `Math.log1p`, `Math.log2`, `Math.log10`, `Math.exp`, `Math.expm1`, `Math.pow`, `Math.cbrt`, `Math.hypot`, the trigonometric and hyperbolic members listed in design.md, the `**` and `**=` operators, and destructuring of any of those `Math` members. It never reports `floor`, `ceil`, `trunc`, `min`, `max`, `abs`, `sign`, `imul` or `sqrt`.
  - Add one fixture per banned member and operator, and one fixture with only allowed members, in `fixtures.ts`. Label them synthetic. Run them in `purity.test.ts`.
  - Wire the rule in `eslint.config.js` for `src/rating/**/*.ts`, excluding test files.
  - _Requirements: 11.2, 11.3, 11.4, 11.5_

- [x] 2. Add the rating error codes
  - Add `RatingInputError` and `SeedCommitmentError` to `ENGINE_ERROR_CODES` in `errors.ts`. Both carry details `{ field, reason }` only.
  - Update the `ENGINE_ERROR_CODES` tests to expect the nine codes and to check that the two new codes build errors with only `field` and `reason`.
  - _Requirements: 1.20, 2.2_

- [x] 3. Add the rating types and constants
  - Add `src/rating/types.ts` with `RatingResult`, `RatingRecord`, `AttemptEntry`, `RatingHashFn`, `BoundaryFlag`, `WinShare`, `RatingWorkflowEntry`, `RatingVerdict` and `RatingInput`, as in design.md. Import only from `../plan.js`, `../types.js` and `../errors.js`.
  - Add `src/rating/constants.ts` with `DEFAULT_RESAMPLE_COUNT` 1000, `MAX_RESAMPLE_COUNT` 100000, `GATE_PERCENTILES_BP` and `PERCENTILE_METHOD`.
  - Add unit tests for the constant values, the percentile basis points (250 and 9750, 125 and 9875) and the frozen shape.
  - _Requirements: 1.1, 1.9, 5.2, 5.3, 5.7, 6.1_

- [x] 4. Validate the input, plan, ids, attempts, resample count, seed, commitment and hash type
  - Add `src/rating/validate.ts` with `validateRatingInput`, covering the checks of Requirement 1 in order up to the hash-is-a-function check: input not an object, plan not an object or a missing field (checked before `validatePlan`, no default filled), `validatePlan` with its `PlanError` returned unchanged, `workflowIds`, `taskIds`, `attemptNumber`, `resampleCount` (absent gives 1,000), `seed`, `seedCommitment`, and `hash` `not-a-function`.
  - Read every field as an own data property with no getter call, and never mutate the input.
  - Put only `field` and `reason` in every error. Use the reason codes of the design.md table.
  - Add one synthetic unit test per reason code of these fields, each built to fail that check and no earlier one, plus tests that a `PlanError` is returned unchanged and that each of the six plan fields missing gives `plan` / `missing-field`.
  - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 1.10, 1.11, 1.12, 1.13, 1.20, 1.21_

- [x] 5. Add the seed commitment check
  - In `validate.ts`, after the hash-is-a-function check, call `hash(seed)` and compare it with the commitment as exact strings.
  - A hash that throws gives `RatingInputError` field `hash` reason `threw`. A hash that returns a non-string gives field `hash` reason `not-a-string`. A mismatch gives `SeedCommitmentError` field `seed` reason `commitment-mismatch`.
  - Add synthetic unit tests for the match, the mismatch, `threw` and `not-a-string`, and for the order: `threw` and `not-a-string` come after the `seedCommitment` check and before `commitment-mismatch`.
  - _Requirements: 1.13, 1.20, 1.21, 2.1, 2.2, 2.3, 2.4_

- [x] 6. Validate the Rating_Records
  - In `validate.ts`, after the commitment check, add the record checks in order: `record` `not-a-list`, then per-record `not-an-object` and `extra-field` (a side, token, seat id or voter identity), then `workflowId` `not-in-workflow-ids`, then `taskId` `not-in-task-ids`, then `result` `unknown-result`, then `countPerTaskWorkflow` `count-mismatch`. Check records in input order within each of the four per-record checks.
  - Read no record before the commitment check passes.
  - Add one synthetic unit test per reason code, each failing that check and no earlier one, and a test that a valid input returns a record count of workflows x tasks x counted ballots per task per workflow and leaves the input unchanged.
  - _Requirements: 1.14, 1.15, 1.16, 1.17, 1.18, 1.19, 1.20, 1.21, 1.22, 1.23, 7.2_

- [x] 7. Add scoring and the point win share with boundary flags
  - Add the scoring part of `src/rating/compute.ts`: sort workflow ids and task ids by code unit, compute `points[w][t]` with Half_Win_Points (2, 1, 0), and the point `WinShare` as integer numerator and denominator `2 x b x T`, with the flag derived from the integers alone (`lower` at 0, `upper` when equal, else `none`).
  - Use integer addition and multiplication only. No `Math.log`, no strength number.
  - Add synthetic unit tests for a mixed workflow, all `workflow` (flag `upper`), all `baseline` (flag `lower`), all `tie` (3/6, flag `none`), and every decisive record `workflow` with one `tie` (flag `none`).
  - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9, 3.10, 3.11, 3.12_

- [x] 8. Write the property test for Property 3: Exact win share and boundary flag
  - For any valid input and any workflow, assert the point numerator equals a direct recount of Half_Win_Points over that workflow's records, the denominator equals 2 x its record count, the fraction lies in [0, 1], and the flag is `upper` iff every record is `workflow`, `lower` iff every record is `baseline`, else `none`.
  - Tag: `Feature: rating-engine, Property 3`, `numRuns` of at least 100.
  - _Requirements: 3.2, 3.3, 3.4, 3.7, 3.8, 3.9, 3.12_
  - **Property 3: Exact win share and boundary flag**
  - **Validates: Requirements 3.2, 3.3, 3.4, 3.7, 3.8, 3.9, 3.12**

- [x] 9. Add the draw map and the resampling
  - Add `src/rating/draw.ts` with `drawTaskIndex` (rejection sampling on `nextUint32()` with `limit = 2^32 - (2^32 mod T)`, `index = u mod T`, never `nextInt`) and `drawMultiplicities` (resamples in ascending index, slots in ascending order, one `Int32Array` of multiplicities).
  - Extend `compute.ts` to turn multiplicities into one `Int32Array` of resample numerators per workflow over the fixed denominator `2 x b x T`, each sorted ascending numerically.
  - Build the generator through `random.ts` only. Export none of these internals from either entry point.
  - Add the hand-worked unit test of design.md: the scripted generator `0, 0, 0 | 0xFFFFFFFF, 1, 2, 2 | 3, 4, 5 | 2, 2, 1`, 13 calls, resample numerators `6, 1, 3, 1`, sorted `[1, 1, 3, 6]`. Add a test that `T = 1` rejects nothing and still makes one call per slot.
  - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8_

- [x] 10. Add the percentile and the gate
  - Add `src/rating/percentile.ts` with the Hyndman-Fan type 1 index: `k = ceil(bp x n / 10000)` in integers, 0-based index `k - 1`, and `rankFor` for the sorted numerators. Add `boundFor` returning a `WinShare` with its integer numerator, denominator and derived flag.
  - Add the gate `listed = 2 x lower.numerator > lower.denominator` from integers only.
  - Add unit tests of the `n = 1000` table: bp 250 gives index 24, 9750 gives 974, 125 gives 12, 9875 gives 987. Add tests for `n = 1` and `n = 4` (lower index 0, upper index 3) and for a gate exactly at one half (not listed) and just above (listed).
  - _Requirements: 4.9, 5.1, 5.2, 5.3, 5.4, 5.5, 5.7_

- [x] 11. Assemble computeWith and computeRatingVerdict
  - In `compute.ts`, add `computeWith(input, makeGenerator)` that validates, scores, draws, picks the bounds per workflow from that workflow's own records and the shared resamples, applies the gate, sorts the entries by workflow id and returns a frozen `RatingVerdict`. Add `computeRatingVerdict` that passes `random.ts`'s `createGenerator`.
  - Keep no state between calls, read no clock and offer no partial-round operation.
  - Add a unit test that a valid input returns `ok: true` with all fields of design.md.
  - Add known-answer tests: all won (listed, flags `upper`, for two different seeds), all lost (not listed, flags `lower`), all ties (point 3/6, flag `none`, not listed), and the hand-worked scripted-generator case, expecting lower 1/6 flag `none`, upper 6/6 flag `upper`, point 3/6 and not listed. Label every fixture synthetic.
  - _Requirements: 3.1, 3.12, 4.5, 4.9, 4.10, 4.11, 5.4, 5.6, 6.1, 6.3, 6.4, 7.1, 7.3, 7.4, 7.5_

- [x] 12. Write the property test for Property 1: Ordered validation and side-effect-free failure
  - For all Rating_Inputs, and for all ways of breaking the input at exactly one position in the Requirement 1.21 check order (input not-an-object, plan not-an-object or missing-field, `validatePlan`, then criteria 1.6, 1.7, 1.8, 1.10, 1.11, 1.12, 1.13, then Requirement 2, then 1.14, 1.15, 1.16, 1.17, 1.18, 1.19, records checked in input order within 1.15 to 1.18), assert the Rating_Engine returns exactly the error of that one check and no later check's error, even if the input also violates a later check.
  - Assert the generator-factory argument of `computeWith` is never called on any failing input. Pass a counting factory and assert zero calls.
  - Assert the returned error's details hold only `field` and `reason`, with no id, seed, commitment, hash output, result or count, and that the input is unchanged.
  - Cover a non-object input (including `null` and an array), a plan that is not an object, a plan with any one of the six fields missing (which `validatePlan` alone would default), and a `records` value that is not a list.
  - For all Rating_Inputs that satisfy every check, assert `ok: true` with a number of Rating_Records equal to `workflowsPerArena x tasksPerWorkflow x countedBallotsPerTaskPerWorkflow`.
  - Use the valid-input arbitrary of design.md and run against `computeWith` and `computeRatingVerdict`.
  - Tag: `Feature: rating-engine, Property 1`, `numRuns` of at least 100.
  - _Requirements: 1.2, 1.3, 1.5, 1.6, 1.7, 1.8, 1.10, 1.11, 1.12, 1.13, 1.14, 1.15, 1.16, 1.17, 1.18, 1.19, 1.20, 1.21, 1.22, 1.23_
  - **Property 1: Ordered validation and side-effect-free failure**
  - **Validates: Requirements 1.2, 1.3, 1.5, 1.6, 1.7, 1.8, 1.10, 1.11, 1.12, 1.13, 1.14, 1.15, 1.16, 1.17, 1.18, 1.19, 1.20, 1.21, 1.22, 1.23**

- [x] 13. Write the property test for Property 2: Seed commitment checked before any record is read
  - For any input that passes Requirement 1 through criterion 13 and any seed whose hash differs from the commitment, assert `SeedCommitmentError` with field `seed` and reason `commitment-mismatch`, and zero trap invocations on `records` wrapped in a counting `Proxy` before calling `computeWith`. For a matching seed, assert the check passes and computation proceeds.
  - Use the toy synthetic hash function, not real SHA-256.
  - Tag: `Feature: rating-engine, Property 2`, `numRuns` of at least 100.
  - _Requirements: 2.1, 2.2, 2.3_
  - **Property 2: Seed commitment checked before any record is read**
  - **Validates: Requirements 2.1, 2.2, 2.3**

- [x] 14. Write the property test for Property 4: Resample draws depend only on seed, task count and resample count
  - Wrap the generator in a call-counting, call-logging wrapper through the `makeGenerator` argument of `computeWith`. For two inputs with the same seed, `T` and `R` but different record results or order, assert identical logs and call counts.
  - Assert that a task drawn `k` times contributes all its records for every workflow exactly `k` times, and that two calls on one input give identical resamples and bounds.
  - Tag: `Feature: rating-engine, Property 4`, `numRuns` of at least 100.
  - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.6, 4.7, 4.10_
  - **Property 4: Resample draws depend only on seed, task count and resample count**
  - **Validates: Requirements 4.1, 4.2, 4.3, 4.4, 4.6, 4.7, 4.10**

- [x] 15. Write the property test for Property 5: Bounds and gate match an independent reference model
  - Build each resample as a literal list of records, compute each workflow's win share as a plain float, sort, pick the type 1 percentile by its own definition (smallest `v` with `count(values <= v) x 10000 >= bp x n`, integer comparison on the count), and map back to the integer numerator and denominator. Compare with `computeRatingVerdict` for lower and upper, for both attempt numbers.
  - Assert lower is at most upper per workflow, and `listed` iff `2 x lower.numerator > lower.denominator`.
  - Tag: `Feature: rating-engine, Property 5`, `numRuns` of at least 100.
  - _Requirements: 4.8, 4.9, 4.11, 5.2, 5.3, 5.4, 5.5_
  - **Property 5: Bounds and gate match an independent reference model**
  - **Validates: Requirements 4.8, 4.9, 4.11, 5.2, 5.3, 5.4, 5.5**

- [x] 16. Add the serializer and the parser
  - Add `src/rating/serialize.ts` with `serializeRatingVerdict` (fixed key order, `PLAN_FIELDS` order for the plan, no whitespace, no byte-order mark, strings by `JSON.stringify`, every number a non-negative safe integer by `String(n)`, UTF-8 via `TextEncoder`) and `parseRatingVerdict` (fatal `TextDecoder`, schema-directed reader, canonical string check, errors as `ValidationError` with `{ field, reason }`).
  - Parser reasons: `not-utf8` (field `bytes`), `missing-field`, `unknown-field`, `wrong-order`, `not-canonical-number`, `not-canonical-string`, `wrong-type`, `trailing-bytes`, plus refusal of a version other than 1 and a percentile method other than `hyndman-fan-1`.
  - Add the byte-for-byte test of the design.md example (seed `"abc"`, SHA-256 hex `ba7816bf...15ad`, three workflows, five resamples), and one unit test per parser reason.
  - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 6.9_

- [x] 17. Write the property test for Property 6: Serialization round-trips and the parser refuses every malformed variant it names
  - For any valid input, assert parse(serialize(verdict)) equals the verdict and serializing again gives identical bytes.
  - For each single mutation (remove a field, add an unknown field, swap two adjacent keys, rewrite an integer as `1.0`, `1e3`, `-0` or with a leading zero, change `version`, change `percentileMethod`, corrupt one byte to break UTF-8), assert an error naming the field (or `bytes`) and a reason code, never a verdict.
  - Tag: `Feature: rating-engine, Property 6`, `numRuns` of at least 100.
  - _Requirements: 6.1, 6.2, 6.5, 6.6, 6.7, 6.8_
  - **Property 6: Serialization round-trips and the parser refuses every malformed variant it names**
  - **Validates: Requirements 6.1, 6.2, 6.5, 6.6, 6.7, 6.8**

- [x] 18. Add recomputeRatingVerdict and the rating barrel
  - Add `recomputeRatingVerdict` in `compute.ts` or `serialize.ts`: `computeRatingVerdict` then `serializeRatingVerdict`, returning the same error on failure.
  - Add `src/rating/index.ts` exporting by name the four functions, the four constants and the nine public types. Export none of `computeWith`, `drawTaskIndex`, `drawMultiplicities`, `rankFor`. Use no `export *`.
  - Add unit tests: a valid input returns the bytes of the design.md example, an invalid input returns the validation error, and the barrel's export list matches the design.md list exactly.
  - _Requirements: 7.3, 9.1, 9.2_

- [x] 19. Write the property test for Property 7: Order invariance
  - For any valid input and any independent permutation of the records, the workflow ids, the task ids or the attempt entries, assert `recomputeRatingVerdict` returns byte-identical output, comparing every field.
  - Tag: `Feature: rating-engine, Property 7`, `numRuns` of at least 100.
  - _Requirements: 8.1_
  - **Property 7: Order invariance**
  - **Validates: Requirements 8.1**

- [x] 20. Write the property test for Property 8: Monotonicity
  - For any valid input, one workflow and one of its `baseline` or `tie` records, change that result to `workflow`. Assert the point, lower and upper win shares do not fall (compared over the unchanged denominator), every other workflow's entry is byte-identical, and a listed workflow stays listed.
  - Tag: `Feature: rating-engine, Property 8`, `numRuns` of at least 100.
  - _Requirements: 8.3, 8.4, 8.5, 8.6, 8.7_
  - **Property 8: Monotonicity**
  - **Validates: Requirements 8.3, 8.4, 8.5, 8.6, 8.7**

- [x] 21. Write the property test for Property 10: Workflow independence
  - For any valid input, one workflow `w` and any change to the results of any other workflow's records, assert `w`'s entry (point, lower, upper, flags and `listed`) is byte-identical before and after.
  - Tag: `Feature: rating-engine, Property 10`, `numRuns` of at least 100.
  - _Requirements: 5.6_
  - **Property 10: Workflow independence**
  - **Validates: Requirements 5.6**

- [x] 22. Export the rating names from the entry points
  - In `src/index.ts` and `src/browser.ts`, re-export the rating public values and types by name from `./rating/index.js`. Use no `export *`, and name no `random.js`, `Seed` or `SeededGenerator` in `browser.ts`.
  - In `browser.test.ts`, add the eight rating values to `BROWSER_VALUES` and the nine rating types to `BROWSER_TYPES`. Change the allowlists by rating names only.
  - Add the rating identity test: each rating value is `===` across `index.ts` and `browser.ts`, and the four internals are exported from neither. Keep the test that fails if any name banned by Requirement 9.4 is exported from the browser entry.
  - Update the `browser.ts` doc comment to list the four rating internals.
  - _Requirements: 9.1, 9.3, 9.4, 9.5, 9.10_

- [x] 23. Write the property test for Property 9: Same function, same bytes across entry points
  - For any valid input, assert `browser.recomputeRatingVerdict === index.recomputeRatingVerdict`, and that calling either gives byte-identical output.
  - Tag: `Feature: rating-engine, Property 9`, `numRuns` of at least 100.
  - _Requirements: 9.1, 9.2, 9.7_
  - **Property 9: Same function, same bytes across entry points**
  - **Validates: Requirements 9.1, 9.2, 9.7**

- [x] 24. Add the module-graph test
  - Add `src/rating/moduleGraph.test.ts`. Bundle the file `package.json` exports as `./browser` with esbuild (`bundle`, `platform: 'browser'`, `format: 'esm'`, `write: false`, `metafile: true`, `logLevel: 'silent'`), as `browserBundle.test.ts` does.
  - Normalise the `metafile.inputs` keys to forward slashes. Assert the rating modules are present, `src/random.ts` is present and imported only by `src/rating/compute.ts`, and none of `seeds.ts`, `sides.ts`, `tally.ts`, `translate.ts`, `heldout.ts`, `restore.ts`, `seats.ts` and `ballots.ts` is present.
  - _Requirements: 9.3, 9.6_

- [x] 25. Add the cross-runtime golden fixtures
  - Add synthetic rating fixtures to `crossRuntime.fixtures.ts`, using the file's toy hash function for the commitment. Regenerate `crossRuntime.golden.json` with `pnpm --filter @poppy/engine golden:update`; no other path rewrites it.
  - Make `crossRuntime.node.test.ts` and `crossRuntime.dom.test.ts` recompute each rating fixture and fail on any byte difference.
  - Add a comment in the cross-runtime test source stating that the dom test runs happy-dom on Node's V8, so the check is not evidence for other JavaScript engines, that the cross-engine guarantee is the integer-only arithmetic enforced by the exact-math rule, and that Chromium, WebKit and Firefox checks belong to the front-end end-to-end tests.
  - _Requirements: 9.7, 9.8, 9.9, 11.7_

- [x] 26. Add the Node timing harness
  - Add `tools/rating-bench/measure.ts`: a function taking `clock: () => number` and a `date` string argument. It builds synthetic inputs labelled synthetic for the default plan and the 6-workflow plan of Requirement 10 at 1,000 resamples, checks each plan with `validatePlan` and stops with an error naming the plan and the failed check if one is refused, calls `recomputeRatingVerdict` twice per plan, asserts identical bytes, and returns one entry per plan.
  - Add `tools/rating-bench/node.ts`, the only runner: it passes `performance.now` and a `--date` argument, records Node.js and `process.versions.v8`, and writes the entries.
  - Add `docs/rating-engine/verify-timing.md` with one row per plan marked PLANNED and no time stated, and "under 2 seconds on a laptop" labelled a target.
  - Add unit tests of `measure.ts` with a fake clock and a refused plan. No test asserts a wall-clock bound, and the engine source reads no clock.
  - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.7, 10.8, 10.9_

- [x] 27. Add the shared property-guard helpers and the rating guard
  - Add `tools/property-guard/scan.ts` with the shared helpers: comment stripping, tag counting, `numRuns` resolution through named constants (refusing an expression), and skip, only and todo detection including next-line and bracket-access forms. Add unit tests with synthetic fixtures for each helper.
  - Add `src/rating/propertyGuard.test.ts` with the test constant `RATING_PROPERTY_COUNT = 10`. It scans `src/` recursively and asserts each `Feature: rating-engine, Property N` for N from 1 to 10 is in exactly one file, no N above 10 appears, every tagged file is under `src/rating/`, every `fc.assert` has `numRuns` of at least 100, and no skip, only or todo variant exists.
  - This task lands after Property 10 exists, so the guard passes.
  - _Requirements: 11.8_

- [x] 28. Switch the arena-core property guard to the shared helpers
  - Change `src/propertyGuard.test.ts` to use `tools/property-guard/scan.ts`. This is a test-only change with no behavior change.
  - Add or keep fixture checks proving the guard still fails on a `numRuns` expression, on a value with `- 99` on the next line, on `it.skip`, on `it['skip']` and on `describe["only"]`.
  - _Requirements: 11.8_

- [x] 29. Final checkpoint - Ensure all tests pass
  - Run `pnpm typecheck`, `pnpm lint`, `pnpm test` and the text scan for the engine, each with no pipe on the exit path.
  - Confirm every rating test file has the synthetic label where it holds fixtures, the tag format `Feature: rating-engine, Property N` and `numRuns` of at least 100.
  - Make no commit unless something changed. Ask the user if questions arise.
  - Note: the sealed-text scan (`scan:sealed`) did not run, because no sealed task file exists yet. The founders write the sealed tasks later. This check is not a pass.
  - _Requirements: 11.4, 11.5, 11.6, 11.7, 11.8, 11.9_

## Notes

- Each task is one commit and ends with its own tests passing.
- Requirement numbers match the current requirements.md.
- The seed commitment, the hash function and every fixture in tests are synthetic; the toy hash stands in for `RatingHashFn` in property tests.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2"] },
    { "id": 2, "tasks": ["3"] },
    { "id": 3, "tasks": ["4"] },
    { "id": 4, "tasks": ["5"] },
    { "id": 5, "tasks": ["6"] },
    { "id": 6, "tasks": ["7"] },
    { "id": 7, "tasks": ["8"] },
    { "id": 8, "tasks": ["9"] },
    { "id": 9, "tasks": ["10"] },
    { "id": 10, "tasks": ["11"] },
    { "id": 11, "tasks": ["12"] },
    { "id": 12, "tasks": ["13"] },
    { "id": 13, "tasks": ["14"] },
    { "id": 14, "tasks": ["15"] },
    { "id": 15, "tasks": ["16"] },
    { "id": 16, "tasks": ["17"] },
    { "id": 17, "tasks": ["18"] },
    { "id": 18, "tasks": ["19"] },
    { "id": 19, "tasks": ["20"] },
    { "id": 20, "tasks": ["21"] },
    { "id": 21, "tasks": ["22"] },
    { "id": 22, "tasks": ["23"] },
    { "id": 23, "tasks": ["24"] },
    { "id": 24, "tasks": ["25"] },
    { "id": 25, "tasks": ["26"] },
    { "id": 26, "tasks": ["27"] },
    { "id": 27, "tasks": ["28"] },
    { "id": 28, "tasks": ["29"] }
  ]
}
```
