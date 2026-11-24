import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { validatePlan } from '../plan.js';
import { createGenerator } from '../random.js';
import { computeRatingVerdict, computeWith } from './compute.js';
import type { GeneratorFactory } from './compute.js';
import type { RatingInput, RatingResult } from './types.js';
import { validateRatingInput } from './validate.js';

// All fixtures here are synthetic. They are not real votes, runs or ids.
// The hash is a toy function, not SHA-256.
const NUM_RUNS = 200;
const toyHash = (t: string): string => `toy:${t}`;

type Input = Record<string, unknown>;

const PLAN_KEYS = [
  'workflowsPerArena',
  'tasksPerWorkflow',
  'countedBallotsPerTaskPerWorkflow',
  'seats',
  'ballotsPerSeat',
  'tasksPerWorkflowPerSeat',
] as const;

// ---- The valid-input arbitrary of design.md ----

const resultArb = fc.constantFrom<RatingResult>('workflow', 'tie', 'baseline');

/** Data only. The hash function is added by materialize, so no function sits in generated data. */
const validDataArb: fc.Arbitrary<Input> = fc
  .record({
    w: fc.integer({ min: 1, max: 6 }),
    tpp: fc.integer({ min: 1, max: 4 }),
    k: fc.integer({ min: 1, max: 3 }),
    b: fc.integer({ min: 1, max: 4 }),
    seed: fc.string({ minLength: 1, maxLength: 8 }),
    resampleCount: fc.integer({ min: 1, max: 200 }),
    suffixes: fc.array(fc.constantFrom('', 'é', '😀', '日本'), { minLength: 80, maxLength: 80 }),
    attempts: fc.array(fc.constantFrom(1, 2), { minLength: 6, maxLength: 6 }),
  })
  .chain((p) => {
    const t = p.w * p.tpp * p.k;
    const n = p.w * t * p.b;
    return fc.array(resultArb, { minLength: n, maxLength: n }).map((results): Input => {
      const workflowIds = Array.from({ length: p.w }, (_, i) => `wf-${i}${p.suffixes[i] ?? ''}`);
      const taskIds = Array.from({ length: t }, (_, i) => `task-${i}${p.suffixes[p.w + i] ?? ''}`);
      const records: Record<string, unknown>[] = [];
      let r = 0;
      for (const workflowId of workflowIds) {
        for (const taskId of taskIds) {
          for (let j = 0; j < p.b; j++) {
            records.push({ taskId, workflowId, result: results[r] as RatingResult });
            r++;
          }
        }
      }
      return {
        plan: {
          workflowsPerArena: p.w,
          tasksPerWorkflow: t,
          countedBallotsPerTaskPerWorkflow: p.b,
          seats: p.w * p.k * p.b,
          ballotsPerSeat: p.w * p.tpp,
          tasksPerWorkflowPerSeat: p.tpp,
        },
        workflowIds,
        taskIds,
        records,
        attempts: workflowIds.map((workflowId, i) => ({
          workflowId,
          attemptNumber: p.attempts[i] as number,
        })),
        resampleCount: p.resampleCount,
        seed: p.seed,
        seedCommitment: toyHash(p.seed),
      };
    });
  });

/** A fresh, mutable copy with the toy hash attached. */
function materialize(data: Input): Input {
  return { ...structuredClone(data), hash: toyHash };
}

// ---- Breakers, one per position in the Requirement 1.21 check order ----

type Expected =
  | { readonly code: string; readonly field: string; readonly reason: string }
  | { readonly planError: Input };

interface Outcome {
  readonly input: unknown;
  readonly expected: Expected;
}

type Breaker = (input: Input, sel: number) => Outcome;

function asRec(v: unknown): Input {
  return v as Input;
}
function asList(v: unknown): unknown[] {
  return v as unknown[];
}
function pick<T>(items: readonly T[], sel: number): T {
  return items[sel % items.length] as T;
}

function rating(field: string, reason: string): Expected {
  return { code: 'RatingInputError', field, reason };
}

