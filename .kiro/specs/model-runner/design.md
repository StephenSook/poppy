# Design Document

## Overview

`@poppy/runner` is a new workspace package at `core/packages/runner`. It is a command-line tool
(`poppy-runner`) with five commands - `plan`, `run`, `collect`, `budget`, `ref` - that executes
enrolled workflows and the plain-model baseline on sealed tasks through the Anthropic Message
Batches API, stores the final-step output of each run byte-for-byte, records one `runs` row per
completed or failed-but-billed Run_Request, and enforces the single 50 USD lifetime model-spend cap
across all environments.

A workflow is an ordered list of Steps. One `run --live` invocation runs every Step of every
Run_Request in one process: it submits the Step_Batch for Step index 0, polls at a 20-second
interval until the batch ends (or a configurable 90-minute Wait_Limit is reached), builds the
request for the next Step from the Step_Replies just received, and repeats until the Final_Step of
every Run_Request has ended. Only the Final_Step's reply becomes a `runs` row - intermediate
Step_Replies live only in memory and in a State_File kept outside the repo, so that `runsFor` in
`core/services/api/src/routes/voter.ts` (which serves the earliest `status = 'ok'` run per workflow
version and task) never sees an intermediate reply. `collect --state <file>` resumes a State_File
after a crash or a Wait_Limit timeout, continuing from the first Step of each Run_Request with no
recorded result.

The runner is a pure Node.js CLI. It never runs inside a Lambda and is never reached over HTTP. It
imports `@poppy/db` for its connection factory and retry helper, `@poppy/contract` for shared Zod
schemas and problem types, and the Anthropic and AWS SDKs named in Requirement 4. It does not import
anything from `core/services/api` or `core/services/worker`.

`core/` names no app. This package is shared infrastructure: both the design-arena and the
writing-arena rounds are run through the same `poppy-runner` binary, driven by different workflow and task directories.

### Flagged decisions carried into this design

The three items below were raised in requirements.md and are resolved here as concrete design
choices. Each is still flagged for the founder to confirm; nothing here is implemented or applied.

