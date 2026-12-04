# Requirements Document

## Introduction

This spec adds `core/packages/runner` (`@poppy/runner`): the command-line tool that runs enrolled workflows and the plain-model baseline on sealed tasks through the Anthropic Message Batches API, stores the final output of each run exactly as returned, records each run, and charges every call against the one lifetime model-spend cap of 50 US dollars.

A workflow is an ordered list of steps. One live invocation runs all steps of every run in one process: it submits the batch for one step, polls until the batch ends, builds the next step from the replies just received, and repeats. Only the reply of the final step becomes a `runs` row. The voter route `runsFor` in `core/services/api/src/routes/voter.ts` serves a pair from the earliest `runs` row with `status = 'ok'` per workflow version and task, so an intermediate reply stored as a run would be shown to voters. Intermediate replies are therefore kept only in memory and in a state file outside the repo.

The Runner reads the tables defined by the data-model spec (`runs`, `model_budget_cap`, `model_budget_reservations`, `model_budget_settlements`, `model_budget_ledger`, `model_budget_adjustments`, `arena_envelopes`, `workflow_versions`, `tasks`) and the stored-output contract in `core/services/api/src/outputs.ts` (`StoredOutputRef`: `runId`, `key`, `hash`). The output store refuses any output whose bytes do not hash to `runs.output_hash`. The Runner therefore stores bytes so that `sha256Hex(text)` equals `output_hash`.

The Runner never prints or stores a task body, a key or a database URL in the repo or in a log. Sealed task text stays outside this repo (`structure.md`). Everything in this spec is PLANNED until it has run.

### Flagged for the founder

1. **Failed-run handling versus the data-model design.** `model_budget_ledger.run_id` is `NOT NULL` with a unique index, and the ledger amount check requires `> 0`. A run that was billed therefore cannot be settled as real spend without a `runs` row. Requirement 11 resolves this as the founder directed: a run that fails before any spend writes no `runs` row and releases its Reservation. A run that spent and then failed at a later step writes one `runs` row with status `'upstream-error'`, the last reply text it has (or the empty string) as its stored output, and its real cost. The API never serves a non-`'ok'` run.
2. **Last reply stored for an `upstream-error` run.** The founder rule says intermediate replies are never stored as outputs, and also says an `upstream-error` row stores the last reply text it has. This spec treats the second rule as the only exception: that text may be an intermediate reply, and it is stored only as the output of an `upstream-error` row that the API never serves.
3. **Lock privilege.** The cap check uses `SELECT ... FOR UPDATE` on `model_budget_cap`. Migration `0118_grant_model_budget_cap.sql` grants `poppy_round_operation` only `SELECT` on that table, and PostgreSQL requires `UPDATE` privilege for `FOR UPDATE`. The design phase must name the role the Runner connects as and, if needed, add a new grant migration (an applied migration is never edited).
4. **Shared helpers.** `canonicalJson` and `sha256Hex` live in `core/services/api/src`. The Runner must not import from a service, so the design phase must place equivalent shared helpers in a package both can import, with identical output.
5. **Input-token bound (founder decision 7).** The Envelope carries no maximum input size, so the Step_Worst_Case needs an input bound that can be computed before the call. Requirement 9 defines it as the counted tokens of the rendered request, obtained from `client.messages.countTokens` (free, not billed), with `{{previous}}` replaced by an empty string, plus the Envelope's `max_tokens` as the allowance for `{{previous}}`, because a previous reply can never exceed `max_tokens` output tokens. No UTF-8 byte count is used.
6. **Resume inputs.** The State_File holds replies and usage but no task body. `collect --state <file>` therefore also needs the same Workflow_Dir (or definition files), Task_Dir and `--envelope-hash` as the original run whenever a further step remains to be built. The design phase may choose to store task text in the State_File instead, which the founder should decide.
7. **Aggregated run figures.** `runs.input_tokens`, `runs.output_tokens` and `runs.wall_seconds` are the sums over all steps of the run, so they agree with the summed cost. The founder should confirm.
8. **Re-run after `upstream-error`.** The design phase must check whether `runs` has a uniqueness rule on workflow version and task that would block a later run once an `upstream-error` row exists.
9. **Plan_Mode and the key.** Counting tokens needs the API key and a network call, although the call is free. Requirements 5.9 and 6.7 are therefore narrowed: Plan_Mode reads the key only to count tokens, and makes no billable call. When no key is available, Plan_Mode refuses with a message that says the worst case cannot be counted. The founder should confirm.

## Glossary