function idsBreaker(key: 'workflowIds' | 'taskIds'): Breaker {
  return (input, sel) => {
    const ids = asList(input[key]);
    const i = Math.floor(sel / 4);
    const variant = sel % 4;
    let reason: string;
    if (variant === 0) {
      input[key] = 'not-a-list';
      reason = 'not-an-array';
    } else if (variant === 1) {
      ids[i % ids.length] = pick(['', 7, null], i);
      reason = 'not-a-non-empty-string';
    } else if (variant === 2) {
      ids.push(ids[0]);
      reason = 'duplicate';
    } else {
      ids.push('extra-synthetic-id');
      reason = 'count-mismatch';
    }
    return { input, expected: rating(key, reason) };
  };
}

/** Applies fn to one record chosen by sel, when it is still an object. */
function onRecord(input: Input, sel: number, fn: (rec: Input) => void): void {
  const list = asList(input['records']);
  const rec = list[Math.floor(sel / 4) % list.length];
  if (typeof rec === 'object' && rec !== null && !Array.isArray(rec)) fn(rec as Input);
}

const BREAKERS: readonly Breaker[] = [
  // 0: input is not an object
  (_input, sel) => ({
    input: pick([null, [], 5, 'x', undefined, true], sel),
    expected: rating('input', 'not-an-object'),
  }),
  // 1: plan is not an object
  (input, sel) => {
    input['plan'] = pick([null, 5, [], 'x', undefined], sel);
    return { input, expected: rating('plan', 'not-an-object') };
  },
  // 2: plan is missing one of the six fields
  (input, sel) => {
    delete asRec(input['plan'])[pick(PLAN_KEYS, sel)];
    return { input, expected: rating('plan', 'missing-field') };
  },
  // 3: validatePlan rejects the plan (all six fields present)
  (input) => {
    const plan = asRec(input['plan']);
    plan['seats'] = (plan['seats'] as number) + 1;
    return { input, expected: { planError: structuredClone(plan) } };
  },
  // 4: workflowIds (1.6)
  idsBreaker('workflowIds'),
  // 5: taskIds (1.7)
  idsBreaker('taskIds'),
  // 6: attempts (1.8)
  (input, sel) => {
    const attempts = asList(input['attempts']);
    const variant = sel % 5;
    let reason: string;
    if (variant === 0) {
      input['attempts'] = {};
      reason = 'not-an-array';
    } else if (variant === 1) {
      attempts.push({ workflowId: 'unknown-synthetic-wf', attemptNumber: 1 });
      reason = 'unknown-workflow';
    } else if (variant === 2) {
      attempts.push(structuredClone(attempts[0]));
      reason = 'duplicate';
    } else if (variant === 3) {
      attempts.pop();
      reason = 'missing';
    } else {
      asRec(attempts[Math.floor(sel / 5) % attempts.length])['attemptNumber'] = pick(
        [0, 3, 1.5, '1', undefined],
        Math.floor(sel / 25),
      );
      reason = 'not-1-or-2';
    }
    return { input, expected: rating('attemptNumber', reason) };
  },
  // 7: resampleCount (1.10)
  (input, sel) => {
    const variant = sel % 2;
    if (variant === 0) {
      input['resampleCount'] = pick([1.5, '5', Number.NaN, null, undefined], sel >> 1);
      return { input, expected: rating('resampleCount', 'not-an-integer') };
    }
    input['resampleCount'] = pick([0, -1, 100001], sel >> 1);
    return { input, expected: rating('resampleCount', 'out-of-range') };
  },
  // 7b: resampleCount x task count is above the work limit (1.24). The plan, ids and attempts are
  // replaced by a valid one-workflow plan with enough tasks, so every earlier check still passes.
  (input, sel) => {
    const [resampleCount, taskCount] = pick(
      [
        [100000, 101],
        [100000, 150],
        [50001, 200],
        [2000, 5001],
      ] as const,
      sel,
    );
    input['plan'] = {
      workflowsPerArena: 1,
      tasksPerWorkflow: taskCount,
      countedBallotsPerTaskPerWorkflow: 1,
      seats: taskCount,
      ballotsPerSeat: 1,
      tasksPerWorkflowPerSeat: 1,
    };
    input['workflowIds'] = ['wf-limit'];
    input['taskIds'] = Array.from({ length: taskCount }, (_, i) => `task-${String(i)}`);
    input['attempts'] = [{ workflowId: 'wf-limit', attemptNumber: 1 }];
    input['resampleCount'] = resampleCount;
    return { input, expected: rating('resampleCount', 'work-limit') };
  },
  // 8: seed (1.11)
  (input, sel) => {
    input['seed'] = pick(['', 5, undefined], sel);
    return { input, expected: rating('seed', 'not-a-non-empty-string') };
  },
  // 9: seedCommitment (1.12)
  (input, sel) => {
    input['seedCommitment'] = pick(['', 5, undefined], sel);
    return { input, expected: rating('seedCommitment', 'not-a-non-empty-string') };
  },
  // 10: hash (1.13)
  (input, sel) => {
    input['hash'] = pick([undefined, 'sha', {}], sel);
    return { input, expected: rating('hash', 'not-a-function') };
  },
  // 11: the seed commitment check (Requirement 2)
  (input, sel) => {
    const variant = sel % 3;
    if (variant === 0) {
      input['seedCommitment'] = `${String(input['seedCommitment'])}!`;
      return {
        input,
        expected: { code: 'SeedCommitmentError', field: 'seed', reason: 'commitment-mismatch' },
      };
    }
    if (variant === 1) {
      input['hash'] = (): string => {
        throw new Error('synthetic');
      };
      return { input, expected: rating('hash', 'threw') };
    }
    input['hash'] = ((): unknown => 42) as unknown as (t: string) => string;
    return { input, expected: rating('hash', 'not-a-string') };
  },
  // 12: records is not a list (1.14)
  (input, sel) => {
    input['records'] = pick([null, {}, 'x', undefined], sel);
    return { input, expected: rating('record', 'not-a-list') };
  },
  // 13: record shape (1.15)
  (input, sel) => {
    if (sel % 2 === 0) {
      const list = asList(input['records']);
      list[Math.floor(sel / 4) % list.length] = pick([null, 5, [], 'x'], sel >> 1);
      return { input, expected: rating('record', 'not-an-object') };
    }
    onRecord(input, sel, (rec) => {
      rec['extra'] = 1;
    });
    return { input, expected: rating('record', 'extra-field') };
  },
  // 14: record workflowId (1.16)
  (input, sel) => {
    onRecord(input, sel, (rec) => {
      rec['workflowId'] = pick(['unknown-synthetic-wf', 7, undefined], sel);
    });
    return { input, expected: rating('workflowId', 'not-in-workflow-ids') };
  },
  // 15: record taskId (1.17)
  (input, sel) => {
    onRecord(input, sel, (rec) => {
      rec['taskId'] = pick(['unknown-synthetic-task', 7, undefined], sel);
    });
    return { input, expected: rating('taskId', 'not-in-task-ids') };
  },
  // 16: record result (1.18)
  (input, sel) => {
    onRecord(input, sel, (rec) => {
      rec['result'] = pick(['win', 5, undefined, 'WORKFLOW'], sel);
    });
    return { input, expected: rating('result', 'unknown-result') };
  },
  // 17: count per (workflow, task) pair (1.19)
  (input) => {
    const list = asList(input['records']);
    list.push(structuredClone(list[0]));
    return { input, expected: rating('countPerTaskWorkflow', 'count-mismatch') };
  },
];

