import { engineError } from '../errors.js';
import type { EngineError } from '../errors.js';
import { validatePlan } from '../plan.js';
import type { Result, RoundPlan } from '../types.js';
import { DEFAULT_RESAMPLE_COUNT, MAX_RESAMPLE_COUNT } from './constants.js';
import type { RatingHashFn } from './types.js';

/** The six plan fields, read as own data properties before validatePlan is called. */
const PLAN_KEYS = [
  'workflowsPerArena',
  'tasksPerWorkflow',
  'countedBallotsPerTaskPerWorkflow',
  'seats',
  'ballotsPerSeat',
  'tasksPerWorkflowPerSeat',
] as const;

/** What the checks of Requirements 1 and 2 give back. Records are not read here. */
export interface ValidatedRatingHeader {
  readonly plan: RoundPlan;
  readonly workflowIds: readonly string[];
  readonly taskIds: readonly string[];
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
 * called, and the input is never changed. The record checks come later.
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

  const rawCount = own(input, 'resampleCount');
  let resampleCount = DEFAULT_RESAMPLE_COUNT;
  if (rawCount !== undefined) {
    if (typeof rawCount !== 'number' || !Number.isInteger(rawCount)) {
      return fail('resampleCount', 'not-an-integer');
    }
    if (rawCount < 1 || rawCount > MAX_RESAMPLE_COUNT) return fail('resampleCount', 'out-of-range');
    resampleCount = rawCount;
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

  return {
    ok: true,
    value: {
      plan,
      workflowIds: workflows.value,
      taskIds: tasks.value,
      attemptNumbers,
      resampleCount,
      seed,
      seedCommitment,
      hash: hash as RatingHashFn,
    },
  };
}