- **Runner**: The `@poppy/runner` package and its command-line tool, `poppy-runner`.
- **CLI**: The command-line entry point of the Runner with the commands `plan`, `run`, `collect`, `budget` and `ref`.
- **Manifest**: The inputs of one invocation, read from files outside the repo: every Workflow_Definition file and every task file. It holds no id and no configuration file. Founder decision 2: the Runner needs no ids in config. Workflow versions and tasks are found in the database by hash (see Harness_Ref and Task_Commitment).
- **Workflow_Dir**: A directory, outside the repo, named on the command line, that holds one Workflow_Definition file per workflow. A list of definition files may be given in its place.
- **Task_Dir**: A directory, outside the repo, named by `--task-dir`, that holds one task file per task. The task text is the exact UTF-8 content of the file.
- **Baseline**: The plain-model definition `{ "steps": [ { "system": "", "user": "{{task}}" } ] }`, which passes the task alone. It is added to every task unless the caller turns it off. Its Harness_Ref is looked up the same way as any other.
- **Workflow_Definition**: The JSON object `{ "steps": [ { "system": string, "user": string }, ... ] }` with at least one step.
- **Step**: One element of `steps`. The Step index is its zero-based position.
- **Final_Step**: The Step with the highest Step index of a Workflow_Definition.
- **Placeholder**: The text `{{task}}` or `{{previous}}` inside a Step `user` string. `{{task}}` stands for the task text. `{{previous}}` stands for the reply of the preceding Step.
- **Run_Request**: One run: one workflow version (a Workflow_Definition or the Baseline) on one task, through all its Steps. The workflow version id and the task id come from database rows, never from a file.
- **Step_Batch**: One Message Batches API batch that holds the requests of all unfinished Run_Requests at one Step index.
- **Step_Reply**: The text returned for one Step of one Run_Request.
- **Envelope**: The frozen run settings of an arena, stored as `arena_envelopes.envelope` with its `envelope_hash`. It has exactly the fields `model`, `effort`, `max_tokens` and `output_instruction`.
- **Output_Instruction**: The Envelope field `output_instruction`.
- **Harness_Ref**: The value stored in `workflow_versions.harness_ref` and `runs.harness_ref`: the lowercase SHA-256 hex of the Canonical_JSON of the Workflow_Definition exactly as given.
- **Task_Commitment**: The lowercase SHA-256 hex of the exact UTF-8 bytes of the task text, stored as `tasks.commitment`.
- **Canonical_JSON**: JSON with keys sorted at every depth, no whitespace, and `undefined` members left out. It is the same algorithm as `canonicalJson` in `core/services/api/src/seed.ts`.
- **State_File**: A JSON file, stored outside the repo, at the path given by `--state`. It holds the Manifest hash (a hash over the sorted Harness_Refs and Task_Commitments, never text), the Envelope hash, for each Run_Request the run id, Reservation id, completed Step_Replies, per-Step usage and per-Step elapsed seconds, and for each Step_Batch its Step index and Batch_Id.
- **Model_Client**: The one interface through which the Runner talks to the Anthropic API. A fake implementation serves tests.
- **Rate_Table**: The single source file that holds the per-model, per-token-class prices in Micro_USD per million tokens (integers), with the source and date of the prices in a comment.
- **Micro_USD**: An integer count of one millionth of a US dollar.
- **Standard_Rate**: The Rate_Table price of a direct (non-batch) request.
- **Batch_Rate**: 50 percent of the Standard_Rate, applied to Message Batches API requests.
- **Step_Cost**: The Micro_USD charge for one Step of one Run_Request, computed from billed token counts and the Rate_Table, rounded up to a whole Micro_USD.
- **Run_Cost**: The sum of the Step_Costs of all Steps of one Run_Request that were billed.
- **Step_Worst_Case**: The Step_Cost of one Step if it uses its maximum input and maximum output tokens, priced at the Standard_Rate.
- **Run_Worst_Case**: The sum of the Step_Worst_Case values of every Step of one Run_Request.
- **Budget_Cap**: The single `model_budget_cap.cap_micro_usd` row: 50,000,000 Micro_USD, shared by all environments.
- **Reservation**: A `model_budget_reservations` row that sets aside the Run_Worst_Case of one Run_Request before its first model call.
- **Open_Reservation**: A Reservation with no `model_budget_settlements` row.
- **Settlement**: A `model_budget_settlements` row in state `settled` or `released`.
- **Spend**: The sum of `model_budget_ledger.amount_micro_usd` plus the sum of `model_budget_adjustments.amount_micro_usd`, across all environments.
- **Output_Store**: The place the Runner writes output text: an S3 bucket, or a local directory named by `OUTPUT_DIR` in tests.
- **Output_Key**: The content-addressed storage key of an output, stored as `runs.output_s3_key`.
- **Output_Hash**: `sha256Hex(text)` of the exact output text, stored as `runs.output_hash`.
- **Live_Mode**: Execution that sends billable requests to the Anthropic API. It is on only when the user passes `--live`.
- **Plan_Mode**: The default mode of `run`. It performs no billable call and writes nothing.
- **Direct_Mode**: The `--direct` smoke mode that sends individual requests through the Messages API instead of a Step_Batch.
- **Refusal**: A model response whose stop reason is `refusal`.
- **Batch_Id**: The Anthropic identifier of a Step_Batch.
- **Poll_Interval**: 20 seconds.
- **Wait_Limit**: The longest time the Runner polls one Step_Batch before it stops waiting. The default is 90 minutes, and `--max-wait-minutes` sets another value.
- **Repo_Tree**: The repository working tree. A path is inside it when its fully resolved path, after following symbolic links, lies under the repository root.

