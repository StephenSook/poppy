# Requirements Document

## Introduction

rating-engine turns the Verdict input of one complete arena-core Round into a listing decision per workflow: listed or not listed. It lives in `core/packages/engine`, for example under `src/rating/`, under the same rules as arena-core: pure TypeScript, no network access, no database access, no clock reads and no call to `Math.random`. The random seed and the hash function are passed in as arguments.

The Server computes the authoritative Rating_Verdict once, from a complete Round's Verdict input. Anyone may recompute the same Rating_Verdict in a browser, from the public export of the same Round, behind a "Verify" action. Both computations must give byte-identical serialized output for the same input. The Verify action may run in any JavaScript engine (for example V8 in Node.js and Chrome, or JavaScriptCore in Safari), so every value that decides the gate or enters the serialized record is computed with exact integer arithmetic and plain division, never with `Math.log` or `Math.exp`.

The model is Bradley-Terry, never Elo. Every ballot compares one workflow output with the plain model output on one task, and the plain model is the fixed reference with strength 0. So a workflow's Bradley-Terry strength is the log-odds of its own win share, and "the strength lower bound is above 0" is the same statement as "the win share lower bound is above 0.5". The interval is a task-clustered bootstrap, because tasks, not ballots, are shared across workflows in one Round.

To stop a Server from trying seeds until a borderline workflow is listed, the Verdict_Seed is bound by a Seed_Commitment published before the first Counted_Ballot. The Rating_Engine checks the commitment. When the commitment is made, where it is published and when the Verdict_Seed is released belong to the api-contract and data-model specs.

Out of scope: the gate calibration simulation and the choice of the percentile values (gate-calibration spec), HTTP routes (api-contract), storage and the public export format (data-model), the adapter that translates a VerdictRequestRecord into Rating_Records on the Server, and display text.

## Glossary

- **Rating_Engine**: The rating module of `core/packages/engine`, for example `src/rating/`.
- **Server**: As in arena-core: the trusted side that calls the Engine, stores records and holds the private mapping.
- **Round_Plan**: As in arena-core: the per-round counts (workflows per arena, tasks per workflow, counted ballots per task per workflow, seats, ballots per seat, tasks per workflow per seat). It holds counts, not ids.
- **Counted_Ballot**, **Task_Set**, **Verdict**, **Seeded_Generator**, **Counted_Round_Seed**: As in arena-core.
- **ArmResult**: As in arena-core (`translate.ts`): one of `workflow`, `baseline` or `tie`.
- **Rating_Record**: One input row: a task id, a workflow id and an ArmResult. It has no side, no Ballot_Token, no Seat id and no voter identity.
- **Rating_Input**: The input of one computation: the Round_Plan, the list of Workflow_Ids, the list of Task_Ids, the Rating_Records, the Attempt_Number of each workflow, the Resample_Count, the Verdict_Seed, the Seed_Commitment and the Hash_Function.
- **Workflow_Ids**: The ids of the Round's workflows, as non-empty strings.
- **Task_Ids**: The ids of the tasks in the Round's Task_Set, as non-empty strings.
- **Attempt_Number**: The integer 1 or 2: which of a workflow's two allowed attempts is being rated.
- **Resample_Count**: The number of Bootstrap_Resamples. An integer from 1 to 100,000. Default 1,000.
- **Verdict_Seed**: The seed of the bootstrap: a non-empty string, distinct from the Counted_Round_Seed, safe to publish after the Round is complete.
- **Seed_Commitment**: The string `Hash_Function(Verdict_Seed)`, published on the round card before the first Counted_Ballot.
- **Hash_Function**: A caller-supplied pure function from a string to a string, of the same shape as arena-core's `HashFn` in `heldout.ts`, so the Engine imports no crypto module.
- **Plain_Model**: The fixed reference arm, with Bradley_Terry_Strength 0.
- **Half_Win_Points**: The integer score of one Rating_Record for its workflow: 2 for `workflow`, 1 for `tie`, 0 for `baseline`. A tie is 1 of 2 half-wins for each side, so every count stays an integer.
- **Win_Share**: For one workflow and one set of Rating_Records, the exact fraction (sum of Half_Win_Points) / (2 x number of Rating_Records), held as an integer numerator and an integer denominator.
- **Bradley_Terry_Strength**: The log-odds of the Win_Share, log(w / (1 - w)), on the scale where the Plain_Model is 0.
- **Boundary_Flag**: One of `none`, `upper` or `lower`. `upper` means the Win_Share is exactly 1 and the strength is unbounded above; `lower` means the Win_Share is exactly 0 and the strength is unbounded below; `none` means the strength is finite.
- **Bootstrap_Resample**: One draw of Task_Ids with replacement, as many draws as there are Task_Ids. Each drawn task brings all of its Rating_Records for every workflow, once per time it is drawn.
- **Percentile_Method**: The one order-statistic method, named in design.md, that picks one Bootstrap_Resample's Win_Share as a percentile of the sorted resample Win_Shares.
- **Gate_Percentile**: The lower-bound percentile for an Attempt_Number: 2.5 for attempt 1, 1.25 for attempt 2.
- **Listed**: The outcome of a workflow whose Win_Share lower bound is strictly above 1/2.
- **Rating_Verdict**: The result of one computation and its one serialized byte form.
- **Rating_Input_Error**: A new EngineError code for a Rating_Input that does not match its plan or is malformed. Its details hold only `field` and `reason`, like arena-core's ValidationError details, and never echo an id or a value.
- **Seed_Commitment_Error**: A new EngineError code for a Verdict_Seed whose hash does not equal the Seed_Commitment. Its details hold only `field` and `reason`.

