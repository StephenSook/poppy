import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { scoreRatings } from './compute.js';
import type { RatingRecord, RatingResult } from './types.js';
import { validateRatingInput } from './validate.js';

// All fixtures here are synthetic. They are not real votes, runs or ids.
const NUM_RUNS = 100;

/** An independent table, not the one in compute.ts. */
function halfWinPoints(result: RatingResult): number {
  if (result === 'workflow') return 2;
  if (result === 'tie') return 1;
  return 0;
}

const resultArb = fc.constantFrom<RatingResult>('workflow', 'tie', 'baseline');

/** Each workflow is all-workflow, all-baseline or mixed, so both boundaries are hit often. */
const modeArb = fc.constantFrom('workflow', 'baseline', 'mixed') as fc.Arbitrary<
  'workflow' | 'baseline' | 'mixed'
>;

interface Case {
  readonly input: unknown;
  readonly workflowIds: string[];
}

const caseArb: fc.Arbitrary<Case> = fc
  .record({
    w: fc.integer({ min: 1, max: 4 }),
    extraTasks: fc.integer({ min: 0, max: 3 }),
    b: fc.integer({ min: 1, max: 3 }),
    seed: fc.string({ minLength: 1, maxLength: 8 }),
  })
  .chain(({ w, extraTasks, b, seed }) => {
    const t = w + extraTasks;
    const workflowIds = Array.from({ length: w }, (_, i) => `synthetic-wf-${i}`);
    const taskIds = Array.from({ length: t }, (_, i) => `synthetic-task-${i}`);
    const perWorkflow = t * b;
    return fc
      .tuple(
        fc.array(modeArb, { minLength: w, maxLength: w }),
        fc.array(fc.array(resultArb, { minLength: perWorkflow, maxLength: perWorkflow }), {
          minLength: w,
          maxLength: w,
        }),
      )
      .map(([modes, results]) => {
        const records: RatingRecord[] = [];
        workflowIds.forEach((workflowId, wi) => {
          const mode = modes[wi] as 'workflow' | 'baseline' | 'mixed';
          const drawn = results[wi] as RatingResult[];
          let k = 0;
          for (const taskId of taskIds) {
            for (let j = 0; j < b; j++) {
              const result: RatingResult = mode === 'mixed' ? (drawn[k] as RatingResult) : mode;
              k++;
              records.push({ taskId, workflowId, result });
            }
          }
        });
        const input = {
          plan: {
            workflowsPerArena: w,
            tasksPerWorkflow: t,
            countedBallotsPerTaskPerWorkflow: b,
            seats: t * b,
            ballotsPerSeat: w,
            tasksPerWorkflowPerSeat: 1,
          },
          workflowIds,
          taskIds,
          records,
          attempts: workflowIds.map((workflowId) => ({ workflowId, attemptNumber: 1 })),
          resampleCount: 10,
          seed,
          seedCommitment: seed,
          hash: (text: string) => text,
        };
        return { input, workflowIds };
      });
  });

describe('rating win share (Property 3)', () => {
  it(
    'Feature: rating-engine, Property 3: exact win share and boundary flag. ' +
      '**Validates: Requirements 3.2, 3.3, 3.4, 3.7, 3.8, 3.9, 3.12**',
    () => {
      fc.assert(
        fc.property(caseArb, ({ input }) => {
          const checked = validateRatingInput(input);
          expect(checked.ok).toBe(true);
          if (!checked.ok) return;
          const scored = scoreRatings(checked.value);
          const records = (input as { records: RatingRecord[] }).records;

          expect(scored.point).toHaveLength(scored.workflowIds.length);
          scored.workflowIds.forEach((workflowId, i) => {
            const mine = records.filter((r) => r.workflowId === workflowId);
            let recount = 0;
            for (const r of mine) recount += halfWinPoints(r.result);

            const share = scored.point[i]!;
            expect(share.numerator).toBe(recount);
            expect(share.denominator).toBe(2 * mine.length);
            expect(share.numerator / share.denominator).toBeGreaterThanOrEqual(0);
            expect(share.numerator / share.denominator).toBeLessThanOrEqual(1);

            const allWorkflow = mine.every((r) => r.result === 'workflow');
            const allBaseline = mine.every((r) => r.result === 'baseline');
            const expected = allWorkflow ? 'upper' : allBaseline ? 'lower' : 'none';
            expect(share.flag).toBe(expected);
          });
        }),
        { numRuns: NUM_RUNS },
      );
    },
  );
});
