import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { computeRatingVerdict } from './compute.js';
import type { AttemptEntry, RatingInput, RatingRecord, RatingResult } from './types.js';

// All fixtures here are synthetic. They are not real votes, runs, seeds or ids.
// The hash is a toy function, not SHA-256.
const NUM_RUNS = 100;
const toyHash = (t: string): string => `toy:${t}`;

interface Case {
  base: RatingInput;
  records: RatingRecord[];
  flipIndex: number;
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
        flipIndex: fc.integer({ min: 0, max: n - 1 }),
        flipFrom: fc.constantFrom<RatingResult>('tie', 'baseline'),
      })
      .map(({ results, attemptNumbers, flipIndex, flipFrom }) => {
        // The chosen record always starts as baseline or tie.
        const fixed = [...results];
        fixed[flipIndex] = flipFrom;
        const workflowIds = Array.from({ length: p.w }, (_, i) => `wf-${String(i)}`);
        const taskIds = Array.from({ length: t }, (_, i) => `task-${String(i)}`);
        const records: RatingRecord[] = [];
        let i = 0;
        for (const workflowId of workflowIds)
          for (const taskId of taskIds)
            for (let j = 0; j < p.b; j++)
              records.push({ taskId, workflowId, result: fixed[i++] as RatingResult });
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
        return { base, records, flipIndex };
      });
  });

const verdictOf = (input: RatingInput) => {
  const out = computeRatingVerdict(input);
  if (!out.ok) throw new Error('synthetic input was refused');
  return out.value;
};

describe('monotonicity (Property 8)', () => {
  it('Feature: rating-engine, Property 8: changing a baseline or tie record to workflow never lowers that workflow and leaves others identical. **Validates: Requirements 8.3, 8.4, 8.5, 8.6, 8.7**', () => {
    fc.assert(
      fc.property(caseArb, (c) => {
        const flipped = c.records.map((r, i) =>
          i === c.flipIndex ? { ...r, result: 'workflow' as const } : r,
        );
        const target = (c.records[c.flipIndex] as RatingRecord).workflowId;
        const before = verdictOf(c.base);
        const after = verdictOf({ ...c.base, records: flipped });
        expect(after.workflows.length).toBe(before.workflows.length);
        for (let k = 0; k < before.workflows.length; k++) {
          const a = before.workflows[k]!;
          const z = after.workflows[k]!;
          expect(z.workflowId).toBe(a.workflowId);
          if (a.workflowId !== target) {
            expect(JSON.stringify(z)).toBe(JSON.stringify(a));
            continue;
          }
          for (const key of ['point', 'lower', 'upper'] as const) {
            expect(z[key].denominator).toBe(a[key].denominator);
            expect(z[key].numerator).toBeGreaterThanOrEqual(a[key].numerator);
          }
          if (a.listed) expect(z.listed).toBe(true);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