## Requirements

### Requirement 1: Rating Input Validation

**User Story:** As a founder, I want the rating input checked against the round's plan and ids before any statistic is computed, so that a mismatched or malformed input never produces a silent guess.

#### Acceptance Criteria

1. THE Rating_Engine SHALL accept a Rating_Input made of a Round_Plan, Workflow_Ids, Task_Ids, Rating_Records, one Attempt_Number per workflow id, an optional Resample_Count, a Verdict_Seed, a Seed_Commitment and a Hash_Function, and SHALL take no Round_State, no private mapping and no Round object.
2. IF the Rating_Input is not a non-null object, or is an array, THEN THE Rating_Engine SHALL return a Rating_Input_Error with field `input` and reason `not-an-object`.
3. IF the Round_Plan is not a non-null, non-array object that holds all six Round_Plan fields as own data properties, THEN THE Rating_Engine SHALL return a Rating_Input_Error with field `plan` and reason `not-an-object` or `missing-field`, and SHALL NOT pass the plan to `validatePlan`, so that no missing field is filled with a default.
4. THE Rating_Engine SHALL check the Round_Plan with arena-core's `validatePlan` and SHALL perform no plan arithmetic of its own.
5. IF `validatePlan` returns a PlanError, THEN THE Rating_Engine SHALL return that PlanError unchanged.
6. IF the Workflow_Ids are not an array of distinct non-empty strings whose length equals the Round_Plan's workflows per arena, THEN THE Rating_Engine SHALL return a Rating_Input_Error with field `workflowIds` and a reason code.
7. IF the Task_Ids are not an array of distinct non-empty strings whose length equals the Round_Plan's tasks per workflow, THEN THE Rating_Engine SHALL return a Rating_Input_Error with field `taskIds` and a reason code.
8. IF the Attempt_Numbers do not hold exactly one entry for each workflow id in Workflow_Ids, or any entry is not the integer 1 or the integer 2, THEN THE Rating_Engine SHALL return a Rating_Input_Error with field `attemptNumber` and a reason code.
9. WHEN the Resample_Count is absent, THE Rating_Engine SHALL use 1,000.
10. IF a supplied Resample_Count is not an integer from 1 to 100,000, THEN THE Rating_Engine SHALL return a Rating_Input_Error with field `resampleCount` and a reason code.
11. IF the Verdict_Seed is not a non-empty string, THEN THE Rating_Engine SHALL return a Rating_Input_Error with field `seed` and a reason code.
12. IF the Seed_Commitment is not a non-empty string, THEN THE Rating_Engine SHALL return a Rating_Input_Error with field `seedCommitment` and a reason code.
13. IF the Hash_Function is not a function, throws, or returns a value that is not a string, THEN THE Rating_Engine SHALL return a Rating_Input_Error with field `hash` and a reason code. A Hash_Function that is not a function SHALL be detected at this criterion's place in the order of criterion 21; a Hash_Function that throws or returns a value that is not a string SHALL be detected when the Seed_Commitment check of Requirement 2.1 calls it, so its error comes at that step, after the check of criterion 12 and before the `commitment-mismatch` error of Requirement 2.2.
14. IF the Rating_Records are not an array, THEN THE Rating_Engine SHALL return a Rating_Input_Error with field `record` and reason `not-a-list`.
15. IF a Rating_Record is not a non-null object, or has any own field other than its task id, workflow id and result, including a side, a Ballot_Token, a Seat id or a voter identity, THEN THE Rating_Engine SHALL return a Rating_Input_Error with field `record` and a reason code.
16. IF a Rating_Record's workflow id is not in Workflow_Ids, THEN THE Rating_Engine SHALL return a Rating_Input_Error with field `workflowId` and a reason code.
17. IF a Rating_Record's task id is not in Task_Ids, THEN THE Rating_Engine SHALL return a Rating_Input_Error with field `taskId` and a reason code.
18. IF a Rating_Record's result is not `workflow`, `baseline` or `tie`, THEN THE Rating_Engine SHALL return a Rating_Input_Error with field `result` and a reason code.
19. IF the number of Rating_Records for any pair of a workflow id and a task id differs from the Round_Plan's counted ballots per task per workflow, THEN THE Rating_Engine SHALL return a Rating_Input_Error with field `countPerTaskWorkflow` and a reason code.
20. THE Rating_Engine SHALL put no id, seed, commitment, hash output, result or count from the Rating_Input into the details or message of a Rating_Input_Error or a Seed_Commitment_Error.
21. IF a Rating_Input fails more than one check, THEN THE Rating_Engine SHALL return exactly one error: the first failing check in the order of criteria 2, 3, 5, 6, 7, 8, 10, 24, 11, 12, 13, then Requirement 2, then criteria 14, 15, 16, 17, 18, 19, with records checked in input order within each of criteria 15 to 18.
22. WHEN any check of this Requirement or of Requirement 2 fails, THE Rating_Engine SHALL compute no Win_Share, draw nothing from a Seeded_Generator and return no Rating_Verdict, and SHALL leave the Rating_Input unchanged.
23. FOR ALL Rating_Inputs that pass every check, the number of Rating_Records SHALL equal workflows per arena x tasks per workflow x counted ballots per task per workflow (invariant).
24. IF the Resample_Count multiplied by the number of Task_Ids is greater than 10,000,000, THEN THE Rating_Engine SHALL return a Rating_Input_Error with field `resampleCount` and reason `work-limit`, so that the table of draws a verdict needs stays within a size a server and a browser can hold and compute. The default plan with 20 tasks and 1,000 resamples is 20,000 draws, far below the limit.