## Requirements

### Requirement 1: CLI commands

**User Story:** As a founder, I want one command-line tool with five commands, so that I can plan, run, collect, audit spend and check seed inputs from a terminal.

#### Acceptance Criteria

1. THE CLI SHALL provide the commands `plan`, `run`, `collect`, `budget` and `ref`.
2. THE CLI SHALL parse its arguments with `node:util` `parseArgs`.
3. WHEN the CLI receives an unknown command or an unknown option, THE CLI SHALL print a usage message and exit with a non-zero status.
4. THE CLI SHALL exit with status 0 only when the requested command completed.
5. THE CLI SHALL write its logs without any prompt, task body, Step_Reply, API key or database URL.

### Requirement 2: Envelope-driven settings and request building

**User Story:** As a founder, I want every call built from the arena envelope and the workflow steps by fixed rules, so that every workflow in a round runs under the same pre-registered conditions.

#### Acceptance Criteria

1. WHEN the CLI starts `plan` or `run`, THE Runner SHALL load from the database the Envelope whose `envelope_hash` is given by `--envelope-hash`.
2. IF the loaded Envelope does not have exactly the fields `model`, `effort`, `max_tokens` and `output_instruction`, THEN THE Runner SHALL refuse the Manifest and report the field mismatch.
3. IF the Envelope names a model other than `claude-sonnet-5-5`, THEN THE Runner SHALL refuse the Manifest and report the mismatch.
4. IF no Envelope matches the Manifest, THEN THE Runner SHALL refuse the Manifest and report that the Envelope is missing.
5. THE Runner SHALL send every request, at every Step, with the Envelope's `model`, the Envelope's `effort` as `output_config.effort`, and the Envelope's `max_tokens`.
6. THE Runner SHALL send no sampling parameter (temperature, top_p or top_k) and no request setting other than those in criterion 5, the Step system text and the Step user text.
7. THE Runner SHALL build the user message of each Step from the Step `user` string by replacing every `{{task}}` with the task text and every `{{previous}}` with the Step_Reply of the preceding Step, in one pass so that replaced text is never searched again for Placeholders.
8. IF the `user` string of the first Step contains `{{previous}}`, THEN THE Runner SHALL refuse that Workflow_Definition and report the Step index.
9. THE Runner SHALL build the system text of the Final_Step as the Step `system` string followed by a blank line and the Output_Instruction, and SHALL use the Output_Instruction alone when the Step `system` string is empty.
10. THE Runner SHALL use the `system` string of every Step other than the Final_Step without change.
11. WHEN the system text of a request is the empty string, THE Runner SHALL send the request with no `system` parameter.
12. THE Runner SHALL record the Envelope's `envelope_hash` in `runs.envelope_hash` and the Envelope's `model` and `effort` in `runs.model` and `runs.effort` for every run it records.

### Requirement 3: Workflow definitions, tasks and harness reference

**User Story:** As a founder, I want workflow definitions, task files and state files kept outside the repo and identified by hash, so that a run can be traced to its exact workflow definition without committing sealed text and without any id in a config file.

#### Acceptance Criteria

