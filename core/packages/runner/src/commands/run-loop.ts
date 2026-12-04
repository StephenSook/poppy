import type { BudgetDb, NewRunRow } from '../budget/ledger.js';
import type { Envelope } from '../envelope/load.js';
import {
  BatchCreateFailedError,
  BatchStillInProgressError,
  UnknownBatchStateError,
  UnpricedResponseError,
} from '../errors.js';
import { sha256Hex } from '../hash.js';
import type { ValidatedRunRequest } from '../manifest/validate.js';
import { buildRenderedRequest } from '../manifest/render.js';
import type { RunOutcome, ModelClient, StepRequest } from '../model-client/types.js';
import { computeCost, microUsdToCentsCeil, type PriceMode } from '../pricing/cost.js';
import { lookupRate } from '../pricing/rate-table.js';
import {
  releaseWithRetry,
  settleWithRetry,
  type TransactionOptions,
} from '../db/transactions.js';
import type { OutputStore } from '../output-store/types.js';
import type { RunRequestState, StateFile, StepResult } from '../state/schema.js';
import {
  markBatchCreateStarted,
  recordBatchId,
  recordStepResult,
  writeStateFile,
} from '../state/store.js';
import { classifyRun, runHasEnded } from './classify.js';

/** Poll interval of a Step_Batch: 20 seconds (Requirement 7.3). */
export const POLL_INTERVAL_MS = 20_000;
/** Default Wait_Limit: 90 minutes (Requirement 7.7). */
export const DEFAULT_MAX_WAIT_MINUTES = 90;

/** Injected clock, so tests never really wait. `now` is in milliseconds. */
export interface LoopClock {
  now(): number;
  sleep(ms: number): Promise<void>;
}

export interface RunLoopContext {
  readonly client: ModelClient;
  readonly db: BudgetDb;
  readonly outputStore: OutputStore;
  readonly envelope: Envelope;
  readonly envelopeHash: string;
  /** The verified run requests, by run id. The run id is the stable request id (12.5). */
  readonly requests: ReadonlyMap<string, ValidatedRunRequest>;
  readonly state: StateFile;
  readonly statePath: string;
  readonly repoRoot: string;
  /** `--direct`: send each Step through sendDirect at the Standard_Rate. */
  readonly direct: boolean;
  readonly maxWaitMinutes: number;
  readonly clock: LoopClock;
  readonly tx: TransactionOptions;
  readonly log?: (line: string) => void;
}

export interface RunLoopResult {
  /** Run ids with a `runs` row written by this call. */
  readonly recorded: readonly string[];
  /** Run ids released with no `runs` row. */
  readonly released: readonly string[];
  /** Run ids whose Reservation already had a settlement. */
  readonly alreadySettled: readonly string[];
  /** The final state, as last written. */
  readonly state: StateFile;
}

function usageIsZero(): StepResult['usage'] {
  return { inputTokens: 0, outputTokens: 0, cacheWriteTokens: 0, cacheReadTokens: 0 };
}

/** Converts a Model_Client outcome to the State_File record of one Step. */
function toStepResult(stepIndex: number, outcome: RunOutcome | undefined, elapsedSeconds: number): StepResult {
  if (outcome === undefined) {
    // The batch ended with no entry for this request: nothing was billed that we know of.
    return { stepIndex, outcome: 'failed', failReason: 'errored', usage: usageIsZero(), elapsedSeconds };
  }
  if (outcome.kind === 'failed') {
    return { stepIndex, outcome: 'failed', failReason: outcome.reason, usage: outcome.usage, elapsedSeconds };
  }
  return {
    stepIndex,
    outcome: outcome.kind === 'ok' ? 'ok' : 'refused',
    reply: outcome.text,
    usage: outcome.usage,
    elapsedSeconds,
  };
}

/** The next Step index a Run_Request needs, or undefined when it needs none. */
function pendingStep(request: RunRequestState): number | undefined {
  return runHasEnded(request) ? undefined : request.steps.length;
}

