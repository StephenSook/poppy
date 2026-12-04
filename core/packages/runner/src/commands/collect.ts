import type { BudgetDb } from '../budget/ledger.js';
import { assertReservationsOpen } from '../budget/reservation-check.js';
import { requireEnvironment, type TransactionOptions } from '../db/transactions.js';
import type { ApiCredential } from '../db/secrets.js';
import { loadEnvelope, type EnvelopeDb } from '../envelope/load.js';
import { CliUsageError, StateMismatchError } from '../errors.js';
import { sha256Hex } from '../hash.js';
import type { Manifest } from '../manifest/load.js';
import { resolveRunPlan, type RunPlanDb } from '../manifest/validate.js';
import type { ModelClient } from '../model-client/types.js';
import { deriveOutputKey } from '../output-store/key.js';
import type { OutputStore } from '../output-store/types.js';
import { matchRunsByIdentity } from '../state/identity.js';
import { assertModeMatches, assertNoUnreconciled } from '../state/resume.js';
import { readStateFile } from '../state/store.js';
import { classifyRun, runHasEnded } from './classify.js';
import {
  DEFAULT_MAX_WAIT_MINUTES,
  runLoop,
  type LoopClock,
  type RunLoopResult,
} from './run-loop.js';

export interface CollectInput {
  /** `--state <file>`. Required. */
  readonly statePath: string;
  readonly repoRoot: string;
  /**
   * `--workflows` and `--task-dir`, loaded. Needed whenever a Run_Request still has work: a further
   * Step to build, or rows to write (they carry the workflow version id, task id and Harness_Ref).
   * Not needed when every Run_Request already has its settlement.
   */
  readonly manifest?: Manifest;
  /** The envelope hash the caller expects. Compared with the State_File when given. */
  readonly envelopeHash?: string;
  /** Must equal the setting of the run that wrote the State_File. Default true, as in `run`. */
  readonly includeBaseline?: boolean;
  /** Prices and sends the remaining Steps at the Standard_Rate, as `run --direct` does. */
  readonly direct?: boolean;
  /** `--max-wait-minutes`. Default 90. */
  readonly maxWaitMinutes?: number;
}

export interface CollectDeps {
  readonly client: ModelClient;
  readonly planDb: RunPlanDb;
  readonly envelopeDb: EnvelopeDb;
  readonly budgetDb: BudgetDb;
  readonly outputStore: OutputStore;
  readonly clock: LoopClock;
  readonly tx: TransactionOptions;
  readonly print: (line: string) => void;
  /** Resolves the API credential before any model call. May throw ApiKeyUnavailableError. */
  readonly resolveCredential?: () => Promise<ApiCredential>;
}

export interface CollectResult {
  /** True when every Run_Request already had its settlement and nothing was done. */
  readonly nothingToDo: boolean;
  readonly result: RunLoopResult;
}

/**
 * `collect --state <file>`. Resumes a run from its State_File without resubmitting a finished Step.
 *
 * It refuses a Manifest hash or Envelope hash that differs from the State_File. A Run_Request that
 * already has its settlement is left unchanged. When every Run_Request has one, it makes no model
 * call and returns. Otherwise it runs the shared loop from the resume point: a batch already in the
 * State_File is polled by its id, a Step already recorded is not built again, and each finished run
 * is recorded once (runs row, ledger row and settlement in one transaction) or released. A batch
 * still running at the Wait_Limit records nothing and raises BatchStillInProgressError.
 */
export async function collectCommand(deps: CollectDeps, input: CollectInput): Promise<CollectResult> {
  const state = await readStateFile(input.statePath, input.repoRoot);

  if (input.manifest !== undefined && input.manifest.manifestHash !== state.manifestHash) {
    throw new StateMismatchError('The manifest hash differs from the state file.');
  }
  if (input.envelopeHash !== undefined && input.envelopeHash !== state.envelopeHash) {
    throw new StateMismatchError('The envelope hash differs from the state file.');
  }
  const maxWaitMinutes = input.maxWaitMinutes ?? DEFAULT_MAX_WAIT_MINUTES;
  if (!Number.isFinite(maxWaitMinutes) || maxWaitMinutes <= 0) {
    throw new CliUsageError('--max-wait-minutes must be a positive number.');
  }

  // A Run_Request with a settlement is finished for good: a settled run has its runs row.
  const settled = new Set<string>();
  for (const request of state.runRequests) {
    const has = await deps.budgetDb.transaction((tx) => tx.hasSettlement(request.reservationId));
    if (has) settled.add(request.runId);
  }
  const open = state.runRequests.filter((r) => !settled.has(r.runId));
  if (open.length === 0) {
    deps.print('every run request is already recorded. Nothing to do.');
    return {
      nothingToDo: true,
      result: { recorded: [], released: [], alreadySettled: state.runRequests.map((r) => r.runId), state },
    };
  }

  if (input.manifest === undefined) {
    throw new CliUsageError('collect needs --workflows and --task-dir: a run request still has work to do.');
  }
  requireEnvironment(deps.tx.env);

  // Refuse before any paid call: an attempt of unknown outcome, a mode that conflicts with the
  // recorded one, and a reservation that is not open in this database.
  assertNoUnreconciled(state);
  const direct = input.direct ?? false;
  assertModeMatches(state, direct ? 'direct' : 'batch');
  await assertReservationsOpen(deps.budgetDb, open);

  const { envelope, arenaKind } = await loadEnvelope(deps.envelopeDb, state.envelopeHash);

  const planned = await resolveRunPlan(deps.planDb, input.manifest, {
    arenaKind,
    ...(input.includeBaseline === undefined ? {} : { includeBaseline: input.includeBaseline }),
  });
  // Runs are matched by task commitment and harness_ref, never by position in the manifest.
  const requests = matchRunsByIdentity(state, planned);

  // Only a run that needs a model call needs the credential.
  const needsModel = open.some((r) => !runHasEnded(r));
  if (needsModel) await deps.resolveCredential?.();

  // An object a settled run already stored is not written again.
  const storedHashes = new Set<string>();
  for (const request of state.runRequests) {
    if (!settled.has(request.runId) || !runHasEnded(request)) continue;
    const disposition = classifyRun(request);
    if (disposition.action === 'record') storedHashes.add(sha256Hex(disposition.text));
  }
  const outputStore: OutputStore = {
    write: async (text, hash) =>
      storedHashes.has(hash) ? { key: deriveOutputKey(hash) } : deps.outputStore.write(text, hash),
    read: (ref) => deps.outputStore.read(ref),
  };

  const result = await runLoop({
    client: deps.client,
    db: deps.budgetDb,
    outputStore,
    envelope,
    envelopeHash: state.envelopeHash,
    requests,
    state,
    statePath: input.statePath,
    repoRoot: input.repoRoot,
    direct,
    maxWaitMinutes,
    clock: deps.clock,
    tx: deps.tx,
    log: deps.print,
  });
  return { nothingToDo: false, result };
}
