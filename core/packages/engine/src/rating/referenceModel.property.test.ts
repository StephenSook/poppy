import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { createGenerator } from '../random.js';
import { computeRatingVerdict } from './compute.js';
import type { RatingInput, RatingResult } from './types.js';

// All fixtures here are synthetic. They are not real votes, runs or ids.
// The hash is a toy function, not SHA-256.
const NUM_RUNS = 100;
const toyHash = (t: string): string => `toy:${t}`;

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
  attempts: Record<string, 1 | 2>;
  records: Rec[];
  input: RatingInput;
}

const dataArb: fc.Arbitrary<Data> = fc
  .record({
    w: fc.integer({ min: 1, max: 4 }),
    tpp: fc.integer({ min: 1, max: 3 }),
    k: fc.integer({ min: 1, max: 3 }),
    b: fc.integer({ min: 1, max: 2 }),
    seed: fc.string({ minLength: 1, maxLength: 8 }),
    resampleCount: fc.integer({ min: 1, max: 120 }),
  })
  .chain((p) => {
    const t = p.w * p.tpp * p.k;
    const n = p.w * t * p.b;
    return fc
      .record({
        results: fc.array(resultArb, { minLength: n, maxLength: n }),
        attemptNums: fc.array(fc.constantFrom<1 | 2>(1, 2), { minLength: p.w, maxLength: p.w }),
      })
      .map(({ results, attemptNums }) => {
        const workflowIds = Array.from({ length: p.w }, (_, i) => `wf-${i}`);
        const taskIds = Array.from({ length: t }, (_, i) => `task-${i}`);
        const records: Rec[] = [];
        let i = 0;
        for (const workflowId of workflowIds) {
          for (const taskId of taskIds) {
            for (let j = 0; j < p.b; j++) {
              records.push({ taskId, workflowId, result: results[i++] as RatingResult });
            }
          }
        }
        const attempts: Record<string, 1 | 2> = {};
        workflowIds.forEach((id, idx) => {
          attempts[id] = attemptNums[idx] as 1 | 2;
        });
        const plan = {
          workflowsPerArena: p.w,
          tasksPerWorkflow: t,
          countedBallotsPerTaskPerWorkflow: p.b,
          seats: p.w * p.k * p.b,
          ballotsPerSeat: p.w * p.tpp,
          tasksPerWorkflowPerSeat: p.tpp,
        };
        const input = {
          plan,
          workflowIds,
          taskIds,
          records,
          attempts: workflowIds.map((workflowId) => ({
            workflowId,
            attemptNumber: attempts[workflowId] as number,
          })),
          resampleCount: p.resampleCount,
          seed: p.seed,
          seedCommitment: toyHash(p.seed),
          hash: toyHash,
        } as unknown as RatingInput;
        return {
          seed: p.seed,
          resampleCount: p.resampleCount,
          b: p.b,
          workflowIds,
          taskIds,
          attempts,
          records,
          input,
        };
      });
  });

// ---- Independent reference model -------------------------------------------------------------

const POINTS: Readonly<Record<RatingResult, number>> = { workflow: 2, tie: 1, baseline: 0 };
const BP: Readonly<Record<1 | 2, { lower: number; upper: number }>> = {
  1: { lower: 250, upper: 9750 },
  2: { lower: 125, upper: 9875 },
};
const M32 = 4294967296;

/** Draws R resamples of T task indexes with its own rejection sampling on nextUint32. */
function referenceDraws(seed: string, taskCount: number, resampleCount: number): number[][] {
  const made = createGenerator(seed);
  if (!made.ok) throw new Error('generator refused a valid seed');
  const gen = made.value;
  const limit = M32 - (M32 % taskCount);
  const draws: number[][] = [];
  for (let r = 0; r < resampleCount; r++) {
    const slots: number[] = [];
    while (slots.length < taskCount) {
      const u = gen.nextUint32();
      if (u >= limit) continue;
      slots.push(u % taskCount);
    }
    draws.push(slots);
  }
  return draws;
}

