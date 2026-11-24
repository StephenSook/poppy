import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { computeRatingVerdict } from './compute.js';
import { serializeRatingVerdict } from './serialize.js';
import type { RatingInput, RatingRecord, RatingResult, RatingVerdict } from './types.js';

// All fixtures here are synthetic. They are not real votes, runs, seeds or ids.
// The hash is a toy function, not SHA-256.
const NUM_RUNS = 100;
const toyHash = (t: string): string => `toy:${t}`;
const resultArb = fc.constantFrom<RatingResult>('workflow', 'tie', 'baseline');

interface Case {
  input: RatingInput;
  w: string;
  otherIds: string[];
  newResults: RatingResult[];
}

const caseArb: fc.Arbitrary<Case> = fc
  .record({
    w: fc.integer({ min: 2, max: 3 }),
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
        results: fc.array(resultArb, { minLength: n, maxLength: n }),
        newResults: fc.array(resultArb, { minLength: n, maxLength: n }),
        attemptNumbers: fc.array(fc.constantFrom(1, 2), { minLength: p.w, maxLength: p.w }),
        pick: fc.integer({ min: 0, max: p.w - 1 }),
      })
      .map(({ results, newResults, attemptNumbers, pick }) => {
        const workflowIds = Array.from({ length: p.w }, (_, i) => `wf-${String(i)}`);
        const taskIds = Array.from({ length: t }, (_, i) => `task-${String(i)}`);
        const records: RatingRecord[] = [];
        let i = 0;
        for (const workflowId of workflowIds)
          for (const taskId of taskIds)
            for (let j = 0; j < p.b; j++)
              records.push({ taskId, workflowId, result: results[i++] as RatingResult });
        const input = {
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
        const w = workflowIds[pick] as string;
        return { input, w, otherIds: workflowIds.filter((id) => id !== w), newResults };
      });
  });

const verdictOf = (input: RatingInput): RatingVerdict => {
  const out = computeRatingVerdict(input);
  if (!out.ok) throw new Error('synthetic input was refused');
  return out.value;
};

/** The bytes of one workflow's entry, in the verdict's own serialized form. */
const entryBytes = (verdict: RatingVerdict, workflowId: string): string => {
  const e = verdict.workflows.find((x) => x.workflowId === workflowId);
  if (!e) throw new Error('workflow missing from verdict');
  return Array.from(serializeRatingVerdict({ ...verdict, workflows: [e] })).join(',');
};

/** Replaces the result of every record belonging to one of `ids` with the paired new result. */
const changeRecords = (c: Case, ids: readonly string[]): RatingInput => {
  const records = c.input.records.map((r, i) =>
    ids.includes(r.workflowId) ? { ...r, result: c.newResults[i] as RatingResult } : r,
  );
  return { ...c.input, records };
};

describe('workflow independence (Property 10)', () => {
  it("Feature: rating-engine, Property 10: changing other workflows' records leaves one workflow's entry bytes identical. **Validates: Requirements 5.6**", () => {
    fc.assert(
      fc.property(caseArb, (c) => {
        const before = entryBytes(verdictOf(c.input), c.w);
        // All other workflows changed at once.
        expect(entryBytes(verdictOf(changeRecords(c, c.otherIds)), c.w)).toBe(before);
        // Each other workflow changed alone.
        for (const id of c.otherIds) {
          expect(entryBytes(verdictOf(changeRecords(c, [id])), c.w)).toBe(before);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