const breakArb = fc.record({
  pos: fc.integer({ min: 0, max: BREAKERS.length - 1 }),
  sels: fc.array(fc.nat({ max: 1000 }), { minLength: BREAKERS.length, maxLength: BREAKERS.length }),
  include: fc.array(fc.boolean(), { minLength: BREAKERS.length, maxLength: BREAKERS.length }),
});

// ---- Checks ----

/** A deep snapshot of the data fields. The hash function is compared by identity instead. */
function snapshot(input: unknown): unknown {
  if (typeof input !== 'object' || input === null) return input;
  if (Array.isArray(input)) return structuredClone(input);
  return structuredClone({ ...(input as Input), hash: undefined });
}

function hashOf(input: unknown): unknown {
  return typeof input === 'object' && input !== null && !Array.isArray(input)
    ? (input as Input)['hash']
    : undefined;
}

function countingFactory(): { factory: GeneratorFactory; calls: () => number } {
  let calls = 0;
  return {
    factory: (seed) => {
      calls++;
      return createGenerator(seed);
    },
    calls: () => calls,
  };
}

/** Runs both entry points on a failing input and checks the exact error and the side effects. */
function expectExactFailure(input: unknown, expected: Expected): void {
  const before = snapshot(input);
  const hashBefore = hashOf(input);
  const counter = countingFactory();

  const viaWith = computeWith(input as RatingInput, counter.factory);
  const viaPublic = computeRatingVerdict(input as RatingInput);

  expect(counter.calls()).toBe(0);
  expect(viaWith.ok).toBe(false);
  expect(viaPublic).toEqual(viaWith);
  if (viaWith.ok) return;

  if ('planError' in expected) {
    const direct = validatePlan(expected.planError);
    expect(direct.ok).toBe(false);
    expect(viaWith).toEqual(direct);
    expect(viaWith.error.code).toBe('PlanError');
  } else {
    expect(viaWith.error.code).toBe(expected.code);
    expect(viaWith.error.details).toStrictEqual({ field: expected.field, reason: expected.reason });
    expect(Object.keys(viaWith.error.details).sort()).toEqual(['field', 'reason']);
  }

  expect(snapshot(input)).toStrictEqual(before);
  expect(hashOf(input)).toBe(hashBefore);
}