/** Type 1 percentile: the smallest v with count(values <= v) x 10000 >= bp x n. */
function type1(values: readonly number[], bp: number): number {
  const n = values.length;
  const sorted = [...values].sort((x, y) => x - y);
  for (const v of sorted) {
    let count = 0;
    for (const x of values) if (x <= v) count++;
    if (count * 10000 >= bp * n) return v;
  }
  throw new Error('no percentile found');
}

interface Ref {
  lower: { numerator: number; denominator: number };
  upper: { numerator: number; denominator: number };
}

function reference(data: Data, workflowId: string, draws: number[][]): Ref {
  const sortedTasks = [...data.taskIds].sort();
  const own = data.records.filter((r) => r.workflowId === workflowId);
  const shares: number[] = [];
  let denominator = 0;
  for (const slots of draws) {
    // The resample as a literal list of records.
    const list: Rec[] = [];
    for (const idx of slots) {
      const taskId = sortedTasks[idx] as string;
      for (const rec of own) if (rec.taskId === taskId) list.push(rec);
    }
    let points = 0;
    for (const rec of list) points += POINTS[rec.result];
    denominator = 2 * list.length;
    shares.push(points / denominator);
  }
  const bp = BP[data.attempts[workflowId] as 1 | 2];
  return {
    lower: { numerator: Math.round(type1(shares, bp.lower) * denominator), denominator },
    upper: { numerator: Math.round(type1(shares, bp.upper) * denominator), denominator },
  };
}

describe('bounds and gate against a reference model (Property 5)', () => {
  it(
    'Feature: rating-engine, Property 5: lower, upper and listed match an independent reference model. ' +
      '**Validates: Requirements 4.8, 4.9, 4.11, 5.2, 5.3, 5.4, 5.5**',
    () => {
      fc.assert(
        fc.property(dataArb, (data) => {
          const out = computeRatingVerdict(data.input);
          expect(out.ok).toBe(true);
          if (!out.ok) return;
          const draws = referenceDraws(data.seed, data.taskIds.length, data.resampleCount);
          expect(out.value.workflows.length).toBe(data.workflowIds.length);
          for (const entry of out.value.workflows) {
            const ref = reference(data, entry.workflowId, draws);
            expect(entry.attemptNumber).toBe(data.attempts[entry.workflowId]);
            expect(entry.lower.numerator).toBe(ref.lower.numerator);
            expect(entry.lower.denominator).toBe(ref.lower.denominator);
            expect(entry.upper.numerator).toBe(ref.upper.numerator);
            expect(entry.upper.denominator).toBe(ref.upper.denominator);
            // lower <= upper over the shared denominator.
            expect(entry.lower.numerator).toBeLessThanOrEqual(entry.upper.numerator);
            // Gate from integers only.
            expect(entry.listed).toBe(2 * entry.lower.numerator > entry.lower.denominator);
            expect(entry.listed).toBe(2 * ref.lower.numerator > ref.lower.denominator);
          }
        }),
        { numRuns: NUM_RUNS },
      );
    },
  );

  it(
    'Feature: rating-engine, Property 5: both attempt numbers are exercised. ' +
      '**Validates: Requirements 4.8, 4.9, 4.11, 5.2, 5.3, 5.4, 5.5**',
    () => {
      const seen = new Set<number>();
      fc.assert(
        fc.property(dataArb, (data) => {
          const out = computeRatingVerdict(data.input);
          expect(out.ok).toBe(true);
          if (!out.ok) return;
          for (const entry of out.value.workflows) {
            seen.add(entry.attemptNumber);
            const bp = BP[entry.attemptNumber as 1 | 2];
            expect(entry.lowerPercentileBp).toBe(bp.lower);
            expect(entry.upperPercentileBp).toBe(bp.upper);
          }
        }),
        { numRuns: NUM_RUNS },
      );
      expect([...seen].sort()).toStrictEqual([1, 2]);
    },
  );
});