/**
 * Runs every Step of every unfinished Run_Request, one Step index at a time, then records each
 * Run_Request. Shared by `run --live` and `collect --state`.
 *
 * - Step N+1 is submitted only after the Step_Batch for Step N has ended and its results are in
 *   the State_File.
 * - A batch is created once, with the marker written before the call and the batch id after it.
 *   A marker with no batch id throws UnknownBatchStateError.
 * - Only the Final_Step reply is stored and recorded. Intermediate replies live in the
 *   State_File only (the one exception is an `upstream-error` run, see classify.ts).
 * - At the Wait_Limit every Reservation stays open and BatchStillInProgressError is thrown.
 */
export async function runLoop(ctx: RunLoopContext): Promise<RunLoopResult> {
  let state = ctx.state;
  const log = ctx.log ?? (() => undefined);
  const waitLimitMs = ctx.maxWaitMinutes * 60_000;

  const save = async (next: StateFile): Promise<void> => {
    state = next;
    await writeStateFile(ctx.statePath, state, ctx.repoRoot);
  };

  for (;;) {
    const pending = state.runRequests
      .map((request) => ({ request, step: pendingStep(request) }))
      .filter((p): p is { request: RunRequestState; step: number } => p.step !== undefined);
    if (pending.length === 0) break;

    const stepIndex = Math.min(...pending.map((p) => p.step));
    const active = pending.filter((p) => p.step === stepIndex).map((p) => p.request);
    const stepRequests = active.map((request): StepRequest => buildStepRequest(ctx, request, stepIndex));

    if (ctx.direct) {
      for (const item of stepRequests) {
        const startedAt = ctx.clock.now();
        const outcome = await ctx.client.sendDirect(item);
        const elapsed = (ctx.clock.now() - startedAt) / 1000;
        await save(recordStepResult(state, item.requestId, toStepResult(stepIndex, outcome, elapsed)));
      }
      continue;
    }

    const existing = state.batches.find((b) => b.stepIndex === stepIndex);
    let batchId: string;
    const startedAt = ctx.clock.now();
    if (existing === undefined) {
      await save(markBatchCreateStarted(state, stepIndex));
      try {
        batchId = (await ctx.client.createStepBatch({ stepIndex, requests: stepRequests })).batchId;
      } catch {
        // One create call only. The SDK error text is dropped: it is not needed and may be long.
        // Each affected run ends here as a failed Step with no billed token, then is settled.
        const elapsed = (ctx.clock.now() - startedAt) / 1000;
        let failed = state;
        for (const request of active) {
          failed = recordStepResult(failed, request.runId, toStepResult(stepIndex, undefined, elapsed));
        }
        await save(failed);
        await finalizeRuns(ctx, state);
        throw new BatchCreateFailedError(
          `The batch create for step ${stepIndex} failed. It is not retried. Affected runs were settled.`,
        );
      }
      await save(recordBatchId(state, stepIndex, batchId));
      log(`step ${stepIndex}: created batch ${batchId} for ${stepRequests.length} run(s)`);
    } else if (existing.batchId === undefined) {
      throw new UnknownBatchStateError();
    } else {
      batchId = existing.batchId;
      log(`step ${stepIndex}: polling existing batch ${batchId}`);
    }

    const results = await waitForBatch(ctx, batchId, waitLimitMs);
    const elapsed = (ctx.clock.now() - startedAt) / 1000;
    let next = state;
    for (const request of active) {
      next = recordStepResult(next, request.runId, toStepResult(stepIndex, results.get(request.runId), elapsed));
    }
    await save(next);
  }

  return finalizeRuns(ctx, state);
}

