import { StateMismatchError } from '../errors';
import type { ValidatedRunRequest } from '../manifest/validate';
import type { StateFile } from './schema';

/** The identity of one run: the task commitment and the workflow harness_ref. */
export function identityOf(taskCommitment: string, harnessRef: string): string {
  return `${taskCommitment}/${harnessRef}`;
}

/**
 * Matches every run request in the State_File to the run the manifest resolves to, by the task
 * commitment and the workflow harness_ref saved with the run, never by position. The planned
 * requests come from database rows found by those same two values, so a match means the rows the
 * resume will write are the rows the run was started for.
 *
 * Refuses when a saved identity matches no planned request, when two planned requests share an
 * identity, when a planned request has no saved run, or when the step counts differ. It makes no
 * call and writes nothing.
 */
export function matchRunsByIdentity(
  state: StateFile,
  planned: readonly ValidatedRunRequest[],
): ReadonlyMap<string, ValidatedRunRequest> {
  const byIdentity = new Map<string, ValidatedRunRequest>();
  for (const spec of planned) {
    const key = identityOf(spec.commitment, spec.harnessRef);
    if (byIdentity.has(key)) {
      throw new StateMismatchError('Two planned runs share one task commitment and one harness reference.');
    }
    byIdentity.set(key, spec);
  }
  if (planned.length !== state.runRequests.length) {
    throw new StateMismatchError('The manifest holds a different number of run requests than the state file.');
  }
  const requests = new Map<string, ValidatedRunRequest>();
  for (const request of state.runRequests) {
    const spec = byIdentity.get(identityOf(request.taskCommitment, request.harnessRef));
    if (spec === undefined) {
      throw new StateMismatchError('A run request in the state file matches no task and workflow in the manifest.');
    }
    if (spec.definition.steps.length !== request.stepCount) {
      throw new StateMismatchError('A workflow in the manifest does not match the state file.');
    }
    requests.set(request.runId, spec);
  }
  return requests;
}
