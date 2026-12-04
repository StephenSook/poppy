import { randomUUID } from 'node:crypto';
import { stat } from 'node:fs/promises';
import type { BudgetDb } from '../budget/ledger.js';
import {
  releaseWithRetry,
  requireEnvironment,
  reserveWithRetry,
  type TransactionOptions,
} from '../db/transactions.js';
import type { ApiCredential } from '../db/secrets.js';
import type { EnvelopeDb } from '../envelope/load.js';
import { CliUsageError, ManifestValidationError, StateFileInvalidError } from '../errors.js';
import type { Manifest } from '../manifest/load.js';
import type { RunPlanDb, ValidatedRunRequest } from '../manifest/validate.js';
import type { ModelClient } from '../model-client/types.js';
import type { OutputStore } from '../output-store/types.js';
import { assertOutsideRepo } from '../paths.js';
import type { StateFile } from '../state/schema.js';
import { writeStateFile } from '../state/store.js';
import { resolvePlan, runPlan, type PlanReport } from './plan.js';
import {
  DEFAULT_MAX_WAIT_MINUTES,
  runLoop,
  type LoopClock,
  type RunLoopResult,
} from './run-loop.js';

export interface RunInput {
  readonly manifest: Manifest;
  readonly envelopeHash: string;
  /** `model_budget_cap.id`. */
  readonly capRowId: string;
  /** `--live`. Without it the command is a dry run (Plan_Mode). */
  readonly live: boolean;
  /** `--direct`: smoke test of at most 2 requests through sendDirect. */
  readonly direct: boolean;
  /** `--state <file>`, required with `--live`. */
  readonly statePath?: string;
  /** `--max-wait-minutes`. Default 90. */
  readonly maxWaitMinutes?: number;
  readonly repoRoot: string;
  readonly includeBaseline?: boolean;
}

/** Every collaborator is a parameter. Tests pass fakes. */
export interface RunDeps {
  readonly client: ModelClient;
  readonly planDb: RunPlanDb;
  readonly envelopeDb: EnvelopeDb;
  readonly budgetDb: BudgetDb;
  readonly outputStore: OutputStore;
  readonly clock: LoopClock;
  readonly tx: TransactionOptions;
  readonly print: (line: string) => void;
  /** Resolves the API credential before any call. May throw ApiKeyUnavailableError. */
  readonly resolveCredential?: () => Promise<ApiCredential>;
  /** Run id generator. Default: a new UUID per run. */
  readonly newRunId?: () => string;
}

export type RunResult =
  | { readonly mode: 'plan'; readonly report: PlanReport }
  | { readonly mode: 'live'; readonly result: RunLoopResult };

async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * `run`. Without `--live` (also with `--direct` alone) it is Plan_Mode and changes nothing.
 * With `--live` it requires `--state`, checks RUNNER_ENVIRONMENT, resolves the credential, refuses
 * `--direct` above 2 Run_Requests before any call, reserves one Reservation per run, and runs
 * the loop.
 */
export async function runCommand(deps: RunDeps, input: RunInput): Promise<RunResult> {
  if (!input.live) {
    const report = await runPlan(deps, input);
    return { mode: 'plan', report };
  }

  if (input.statePath === undefined) {
    throw new CliUsageError('run --live requires --state <file>.');
  }
  const statePath = input.statePath;
  const maxWaitMinutes = input.maxWaitMinutes ?? DEFAULT_MAX_WAIT_MINUTES;
  if (!Number.isFinite(maxWaitMinutes) || maxWaitMinutes <= 0) {
    throw new CliUsageError('--max-wait-minutes must be a positive number.');
  }
  requireEnvironment(deps.tx.env);
  assertOutsideRepo(statePath, input.repoRoot);
  if (await pathExists(statePath)) {
    // Overwriting would drop paid replies. A run to continue goes through `collect --state`.
    throw new StateFileInvalidError('The state file already exists. Use collect --state to continue it.');
  }
  await deps.resolveCredential?.();

  const { envelope, planned } = await resolvePlan(deps, input);
  if (planned.length === 0) {
    throw new CliUsageError('The run plan holds no run request.');
  }

  // One Reservation per run, over all Steps at the Standard_Rate. If any one would pass the cap
  // the whole submission is refused: the Reservations made so far are released and nothing is sent.
  const identities = new Set<string>();
  for (const p of planned) {
    const identity = `${p.request.commitment}/${p.request.harnessRef}`;
    if (identities.has(identity)) {
      throw new ManifestValidationError(
        'Two run requests share one task commitment and one harness reference. A resume could not tell them apart.',
      );
    }
    identities.add(identity);
  }
  const newRunId = deps.newRunId ?? randomUUID;
  const reserved: { runId: string; reservationId: string; request: ValidatedRunRequest; stepCount: number }[] = [];
  try {
    for (const p of planned) {
      const { reservationId } = await reserveWithRetry(
        deps.budgetDb,
        input.capRowId,
        p.runWorstCaseMicroUsd,
        deps.tx,
      );
      reserved.push({
        runId: newRunId(),
        reservationId,
        request: p.request,
        stepCount: p.request.definition.steps.length,
      });
    }
  } catch (err) {
    for (const r of reserved) await releaseWithRetry(deps.budgetDb, r.reservationId, deps.tx);
    throw err;
  }

  const state: StateFile = {
    version: 1,
    manifestHash: input.manifest.manifestHash,
    envelopeHash: input.envelopeHash,
    runRequests: reserved.map((r) => ({
      runId: r.runId,
      reservationId: r.reservationId,
      taskCommitment: r.request.commitment,
      harnessRef: r.request.harnessRef,
      stepCount: r.stepCount,
      steps: [],
    })),
    batches: [],
  };
  await writeStateFile(statePath, state, input.repoRoot);

  const result = await runLoop({
    client: deps.client,
    db: deps.budgetDb,
    outputStore: deps.outputStore,
    envelope,
    envelopeHash: input.envelopeHash,
    requests: new Map(reserved.map((r) => [r.runId, r.request])),
    state,
    statePath,
    repoRoot: input.repoRoot,
    direct: input.direct,
    maxWaitMinutes,
    clock: deps.clock,
    tx: deps.tx,
    log: deps.print,
  });
  return { mode: 'live', result };
}