describe('rating validation (Property 1)', () => {
  it(
    'Feature: rating-engine, Property 1: ordered validation and side-effect-free failure. ' +
      '**Validates: Requirements 1.2, 1.3, 1.5, 1.6, 1.7, 1.8, 1.10, 1.11, 1.12, 1.13, 1.14, ' +
      '1.15, 1.16, 1.17, 1.18, 1.19, 1.20, 1.21, 1.22, 1.23, 1.24**',
    () => {
      fc.assert(
        fc.property(validDataArb, breakArb, (data, brk) => {
          const input = materialize(data);
          let outcome: Outcome | undefined;
          // Later checks are broken first, then the chosen one on top, so the chosen check is
          // the earliest broken position and the input may also violate any later check.
          for (let p = BREAKERS.length - 1; p >= brk.pos; p--) {
            if (p === brk.pos || brk.include[p] === true) {
              outcome = (BREAKERS[p] as Breaker)(input, brk.sels[p] as number);
            }
          }
          const final = outcome as Outcome;
          expectExactFailure(final.input, final.expected);
        }),
        { numRuns: NUM_RUNS },
      );
    },
  );

  it(
    'Feature: rating-engine, Property 1: a valid input gives ok with the full record count. ' +
      '**Validates: Requirements 1.23**',
    () => {
      fc.assert(
        fc.property(validDataArb, (data) => {
          const input = materialize(data);
          const before = snapshot(input);
          const checked = validateRatingInput(input);
          expect(checked.ok).toBe(true);
          if (!checked.ok) return;
          const { workflowsPerArena, tasksPerWorkflow, countedBallotsPerTaskPerWorkflow } =
            checked.value.plan;
          expect(checked.value.records).toHaveLength(
            workflowsPerArena * tasksPerWorkflow * countedBallotsPerTaskPerWorkflow,
          );

          const counter = countingFactory();
          expect(computeWith(input as unknown as RatingInput, counter.factory).ok).toBe(true);
          expect(counter.calls()).toBeGreaterThan(0);
          expect(computeRatingVerdict(input as unknown as RatingInput).ok).toBe(true);
          expect(snapshot(input)).toStrictEqual(before);
        }),
        { numRuns: NUM_RUNS },
      );
    },
  );

  it('names the required breaking cases explicitly', () => {
    const base = fc.sample(validDataArb, { numRuns: 1, seed: 7 })[0] as Input;
    const cases: [unknown, Expected][] = [];
    for (const v of [null, [], 5]) cases.push([v, rating('input', 'not-an-object')]);
    for (const v of [null, 5, [], 'x']) {
      const input = materialize(base);
      input['plan'] = v;
      cases.push([input, rating('plan', 'not-an-object')]);
    }
    for (const key of PLAN_KEYS) {
      const input = materialize(base);
      delete asRec(input['plan'])[key];
      cases.push([input, rating('plan', 'missing-field')]);
    }
    for (const v of [null, {}, 'x']) {
      const input = materialize(base);
      input['records'] = v;
      cases.push([input, rating('record', 'not-a-list')]);
    }
    for (const [input, expected] of cases) expectExactFailure(input, expected);
  });
});