1. THE CLI SHALL read every Workflow_Definition file from a Workflow_Dir (or from a list of definition files) and every task file from the Task_Dir, all given on the command line. THE Runner SHALL read no id from any file.
2. IF the Workflow_Dir, a definition file path, the Task_Dir, a task file path or the State_File path is inside the Repo_Tree, THEN THE CLI SHALL refuse to read or write it and exit with a non-zero status.
3. THE Runner SHALL validate each Workflow_Definition against a strict Zod schema and report each invalid field with the file name and its JSON pointer. THE Runner SHALL refuse a task file that is not valid UTF-8 and two files that have the same Harness_Ref or the same Task_Commitment.
4. THE Runner SHALL compute each Harness_Ref as the lowercase SHA-256 hex of the Canonical_JSON of the Workflow_Definition exactly as given, namely the object `{ "steps": [...] }` with no field added, removed or reordered by the Runner, and each Task_Commitment from the exact UTF-8 text of its task file.
5. THE Runner SHALL find the workflow version by `workflow_versions.harness_ref` equal to the computed Harness_Ref, and the task by `tasks.commitment` equal to the computed Task_Commitment, and SHALL take `workflowVersionId` and `taskId` from those rows. THE Runner SHALL form one Run_Request for each Workflow_Definition and each task, and one for the Baseline and each task.
6. IF a Workflow_Definition (or the Baseline) has no `workflow_versions` row, or a task has no `tasks` row, THEN THE Runner SHALL refuse the run and report every such item by file name and hash (the Baseline by the label `(baseline)`), and SHALL print no task text. IF a hash matches more than one row, THEN THE Runner SHALL refuse the run and report the file name, the hash and the row count.
7. THE Runner SHALL include no task text and no definition text in any error or log line.
8. THE Runner SHALL record the verified Harness_Ref in `runs.harness_ref` for every run it records.
9. THE Runner SHALL resolve workflow versions by `harness_ref` within the Envelope's `arena_kind` (via `workflows.arena_kind`) and tasks by `commitment` within that `arena_kind` (via `task_sets.arena_kind`), and two matches inside one arena SHALL still refuse the run.

### Requirement 4: The ref command

**User Story:** As a founder, I want a command that prints the harness reference of a workflow definition and the commitment of a task file, so that I can check seed inputs before seeding.

#### Acceptance Criteria

1. WHEN `ref <definition.json>` is invoked, THE CLI SHALL print the Harness_Ref of the Workflow_Definition in that file, computed by the same function as in Requirement 3.
2. WHERE `--task <file>` is given, THE CLI SHALL also print the Task_Commitment of the exact UTF-8 text of that file.
3. THE CLI SHALL print no task text and no definition text in the output of `ref`.
4. IF the definition file path or the task file path is inside the Repo_Tree, THEN THE CLI SHALL refuse to read it and exit with a non-zero status.
5. IF the definition file is not a valid Workflow_Definition, THEN THE CLI SHALL report each invalid field with its JSON pointer and exit with a non-zero status.
6. WHEN `ref` is invoked, THE Runner SHALL read no API key, open no database connection, write no file and make no network call.

### Requirement 5: SDK pin and API key

**User Story:** As a founder, I want a pinned SDK and a controlled way to get the API key, so that a run is reproducible and no secret reaches a file.

#### Acceptance Criteria

1. THE Runner SHALL depend on `@anthropic-ai/sdk` at the exact version 1.11.0 with no range.
2. THE Runner SHALL depend on `@aws-sdk/client-ssm` at the exact version 3.1173.0 with no range.
3. THE Runner SHALL add no runtime dependency beyond `@anthropic-ai/sdk`, `@aws-sdk/client-ssm`, `@aws-sdk/client-s3`, the workspace packages `@poppy/db` and `@poppy/contract`, `zod`, and `drizzle-orm` at the exact version 0.45.4 that `@poppy/db` pins.
3a. THE Runner SHALL send every value in a database query as a bound parameter through drizzle-orm's `sql` template, with table and column names taken from the `@poppy/db` schema objects.
4. THE Runner SHALL reach the Anthropic API only through the Model_Client interface.
5. WHERE the environment variable `ANTHROPIC_API_KEY` is set, THE Runner SHALL use its value as the API key.
6. WHERE `ANTHROPIC_API_KEY` is not set, THE Runner SHALL read the SSM parameter `/poppy/anthropic-api-key` with decryption and use its value as the API key.
7. IF neither source yields a key in Live_Mode, THEN THE Runner SHALL exit with a non-zero status and report that no key is available, without naming any key value.
8. WHEN the Final_Step of a Run_Request returns a Refusal, THE Runner SHALL record the run with status `'model-refused'` and the response text exactly as returned.
9. WHILE the Runner is in Plan_Mode, THE Runner SHALL read the API key only to make the token-count calls of Requirement 9.6.

### Requirement 6: Plan mode and live mode

**User Story:** As a founder, I want `run` to be a dry run unless I say `--live`, so that no command spends money by accident.

#### Acceptance Criteria

