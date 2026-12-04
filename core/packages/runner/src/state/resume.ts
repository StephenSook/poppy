import { ReconciliationRequiredError, StateMismatchError, UnknownBatchStateError } from '../errors';
import type { AttemptMode, RunRequestState, StateFile } from './schema';

/**
 * Refuses a state that holds an attempt whose outcome is unknown: a batch create that ended with
 * no answer, or a direct send with no recorded result. Either may have billed. The caller sends
 * nothing and releases nothing until the attempt is reconciled by hand.
 */
export function assertNoUnreconciled(state: StateFile): void {
  if (state.batches.some((batch) => batch.needsReconciliation === true)) {
    throw new ReconciliationRequiredError(
      'A batch create ended with no answer and may have been accepted. Reservations stay open. Reconcile it before collecting.',
    );
  }
  if (state.runRequests.some((request) => request.pendingDirectStep !== undefined)) {
    throw new ReconciliationRequiredError(
      'A direct send has no recorded result and may have been billed. Reservations stay open. Reconcile it before collecting.',
    );
  }
}

/** Every mode the state already holds an attempt in. Empty before the first attempt. */
export function recordedModes(state: StateFile): ReadonlySet<AttemptMode> {
  const modes = new Set<AttemptMode>();
  if (state.batches.length > 0) modes.add('batch');
  for (const request of state.runRequests) {
    for (const step of request.steps) modes.add(step.mode);
    if (request.pendingDirectStep !== undefined) modes.add('direct');
  }
  return modes;
}

/**
 * Refuses a requested mode that differs from the recorded one, or a state that mixes both.
 * Direct steps are priced at the Standard_Rate and batch steps at the Batch_Rate, and a saved
 * batch id is polled, never sent again as a direct call (or the reverse).
 */
export function assertModeMatches(state: StateFile, requested: AttemptMode): void {
  const modes = recordedModes(state);
  if (modes.size > 1) {
    throw new StateMismatchError('The state file records both batch and direct attempts.');
  }
  const [recorded] = modes;
  if (recorded !== undefined && recorded !== requested) {
    throw new StateMismatchError(
      `The state file was run in ${recorded} mode. ${requested === 'direct' ? 'Remove --direct.' : 'Add --direct.'}`,
    );
  }
}

/** Index of the first Step with no recorded result, or null when the Run_Request has ended. */
export function nextStepIndex(request: RunRequestState): number | null {
  const stopped = request.steps.some((step) => step.outcome !== 'ok');
  if (stopped || request.steps.length >= request.stepCount) {
    return null;
  }
  return request.steps.length;
}

/** The first Step with no result, per Run_Request, in state order. */
export function resumePoints(state: StateFile): readonly { readonly runId: string; readonly stepIndex: number | null }[] {
  return state.runRequests.map((request) => ({ runId: request.runId, stepIndex: nextStepIndex(request) }));
}

export type NextAction =
  | { readonly kind: 'done' }
  /** No batch exists for this step index: build the requests and create one. */
  | { readonly kind: 'submit'; readonly stepIndex: number; readonly runIds: readonly string[] }
  /** A batch exists with an id and unrecorded results: poll it, never create another. */
  | { readonly kind: 'poll'; readonly stepIndex: number; readonly batchId: string; readonly runIds: readonly string[] };

/**
 * Says which Step to build or poll next: the lowest Step index that some Run_Request has not
 * finished. A Step that has a recorded batch id is polled, not resubmitted. A recorded
 * "create started" marker with no batch id throws UnknownBatchStateError, so a lost id is
 * refused and never resubmitted.
 */
export function nextAction(state: StateFile): NextAction {
  const pending = resumePoints(state).filter(
    (point): point is { runId: string; stepIndex: number } => point.stepIndex !== null,
  );
  if (pending.length === 0) {
    return { kind: 'done' };
  }
  const stepIndex = Math.min(...pending.map((point) => point.stepIndex));
  const runIds = pending.filter((point) => point.stepIndex === stepIndex).map((point) => point.runId);
  const batch = state.batches.find((record) => record.stepIndex === stepIndex);
  if (batch === undefined) {
    return { kind: 'submit', stepIndex, runIds };
  }
  if (batch.batchId === undefined) {
    throw new UnknownBatchStateError();
  }
  return { kind: 'poll', stepIndex, batchId: batch.batchId, runIds };
}