### Requirement 2: Seed Commitment

**User Story:** As a buyer, I want proof that the verdict seed was fixed before any vote, so that nobody can try seeds until a borderline workflow is listed.

#### Acceptance Criteria

1. WHEN the checks of Requirement 1 up to criterion 13 pass, THE Rating_Engine SHALL compute `Hash_Function(Verdict_Seed)` and compare it with the Seed_Commitment as exact strings.
2. IF `Hash_Function(Verdict_Seed)` does not equal the Seed_Commitment, THEN THE Rating_Engine SHALL return a Seed_Commitment_Error with field `seed` and reason `commitment-mismatch`, before any Rating_Record is read and before any statistic is computed.
3. THE Rating_Engine's browser recompute SHALL run the same commitment check, against the published Seed_Commitment, through the same function the Server uses.
4. THE Rating_Engine SHALL leave to the api-contract and data-model specs when the Seed_Commitment is made, where it is published, and when the Verdict_Seed is released.

### Requirement 3: Exact Win Share and Bradley-Terry Estimate

**User Story:** As a buyer, I want each workflow's result against the plain model given by one named model with exact arithmetic, so that every browser gets the same numbers as the server.

#### Acceptance Criteria

1. THE Rating_Engine SHALL use the Bradley-Terry model with the Plain_Model as the fixed reference at strength 0, SHALL treat each Rating_Record as one comparison between its workflow and the Plain_Model on its task, and SHALL compute no Elo rating.
2. THE Rating_Engine SHALL score each Rating_Record with Half_Win_Points: 2 for `workflow`, 1 for `tie` and 0 for `baseline`.
3. THE Rating_Engine SHALL compute each workflow's point Win_Share from all of its Rating_Records as the integer numerator (sum of Half_Win_Points) and the integer denominator (2 x its number of Rating_Records), using only integer addition and multiplication.
4. WHERE a Win_Share is turned into a JavaScript number, THE Rating_Engine SHALL do it by one plain division of its integer numerator by its integer denominator.
5. THE Rating_Engine SHALL derive each Win_Share from the counts and never from a Bradley_Terry_Strength.
6. THE Rating_Engine SHALL derive each Bradley_Terry_Strength from its Win_Share and Boundary_Flag only.
7. IF a workflow's Win_Share is exactly 1 (every Rating_Record of that workflow is a `workflow` result), THEN THE Rating_Engine SHALL set the Boundary_Flag to `upper` and SHALL report the strength as unbounded above by that flag, with no numeric strength, no NaN, no Infinity and no thrown error.
8. IF a workflow's Win_Share is exactly 0 (every Rating_Record of that workflow is a `baseline` result), THEN THE Rating_Engine SHALL set the Boundary_Flag to `lower` and SHALL report the strength as unbounded below by that flag, with no numeric strength, no NaN, no Infinity and no thrown error.
9. IF a workflow's Win_Share is strictly between 0 and 1, including a workflow that wins every decisive ballot but has at least one tie, THEN THE Rating_Engine SHALL set the Boundary_Flag to `none`, and the strength SHALL be the finite log-odds of the Win_Share.
10. THE Rating_Engine SHALL order strengths as `lower` below every finite strength and every finite strength below `upper`, and SHALL use that order wherever strengths are compared.
11. THE Rating_Engine SHALL produce any numeric Bradley_Terry_Strength it puts in a Rating_Verdict by a method named in design.md that gives identical bytes in every JavaScript engine: either a pure-JavaScript log implemented in the Rating_Engine with only basic arithmetic, or no numeric strength in the record at all (the exact Win_Share and Boundary_Flag only, with the strength computed at display time).
12. FOR ALL Rating_Inputs that validate, every Win_Share SHALL lie in the closed interval [0, 1], and every reported strength SHALL be either finite with flag `none` or absent with flag `upper` or `lower` (invariant).

