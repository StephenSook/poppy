import { engineError } from '../errors.js';
import type { EngineError } from '../errors.js';
import { validatePlan } from '../plan.js';
import type { Result, RoundPlan } from '../types.js';
import { DEFAULT_RESAMPLE_COUNT, MAX_RESAMPLE_COUNT, MAX_RESAMPLE_DRAWS } from './constants.js';
import type { RatingHashFn, RatingRecord, RatingResult } from './types.js';

/** The six plan fields, read as own data properties before validatePlan is called. */
const PLAN_KEYS = [
  'workflowsPerArena',
  'tasksPerWorkflow',
  'countedBallotsPerTaskPerWorkflow',
  'seats',
  'ballotsPerSeat',
  'tasksPerWorkflowPerSeat',
] as const;

/** What the checks of Requirements 1 and 2 give back. */
export interface ValidatedRatingHeader {
  readonly plan: RoundPlan;
  readonly workflowIds: readonly string[];
  readonly taskIds: readonly string[];
  /** Fresh copies of the checked records, in input order. */
  readonly records: readonly RatingRecord[];
  /** One attempt number (1 or 2) per workflow id. */
  readonly attemptNumbers: ReadonlyMap<string, number>;
  readonly resampleCount: number;
  readonly seed: string;
  readonly seedCommitment: string;
  readonly hash: RatingHashFn;
}

/** Reads an own data property. A getter is never called, and a missing key gives undefined. */
function own(obj: unknown, key: string): unknown {
  if (typeof obj !== 'object' || obj === null) return undefined;
  const d = Object.getOwnPropertyDescriptor(obj, key);
  return d !== undefined && 'value' in d ? (d.value as unknown) : undefined;
}

function isObject(v: unknown): v is object {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isNonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0;
}

/** Only `field` and `reason` go in the details. Never an id, seed, commitment, output or count. */
function fail(field: string, reason: string): { ok: false; error: EngineError } {
  return {
    ok: false,
    error: engineError('RatingInputError', 'The rating input failed a check.', { field, reason }),
  };
}

/** Reads an array's elements as own data properties. Holes and accessors read as undefined. */
function elementsOf(list: readonly unknown[]): unknown[] {
  const out: unknown[] = [];
  for (let i = 0; i < list.length; i++) out.push(own(list, String(i)));
  return out;
}

function checkIds(
  field: 'workflowIds' | 'taskIds',
  value: unknown,
  expectedLength: number,
): { ok: true; value: string[] } | { ok: false; error: EngineError } {
  if (!Array.isArray(value)) return fail(field, 'not-an-array');
  const items = elementsOf(value as unknown[]);
  const ids: string[] = [];
  for (const item of items) {
    if (!isNonEmptyString(item)) return fail(field, 'not-a-non-empty-string');
    ids.push(item);
  }
  if (new Set(ids).size !== ids.length) return fail(field, 'duplicate');
  if (ids.length !== expectedLength) return fail(field, 'count-mismatch');
  return { ok: true, value: ids };
}

/**
 * Runs the checks of Requirement 1 in order, then the seed commitment check of Requirement 2. It
 * returns the first failure only. Every field is read as an own data property, no getter is
 * called, and the input is never changed. No record is read before the commitment check passes.
 */