1. WHEN `run` is invoked without `--live`, THE Runner SHALL execute in Plan_Mode.
2. WHILE the Runner is in Plan_Mode, THE Runner SHALL send no billable request to the Anthropic API.
3. WHILE the Runner is in Plan_Mode, THE Runner SHALL write no database row, no Output_Store object and no State_File.
4. WHILE the Runner is in Plan_Mode, THE Runner SHALL print the Step count per workflow version, the Step_Batch count, the Run_Request count, the sum of the Run_Worst_Case values (the total to be reserved), the current Spend and the remaining cap.
5. WHEN `plan` is invoked, THE CLI SHALL behave as `run` in Plan_Mode and SHALL accept no `--live` option.
6. WHEN `run --live` is invoked, THE Runner SHALL execute in Live_Mode.
7. THE Runner SHALL read no live credential in Plan_Mode other than the API key for token counting, and IF no key is available, THEN THE Runner SHALL refuse Plan_Mode and report that the worst case cannot be counted.

### Requirement 7: One-process multi-step execution

**User Story:** As a founder, I want one live invocation to run every step of every run, so that I do not stitch steps together by hand and only the final reply becomes a run.

#### Acceptance Criteria

1. WHEN `run --live` is invoked without `--direct`, THE Runner SHALL submit the requests of all unfinished Run_Requests at Step index 0 as one Step_Batch.
2. WHEN the Runner has created a Step_Batch, THE Runner SHALL print its Batch_Id and SHALL write it to the State_File before polling.
3. WHILE a Step_Batch has not ended, THE Runner SHALL poll it at the Poll_Interval.
4. WHEN a Step_Batch has ended and a Run_Request has a further Step, THE Runner SHALL build the request of the next Step from the Step_Replies just received and submit all such requests as the Step_Batch of the next Step index.
5. THE Runner SHALL submit the Step_Batch for Step index N+1 only after the Step_Batch for Step index N has ended and its results are in the State_File.
6. THE Runner SHALL create each Step_Batch with the SDK option `maxRetries` set to 0.
7. IF a Step_Batch has not ended when the Wait_Limit is reached, THEN THE Runner SHALL keep every Reservation open, leave the State_File current, and exit with the status that tells the caller the work is still in progress.
8. IF a batch create call fails with a network error or an error response, THEN THE Runner SHALL call batch create no further time, settle every affected Run_Request under Requirement 11 and exit with a non-zero status.
9. IF the State_File shows that a batch create call for a Step index was started and holds no Batch_Id for it, THEN THE Runner SHALL create no batch for that Step index, report that the batch state is unknown, and exit with a non-zero status.
10. THE Runner SHALL hold the Step_Replies of every Run_Request only in memory and in the State_File until the Final_Step ends, and SHALL write no `runs` row and no Output_Store object for a Step_Reply of a Step other than the Final_Step, except as Requirement 11 states.
11. WHERE `--direct` is given with `--live`, THE Runner SHALL send each Step request of each Run_Request through the Messages API in place of a Step_Batch, in Step order.
12. IF `--direct` is given and the run plan holds more than 2 Run_Requests, THEN THE Runner SHALL refuse the run before any call.
13. IF `--direct` is given without `--live`, THEN THE Runner SHALL execute in Plan_Mode.
14. WHERE `--direct` is given, THE Runner SHALL price each Step at the Standard_Rate.

### Requirement 8: State file and resume

**User Story:** As a founder, I want a state file kept outside the repo and a `collect --state` command, so that a crash or a timeout never loses paid replies and never resubmits a finished step.

#### Acceptance Criteria

1. WHEN `run --live` is invoked, THE CLI SHALL require the option `--state <file>` and SHALL refuse to start without it.
2. THE Runner SHALL write the State_File atomically, so that a crash leaves either the previous complete content or the new complete content.
3. WHEN a Step_Batch ends, THE Runner SHALL write its Step_Replies and per-Step usage to the State_File before it submits the next Step_Batch or writes any database row for the run.
4. THE Runner SHALL write no task body, API key or database URL to the State_File.
5. WHEN `collect --state <file>` is invoked, THE Runner SHALL load the State_File and continue from the first Step of each Run_Request that has no recorded result.
6. WHEN `collect --state <file>` resumes, THE Runner SHALL create no Step_Batch for a Step whose results are already in the State_File.
7. WHEN `collect --state <file>` finds a Step_Batch with a Batch_Id and no results, THE Runner SHALL read that batch and, WHILE it has not ended, poll it at the Poll_Interval until the Wait_Limit.
8. WHEN `collect --state <file>` needs to build a further Step, THE CLI SHALL require the same Workflow_Dir (or definition files), Task_Dir and `--envelope-hash` as the original run and SHALL refuse to continue if the Manifest hash or the Envelope hash differs from the State_File.
9. IF the State_File is missing, unreadable or not valid against its Zod schema, THEN THE Runner SHALL exit with a non-zero status without calling the Anthropic API.
10. WHEN every Run_Request in the State_File has a `runs` row, THE Runner SHALL exit with status 0 and make no model call.