1. **Failed-run output fields (Requirement 11.2).** For the one `runs` row written on a billed failure
   (`status = 'upstream-error'`), `output_hash` and `output_s3_key` are populated from whatever
   response bytes exist, following the same hash-then-store path as a successful run - see
   [Failed Requests](#failed-requests-design) below. **Flagged for the founder**: confirm this
   treats a billed failure's partial/error text as a storable output like any other.
2. **Lock privilege (Requirement 10.2).** The runner connects to the database as `poppy_round_operation`,
   the same role the API services use for round-operation writes. That role holds only `SELECT` on
   `model_budget_cap` (migration `0118_grant_model_budget_cap.sql`), which is insufficient for
   `SELECT ... FOR UPDATE`. This design adds a new migration,
   `0156_grant_model_budget_cap_update_round_op.sql`, granting `UPDATE` on `model_budget_cap` to
   `poppy_round_operation`. **Flagged for the founder**: confirm the runner should share the
   `poppy_round_operation` role rather than get a dedicated role, and confirm the new grant.
3. **Shared helpers (`canonicalJson`, `sha256Hex`).** Equivalent implementations are added inside
   `core/packages/runner/src/hash.ts`, with no import from `core/services/api`. A pinning test
   (`test/hash.pin.test.ts`) imports both the runner's functions and the API's
   (`core/services/api/src/seed.ts#canonicalJson`, `core/services/api/src/deps.ts#sha256Hex`) and
   asserts identical output across generated inputs, so drift between the two copies is caught in
   CI. **Flagged for the founder**: this duplication is a deliberate, temporary cost to keep the
   runner's dependency graph free of `services/api`; moving both functions into a shared package
   (e.g. a new `core/packages/hashing`) that both sides import would need a separate spec, since it
   changes a package boundary outside this one.

## Architecture

```
                         +-------------------------+
                         |   poppy-runner (CLI)     |
                         | plan | run | collect |    |
                         |     budget | ref          |
                         +------------+-------------+
                                      |
            +-------------------------+-------------------------+
            |                         |                         |
   +--------v--------+      +---------v---------+     +---------v---------+
   |  Manifest load   |      |   Budget ledger    |     |   Output store    |
   |  + validation     |      |  (reserve/settle/  |     |  (S3 or dir)       |
   |  + Harness_Ref     |      |   release)         |     |                    |
   +--------+--------+      +---------+---------+     +---------+---------+
            |                         |                         |
            |                +--------v--------+                |
            |                |  @poppy/db        |               |
            |                |  createDbClient   |               |
            |                |  withSerialization|               |
            |                |  Retry            |               |
            |                +-------------------+                |
            |                                                     |
   +--------v------------------------------------------------------v--------+
   |                 Per-Run_Request Step loop (in process)                 |
   |   Step 0 batch -> poll(20s, <=90min) -> Step 1 batch -> ... -> Final   |
   |   State_File updated after every ended Step_Batch                     |
   +--------+-----------------------------------------------------+--------+
            |                                                     |
   +--------v--------+                                   +--------v--------+
   |  Model_Client     |                                   |  State_File     |
   |  (countTokens,     |                                   |  (outside repo) |
   |   batches, direct) |                                   +-----------------+
   +--------+--------+
            |
   Anthropic Message Batches API / Messages API (--direct) / countTokens
```

Data flows in one direction per command:

- `plan` / `run` (Plan_Mode): Manifest → validation → Envelope lookup → per-Step token count via
  `countTokens` → cost projection → stdout. No billable call to Anthropic, no database write, no
  Output_Store write, no State_File write.
- `run --live`: Manifest → validation → Envelope lookup → one Reservation per Run_Request (summed
  Run_Worst_Case over all Steps) → **one in-process loop over Step index**: submit the Step_Batch
  for all unfinished Run_Requests at that Step index → poll at the 20-second Poll_Interval until the
  batch ends or the 90-minute (configurable) Wait_Limit is reached → write Step_Replies and usage to
  the State_File → build the next Step's requests from the Step_Replies just received → repeat until
  every Run_Request's Final_Step has ended → for each Run_Request, one transaction inserting the
  `runs` row (Final_Step reply only) + the summed-cost ledger row + the `'settled'` settlement, or
  (on a pre-spend failure) just a `'released'` settlement.
- `collect --state <file>`: load the State_File → resume the same per-Step loop from the first Step
  of each Run_Request with no recorded result, creating no Step_Batch for a Step whose results are
  already in the State_File → same one-transaction-per-Run_Request recording as above.
- `budget`: recompute cap, spend, open reservations, remaining cap from stored rows → stdout.
- `ref <definition.json> [--task <file>]`: compute and print the Harness_Ref (and, with `--task`,
  the Task_Commitment) → stdout only. No key read, no database connection, no network call, no file
  write.

## Module Layout

```
core/packages/runner/
  package.json                 # name: @poppy/runner, bin: poppy-runner
  tsconfig.json
  eslint.config.js
  src/
    cli.ts                     # parseArgs, command dispatch, process.exit codes
    commands/
      plan.ts                  # plan + run-in-Plan_Mode shared implementation
      run.ts                   # run (Plan_Mode or --live): one in-process loop over Step index,
                                #   per Run_Request, until every Final_Step has ended
      collect.ts                # collect --state <file>, idempotent resume from the State_File
      budget.ts                 # budget, read-only report
      ref.ts                     # ref <definition.json> [--task <file>]: print Harness_Ref /
                                  #   Task_Commitment only, no key, no db, no network call
    manifest/
      schema.ts                 # Zod schema for a Workflow_Definition (strict), JSON pointer helpers
      load.ts                   # read every definition file and every task file, path-outside-repo
                                  #   check, compute Harness_Ref and Task_Commitment, Manifest hash
      harness-ref.ts             # computeHarnessRef(workflow) using canonicalJson + sha256Hex
                                  #   over the exact object { "steps": [...] }
      validate.ts                # resolveRunPlan: finds workflow_versions by harness_ref and tasks
                                  #   by commitment, adds the Baseline, reports missing rows by file
                                  #   name and hash, returns ValidatedRunRequests
      render.ts                  # renders one Step's system/user text: Placeholder substitution,
                                  #   Output_Instruction appended to the Final_Step's system text,
                                  #   empty-system detection
    envelope/
      load.ts                    # load Envelope by envelope_hash; checks it has exactly
                                  #   model/effort/max_tokens/output_instruction and model is
                                  #   claude-sonnet-5-5
    model-client/
      types.ts                   # ModelClient interface, Run_Request/BatchResult types
      anthropic-client.ts         # live implementation over @anthropic-ai/sdk, maxRetries: 0,
                                   #   createStepBatch/pollBatch/sendDirect/countTokens
      fake-client.ts              # scripted in-memory implementation for tests
    pricing/
      rate-table.ts                # founder-given per-million-token Micro_USD rates (integers)
      cost.ts                      # computeCost, standard/batch rate application
      worst-case.ts                 # stepWorstCase: countTokens({{previous}} -> "") + max_tokens
                                     #   allowance for {{previous}}, runWorstCase: sum over Steps
    budget/
      ledger.ts                     # reserve (one Reservation per Run_Request, summed
                                     #   Run_Worst_Case over all Steps), settle, release
      report.ts                     # recomputed budget report for `budget` command
    state/
      schema.ts                      # Zod schema for the State_File
      store.ts                       # atomic read/write of the State_File (temp file + rename),
                                      #   path-outside-repo check
      resume.ts                      # finds, per Run_Request, the first Step with no result
    output-store/
      types.ts                      # OutputStore interface (write + read), mirrors api/outputs.ts
      s3-store.ts                    # S3 PutObject with IfNoneMatch: '*', integrity check on 409
      dir-store.ts                   # OUTPUT_DIR-backed store for tests and local smoke runs
      key.ts                          # deriveOutputKey(hash) - content-addressed key scheme
    db/
      secrets.ts                      # API key resolution: env var, then SSM parameter
      transactions.ts                  # thin wrappers composing withSerializationRetry + inserts
    hash.ts                            # canonicalJson, sha256Hex - runner-local, no api import
    logging.ts                         # log helpers that refuse prompt/task/key/DSN-shaped strings
    errors.ts                          # RunnerError subclasses, one per refusal reason
  test/
    *.test.ts                          # unit tests, one file per module above
    *.property.test.ts                 # property tests, tagged per Testing Strategy
    fixtures/
      manifests/                        # one small, non-sealed example Workflow_Definition for tests only
```

No file under `core/packages/runner` names `design-arena` or `writing-arena`. The package reads
whatever workflow and task directories it is given; arena identity lives entirely in the database
rows those hashes match and in `apps/*/arena.config.ts`, outside `core/`.

## Components and Interfaces

### CLI entry point (`src/cli.ts`)

```ts
import { parseArgs } from 'node:util';

export type Command = 'plan' | 'run' | 'collect' | 'budget' | 'ref';

export interface ParsedCli {
  readonly command: Command;
  readonly workflowDir?: string;      // Workflow_Dir (definition files), refused inside repo
  readonly workflowFiles?: readonly string[];   // or an explicit list of definition files
  readonly taskDir?: string;          // Task_Dir (one file per task), refused inside repo
  readonly envelopeHash?: string;     // --envelope-hash, for `plan` and `run`
  readonly statePath?: string;        // required by `run --live`, by `collect`, refused inside repo
  readonly live: boolean;
  readonly direct: boolean;
  readonly maxWaitMinutes: number;    // default 90, --max-wait-minutes overrides (Wait_Limit)
  readonly definitionPath?: string;   // `ref <definition.json>`
  readonly taskPath?: string;         // `ref --task <file>`
}

/**
 * Parses argv with node:util parseArgs. Throws CliUsageError (mapped to a printed usage
 * message and a non-zero exit) on an unknown command, an unknown option, or an option used
 * with the wrong command (e.g. --live on `plan`, satisfying Requirement 5.5).
 */
export function parseCli(argv: readonly string[]): ParsedCli;

/** Dispatches to the command module, returns the process exit code. Never throws. */
export async function main(argv: readonly string[]): Promise<number>;
```

`main` never lets an error escape uncaught: every command module returns a typed `Result`-like
outcome, and `main` maps `RunnerError` subclasses to exit codes and single-line, secret-free log
output per Requirement 1.5.

### Manifest and Harness_Ref (`src/manifest/*`)

```ts
export interface WorkflowStep {
  readonly system: string;
  readonly user: string;
}

/** The exact object the Harness_Ref is computed over - no field added, removed or reordered. */
export interface WorkflowDefinition {
  readonly steps: readonly WorkflowStep[];   // at least one Step
}

/** One definition file, read and validated. It holds no id. */
export interface LoadedDefinition {
  readonly file: string;                  // base name, for reports
  readonly definition: WorkflowDefinition;
  readonly harnessRef: string;            // computeHarnessRef(definition)
}

/** One task file, read exactly as UTF-8. */
export interface LoadedTask {
  readonly file: string;                  // base name, for reports
  readonly text: string;                  // never logged, never re-serialized into an error
  readonly commitment: string;            // sha256Hex(text), compared with tasks.commitment
}

/** The inputs of one invocation. No id and no configuration file. */
export interface Manifest {
  readonly definitions: readonly LoadedDefinition[];
  readonly tasks: readonly LoadedTask[];
  /** sha256Hex(canonicalJson({ harnessRefs: sorted, commitments: sorted })): no text, no file name. */
  readonly manifestHash: string;
}

/** A directory of definition files, or an explicit list of definition files. */
export type WorkflowSource = string | readonly string[];

/**
 * Reads every definition file and every task file (every regular file directly in each
 * directory). Refuses a path inside the repo working tree (3.2). Validates each definition
 * strictly and reports invalid fields by file name and JSON pointer (3.3). Refuses invalid UTF-8
 * and duplicates (3.3). Computes each Harness_Ref and Task_Commitment (3.4). Reads no id.
 */
export async function loadManifest(
  workflows: WorkflowSource,
  taskDir: string,
  repoRoot: string,
): Promise<Manifest>;

/**
 * SHA-256 hex of canonicalJson({ steps: workflowDefinition.steps }) - the Harness_Ref (3.4).
 * Takes exactly the `{ "steps": [...] }` object as given; the Runner adds, removes and reorders
 * nothing. Shared by `loadManifest`, `resolveRunPlan` and the `ref` command (Requirement 4.1).
 */
export function computeHarnessRef(workflowDefinition: WorkflowDefinition): string;

/** Read access to the two tables, by hash. The real one wraps Drizzle. Tests inject a fake. */
export interface RunPlanDb {
  findWorkflowVersionIdsByHarnessRef(harnessRef: string): Promise<readonly string[]>;
  findTaskIdsByCommitment(commitment: string): Promise<readonly string[]>;
}

/** One workflow version on one task. Both ids come from database rows, never from a file. */
export interface ValidatedRunRequest {
  readonly workflowVersionId: string;
  readonly taskId: string;
  readonly definition: WorkflowDefinition;
  readonly harnessRef: string;            // recorded in runs.harness_ref (3.8)
  readonly taskText: string;
  readonly commitment: string;
  readonly isBaseline: boolean;
  readonly definitionFile: string;        // file name or "(baseline)", for reports
  readonly taskFile: string;
}

/**
 * Adds the Baseline (`baselineDefinition()`: one step, `{{task}}` alone) unless
 * `includeBaseline` is false, refuses `{{previous}}` in Step 0 (2.8), finds each workflow version
 * by `harness_ref` and each task by `commitment` (3.5), and returns one request per definition
 * per task. Every definition or task with no row, and every hash that matches more than one row,
 * is reported in one MissingReferenceError by file name and hash, never by body (3.6, 3.7).
 * Workflow versions are resolved by harness_ref within the envelope's arena_kind (via workflows.arena_kind) and tasks by commitment within that arena_kind (via task_sets.arena_kind); two matches inside one arena still refuse.
 */
export async function resolveRunPlan(
  db: RunPlanDb,
  manifest: Manifest,
  options: { readonly arenaKind: string; readonly includeBaseline?: boolean },
): Promise<readonly ValidatedRunRequest[]>;
```

### Request rendering (`src/manifest/render.ts`)

```ts
export interface RenderedStep {
  readonly system: string;              // '' when the Final_Step system is '' and the Output_Instruction is also '' (2.9)
  readonly user: string;
}

/**
 * Renders one Step's user text: replaces every `{{task}}` with the task text and every
 * `{{previous}}` with the prior Step's reply, in one left-to-right pass so replaced text is
 * never re-scanned for a Placeholder (2.7). Throws FirstStepPreviousError if Step index 0's
 * `user` string contains `{{previous}}` (2.8).
 */
export function renderUser(step: WorkflowStep, stepIndex: number, taskText: string, previousReply: string | undefined): string;

/**
 * Renders one Step's system text. For every Step except the Final_Step, returns the Step's
 * `system` string unchanged (2.10). For the Final_Step, returns `system + '\n\n' + outputInstruction`
 * when `system` is non-empty, or `outputInstruction` alone when `system` is the empty string (2.9).
 */
export function renderSystem(step: WorkflowStep, isFinalStep: boolean, outputInstruction: string): string;

/** Builds the full RenderedRequest for one Step of one Run_Request from the Envelope and the
 * rendered system/user text. Omits `system` entirely when `renderSystem` returns `''` (2.11);
 * always sets `effort` as `output_config.effort`, never a sampling parameter (2.5, 2.6). */
export function buildRenderedRequest(
  envelope: Envelope,
  step: WorkflowStep,
  isFinalStep: boolean,
  taskText: string,
  previousReply: string | undefined,
): RenderedRequest;
```

### The `ref` command (`src/commands/ref.ts`)

```ts
export interface RefResult {
  readonly harnessRef: string;
  readonly taskCommitment?: string;   // present only when --task was given
}

/**
 * Reads the definition file (and, with --task, the task file), refuses either path if it
 * resolves inside the Repo_Tree (4.4), Zod-validates the definition and reports each invalid
 * field by JSON pointer on failure (4.5), then returns computeHarnessRef(definition) and, with
 * --task, sha256Hex(exact UTF-8 bytes of the task file) as the Task_Commitment (4.1, 4.2).
 * Opens no database connection, reads no API key, writes no file, makes no network call (4.6),
 * and never includes task text or definition text in its return value or in any log line (4.3).
 */
export async function runRef(definitionPath: string, taskPath: string | undefined, repoRoot: string): Promise<RefResult>;
```

`cli.ts` prints `RefResult` as two lines (`harnessRef: <hex>` and, when present,
`taskCommitment: <hex>`) and exits 0; a validation or path failure exits non-zero per the
`CliUsageError`/`ManifestValidationError` mapping in [Error Handling](#error-handling).

### ModelClient interface (`src/model-client/types.ts`)

```ts
export interface TokenUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheWriteTokens: number;
  readonly cacheReadTokens: number;
}

export type RunOutcome =
  | { readonly kind: 'ok'; readonly text: string; readonly usage: TokenUsage }
  | { readonly kind: 'refused'; readonly text: string; readonly usage: TokenUsage }
  | { readonly kind: 'failed'; readonly reason: 'errored' | 'expired' | 'canceled'; readonly usage: TokenUsage };

export interface RenderedRequest {
  readonly model: string;
  readonly effort: string;             // sent as output_config.effort
  readonly maxOutputTokens: number;
  readonly system?: string;            // omitted entirely when the rendered system text is empty (2.11)
  readonly messages: readonly unknown[];
}

export interface StepBatchRequest {
  readonly stepIndex: number;
  readonly requests: readonly {
    readonly requestId: string;      // stable id, maps 1:1 to a future runs.id (12.5)
    readonly rendered: RenderedRequest;
  }[];
}

export interface BatchHandle {
  readonly batchId: string;
}

export type BatchStatus =
  | { readonly kind: 'in-progress' }
  | { readonly kind: 'ended'; readonly results: ReadonlyMap<string, RunOutcome> };

export interface CountTokensRequest {
  readonly model: string;
  readonly system?: string;
  readonly messages: readonly unknown[];
}

/**
 * The one interface through which the Runner talks to Anthropic (Requirement 5.4).
 * Implementations: AnthropicModelClient (live), FakeModelClient (tests).
 */
export interface ModelClient {
  createStepBatch(req: StepBatchRequest): Promise<BatchHandle>;
  pollBatch(batchId: string): Promise<BatchStatus>;
  sendDirect(req: StepBatchRequest['requests'][number]): Promise<RunOutcome>;
  /**
   * Wraps `client.messages.countTokens` (Requirement 9.6). Never billed, so it is the one
   * network call the Runner makes in Plan_Mode. Used by `worst-case.ts` with `{{previous}}`
   * replaced by the empty string; the `max_tokens` allowance for `{{previous}}` is added by the
   * caller, not by this call.
   */
  countTokens(req: CountTokensRequest): Promise<{ readonly inputTokens: number }>;
}
```

`AnthropicModelClient` wraps `@anthropic-ai/sdk` 1.11.0, passing `maxRetries: 0` on every batch
create call (Requirement 7.6), and sends no sampling parameter (Requirement 2.6). `FakeModelClient`
takes a script (a map from `requestId` to a `RunOutcome`, or a function of call order) and a
scripted `countTokens` response per rendered request, and asserts nothing itself - assertions live
in the tests that configure it.

### One-process multi-step loop (`src/commands/run.ts`, `src/commands/collect.ts`)

A workflow is an ordered list of Steps. `run --live` and `collect --state` share one loop that
advances every Run_Request through its Steps strictly in Step-index order, writing the State_File
after every ended Step_Batch and before any database write:

```ts
/**
 * Runs the full per-Run_Request loop in one process (Requirement 7):
 *   1. For each Run_Request with no State_File result at Step 0: reserve its Run_Worst_Case
 *      (the sum of every Step_Worst_Case of its workflow version, Requirement 10.1) in one
 *      Reservation, before any billable call.
 *   2. For stepIndex = 0, 1, 2, ...: build the request for every Run_Request still active at
 *      this Step (Envelope settings + rendered system/user text, Requirement 2), submit one
 *      Step_Batch (unless `--direct`, which calls sendDirect per request in Step order), poll
 *      at the 20-second Poll_Interval (Requirement 7.3) until the batch ends or the Wait_Limit
 *      (default 90 minutes, --max-wait-minutes) is reached.
 *   3. On end: write Step_Replies and usage to the State_File (atomically) before building the
 *      next Step or writing any database row (Requirement 8.3).
 *   4. When a Run_Request's Final_Step ends, classify its outcome (see Failed Requests, below)
 *      and record it: one `runs` row holding only the Final_Step reply, one ledger row of the
 *      summed Run_Cost over all billed Steps, and one `'settled'` settlement - or, if nothing
 *      was ever billed, one `'released'` settlement and no `runs` row - all in one transaction
 *      per Run_Request (Requirement 10.5-10.7).
 *   5. If the Wait_Limit is reached before a batch ends: leave every open Reservation and the
 *      State_File as they are, and return a status telling the caller the work is still in
 *      progress (Requirement 7.7, 11.7). No `runs` row, no ledger row and no settlement is
 *      written for a Run_Request that has not reached its Final_Step.
 *
 * `collect --state <file>` calls this same loop, first loading the State_File and skipping
 * straight to the first Step of each Run_Request with no recorded result (Requirement 8.5-8.6);
 * it creates no Step_Batch for a Step whose results are already in the State_File.
 */
async function runLoop(ctx: RunContext): Promise<RunLoopStatus>;
```

`--direct` (Requirement 7.11-7.14) bypasses the Message Batches API for a smoke run of at most 2
Run_Requests, pricing each Step at the Standard_Rate, and calls `sendDirect` synchronously in Step
order instead of `createStepBatch`/`pollBatch`; it still runs in Plan_Mode unless `--live` is also
given.

### Ledger transactions (`src/budget/ledger.ts`)

Three state transitions, each one `withSerializationRetry`-wrapped transaction:

```ts
/**
 * Reservation (Requirement 10.1-10.4): one Reservation per Run_Request, amount equal to the
 * Run_Worst_Case summed over every Step of its workflow version (Requirement 9.7), inserted
 * before the first billable call of that Run_Request. In one transaction -
 *   1. SELECT ... FOR UPDATE on the single model_budget_cap row.
 *   2. Compute Spend (sum of ledger + adjustments) + sum of Open_Reservation amounts.
 *   3. If total + runWorstCaseMicroUsd > cap_micro_usd: throw BudgetExceededError, no insert.
 *   4. Otherwise INSERT INTO model_budget_reservations.
 */
export async function reserve(
  db: DbClient,
  capRowId: string,
  runWorstCaseMicroUsd: bigint,
): Promise<{ reservationId: string }>;

/**
 * Settlement on success or billed failure (Requirement 10.5, 11.2, 12.6): one `runs` row
 * (Final_Step reply only), one `model_budget_ledger` row (amount = Run_Cost, the sum of the
 * Step_Costs of every billed Step of the Run_Request, environment = RUNNER_ENVIRONMENT), and one
 * `model_budget_settlements` row (state = 'settled') - all three rows in one transaction, or
 * none.
 */
export async function settle(
  db: DbClient,
  reservationId: string,
  run: NewRunRow,
  runCostMicroUsd: bigint,
  environment: string,
): Promise<void>;

/**
 * Release on zero-billed failure (Requirement 10.6, 11.1): INSERT INTO
 * model_budget_settlements (state = 'released'). No runs row, no ledger row.
 */
export async function release(db: DbClient, reservationId: string): Promise<void>;
```

`model_budget_settlements_reservation_uidx` (migration `0089`) is a unique index on
`reservation_id`, so a second `settle` or `release` for the same reservation fails the unique
constraint rather than silently duplicating - the database itself enforces Requirement 10.7 ("at
most one Settlement per Reservation"), and the runner treats that constraint violation as "already
settled, nothing to do" when it is reached via a re-run of `collect --state`.

### Failed Requests design {#failed-requests-design}

Requirement 11's branches are per Run_Request, not per Step: `runLoop` tracks, for each
Run_Request, whether any Step so far reported billed tokens, and what the Run_Request's terminal
condition is (Final_Step ended with text, Final_Step ended as a Refusal, or some Step - Final or
not - ended as errored/expired/canceled/refused-before-Final/no-usable-text):

```ts
interface RunRequestOutcome {
  readonly anyStepBilled: boolean;          // true once any Step's usage > 0
  readonly terminal:
    | { readonly kind: 'ok'; readonly finalReply: string }
    | { readonly kind: 'model-refused'; readonly finalReply: string }
    | { readonly kind: 'failed-before-final'; readonly lastReply: string };  // errored/expired/
                                                                              // canceled/refused/
                                                                              // no-usable-text
}

function classify(outcome: RunRequestOutcome): 'write-run-and-settle' | 'release-only' {
  if (outcome.terminal.kind === 'ok' || outcome.terminal.kind === 'model-refused') {
    return 'write-run-and-settle';          // Requirement 11.4-11.5: only a 'ok'/'model-refused'
  }                                          // runs row ever comes from the Final_Step's reply
  // terminal.kind === 'failed-before-final'
  return outcome.anyStepBilled ? 'write-run-and-settle' : 'release-only';   // 11.1-11.2
}
```

- `'release-only'` (Requirement 11.1): no Step of the Run_Request ever billed. No `runs` row is
  written; `release()` inserts the sole `'released'` settlement.
- `'write-run-and-settle'` from a `failed-before-final` terminal state with `anyStepBilled` true
  (Requirement 11.2): one `runs` row is written with `status = 'upstream-error'`, `cost_usd_cents`
  from the real summed Run_Cost over every billed Step, and as stored output the last Step_Reply
  the Run_Request has (an intermediate reply - the one exception to "intermediate replies are
  never stored", per the founder-flagged decision above) or the empty string if none exists. That
  text is hashed with `sha256Hex` and stored through the same `OutputStore.write` path as an `'ok'`
  row, so `runs.output_s3_key` always resolves through `OutputStore` to bytes matching
  `runs.output_hash` (Requirement 13.10), including for `'upstream-error'` rows. If no text exists
  at all, the runner stores the empty string and records that in its secret-free log output, never
  fabricating content.
- `'write-run-and-settle'` from an `ok`/`model-refused` terminal state (Requirement 11.3-11.5):
  the `runs` row holds exactly the Final_Step's reply, regardless of what any earlier Step
  returned, with `cost_usd_cents` from the Run_Cost summed over every billed Step including the
  Final_Step's own usage.

Either branch inserts the `runs` row, the ledger row (summed Run_Cost) and the `'settled'`
settlement in the one `settle()` transaction described above; `'release-only'` calls `release()`
instead and writes no `runs` row and no ledger row.

### Output store (`src/output-store/*`)

```ts
/** Mirrors core/services/api/src/outputs.ts's StoredOutputRef/OutputStore shapes exactly. */
export interface StoredOutputRef {
  readonly runId: string;
  readonly key: string;
  readonly hash: string;
}

export interface OutputStore {
  write(text: string, hash: string): Promise<{ key: string }>;
  read(ref: StoredOutputRef): Promise<string>;
}
```

- `S3OutputStore.write` sends `PutObject` with `IfNoneMatch: '*'` (Requirement 13.4). On a
  412/`PreconditionFailed` (object exists), it reads the object back and accepts it only if
  `sha256Hex(existing) === hash` (13.5); otherwise it throws `OutputIntegrityError` without
  overwriting (13.6).
- `DirOutputStore` is selected when `OUTPUT_DIR` is set. It refuses to start if the path is not
  absolute or resolves inside the repo working tree (13.8), mirroring the existing
  `LocalOutputStore` path-containment check in `core/services/api/src/outputs.ts`.
- Both derive the key from the hash via `deriveOutputKey` (13.3): `outputs/<hash>.txt`, so equal
  text always yields an equal key and a second write of the same content is a no-op under
  `IfNoneMatch`.

### Shared hash helpers (`src/hash.ts`)

```ts
import { createHash } from 'node:crypto';

/** Identical algorithm to sha256Hex in core/services/api/src/deps.ts. */
export function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** Identical algorithm to canonicalJson in core/services/api/src/seed.ts. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.keys(value)
      .sort()
      .filter((key) => (value as Record<string, unknown>)[key] !== undefined)
      .map((key) => `${JSON.stringify(key)}:${canonicalJson((value as Record<string, unknown>)[key])}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value);
}
```

`core/packages/runner/package.json` lists no dependency on `@poppy/api` or any `services/*`
package, so this is enforced structurally, not just by convention. `test/hash.pin.test.ts` imports
the API's copies directly from their source files for comparison in CI; that test is the only place
in `core/packages/runner` allowed to import from `core/services/api`, by relative path, and only at
test time, never from `src/`. It adds no entry to `package.json`.

### Database access (`src/db/*`)

The runner opens its connection with `createDbClient` from `@poppy/db` (same factory as the
services), connecting as the `poppy_round_operation` role (see flagged decision 2). Every write
goes through `withSerializationRetry`; on `RetryExhaustedError` the runner exits non-zero, reports
"database was busy" with no connection string in the message, and leaves any open Reservation
untouched and the State_File current for a later `collect --state` (Requirement 15.6).

### State_File (`src/state/*`)

```ts
export interface StepRecord {
  readonly stepIndex: number;
  readonly batchId?: string;              // present once createStepBatch has returned
  readonly replies?: ReadonlyMap<string, string>;     // requestId -> Step_Reply, once ended
  readonly usage?: ReadonlyMap<string, TokenUsage>;   // requestId -> usage, once ended
  readonly elapsedSeconds?: ReadonlyMap<string, number>;
}

export interface StateFile {
  readonly manifestHash: string;          // hash of the sorted Harness_Refs and Task_Commitments, checked on resume (8.8)
  readonly envelopeHash: string;
  readonly runRequests: ReadonlyMap<string, {
    readonly runId?: string;              // present once a runs row exists
    readonly reservationId: string;
  }>;
  readonly steps: readonly StepRecord[];
}

/** Atomic write: write to a temp file in the same directory, then rename (Requirement 8.2). */
export async function writeStateFile(path: string, state: StateFile, repoRoot: string): Promise<void>;

/** Refuses a path inside the Repo_Tree; validates against the Zod schema (Requirement 8.9). */
export async function readStateFile(path: string, repoRoot: string): Promise<StateFile>;

/**
 * For each Run_Request, finds the first Step with no `replies` entry for it, so `collect
 * --state` resumes without resubmitting a finished Step (Requirement 8.5-8.6).
 */
export function findResumePoint(state: StateFile): ReadonlyMap<string, number>;
```

The State_File holds no task body, API key or database URL (Requirement 8.4); it is written only
to a path outside the Repo_Tree, enforced the same way as the workflow, task and Output_Store paths.

### New migration for the lock privilege

```sql
-- core/packages/db/drizzle/0156_grant_model_budget_cap_update_round_op.sql
GRANT UPDATE ON model_budget_cap TO poppy_round_operation;
```

This is additive only: it does not touch `0118_grant_model_budget_cap.sql`, which remains applied
and unedited. **Flagged for the founder**: this migration must be reviewed with `dsql-lint` and
applied in dev before any `run --live` can succeed, per the database steering rules.

The table-wide grant above is narrowed by two further migrations, one statement each, because a
migration holds one statement. `0156` is already applied and is not edited.

```sql
-- core/packages/db/drizzle/0162_revoke_model_budget_cap_update_round_op.sql
REVOKE UPDATE ON model_budget_cap FROM poppy_round_operation;
-- core/packages/db/drizzle/0163_grant_model_budget_cap_lock_column_round_op.sql
GRANT UPDATE (created_at) ON model_budget_cap TO poppy_round_operation;
```

The round operation role keeps enough privilege for `SELECT ... FOR UPDATE` on the cap row and can
no longer change `cap_micro_usd`. Settlement and release take the same cap row lock as admission,
and admission reads spend, adjustments and open reservations in one SQL statement after the lock.
**Flagged for the founder**: these two migrations are checked by `dsql-lint` and by unit tests only.
Neither has been applied to a database.

## Data Models

The runner writes to existing tables only; no new table or column is introduced.

| Table | Runner writes | Runner reads |
|---|---|---|
| `runs` | `id, workflow_version_id, task_id, envelope_hash, model, effort, harness_ref, input_tokens, output_tokens, cost_usd_cents, wall_seconds, output_hash, output_s3_key, status, created_at` (INSERT only, one row per Run_Request, Final_Step reply only) | existing rows, so `collect --state` is idempotent (flagged decision 8: founder to confirm `runs` has no uniqueness rule blocking a re-run after an `'upstream-error'` row) |
| `model_budget_cap` | - | `SELECT ... FOR UPDATE` (one row) |
| `model_budget_reservations` | INSERT (one row per Run_Request, amount = Run_Worst_Case summed over all Steps) | SELECT (to sum Open_Reservation amounts) |
| `model_budget_settlements` | INSERT (one row per Reservation) | SELECT (to find Open_Reservations: no settlement row) |
| `model_budget_ledger` | INSERT (one row per settled Run_Request, amount = Run_Cost summed over all billed Steps) | SELECT (to sum Spend) |
| `model_budget_adjustments` | - | SELECT (to sum Spend) |
| `arena_envelopes` | - | SELECT by `envelope_hash` |
| `workflow_versions` | - | SELECT `id` by `harness_ref` (no id comes from a file) |
| `tasks` | - | SELECT `id` by `commitment` (no id comes from a file) |

The State_File (outside the database, outside the repo) is the only place an intermediate
Step_Reply is held once its Step_Batch has ended; it is never read by the API or by voters.

All inserts happen inside a single `withSerializationRetry`-wrapped transaction per
Run_Request (Requirement 12.6), keeping every write transaction well under the 3,000-row DSQL
limit (at most 3 rows: `runs` + `model_budget_ledger` + `model_budget_settlements`, or 1 row for a
release). One DDL statement (the new grant migration) is applied outside any DML transaction, per
the one-DDL-per-transaction rule - a `GRANT` runs as its own statement in its own migration step.

## Error Handling

Each refusal reason from the requirements maps to one `RunnerError` subclass in `src/errors.ts`,
each with a fixed non-zero exit code and a log line that never carries a prompt, task body, key, or
connection string:

| Error | Trigger | Exit behavior |
|---|---|---|
| `CliUsageError` | unknown command/option (1.3) | usage message, exit 2 |
| `ManifestPathError` | Workflow_Dir, definition file, Task_Dir, task file or State_File path inside repo (3.2) | refuse, exit 1 |
| `ManifestValidationError` | Zod failure, with file name and JSON pointer per field; invalid UTF-8; duplicate definition or task files (3.3) | refuse, exit 1 |
| `HarnessMismatchError` | not raised by the hash lookup (a definition is found by its own Harness_Ref); kept for a later use | none |
| `MissingReferenceError` | definition with no `workflow_versions` row, task with no `tasks` row, or a hash that matches more than one row (3.6) | refuse run, report each by file name and hash, exit 1 |
| `CommitmentMismatchError` | not raised by the hash lookup (a task is found by its own commitment); kept for a later use | none |
| `EnvelopeMismatchError` | Envelope model ≠ `claude-sonnet-5-5` (2.3) | refuse, exit 1 |
| `EnvelopeMissingError` | no Envelope for `envelope_hash` (2.4) | refuse, exit 1 |
| `ApiKeyUnavailableError` | no key in Live_Mode, or none for `countTokens` in Plan_Mode (5.7, 6.7) | exit 1, no key value logged |
| `DirectModeOverflowError` | `--direct` with >2 requests (7.12) | refuse before any call, exit 1 |
| `BudgetExceededError` | reservation would exceed cap (10.4) | no reservation, no request sent, exit 1, reports remaining cap |
| `MissingEnvironmentError` | `RUNNER_ENVIRONMENT` unset in Live_Mode (10.10) | refuse to start, exit 1 |
| `UnpricedResponseError` | Rate_Table cannot price response (9.9) | record no run, report unpriced response, exit 1 for that entry |
| `OutputIntegrityError` | stored object hash mismatch (13.6) | stop run, no overwrite, exit 1 |
| `OutputDirUnsafeError` | `OUTPUT_DIR` relative or inside repo (13.8) | refuse to start, exit 1 |
| `BatchCreateFailedError` | the provider confirmed it rejected a batch create (an HTTP 4xx other than 408 and 409) (7.8) | release or settle every affected Run_Request under Requirement 11, exit 1, no retry of create |
| `ReconciliationRequiredError` | a batch create ended with no batch id, or a direct send ended with no recorded result, so the call may have billed | every Reservation stays open, the State_File records "needs reconciliation", nothing is sent again, exit 31 |
| `BatchStillInProgressError` | Wait_Limit reached before a Step_Batch ends (7.7, 12.2) | exit with a distinct "still in progress" status, Reservations and State_File left as-is |
| `UnknownBatchStateError` | State_File shows a batch create started with no Batch_Id recorded (7.9) | refuse to create a new batch for that Step, exit 1 |
| `StateFileInvalidError` | State_File missing, unreadable or Zod-invalid (8.9) | exit 1, no Anthropic call |
| `StateMismatchError` | `collect --state` Manifest/Envelope hash differs from the State_File (8.8) | refuse to continue, exit 1 |
| `DatabaseBusyError` | `RetryExhaustedError` from `withSerializationRetry` (15.6) | exit 1, reservation left open and State_File current for later `collect --state` |

`main()` in `cli.ts` is the single `catch` boundary: every command module throws one of the above
or returns normally; `main` converts the error to an exit code and a one-line, secret-free message,
and nothing else in the codebase calls `process.exit` directly.

## Known limits

These are accepted for a single operator. Each is a limit of this version, not a guarantee.

- Two `collect` processes on one State_File at the same time are not guarded against; only one operator runs at a time.
- The directory output store can leave a partial file after a crash during a write; this affects tests only, because live runs use the S3 store.
- An output written to one store is not found after the runner switches to the other store, so a resume after a store switch can miss that output.
- There is no reconcile command yet: a State_File marked "needs reconciliation" is refused until an operator checks the provider by hand (PLANNED).

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a
system - essentially, a formal statement about what the system should do. Properties serve as the
bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Cost rounding bounds

For any non-negative token usage across the four token classes and any rate from the Rate_Table,
the computed Cost is an integer number of Micro_USD, is greater than or equal to the exact
real-valued cost, and is less than the exact real-valued cost plus 1 Micro_USD.

**Validates: Requirements 9.2, 9.3, 9.4**

### Property 2: Reservation admitted iff within cap

For any current Spend, any set of Open_Reservation amounts, and any new Reservation amount, a new
Reservation row is created if and only if Spend plus the sum of Open_Reservation amounts plus the
new amount does not exceed the Budget_Cap.

**Validates: Requirements 10.3, 10.4**

### Property 3: At most one settlement per reservation

For any sequence of settle, release, and `collect --state` calls applied to one Reservation (in any
order, with any repetitions), the Reservation ends with at most one `model_budget_settlements` row.

**Validates: Requirements 10.7, 12.3, 12.4**

### Property 4: Resume is idempotent

For any workflow with one or more Steps and any interruption point between Steps, resuming with
`collect --state` any number of times yields the same `runs` rows (one per Run_Request, holding
only the Final_Step reply), `model_budget_ledger` rows (amount equal to the summed Run_Cost),
`model_budget_settlements` rows, and stored Output_Store objects as one uninterrupted run, with no
batch create call for a Step whose results are already in the State_File.

**Validates: Requirements 12.3, 12.4, 12.8**

### Property 5: Stored output matches its hash exactly

For any output text, including the empty string, multi-byte UTF-8 text, and text with leading or
trailing whitespace, the bytes written to the Output_Store equal the text exactly as returned by the
Model_Client, and the Output_Hash equals `sha256Hex` of that same text.

**Validates: Requirements 13.1, 13.2, 13.3**

### Property 6: Plan mode is a true no-op

For any valid Manifest, running `plan`, or running `run` without `--live`, makes zero billable calls
to the Model_Client (the only network call it may make is the free `countTokens` call) and writes
zero database rows, zero Output_Store objects and no State_File.

**Validates: Requirements 6.2, 6.3, 6.7**

### Property 7: Runner hash helpers match the API helpers

For any generated JSON value and any generated Workflow_Definition, the runner's `canonicalJson`,
`sha256Hex` and `computeHarnessRef` return exactly what the copies in `core/services/api/src`
return.

**Validates: Requirements 3.4, 13.2, 16.11**

### Rate_Table

`src/pricing/rate-table.ts` holds the founder-given Standard_Rate for `claude-sonnet-5-5` as integer
Micro_USD per million tokens: input 2,000,000; output 10,000,000; cache-read 100,000; cache-write
2,500,000. A comment names the source: Anthropic pricing page, cached 2026-11-03. Per-token prices
are not integers (cache-read is 0.1 Micro_USD per token), so cost is `ceil(sum(tokens * rate) / D)`
in `bigint`, with `D = 1,000,000` at the Standard_Rate and `D = 2,000,000` at the Batch_Rate (50 percent).
Rounding happens once, at the end. No price is read from the network or invented.

The Step_Worst_Case input bound (`src/pricing/worst-case.ts`) is the counted tokens returned by
`ModelClient.countTokens` for the Step's rendered request with every `{{previous}}` occurrence
replaced by the empty string, plus, for every `{{previous}}` occurrence in that Step's user text, the
previous Step's `max_tokens` (a previous reply can never exceed `max_tokens` output tokens). Step 0
has no `{{previous}}` and adds nothing. This bound is never
a UTF-8 byte count: `countTokens` is a free Anthropic API call, so it needs an available API key
even in Plan_Mode (Requirement 5.9), but it books no spend and writes nothing.

## Testing Strategy

### Fake ModelClient injection

Every command module accepts its `ModelClient`, `OutputStore`, and `DbClient` as constructor/function
parameters rather than constructing them internally, so tests inject:

- `FakeModelClient`, scripted per test with `RunOutcome`s keyed by `requestId`, including refusals,
  errored/expired/canceled failures with and without billed tokens, unpriceable usage figures, and
  a scripted `countTokens` response per rendered request.
- `DirOutputStore` pointed at a `tmp`-created `OUTPUT_DIR` outside the repo working tree.
- A real Postgres instance (Docker, per the database steering rules) reached through
  `createDbClient`, for the handful of tests that exercise `withSerializationRetry` and the actual
  `FOR UPDATE` lock; everything else uses a lightweight in-memory fake of the three budget tables
  where the property under test does not depend on DSQL-specific behavior.

No test in `core/packages/runner` reaches a live Anthropic endpoint, a production database cluster,
or a live Stripe key (Requirement 16.12); the package's model spend during tests is always zero.

### Unit tests (examples and edge cases)

- `manifest/load.test.ts`: path-inside-repo refusal (directory, task directory, definition file), malformed JSON, Zod pointer messages with file names, no id accepted in a definition, invalid UTF-8, duplicates, Manifest hash independent of file names.
- `manifest/validate.test.ts`: ids come from the rows found by hash; the Baseline is added once; a definition or task with no row is reported by file name and hash and never by body; a hash with two rows is refused; `{{previous}}` on Step 0 is refused.
- `manifest/harness-ref.test.ts`: one fixed workflow definition → one fixed expected hash.
- `manifest/render.test.ts`: `{{previous}}` on the first Step is refused with its Step index;
  Output_Instruction appended after a blank line to a non-empty Final_Step system string, and used
  alone when that string is empty; an empty rendered system text sends no `system` parameter.
- `envelope/load.test.ts`: missing envelope, wrong model name, extra/missing field.
- `commands/ref.test.ts`: `ref` prints only the Harness_Ref (and, with `--task`, the Task_Commitment)
  for a fixed definition/task pair, reads no key, opens no connection, and refuses a path inside the
  repo.
- `pricing/cost.test.ts`: one hand-computed example per token class at Standard_Rate and Batch_Rate.
- `pricing/worst-case.test.ts`: one fixed Step with `{{previous}}` scripted through a fake
  `countTokens`, confirming the bound equals the scripted count plus `max_tokens`.
- `output-store/s3-store.test.ts`: `IfNoneMatch` conflict path, both the matching-hash accept and the
  mismatching-hash `OutputIntegrityError`.
- `hash.pin.test.ts`: a handful of fixed example objects/strings asserting the runner's
  `canonicalJson`/`sha256Hex` match `core/services/api`'s versions byte-for-byte.
- `commands/collect.test.ts`: the Requirement 12.8 crash-recovery case - output stored, transaction
  not committed, next `collect --state` completes the row without a second charge.

### Property tests

Each property test is tagged `Feature: model-runner, Property N` and run with `fast-check` at
`numRuns: 100` or more, per the workspace tech rules:

- `pricing/cost.property.test.ts` - **Feature: model-runner, Property 1**
- `budget/ledger.property.test.ts` - **Feature: model-runner, Property 2**
- `budget/ledger.property.test.ts` - **Feature: model-runner, Property 3**
- `commands/collect.property.test.ts` - **Feature: model-runner, Property 4**
- `output-store/output-store.property.test.ts` - **Feature: model-runner, Property 5**
- `commands/plan.property.test.ts` - **Feature: model-runner, Property 6**
- `hash.pin.test.ts` (generated cases) - **Feature: model-runner, Property 7**

Property tests for ledger and collect behavior use an in-memory model of the three budget tables
plus `runs`, built to the same constraints as the real schema (unique `reservation_id` on
settlements, `amount_micro_usd > 0`, one settlement per reservation), so iteration cost stays low
while still exercising the real transition logic in `src/budget/ledger.ts` and `src/commands/collect.ts`.
A separate, small (non-property) integration suite runs the same transition logic against a real
Postgres container to confirm the in-memory model agrees with actual `FOR UPDATE` locking and
constraint enforcement.
