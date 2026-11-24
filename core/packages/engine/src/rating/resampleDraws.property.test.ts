import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { createGenerator } from '../random.js';
import type { SeededGenerator } from '../random.js';
import { computeRatingVerdict, computeWith, drawResampleNumerators, scoreRatings } from './compute.js';
import type { GeneratorFactory } from './compute.js';
import type { RatingInput, RatingResult } from './types.js';
import { validateRatingInput } from './validate.js';

// All fixtures here are synthetic. They are not real votes, runs or ids.
// The hash is a toy function, not SHA-256.
const NUM_RUNS = 100;
const toyHash = (t: string): string => `toy:${t}`;
const POINTS: Readonly<Record<RatingResult, number>> = { workflow: 2, tie: 1, baseline: 0 };

interface Rec {
  taskId: string;
  workflowId: string;
  result: RatingResult;
}

const resultArb = fc.constantFrom<RatingResult>('workflow', 'tie', 'baseline');

interface Data {
  seed: string;
  resampleCount: number;
  b: number;
  workflowIds: string[];
  taskIds: string[];
  input: RatingInput;
  /** The same ids, seed, T and R, with different results and a different record order. */
  other: RatingInput;
}

function build(d: Omit<Data, 'input' | 'other'>, plan: unknown, recs: Rec[]): RatingInput {
  return {
    plan,
    workflowIds: d.workflowIds,
    taskIds: d.taskIds,
    records: recs,
    attempts: d.workflowIds.map((workflowId) => ({ workflowId, attemptNumber: 1 })),
    resampleCount: d.resampleCount,
    seed: d.seed,
    seedCommitment: toyHash(d.seed),
    hash: toyHash,
  } as unknown as RatingInput;
}

const dataArb: fc.Arbitrary<Data> = fc
  .record({
    w: fc.integer({ min: 1, max: 4 }),
    tpp: fc.integer({ min: 1, max: 3 }),
    k: fc.integer({ min: 1, max: 3 }),
    b: fc.integer({ min: 1, max: 2 }),
    seed: fc.string({ minLength: 1, maxLength: 8 }),
    resampleCount: fc.integer({ min: 1, max: 60 }),
  })
  .chain((p) => {
    const t = p.w * p.tpp * p.k;
    const n = p.w * t * p.b;
    return fc
      .record({
        a: fc.array(resultArb, { minLength: n, maxLength: n }),
        c: fc.array(resultArb, { minLength: n, maxLength: n }),
        order: fc.array(fc.nat(), { minLength: n, maxLength: n }),
      })
      .map(({ a, c, order }) => {
        const workflowIds = Array.from({ length: p.w }, (_, i) => `wf-${i}`);
        const taskIds = Array.from({ length: t }, (_, i) => `task-${i}`);
        const slots: { taskId: string; workflowId: string }[] = [];
        for (const workflowId of workflowIds) {
          for (const taskId of taskIds) {
            for (let j = 0; j < p.b; j++) slots.push({ taskId, workflowId });
          }
        }
        const recsA: Rec[] = slots.map((s, i) => ({ ...s, result: a[i] as RatingResult }));
        const recsB: Rec[] = slots
          .map((s, i) => ({ rec: { ...s, result: c[i] as RatingResult }, key: order[i] as number }))
          .sort((x, y) => x.key - y.key)
          .map((x) => x.rec)
          .reverse();
        const plan = {
          workflowsPerArena: p.w,
          tasksPerWorkflow: t,
          countedBallotsPerTaskPerWorkflow: p.b,
          seats: p.w * p.k * p.b,
          ballotsPerSeat: p.w * p.tpp,
          tasksPerWorkflowPerSeat: p.tpp,
        };
        const base = { seed: p.seed, resampleCount: p.resampleCount, b: p.b, workflowIds, taskIds };
        return { ...base, input: build(base, plan, recsA), other: build(base, plan, recsB) };
      });
  });