### Requirement 4: Task-Clustered Bootstrap Interval

**User Story:** As a founder, I want each workflow's interval to respect that tasks are shared across workflows, so that the interval is not overconfident about correlated comparisons.

#### Acceptance Criteria

1. THE Rating_Engine SHALL draw Resample_Count Bootstrap_Resamples.
2. WHEN one Bootstrap_Resample is drawn, THE Rating_Engine SHALL draw as many task slots as there are Task_Ids, each slot mapped to one index of the Task_Ids sorted in ascending code-unit order, with replacement.
3. WHEN a task is drawn into a Bootstrap_Resample k times, THE Rating_Engine SHALL include every Rating_Record of that task, for every workflow, k times in that Bootstrap_Resample.
4. THE Rating_Engine SHALL use the same Bootstrap_Resamples for every workflow, so that the resample at a given index holds the same drawn tasks for every workflow.
5. THE Rating_Engine SHALL build its Seeded_Generator from the Verdict_Seed through arena-core's generator in `random.ts`, and SHALL use no other source of randomness.
6. THE Rating_Engine SHALL draw the resamples in ascending resample index and, within one resample, in ascending slot order, and SHALL map generator output to a task index by one fixed method without modulo bias, named in design.md.
7. THE Rating_Engine SHALL make the drawn tasks of every Bootstrap_Resample, and the number of generator calls, depend only on the Verdict_Seed, the number of Task_Ids and the Resample_Count, and never on any Rating_Record's result or order.
8. THE Rating_Engine SHALL compute each workflow's Win_Share in each Bootstrap_Resample as an integer numerator over the fixed integer denominator 2 x counted ballots per task per workflow x number of Task_Ids.
9. THE Rating_Engine SHALL compute each workflow's interval bounds by applying the one Percentile_Method to that workflow's resample Win_Shares, sorted by integer numerator, so that each bound is the Win_Share of one Bootstrap_Resample and keeps its integer numerator and denominator.
10. WHEN the same Rating_Input is given twice, in the same or a different JavaScript engine, THE Rating_Engine SHALL return identical Bootstrap_Resamples and identical interval bounds (determinism).
11. FOR ALL Rating_Inputs that validate, each workflow's lower bound SHALL be at most its upper bound (invariant).