export function validateRatingInput(input: unknown): Result<ValidatedRatingHeader, EngineError> {
  if (!isObject(input)) return fail('input', 'not-an-object');

  const rawPlan = own(input, 'plan');
  if (!isObject(rawPlan)) return fail('plan', 'not-an-object');
  const partial: Record<string, unknown> = {};
  for (const key of PLAN_KEYS) {
    const v = own(rawPlan, key);
    if (v === undefined) return fail('plan', 'missing-field');
    partial[key] = v;
  }
  const planResult = validatePlan(partial);
  if (!planResult.ok) return planResult;
  const plan = planResult.value;

  const workflows = checkIds('workflowIds', own(input, 'workflowIds'), plan.workflowsPerArena);
  if (!workflows.ok) return workflows;
  const tasks = checkIds('taskIds', own(input, 'taskIds'), plan.tasksPerWorkflow);
  if (!tasks.ok) return tasks;

  const rawAttempts = own(input, 'attempts');
  if (!Array.isArray(rawAttempts)) return fail('attemptNumber', 'not-an-array');
  const known = new Set(workflows.value);
  const entries = elementsOf(rawAttempts as unknown[]);
  const attemptNumbers = new Map<string, number>();
  const rawNumbers = new Map<string, unknown>();
  for (const entry of entries) {
    const id = own(entry, 'workflowId');
    if (typeof id !== 'string' || !known.has(id)) return fail('attemptNumber', 'unknown-workflow');
    if (rawNumbers.has(id)) return fail('attemptNumber', 'duplicate');
    rawNumbers.set(id, own(entry, 'attemptNumber'));
  }
  if (rawNumbers.size !== known.size) return fail('attemptNumber', 'missing');
  for (const [id, n] of rawNumbers) {
    if (n !== 1 && n !== 2) return fail('attemptNumber', 'not-1-or-2');
    attemptNumbers.set(id, n);
  }

  // A key that does not exist means 1,000. A key that exists but is not an own data property (a
  // getter, or inherited) is refused like every other field read through a getter, and so is an
  // own property whose value is undefined.
  const countDescriptor = Object.getOwnPropertyDescriptor(input, 'resampleCount');
  let resampleCount = DEFAULT_RESAMPLE_COUNT;
  if (countDescriptor !== undefined || 'resampleCount' in input) {
    if (countDescriptor === undefined || !('value' in countDescriptor)) {
      return fail('resampleCount', 'not-an-integer');
    }
    const rawCount: unknown = countDescriptor.value;
    if (typeof rawCount !== 'number' || !Number.isInteger(rawCount)) {
      return fail('resampleCount', 'not-an-integer');
    }
    if (rawCount < 1 || rawCount > MAX_RESAMPLE_COUNT) return fail('resampleCount', 'out-of-range');
    resampleCount = rawCount;
  }
  if (resampleCount * tasks.value.length > MAX_RESAMPLE_DRAWS) {
    return fail('resampleCount', 'work-limit');
  }

  const seed = own(input, 'seed');
  if (!isNonEmptyString(seed)) return fail('seed', 'not-a-non-empty-string');
  const seedCommitment = own(input, 'seedCommitment');
  if (!isNonEmptyString(seedCommitment)) return fail('seedCommitment', 'not-a-non-empty-string');
  const hash = own(input, 'hash');
  if (typeof hash !== 'function') return fail('hash', 'not-a-function');

  // The seed commitment check. The hash output is compared as an exact string and never echoed.
  let digest: unknown;
  try {
    digest = (hash as RatingHashFn)(seed);
  } catch {
    return fail('hash', 'threw');
  }
  if (typeof digest !== 'string') return fail('hash', 'not-a-string');
  if (digest !== seedCommitment) {
    return {
      ok: false,
      error: engineError('SeedCommitmentError', 'The seed does not match its commitment.', {
        field: 'seed',
        reason: 'commitment-mismatch',
      }),
    };
  }

  // The record checks. Nothing above reads a record. Each check runs over all records in input
  // order before the next check starts.
  const rawRecords = own(input, 'records');
  if (!Array.isArray(rawRecords)) return fail('record', 'not-a-list');
  const items = elementsOf(rawRecords as unknown[]);
  // Each record's three fields are read once, here, and every check and the build use these
  // local values. A descriptor that changes between reads cannot change the result.
  const fields: { workflowId: unknown; taskId: unknown; result: unknown }[] = [];
  for (const item of items) {
    if (!isObject(item)) return fail('record', 'not-an-object');
    const keys: (string | symbol)[] = [
      ...Object.getOwnPropertyNames(item),
      ...Object.getOwnPropertySymbols(item),
    ];
    for (const key of keys) {
      if (key !== 'taskId' && key !== 'workflowId' && key !== 'result') {
        return fail('record', 'extra-field');
      }
    }
    fields.push({
      workflowId: own(item, 'workflowId'),
      taskId: own(item, 'taskId'),
      result: own(item, 'result'),
    });
  }
  const workflowSet = new Set(workflows.value);
  const taskSet = new Set(tasks.value);
  for (const f of fields) {
    const v = f.workflowId;
    if (typeof v !== 'string' || !workflowSet.has(v)) return fail('workflowId', 'not-in-workflow-ids');
  }
  for (const f of fields) {
    const v = f.taskId;
    if (typeof v !== 'string' || !taskSet.has(v)) return fail('taskId', 'not-in-task-ids');
  }
  for (const f of fields) {
    const v = f.result;
    if (v !== 'workflow' && v !== 'baseline' && v !== 'tie') return fail('result', 'unknown-result');
  }
  const counts = new Map<string, Map<string, number>>();
  for (const id of workflows.value) counts.set(id, new Map());
  const records: RatingRecord[] = [];
  for (const f of fields) {
    const workflowId = f.workflowId as string;
    const taskId = f.taskId as string;
    const perTask = counts.get(workflowId) as Map<string, number>;
    perTask.set(taskId, (perTask.get(taskId) ?? 0) + 1);
    records.push({ taskId, workflowId, result: f.result as RatingResult });
  }
  for (const perTask of counts.values()) {
    for (const taskId of tasks.value) {
      if ((perTask.get(taskId) ?? 0) !== plan.countedBallotsPerTaskPerWorkflow) {
        return fail('countPerTaskWorkflow', 'count-mismatch');
      }
    }
  }

  return {
    ok: true,
    value: {
      plan,
      workflowIds: workflows.value,
      taskIds: tasks.value,
      records,
      attemptNumbers,
      resampleCount,
      seed,
      seedCommitment,
      hash: hash as RatingHashFn,
    },
  };
}
