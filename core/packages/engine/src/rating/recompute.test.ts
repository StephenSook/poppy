import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as barrel from './index.js';
import { computeRatingVerdict } from './compute.js';
import { recomputeRatingVerdict } from './serialize.js';
import type { RatingInput, RatingRecord, RatingResult } from './types.js';

// All fixtures here are synthetic. They are not real votes, runs, seeds or ids.
// The example is design.md's "Full worked example". The bytes below are copied from design.md,
// not produced by this code.
const DESIGN_EXAMPLE_BYTES =
  '{"version":1,"percentileMethod":"hyndman-fan-1","plan":{"workflowsPerArena":3,"tasksPerWorkflow":3,"countedBallotsPerTaskPerWorkflow":1,"seats":3,"ballotsPerSeat":3,"tasksPerWorkflowPerSeat":1},"resampleCount":5,"seed":"abc","seedCommitment":"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad","workflows":[{"workflowId":"wf-a","attemptNumber":1,"lowerPercentileBp":250,"upperPercentileBp":9750,"point":{"numerator":6,"denominator":6,"flag":"upper"},"lower":{"numerator":6,"denominator":6,"flag":"upper"},"upper":{"numerator":6,"denominator":6,"flag":"upper"},"listed":true},{"workflowId":"wf-b","attemptNumber":2,"lowerPercentileBp":125,"upperPercentileBp":9875,"point":{"numerator":3,"denominator":6,"flag":"none"},"lower":{"numerator":3,"denominator":6,"flag":"none"},"upper":{"numerator":3,"denominator":6,"flag":"none"},"listed":false},{"workflowId":"wf-c","attemptNumber":1,"lowerPercentileBp":250,"upperPercentileBp":9750,"point":{"numerator":0,"denominator":6,"flag":"lower"},"lower":{"numerator":0,"denominator":6,"flag":"lower"},"upper":{"numerator":0,"denominator":6,"flag":"lower"},"listed":false}]}';

// The design.md public surface list, and the four internals that must stay out.
const DESIGN_VALUE_NAMES = [
  'computeRatingVerdict',
  'serializeRatingVerdict',
  'parseRatingVerdict',
  'recomputeRatingVerdict',
  'DEFAULT_RESAMPLE_COUNT',
  'MAX_RESAMPLE_COUNT',
  'GATE_PERCENTILES_BP',
  'PERCENTILE_METHOD',
];
const DESIGN_TYPE_NAMES = [
  'RatingInput',
  'RatingRecord',
  'RatingResult',
  'AttemptEntry',
  'RatingHashFn',
  'WinShare',
  'BoundaryFlag',
  'RatingWorkflowEntry',
  'RatingVerdict',
];
const INTERNALS = ['computeWith', 'drawTaskIndex', 'drawMultiplicities', 'rankFor'];

const SHA256_OF_ABC = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';

function exampleInput(): RatingInput {
  const results: Record<string, RatingResult> = {
    'wf-a': 'workflow',
    'wf-b': 'tie',
    'wf-c': 'baseline',
  };
  const records: RatingRecord[] = [];
  for (const workflowId of ['wf-a', 'wf-b', 'wf-c']) {
    for (const taskId of ['t1', 't2', 't3']) {
      records.push({ taskId, workflowId, result: results[workflowId] as RatingResult });
    }
  }
  return {
    plan: {
      workflowsPerArena: 3,
      tasksPerWorkflow: 3,
      countedBallotsPerTaskPerWorkflow: 1,
      seats: 3,
      ballotsPerSeat: 3,
      tasksPerWorkflowPerSeat: 1,
    },
    workflowIds: ['wf-a', 'wf-b', 'wf-c'],
    taskIds: ['t1', 't2', 't3'],
    records,
    attempts: [
      { workflowId: 'wf-a', attemptNumber: 1 },
      { workflowId: 'wf-b', attemptNumber: 2 },
      { workflowId: 'wf-c', attemptNumber: 1 },
    ],
    resampleCount: 5,
    seed: 'abc',
    seedCommitment: SHA256_OF_ABC,
    // Lookup hash, as the design's browser caller does. The engine only calls hash(seed).
    hash: (t) => {
      if (t !== 'abc') throw new Error('unexpected hash input');
      return SHA256_OF_ABC;
    },
  };
}

describe('recomputeRatingVerdict', () => {
  it('returns the exact bytes of the design.md worked example', () => {
    const r = recomputeRatingVerdict(exampleInput());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(new TextDecoder().decode(r.value)).toBe(DESIGN_EXAMPLE_BYTES);
  });

  it('returns the validation error unchanged for an invalid input', () => {
    const bad = { ...exampleInput(), seedCommitment: 'not-the-hash' };
    const r = recomputeRatingVerdict(bad);
    const direct = computeRatingVerdict(bad);
    expect(r.ok).toBe(false);
    expect(direct.ok).toBe(false);
    if (r.ok || direct.ok) return;
    expect(r.error.code).toBe('SeedCommitmentError');
    expect(r.error).toEqual(direct.error);

    const notObject = recomputeRatingVerdict(null as unknown as RatingInput);
    expect(notObject.ok).toBe(false);
    if (notObject.ok) return;
    expect(notObject.error.code).toBe('RatingInputError');
    expect(notObject.error.details).toEqual({ field: 'input', reason: 'not-an-object' });
  });
});

describe('rating barrel', () => {
  it('exports exactly the design.md values and no internal', () => {
    const names = Object.keys(barrel).sort();
    expect(names).toEqual([...DESIGN_VALUE_NAMES].sort());
    for (const internal of INTERNALS) expect(names).not.toContain(internal);
  });

  it('exports exactly the design.md types, by name, with no export star', () => {
    const text = readFileSync(new URL('./index.ts', import.meta.url), 'utf8');
    expect(text).not.toMatch(/export\s*\*/);
    const typeNames: string[] = [];
    for (const m of text.matchAll(/export\s+type\s*\{([^}]*)\}/g)) {
      for (const n of (m[1] as string).split(',')) if (n.trim() !== '') typeNames.push(n.trim());
    }
    expect(typeNames.sort()).toEqual([...DESIGN_TYPE_NAMES].sort());
    for (const internal of INTERNALS) expect(text).not.toContain(internal);
  });
});
