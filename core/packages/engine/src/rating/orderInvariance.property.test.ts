import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { recomputeRatingVerdict } from './serialize.js';
import type { AttemptEntry, RatingInput, RatingRecord, RatingResult } from './types.js';

// All fixtures here are synthetic. They are not real votes, runs, seeds or ids.
// The hash is a toy function, not SHA-256.
const NUM_RUNS = 100;
const toyHash = (t: string): string => `toy:${t}`;

const permutation = <T>(items: readonly T[]): fc.Arbitrary<T[]> =>
  fc.shuffledSubarray([...items], { minLength: items.length, maxLength: items.length });

interface Case {
  base: RatingInput;
  records: RatingRecord[];
  workflowIds: string[];
  taskIds: string[];
  attempts: AttemptEntry[];
}

const caseArb: fc.Arbitrary<Case> = fc
  .record({
    w: fc.integer({ min: 1, max: 3 }),
    tpp: fc.integer({ min: 1, max: 2 }),
    b: fc.integer({ min: 1, max: 2 }),
    seed: fc.string({ minLength: 1, maxLength: 6 }),
    resampleCount: fc.integer({ min: 1, max: 30 }),
  })
  .chain((p) => {
    const t = p.w * p.tpp;
    const n = p.w * t * p.b;
    return fc
      .record({
        results: fc.array(fc.constantFrom<RatingResult>('workflow', 'tie', 'baseline'), {
          minLength: n,
          maxLength: n,
        }),
        attemptNumbers: fc.array(fc.constantFrom(1, 2), { minLength: p.w, maxLength: p.w }),
      })
      .chain(({ results, attemptNumbers }) => {
        const workflowIds = Array.from({ length: p.w }, (_, i) => `wf-${String(i)}`);
        const taskIds = Array.from({ length: t }, (_, i) => `task-${String(i)}`);
        const records: RatingRecord[] = [];
        let i = 0;
        for (const workflowId of workflowIds)
          for (const taskId of taskIds)
            for (let j = 0; j < p.b; j++)
              records.push({ taskId, workflowId, result: results[i++] as RatingResult });
        const attempts: AttemptEntry[] = workflowIds.map((workflowId, k) => ({
          workflowId,
          attemptNumber: attemptNumbers[k] as number,
        }));
        const base = {
          plan: {
            workflowsPerArena: p.w,
            tasksPerWorkflow: t,
            countedBallotsPerTaskPerWorkflow: p.b,
            seats: p.w * p.b,
            ballotsPerSeat: p.w * p.tpp,
            tasksPerWorkflowPerSeat: p.tpp,
          },
          workflowIds,
          taskIds,
          records,
          attempts,
          resampleCount: p.resampleCount,
          seed: p.seed,
          seedCommitment: toyHash(p.seed),
          hash: toyHash,
        } as unknown as RatingInput;
        // Four independent permutations, any of which may be the identity.
        return fc.record({
          base: fc.constant(base),
          records: permutation(records),
          workflowIds: permutation(workflowIds),
          taskIds: permutation(taskIds),
          attempts: permutation(attempts),
        });
      });
  });

const bytesOf = (input: RatingInput): number[] => {
  const out = recomputeRatingVerdict(input);
  if (!out.ok) throw new Error('synthetic input was refused');
  return Array.from(out.value);
};

describe('order invariance (Property 7)', () => {
  it('Feature: rating-engine, Property 7: permuting records, workflow ids, task ids or attempts leaves the bytes identical. **Validates: Requirements 8.1**', () => {
    fc.assert(
      fc.property(caseArb, (c) => {
        const expected = bytesOf(c.base);
        const permuted: RatingInput = {
          ...c.base,
          records: c.records,
          workflowIds: c.workflowIds,
          taskIds: c.taskIds,
          attempts: c.attempts,
        };
        expect(bytesOf(permuted)).toStrictEqual(expected);
        // Each list permuted alone, so no pair of permutations can mask a difference.
        expect(bytesOf({ ...c.base, records: c.records })).toStrictEqual(expected);
        expect(bytesOf({ ...c.base, workflowIds: c.workflowIds })).toStrictEqual(expected);
        expect(bytesOf({ ...c.base, taskIds: c.taskIds })).toStrictEqual(expected);
        expect(bytesOf({ ...c.base, attempts: c.attempts })).toStrictEqual(expected);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
