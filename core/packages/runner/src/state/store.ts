import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { StateFileInvalidError } from '../errors';
import { assertOutsideRepo } from '../paths';
import { stateFileSchema, type StateFile, type StepResult } from './schema';

/** File operations used by the writer. Tests replace them to simulate a crash. */
export interface StateFsOps {
  readonly writeFile: (path: string, data: string) => Promise<void>;
  readonly rename: (from: string, to: string) => Promise<void>;
  readonly rm: (path: string) => Promise<void>;
}

const defaultOps: StateFsOps = {
  writeFile: (path, data) => writeFile(path, data, { encoding: 'utf8', flag: 'wx' }),
  rename: (from, to) => rename(from, to),
  rm: (path) => rm(path, { force: true }),
};

/**
 * Reads and validates the State_File. A missing, unreadable or invalid file throws
 * StateFileInvalidError, with no detail from the file in the message. A path inside the repo
 * throws ManifestPathError.
 */
export async function readStateFile(path: string, repoRoot: string): Promise<StateFile> {
  assertOutsideRepo(path, repoRoot);
  let raw: string;
  try {
    raw = await readFile(path, 'utf8');
  } catch {
    throw new StateFileInvalidError();
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new StateFileInvalidError();
  }
  const parsed = stateFileSchema.safeParse(json);
  if (!parsed.success) {
    throw new StateFileInvalidError();
  }
  return parsed.data;
}

/**
 * Validates the state, writes it to a temp file in the same directory, then renames it over the
 * target. A crash leaves either the previous complete file or the new complete file.
 */
export async function writeStateFile(
  path: string,
  state: StateFile,
  repoRoot: string,
  ops: StateFsOps = defaultOps,
): Promise<void> {
  assertOutsideRepo(path, repoRoot);
  const parsed = stateFileSchema.safeParse(state);
  if (!parsed.success) {
    throw new StateFileInvalidError('The state to write is invalid.');
  }
  await mkdir(dirname(path), { recursive: true });
  const temp = `${path}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    await ops.writeFile(temp, `${JSON.stringify(parsed.data, null, 2)}\n`);
    await ops.rename(temp, path);
  } catch (error) {
    await ops.rm(temp).catch(() => undefined);
    throw error;
  }
}

/** Records that a batch create for the step index is about to be called (before the call). */
export function markBatchCreateStarted(state: StateFile, stepIndex: number): StateFile {
  if (state.batches.some((batch) => batch.stepIndex === stepIndex)) {
    throw new StateFileInvalidError('A batch create is already recorded for this step index.');
  }
  return { ...state, batches: [...state.batches, { stepIndex, createStarted: true }] };
}

/** Records the batch id returned for a step index whose create was marked as started. */
export function recordBatchId(state: StateFile, stepIndex: number, batchId: string): StateFile {
  if (!state.batches.some((batch) => batch.stepIndex === stepIndex)) {
    throw new StateFileInvalidError('No batch create is recorded for this step index.');
  }
  return {
    ...state,
    batches: state.batches.map((batch) => (batch.stepIndex === stepIndex ? { ...batch, batchId } : batch)),
  };
}

/** Records that the batch create for a step index ended with no answer. It may have been accepted. */
export function markBatchNeedsReconciliation(state: StateFile, stepIndex: number): StateFile {
  if (!state.batches.some((batch) => batch.stepIndex === stepIndex)) {
    throw new StateFileInvalidError('No batch create is recorded for this step index.');
  }
  return {
    ...state,
    batches: state.batches.map((batch) =>
      batch.stepIndex === stepIndex ? { ...batch, needsReconciliation: true as const } : batch,
    ),
  };
}

/** Records that a direct send for one run is about to be called (before the call). */
export function markDirectPending(state: StateFile, runId: string, stepIndex: number): StateFile {
  const target = state.runRequests.find((request) => request.runId === runId);
  if (target === undefined || target.pendingDirectStep !== undefined || stepIndex !== target.steps.length) {
    throw new StateFileInvalidError('A direct send cannot be recorded for this run request and step.');
  }
  return {
    ...state,
    runRequests: state.runRequests.map((request) =>
      request.runId === runId ? { ...request, pendingDirectStep: stepIndex } : request,
    ),
  };
}

/** Appends the result of the next Step of one Run_Request. Steps are recorded in order. */
export function recordStepResult(state: StateFile, runId: string, result: StepResult): StateFile {
  const target = state.runRequests.find((request) => request.runId === runId);
  if (target === undefined || result.stepIndex !== target.steps.length) {
    throw new StateFileInvalidError('The step result does not match a run request or its next step.');
  }
  return {
    ...state,
    runRequests: state.runRequests.map((request) => {
      if (request.runId !== runId) return request;
      const { pendingDirectStep: _cleared, ...rest } = request;
      return { ...rest, steps: [...request.steps, result] };
    }),
  };
}