### Requirement 9: Cost in micro-USD

**User Story:** As a founder, I want every cost computed in integer micro-USD and rounded up, so that recorded spend never falls below real spend.

#### Acceptance Criteria

1. THE Rate_Table SHALL hold, in one source file, the founder-given Standard_Rate for `claude-sonnet-5-5` in Micro_USD per million tokens: input 2,000,000 (2.00 US dollars), output 10,000,000 (10.00), cache-read 100,000 (0.10) and cache-write 2,500,000 (2.50). The Rate_Table SHALL name its source as the Anthropic pricing page as cached on 2026-11-03.
2. THE Runner SHALL compute every Step_Cost as an integer count of Micro_USD.
3. THE Runner SHALL compute the Step_Cost as the sum over token classes of billed tokens times the price per million tokens, divided by 1,000,000, using integer arithmetic only, and round the total up to the next whole Micro_USD.
4. WHERE a Step is priced at the Batch_Rate, THE Runner SHALL apply 50 percent of the Standard_Rate to every token class, by dividing the same sum by 2,000,000, and round up once at the end.
5. THE Runner SHALL compute the Run_Cost as the sum of the Step_Costs of the Steps of that Run_Request that reported billed tokens.
6. THE Runner SHALL compute each Step_Worst_Case at the Standard_Rate from an output bound equal to the Envelope's `max_tokens` and an input bound equal to the counted tokens of the rendered request of that Step, obtained through the Model_Client from `client.messages.countTokens`, with every `{{previous}}` replaced by the empty string, plus the Envelope's `max_tokens` as the allowance for `{{previous}}`. THE Runner SHALL make the count call with the same `model`, system text and messages as the request it bounds, and SHALL use no UTF-8 byte count as an input bound.
7. THE Runner SHALL compute the Run_Worst_Case as the sum of the Step_Worst_Case values of all Steps of the workflow version.
8. THE Runner SHALL convert Micro_USD to the integer cents stored in `runs.cost_usd_cents` by rounding up.
9. IF the response reports a token count or a model that the Rate_Table cannot price, THEN THE Runner SHALL record no run for that Run_Request and SHALL report the unpriced response.

### Requirement 10: Budget ledger and cap

**User Story:** As a founder, I want a budget ledger that reserves before it spends and cannot be overrun by concurrent callers, so that the 50 US dollar lifetime cap holds across all environments.

#### Acceptance Criteria

1. WHEN the Runner starts a Run_Request in Live_Mode, THE Runner SHALL insert one Reservation of the Run_Worst_Case before the first billable call of that Run_Request.
2. WHEN the Runner inserts a Reservation, THE Runner SHALL read the `model_budget_cap` row with `SELECT ... FOR UPDATE` in the same transaction.
3. WHEN the Runner inserts a Reservation, THE Runner SHALL compute Spend plus the sum of Open_Reservation amounts plus the new Reservation amount in the same transaction.
4. IF Spend plus the Open_Reservation amounts plus the new Reservation amount exceeds the Budget_Cap, THEN THE Runner SHALL insert no Reservation for that Run_Request, send no request for it and exit with a non-zero status that reports the remaining cap.
5. WHEN the Runner records a run as `'ok'`, `'model-refused'` or `'upstream-error'` with a positive Run_Cost, THE Runner SHALL insert, in one transaction, the `runs` row, one `model_budget_ledger` row of the Run_Cost and one `model_budget_settlements` row in state `'settled'`.
6. WHEN a Reservation ends with no billed token, THE Runner SHALL insert one `model_budget_settlements` row in state `'released'` for that Reservation.
7. THE Runner SHALL insert at most one Settlement per Reservation.
8. THE Runner SHALL write each ledger and Settlement row once and SHALL never update or delete a row in `model_budget_reservations`, `model_budget_settlements`, `model_budget_ledger` or `model_budget_adjustments`.
9. THE Runner SHALL store the Run_Cost in `model_budget_ledger.amount_micro_usd` and the value of the `RUNNER_ENVIRONMENT` environment variable in `model_budget_ledger.environment`.
10. IF `RUNNER_ENVIRONMENT` is not set in Live_Mode, THEN THE Runner SHALL refuse to start the run.
11. WHEN `budget` is invoked, THE CLI SHALL print the Budget_Cap, Spend, the sum of Open_Reservation amounts and the remaining cap, each in Micro_USD and in US dollars, recomputed from the stored rows.
12. WHEN `budget` is invoked, THE Runner SHALL write no row.

### Requirement 11: Failed runs

**User Story:** As a founder, I want a failed run to release or settle exactly what was billed, so that the ledger matches real spend and the API never serves a partial run.

#### Acceptance Criteria