/** A call-counting, call-logging wrapper around the real generator. */
function loggingFactory(): { factory: GeneratorFactory; log: number[] } {
  const log: number[] = [];
  const factory: GeneratorFactory = (seed) => {
    const made = createGenerator(seed);
    if (!made.ok) return made;
    const inner = made.value;
    const gen: SeededGenerator = {
      nextUint32: () => {
        const u = inner.nextUint32();
        log.push(u);
        return u;
      },
      nextFloat: () => inner.nextFloat(),
      nextInt: (m) => inner.nextInt(m),
    };
    return { ok: true, value: gen };
  };
  return { factory, log };
}

function runLogged(input: RatingInput): number[] {
  const logged = loggingFactory();
  const out = computeWith(input, logged.factory);
  expect(out.ok).toBe(true);
  return logged.log;
}

/** Replays a logged sequence into per-resample task multiplicities, with its own rejection rule. */
function replay(log: readonly number[], taskCount: number, resampleCount: number): number[][] {
  const limit = 4294967296 - (4294967296 % taskCount);
  let pos = 0;
  const resamples: number[][] = [];
  for (let r = 0; r < resampleCount; r++) {
    const mult = new Array<number>(taskCount).fill(0);
    for (let s = 0; s < taskCount; s++) {
      let u = log[pos++] as number;
      while (u >= limit) u = log[pos++] as number;
      mult[u % taskCount] = (mult[u % taskCount] as number) + 1;
    }
    resamples.push(mult);
  }
  expect(pos).toBe(log.length);
  return resamples;
}

describe('resample draws (Property 4)', () => {
  it(
    'Feature: rating-engine, Property 4: the draw log and call count depend only on seed, T and R. ' +
      '**Validates: Requirements 4.1, 4.2, 4.3, 4.4, 4.6, 4.7, 4.10**',
    () => {
      fc.assert(
        fc.property(dataArb, ({ input, other }) => {
          const logA = runLogged(input);
          const logB = runLogged(other);
          expect(logB.length).toBe(logA.length);
          expect(logB).toStrictEqual(logA);
        }),
        { numRuns: NUM_RUNS },
      );
    },
  );

  it(
    'Feature: rating-engine, Property 4: a task drawn k times brings all its records k times. ' +
      '**Validates: Requirements 4.1, 4.2, 4.3, 4.4, 4.6, 4.7, 4.10**',
    () => {
      fc.assert(
        fc.property(dataArb, (data) => {
          const { input, seed, resampleCount, workflowIds, taskIds } = data;
          const log = runLogged(input);
          const checked = validateRatingInput(input);
          expect(checked.ok).toBe(true);
          if (!checked.ok) return;
          const scored = scoreRatings(checked.value);
          const drawn = drawResampleNumerators(scored, seed, resampleCount);
          expect(drawn.ok).toBe(true);
          if (!drawn.ok) return;

          const resamples = replay(log, taskIds.length, resampleCount);
          const records = input.records as unknown as Rec[];
          const sortedWf = [...workflowIds].sort();
          const sortedTasks = [...taskIds].sort();
          sortedWf.forEach((wf, w) => {
            // Explicit resample: copy each drawn task's records for this workflow k times.
            const expected = resamples.map((mult) => {
              let sum = 0;
              mult.forEach((k, t) => {
                for (const rec of records) {
                  if (rec.workflowId === wf && rec.taskId === sortedTasks[t]) {
                    sum += k * POINTS[rec.result];
                  }
                }
              });
              return sum;
            });
            expected.sort((x, y) => x - y);
            expect(Array.from(drawn.value[w] as Int32Array)).toStrictEqual(expected);
          });
          // Every resample holds exactly T draws.
          for (const mult of resamples) {
            expect(mult.reduce((x, y) => x + y, 0)).toBe(taskIds.length);
          }
        }),
        { numRuns: NUM_RUNS },
      );
    },
  );

  it(
    'Feature: rating-engine, Property 4: two calls on the same input return identical verdicts. ' +
      '**Validates: Requirements 4.1, 4.2, 4.3, 4.4, 4.6, 4.7, 4.10**',
    () => {
      fc.assert(
        fc.property(dataArb, ({ input }) => {
          const first = computeRatingVerdict(input);
          const second = computeRatingVerdict(input);
          expect(first.ok).toBe(true);
          expect(second).toStrictEqual(first);
        }),
        { numRuns: NUM_RUNS },
      );
    },
  );
});