/** Polls every 20 seconds until the batch ends or the Wait_Limit passes. */
async function waitForBatch(
  ctx: RunLoopContext,
  batchId: string,
  waitLimitMs: number,
): Promise<ReadonlyMap<string, RunOutcome>> {
  const pollStart = ctx.clock.now();
  for (;;) {
    const status = await ctx.client.pollBatch(batchId);
    if (status.kind === 'ended') return status.results;
    if (ctx.clock.now() - pollStart >= waitLimitMs) {
      throw new BatchStillInProgressError(
        `Batch ${batchId} has not ended after ${ctx.maxWaitMinutes} minute(s). Reservations stay open.`,
      );
    }
    await ctx.clock.sleep(POLL_INTERVAL_MS);
  }
}

/** Renders the request of one Step for one Run_Request from the Envelope and the prior reply. */
function buildStepRequest(ctx: RunLoopContext, request: RunRequestState, stepIndex: number): StepRequest {
  const spec = ctx.requests.get(request.runId);
  const step = spec?.definition.steps[stepIndex];
  if (spec === undefined || step === undefined) {
    throw new RangeError('A run request in the state has no matching definition step.');
  }
  const previous = stepIndex === 0 ? undefined : (request.steps[stepIndex - 1]?.reply ?? '');
  return {
    requestId: request.runId,
    rendered: buildRenderedRequest(
      ctx.envelope,
      step,
      stepIndex,
      stepIndex === spec.definition.steps.length - 1,
      spec.taskText,
      previous,
    ),
  };
}

/**
 * Records every ended Run_Request. Per run: store the final text through the OutputStore, then
 * insert the `runs` row, the ledger row and the settlement in one transaction; or release the
 * Reservation when nothing was billed. A response that cannot be priced records no run and is
 * reported after the other runs have been handled.
 */
export async function finalizeRuns(ctx: RunLoopContext, state: StateFile): Promise<RunLoopResult> {
  const recorded: string[] = [];
  const released: string[] = [];
  const alreadySettled: string[] = [];
  const unpriced: string[] = [];
  const mode: PriceMode = ctx.direct ? 'standard' : 'batch';

  for (const request of state.runRequests) {
    if (!runHasEnded(request)) continue;
    const disposition = classifyRun(request);

    if (disposition.action === 'release') {
      const result = await releaseWithRetry(ctx.db, request.reservationId, ctx.tx);
      (result === 'written' ? released : alreadySettled).push(request.runId);
      continue;
    }

    const spec = ctx.requests.get(request.runId);
    if (spec === undefined) throw new RangeError('A run request in the state has no matching definition.');

    let cost = 0n;
    try {
      const rate = lookupRate(ctx.envelope.model);
      for (const step of request.steps) cost += computeCost(step.usage, rate, mode);
    } catch (err) {
      if (err instanceof UnpricedResponseError) {
        unpriced.push(request.runId);
        continue;
      }
      throw err;
    }

    const hash = sha256Hex(disposition.text);
    const { key } = await ctx.outputStore.write(disposition.text, hash);
    const row: NewRunRow = {
      id: request.runId,
      workflow_version_id: spec.workflowVersionId,
      task_id: spec.taskId,
      envelope_hash: ctx.envelopeHash,
      model: ctx.envelope.model,
      effort: ctx.envelope.effort,
      harness_ref: spec.harnessRef,
      input_tokens: request.steps.reduce((sum, s) => sum + s.usage.inputTokens, 0),
      output_tokens: request.steps.reduce((sum, s) => sum + s.usage.outputTokens, 0),
      cost_usd_cents: Number(microUsdToCentsCeil(cost)),
      wall_seconds: request.steps.reduce((sum, s) => sum + s.elapsedSeconds, 0).toFixed(3),
      output_hash: hash,
      output_s3_key: key,
      status: disposition.status,
      created_at: (ctx.tx.now ?? (() => new Date()))(),
    };
    const result = await settleWithRetry(ctx.db, request.reservationId, row, cost, ctx.tx);
    (result === 'written' ? recorded : alreadySettled).push(request.runId);
  }

  if (unpriced.length > 0) {
    throw new UnpricedResponseError(
      `${unpriced.length} run(s) have a response that cannot be priced. No run was recorded for them.`,
    );
  }
  return { recorded, released, alreadySettled, state };
}