1. IF any Step of a Run_Request ends as errored, expired, canceled, refused before the Final_Step, or with no usable text, and no earlier Step of that Run_Request reported billed tokens, THEN THE Runner SHALL write no `runs` row for it and insert a `'released'` Settlement for its Reservation.
2. IF a Run_Request has billed tokens from at least one Step and a later Step fails, or a Step before the Final_Step ends as a Refusal or with no usable text after billing, THEN THE Runner SHALL record one `runs` row with status `'upstream-error'`, the real Run_Cost, and as stored output the last Step_Reply the run has or the empty string, and SHALL insert one ledger row and one `'settled'` Settlement in the same transaction.
3. IF the Final_Step of a Run_Request returns no usable text and a Refusal did not occur, THEN THE Runner SHALL record the run as `'upstream-error'` when billed tokens exist and as under criterion 1 when none exist.
4. THE Runner SHALL record no `runs` row with status `'ok'` for a Run_Request whose Final_Step returned no usable text.
5. THE Runner SHALL record a `runs` row with status `'ok'` or `'model-refused'` only from the Step_Reply of the Final_Step.
6. THE Runner SHALL leave a Run_Request without a `runs` row eligible for a later run, without editing any stored output.
7. WHEN the Wait_Limit is reached or the process stops before a Run_Request ends, THE Runner SHALL leave its Reservation open and write no Settlement for it.

### Requirement 12: Idempotent collect

**User Story:** As a founder, I want `collect` to be safe to run any number of times, so that a crash or a repeated command never double-charges, duplicates a run or resubmits a finished step.

#### Acceptance Criteria

1. WHEN `collect` is invoked, THE Runner SHALL read each unfinished Step_Batch of the State_File from the Anthropic API.
2. WHILE a Step_Batch has not ended after the Wait_Limit, THE Runner SHALL record no result for it and exit with a status that tells the caller the work is still in progress.
3. WHEN a Run_Request already has a `runs` row, THE Runner SHALL leave that row, its ledger row and its Settlement unchanged.
4. WHEN `collect --state <file>` is invoked twice or more for the same State_File whose Step_Batches have all ended, THE Runner SHALL leave the database, the Output_Store and the State_File content in the same state as after the first invocation, and SHALL make no batch create call.
5. THE Runner SHALL identify each Run_Request in every Step_Batch by one stable request identifier that is the same at every Step and maps one to one to a `runs.id`.
6. WHEN the Runner records a run, THE Runner SHALL insert the `runs` row, the ledger row and the Settlement in one transaction.
7. WHEN the Runner has written the output and the transaction commits, THE Runner SHALL leave no run recorded without its stored output.
8. IF a crash happens after an output is stored and before the transaction commits, THEN THE Runner SHALL, on the next `collect --state`, complete the missing rows from the same output and the State_File usage without a second charge.

### Requirement 13: Output storage

**User Story:** As a founder, I want each final output stored exactly as returned under a key derived from its content, so that stored outputs can be checked and are never edited.

#### Acceptance Criteria

1. THE Runner SHALL store the output text exactly as returned by the Model_Client, without trimming, normalizing or re-encoding.
2. THE Runner SHALL compute the Output_Hash as `sha256Hex(text)` of that exact text, using UTF-8 encoding, identical to `sha256Hex` in `core/services/api/src/deps.ts`.
3. THE Runner SHALL derive the Output_Key from the Output_Hash, so that equal text yields an equal key.
4. WHEN the Runner writes an object to S3, THE Runner SHALL send the S3 `PutObject` request with `IfNoneMatch` set to `'*'`.
5. IF S3 reports that the object already exists, THEN THE Runner SHALL read the stored object and accept it only if its SHA-256 equals the Output_Hash.
6. IF an existing stored object does not hash to the Output_Hash, THEN THE Runner SHALL stop that run without overwriting the object and report an integrity failure.
7. WHERE the environment variable `OUTPUT_DIR` is set to an absolute path, THE Runner SHALL write each output under that directory at the Output_Key in place of S3.
8. IF `OUTPUT_DIR` is set to a path that is not absolute or that is inside the Repo_Tree, THEN THE Runner SHALL refuse to start.
9. THE Runner SHALL store the Output_Key in `runs.output_s3_key` and the Output_Hash in `runs.output_hash`.
10. THE Runner SHALL ensure that a read of `runs.output_s3_key` through the `OutputStore` in `core/services/api/src/outputs.ts` returns text whose SHA-256 equals `runs.output_hash`.
11. THE Runner SHALL leave no task body, model output, Step_Reply or vote in the Repo_Tree.

### Requirement 14: Run rows

**User Story:** As a founder, I want each run row to carry what the data model requires, so that the API and the verdict can use it unchanged.