### Requirement 5: Listing Gate

**User Story:** As a buyer, I want a workflow listed only when its advantage over the plain model clears one fixed bar, so that a sale decision rests on one defined rule.

#### Acceptance Criteria

1. THE Rating_Engine SHALL use exactly one Percentile_Method, an order-statistic method named in design.md, for every bound of every workflow, on the Server and in the browser.
2. WHEN a workflow's Attempt_Number is 1, THE Rating_Engine SHALL take its lower bound at the 2.5th percentile and its upper bound at the 97.5th percentile.
3. WHEN a workflow's Attempt_Number is 2, THE Rating_Engine SHALL take its lower bound at the 1.25th percentile and its upper bound at the 98.75th percentile.
4. THE Rating_Engine SHALL report a workflow as Listed if and only if 2 x the integer numerator of its lower bound is strictly greater than that bound's integer denominator, which is the same as a lower-bound Win_Share above 1/2 and a lower-bound Bradley_Terry_Strength above 0.
5. THE Rating_Engine SHALL decide Listed from integers only, and never from a floating-point Win_Share, a Bradley_Terry_Strength or a Boundary_Flag.
6. THE Rating_Engine SHALL compute each workflow's entry from that workflow's own Rating_Records and the shared Bootstrap_Resamples, so that changing the results of another workflow's Rating_Records leaves the entry unchanged.
7. THE Rating_Engine SHALL treat the Gate_Percentile values 2.5 and 1.25 as fixed for this spec, and SHALL leave their choice and justification to the gate-calibration spec.

### Requirement 6: Rating Verdict Record and Deterministic Serialization

**User Story:** As a buyer, I want the verdict in one fixed form, so that a browser recompute can be checked against the server's result byte for byte.

#### Acceptance Criteria

1. WHEN a Rating_Input passes every check, THE Rating_Engine SHALL return one Rating_Verdict holding once at record level and first a `version` (the integer 1) and a `percentileMethod` (the name of the one Percentile_Method), then the Round_Plan, the Resample_Count, the Verdict_Seed and the Seed_Commitment, and one entry per workflow with its workflow id, Attempt_Number, Gate_Percentile, point Win_Share, lower and upper bound Win_Shares, the Boundary_Flag of each of those three, any numeric strengths allowed by Requirement 3.11, and its Listed outcome.
2. THE Rating_Engine SHALL hold every Win_Share in the Rating_Verdict as its integer numerator and integer denominator, and any other number in the single Number_Format named in design.md, which writes no exponent, no `-0`, no NaN and no Infinity.
3. THE Rating_Engine SHALL include no seed other than the Verdict_Seed and no secret in the Rating_Verdict.
4. THE Rating_Engine SHALL order the workflow entries by workflow id in ascending code-unit order.
5. WHEN the Rating_Engine serializes a Rating_Verdict, THE Rating_Engine SHALL write UTF-8 bytes with a fixed key order, no insignificant whitespace, no byte-order mark and no locale-dependent formatting.
6. THE Rating_Engine SHALL treat the serialized bytes as the stored and compared form, so that two Rating_Verdicts are equal if and only if their bytes are identical.
7. IF bytes given to the Rating_Engine's parser are not valid UTF-8, miss a field, hold an unknown field, break the fixed key order, hold a version other than 1, hold a percentileMethod other than the named Percentile_Method or hold a number outside the Number_Format, THEN THE Rating_Engine SHALL return an error naming the field and a reason code, and no Rating_Verdict.
8. FOR ALL Rating_Inputs that validate, parsing the serialized bytes SHALL give a Rating_Verdict equal to the original, and serializing that again SHALL give identical bytes (round-trip property).
9. THE Rating_Engine SHALL put no display text, label or screen wording in the Rating_Verdict.

### Requirement 7: Complete-Round Input Only

