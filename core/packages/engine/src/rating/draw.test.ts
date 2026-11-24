import { describe, expect, it } from 'vitest';
import { resampleNumerators, scoreRatings } from './compute.js';
import { drawMultiplicities, drawTaskIndex } from './draw.js';
import type { SeededGenerator } from '../random.js';
import type { ValidatedRatingHeader } from './validate.js';

// All fixtures here are synthetic. They are not real votes, runs or ids.

/** A generator that replays a script and counts every call. nextInt must never be used. */
function scripted(values: readonly number[]): SeededGenerator & { calls: () => number } {
  let n = 0;
  return {
    nextUint32: () => {
      const v = values[n];
      if (v === undefined) throw new Error('script exhausted');
      n++;
      return v;
    },
    nextFloat: () => {
      throw new Error('nextFloat must not be used');
    },
    nextInt: () => {
      throw new Error('nextInt must not be used');
    },
    calls: () => n,
  };
}

const HAND_PLAN = {
  workflowsPerArena: 1,
  tasksPerWorkflow: 3,
  countedBallotsPerTaskPerWorkflow: 1,
  seats: 3,
  ballotsPerSeat: 1,
  tasksPerWorkflowPerSeat: 1,
};

function handHeader(): ValidatedRatingHeader {
  return {
    plan: HAND_PLAN,
    workflowIds: ['wf-a'],
    taskIds: ['t1', 't2', 't3'],
    records: [
      { taskId: 't1', workflowId: 'wf-a', result: 'workflow' },
      { taskId: 't2', workflowId: 'wf-a', result: 'tie' },
      { taskId: 't3', workflowId: 'wf-a', result: 'baseline' },
    ],
    attemptNumbers: new Map(),
    resampleCount: 4,
    seed: 'synthetic-seed',
    seedCommitment: 'synthetic-commitment',
    hash: (t) => t,
  };
}

describe('draw map', () => {
  it('rejects 0xFFFFFFFF for T = 3 and matches the hand-worked numerators', () => {
    const gen = scripted([0, 0, 0, 0xffffffff, 1, 2, 2, 3, 4, 5, 2, 2, 1]);
    const mult = drawMultiplicities(gen, 3, 4);
    expect(gen.calls()).toBe(13);
    expect(Array.from(mult)).toEqual([3, 0, 0, 0, 1, 2, 1, 1, 1, 0, 1, 2]);

    const scored = scoreRatings(handHeader());
    expect(scored.points[0]).toEqual([2, 1, 0]);
    expect(scored.denominator).toBe(6);
    const [numerators] = resampleNumerators(scored, mult, 4);
    expect(numerators).toBeInstanceOf(Int32Array);
    expect(Array.from(numerators as Int32Array)).toEqual([1, 1, 3, 6]);
  });

  it('keeps resample numerators in draw order before sorting: 6, 1, 3, 1', () => {
    const gen = scripted([0, 0, 0, 0xffffffff, 1, 2, 2, 3, 4, 5, 2, 2, 1]);
    const mult = drawMultiplicities(gen, 3, 4);
    const points = [2, 1, 0];
    const raw = [0, 1, 2, 3].map((r) =>
      points.reduce((sum, p, t) => sum + (mult[r * 3 + t] as number) * p, 0),
    );
    expect(raw).toEqual([6, 1, 3, 1]);
  });

  it('T = 1 rejects nothing and makes one call per slot', () => {
    const gen = scripted([0xffffffff, 0, 123456789, 0xfffffffe, 7, 7]);
    const mult = drawMultiplicities(gen, 1, 6);
    expect(gen.calls()).toBe(6);
    expect(Array.from(mult)).toEqual([1, 1, 1, 1, 1, 1]);
  });

  it('drawTaskIndex consumes a call for a rejection and returns u mod T', () => {
    const gen = scripted([0xffffffff, 0xfffffffe]);
    expect(drawTaskIndex(gen, 3)).toBe(0xfffffffe % 3);
    expect(gen.calls()).toBe(2);
  });
});
