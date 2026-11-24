import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import * as browserEntry from '../browser.js';
import * as indexEntry from '../index.js';
import type { RatingInput, RatingRecord, RatingResult } from './types.js';

// All fixtures here are synthetic. They are not real votes, runs, seeds or ids.
// The hash is a toy function, not SHA-256.
const NUM_RUNS = 100;
const toyHash = (t: string): string => `toy:${t}`;

const inputArb: fc.Arbitrary<RatingInput> = fc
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
      .map(({ results, attemptNumbers }) => {
        const workflowIds = Array.from({ length: p.w }, (_, i) => `wf-${String(i)}`);
        const taskIds = Array.from({ length: t }, (_, i) => `task-${String(i)}`);
        const records: RatingRecord[] = [];
        let i = 0;
        for (const workflowId of workflowIds)
          for (const taskId of taskIds)
            for (let j = 0; j < p.b; j++)
              records.push({ taskId, workflowId, result: results[i++] as RatingResult });
        return {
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
          attempts: workflowIds.map((workflowId, k) => ({
            workflowId,
            attemptNumber: attemptNumbers[k] as number,
          })),
          resampleCount: p.resampleCount,
          seed: p.seed,
          seedCommitment: toyHash(p.seed),
          hash: toyHash,
        } as unknown as RatingInput;
      });
  });

describe('entry points agree (Property 9)', () => {
  it('Feature: rating-engine, Property 9: browser and index export the same function and give byte-identical output. **Validates: Requirements 9.1, 9.2, 9.7**', () => {
    // One function, not two copies.
    expect(browserEntry.recomputeRatingVerdict).toBe(indexEntry.recomputeRatingVerdict);
    expect(browserEntry.computeRatingVerdict).toBe(indexEntry.computeRatingVerdict);
    expect(browserEntry.serializeRatingVerdict).toBe(indexEntry.serializeRatingVerdict);
    expect(browserEntry.parseRatingVerdict).toBe(indexEntry.parseRatingVerdict);

    fc.assert(
      fc.property(inputArb, (input) => {
        const fromBrowser = browserEntry.recomputeRatingVerdict(input);
        const fromIndex = indexEntry.recomputeRatingVerdict(input);
        if (!fromBrowser.ok || !fromIndex.ok) throw new Error('synthetic input was refused');
        expect(Array.from(fromBrowser.value)).toStrictEqual(Array.from(fromIndex.value));
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