**User Story:** As a founder, I want a rating computed only from a complete round, so that a partial round can never produce a listing decision.

#### Acceptance Criteria

1. THE Rating_Engine SHALL compute a Rating_Verdict only from the full set of Counted_Ballots of a complete Round's Verdict input, as returned by arena-core's `requestVerdictInput` and translated by the Server.
2. WHEN a Rating_Input's counts per task and workflow differ from the Round_Plan, which is what any incomplete or partial round gives, THE Rating_Engine SHALL refuse it through the count check of Requirement 1.19.
3. THE Rating_Engine SHALL offer no operation that computes a running or partial Rating_Verdict.
4. THE Rating_Engine SHALL hold no state between calls, and each call SHALL depend only on its own Rating_Input.
5. THE Rating_Engine SHALL import neither `translateRecordedBallot` nor any private mapping; the translation from Choice to ArmResult stays with the Server caller.

### Requirement 8: Order Invariance and Monotonicity

**User Story:** As a founder, I want the verdict to depend only on the substance of the votes, and to move the right way when a workflow does better, so that the rating can be trusted.

#### Acceptance Criteria

1. FOR ALL Rating_Inputs that validate, permuting the Rating_Records, the Workflow_Ids, the Task_Ids or the entries of the Attempt_Numbers SHALL give byte-identical serialized Rating_Verdicts, with no field excluded from the comparison (invariance).
2. THE Rating_Engine SHALL read no side, because a Rating_Record has none, so no output can depend on which screen side a ballot was shown on.
3. FOR ALL Rating_Inputs that validate and any one Rating_Record whose result is `baseline`, changing that result to `workflow`, with everything else unchanged, SHALL NOT lower that workflow's point Win_Share, its lower bound or its upper bound, in the strength order of Requirement 3.10 as well (monotonicity).
4. FOR ALL Rating_Inputs that validate and any one Rating_Record whose result is `tie`, changing that result to `workflow`, with everything else unchanged, SHALL NOT lower that workflow's point Win_Share, its lower bound or its upper bound, in the strength order of Requirement 3.10 as well (monotonicity).
5. THE Rating_Engine SHALL rely on Requirement 4.7 for criteria 3 and 4: because the drawn tasks depend on the seed alone, a change raises the changed workflow's Win_Share in every Bootstrap_Resample or leaves it equal, so no order statistic can fall.
6. FOR ALL changes described in criteria 3 and 4, every other workflow's entry SHALL stay identical.
7. FOR ALL changes described in criteria 3 and 4, IF the changed workflow was Listed before, THEN it SHALL be Listed after.

### Requirement 9: Browser Recompute Entry Point

**User Story:** As a voter, I want to verify a round's verdict myself from public data, so that I do not have to trust the server's arithmetic.

#### Acceptance Criteria

1. THE Rating_Engine SHALL expose, from the browser entry point `@poppy/engine/browser`, a recompute operation that takes a Rating_Input built from the public export of a complete Round and returns the serialized Rating_Verdict.
2. THE browser recompute SHALL run the same validation, the same Seed_Commitment check and the same computation as the Server, through the same functions.
3. THE browser recompute MAY call arena-core's generator construction inside its module graph to build the Seeded_Generator from the Verdict_Seed.
4. THE browser entry point SHALL NOT export `createGenerator`, `resolveGenerator`, `countedRoundSeed`, `practiceSeed`, `createPracticeGenerator`, `buildSchedule`, `assignSides`, `buildPracticePair`, or any operation or type that takes or returns a Counted_Round_Seed or a SeededGenerator.
5. THE rating public names SHALL be added to the fixed allowlist of browser exports in `browser.test.ts`, and that test SHALL fail if any name in criterion 4 is exported from the browser entry point; the allowlist SHALL change only by rating-engine names.
6. THE bundle of the file that `package.json` exports as `./browser`, built with esbuild for the browser platform, SHALL reach `random.ts` only through the rating module, and SHALL reach none of `seeds.ts`, `sides.ts`, `tally.ts`, `translate.ts`, `heldout.ts`, `restore.ts`, `seats.ts` and `ballots.ts`.
7. WHEN the browser recompute and the Server compute from the same Rating_Input, THE Rating_Engine SHALL give byte-identical serialized Rating_Verdicts.
8. THE Rating_Engine SHALL add rating fixtures to the cross-runtime golden-file check used in the engine (`crossRuntime.golden.json` with its node and dom tests and `tools/golden-update.ts`): each fixture's serialized Rating_Verdict is in the golden file, each runtime test recomputes it and fails on any byte difference, and only the update tool rewrites the file.
9. THE Rating_Engine SHALL state in the cross-runtime test source that the dom test runs happy-dom on Node's V8, so the golden check is not evidence for other JavaScript engines; the cross-engine guarantee is the integer-only arithmetic of Requirement 11.2 to 11.4, enforced by the exact-math rule; recomputing a published Rating_Verdict in Chromium, WebKit and Firefox belongs to the front-end end-to-end tests, outside this spec.
10. THE Rating_Engine SHALL leave the public export format to the api-contract and data-model specs.

