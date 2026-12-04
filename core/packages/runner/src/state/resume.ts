import { UnknownBatchStateError } from '../errors';
import type { RunRequestState, StateFile } from './schema';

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