#### Acceptance Criteria

1. WHEN the Runner records a run, THE Runner SHALL insert one `runs` row with `id`, `workflow_version_id`, `task_id`, `envelope_hash`, `model`, `effort`, `harness_ref`, `input_tokens`, `output_tokens`, `cost_usd_cents`, `wall_seconds`, `output_hash`, `output_s3_key`, `status` and `created_at`.
2. THE Runner SHALL set `input_tokens` and `output_tokens` to the sums of the usage figures of all billed Steps of the run.
3. THE Runner SHALL set `wall_seconds` to the sum, over all Steps of the run, of the elapsed seconds from request submission to result receipt, with 3 decimal places.
4. THE Runner SHALL set the run status from the Final_Step response: `'ok'` for a completed response with text, `'model-refused'` for a Refusal, and `'upstream-error'` as Requirement 11 states.
5. THE Runner SHALL set `cost_usd_cents` from the Run_Cost.
6. THE Runner SHALL never update or delete a `runs` row.
7. THE Runner SHALL insert zero rows in `ballots`, `ballot_reveals`, `evaluations`, `verdicts` and any seeded vote table.

### Requirement 15: Database access

**User Story:** As a developer, I want the runner to use the shared database access and retry helper, so that DSQL serialization conflicts never lose a charge or duplicate one.

#### Acceptance Criteria

1. THE Runner SHALL open its database connection through `createDbClient` in `@poppy/db`, the same connection factory the services use.
2. THE Runner SHALL run every write transaction inside `withSerializationRetry` from `@poppy/db`.
3. THE Runner SHALL keep every write transaction idempotent, so that a retried transaction leaves one set of rows.
4. THE Runner SHALL keep every write transaction at or below 3,000 changed rows.
5. THE Runner SHALL read the database connection string only from the environment and SHALL never print it, log it or include it in an error message.
6. IF `withSerializationRetry` throws `RetryExhaustedError`, THEN THE Runner SHALL exit with a non-zero status and report that the database was busy, and SHALL keep every Reservation open and the State_File current for a later `collect --state`.
7. THE Runner SHALL use no trigger, no temporary table and no DDL.

### Requirement 16: Test approach

**User Story:** As a developer, I want the runner testable without spending money or touching a live API, so that the cap and the output rules are proven by tests.

#### Acceptance Criteria

1. THE Runner SHALL provide a fake Model_Client that returns scripted batch results, refusals, errors and token usage without any network call.
2. THE Runner SHALL run its automated tests against the fake Model_Client and a local `OUTPUT_DIR`.
3. THE Runner SHALL tag each property test with `Feature: model-runner, Property N`, where N is the property number.
4. THE Runner SHALL run each property test with `numRuns` of at least 100.
5. THE Runner SHALL contain a property test (Property 1) that, for any token counts and any rate, the computed Step_Cost is an integer, is at least the exact real-valued cost, and is less than the exact real-valued cost plus 1 Micro_USD.
6. THE Runner SHALL contain a property test (Property 2) that, for any Spend, any set of Open_Reservation amounts and any new Reservation amount, a Reservation is created if and only if Spend plus Open_Reservation amounts plus the new amount does not exceed the Budget_Cap.
7. THE Runner SHALL contain a property test (Property 3) that, for any sequence of settle, release and collect calls on one Reservation, at most one Settlement row exists for it.
8. THE Runner SHALL contain a property test (Property 4) that, for any workflow with one or more Steps and any interruption point between Steps, resuming with `collect --state` any number of times yields the same `runs` rows, ledger rows, Settlement rows, stored objects and State_File content as one uninterrupted run, with exactly one `runs` row per Run_Request holding only the Final_Step reply, with no batch create call for a Step that already had results, and with a ledger amount equal to the sum of the Step_Costs.
9. THE Runner SHALL contain a property test (Property 5) that, for any output text including empty text, multi-byte text and text with leading or trailing whitespace, the stored bytes equal the returned text and `Output_Hash` equals `sha256Hex` of that text.
10. THE Runner SHALL contain a property test (Property 6) that `plan` and `run` in Plan_Mode, for any Manifest, make zero billable calls to the Model_Client and write zero database rows, zero Output_Store objects and no State_File.
11. THE Runner SHALL contain a property test (Property 7) that, for any generated JSON value and any generated Workflow_Definition, the Runner's `canonicalJson`, `sha256Hex` and Harness_Ref return the same output as the copies in `core/services/api/src`.
12. THE Runner SHALL run no test against a live Anthropic endpoint, a production database cluster or a live Stripe key.
13. THE Runner SHALL pass `tsc` in strict mode and the workspace lint rules.