### Requirement 10: Performance Measurement

**User Story:** As a voter, I want the Verify action to run in a reasonable time, so that checking a verdict is practical.

#### Acceptance Criteria

1. THE Rating_Engine SHALL read no clock; any timing SHALL be done by a measurement harness outside the Rating_Engine source that calls the public recompute operation and reads the clock itself.
2. THE measurement harness SHALL measure one recompute at the default Round_Plan (3 workflows, 20 tasks per workflow, 8 counted ballots per task per workflow, 40 seats, 12 ballots per seat, 4 tasks per workflow per seat) at a Resample_Count of 1,000.
3. THE measurement harness SHALL measure one recompute at a 6-workflow Round_Plan (6 workflows, 20 tasks per workflow, 8 counted ballots per task per workflow, 80 seats, 12 ballots per seat, 2 tasks per workflow per seat) at a Resample_Count of 1,000.
4. IF `validatePlan` refuses either plan, THEN THE measurement harness SHALL stop with an error naming the plan and the failed check, and SHALL record no time for it.
5. THE measurement harness SHALL build its Rating_Inputs from synthetic records labelled synthetic, and SHALL never use real votes.
6. WHEN a measurement runs, THE measurement harness SHALL write one entry per plan to a file under `docs/` with the plan, the Resample_Count, the elapsed milliseconds, the JavaScript engine and version, a machine description, and a measurement date passed in as an argument, never read from the clock.
7. WHILE a plan has no recorded measurement, THE docs file SHALL mark that plan PLANNED and state no time.
8. THE docs file SHALL label "under 2 seconds on a laptop" as a target, and no test SHALL assert a wall-clock bound.
9. THE measurement harness SHALL run in Node.js only for this spec, and rows for other runtimes SHALL NOT be part of this spec.

### Requirement 11: Portability, Exact Arithmetic and Source Hygiene

**User Story:** As a developer, I want the rating module to run identically in every JavaScript engine and to stay free of app names and invented data, so that its numbers can be trusted and reused.

#### Acceptance Criteria

1. THE Rating_Engine SHALL make no network call, no database call, no clock read and no call to `Math.random`.
2. THE Rating_Engine SHALL call no `Math` function whose result an engine may round differently, including `Math.log`, `Math.exp`, `Math.pow` and the trigonometric functions, on any path that produces a gate decision or a serialized value.
3. THE Rating_Engine SHALL compute every gate value and serialized value with integer arithmetic within the safe-integer range, plain division, comparisons, and exact `Math` functions such as `Math.floor`, `Math.min`, `Math.max` and `Math.imul`.
4. THE Rating_Engine SHALL be covered by the existing purity rule in `tools/purity` and the existing text scan in `tools/text-scan`, and the purity rule SHALL be extended through this spec to flag the functions of criterion 2 in the rating module.
5. WHEN CI runs, THE purity rule and the text scan SHALL run as gates with no pipe on their exit path.
6. THE Rating_Engine SHALL contain no word from `docs/text-scan/app-words.json` in source, fixtures, tests or comments.
7. THE Rating_Engine SHALL contain no invented vote, run or result on any judged or user-facing path, and SHALL label every test fixture as synthetic in its source.
8. THE Rating_Engine's property tests SHALL use fast-check with numRuns of at least 100 and carry the tag "Feature: rating-engine, Property N".
9. THE Rating_Engine SHALL write the product name as `poppy`, lowercase.
