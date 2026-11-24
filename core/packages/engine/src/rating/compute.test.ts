import { describe, expect, it } from 'vitest';
import { scoreRatings } from './compute.js';
import type { RatingRecord, RatingResult } from './types.js';
import type { ValidatedRatingHeader } from './validate.js';

// All fixtures here are synthetic. They are not real votes, runs or ids.
const PLAN = {
  workflowsPerArena: 3,
  tasksPerWorkflow: 3,
  countedBallotsPerTaskPerWorkflow: 1,
  seats: 3,
  ballotsPerSeat: 3,
  tasksPerWorkflowPerSeat: 1,
};

// Ids are given out of order on purpose, so the sort is exercised.
const WORKFLOWS = ['wf-c', 'wf-a', 'wf-b'];
const TASKS = ['t3', 't1', 't2'];

function header(results: Record<string, RatingResult[]>): ValidatedRatingHeader {
  const records: RatingRecord[] = [];
  for (const [workflowId, list] of Object.entries(results)) {
    const sortedTasks = [...TASKS].sort();
    list.forEach((result, i) => {
      records.push({ taskId: sortedTasks[i] as string, workflowId, result });
    });
  }
  return {
    plan: PLAN,
    workflowIds: WORKFLOWS,
    taskIds: TASKS,
    records,
    attemptNumbers: new Map(),
    resampleCount: 5,
    seed: 'synthetic-seed',
    seedCommitment: 'synthetic-commitment',
    hash: (t) => t,
  };
}

describe('scoreRatings', () => {
  it('sorts ids by code unit and scores a mixed workflow', () => {
    const s = scoreRatings(
      header({
        'wf-a': ['workflow', 'tie', 'baseline'],
        'wf-b': ['tie', 'tie', 'tie'],
        'wf-c': ['workflow', 'workflow', 'baseline'],
      }),
    );
    expect(s.workflowIds).toEqual(['wf-a', 'wf-b', 'wf-c']);
    expect(s.taskIds).toEqual(['t1', 't2', 't3']);
    expect(s.points[0]).toEqual([2, 1, 0]);
    expect(s.denominator).toBe(6);
    expect(s.point[0]).toEqual({ numerator: 3, denominator: 6, flag: 'none' });
    expect(s.point[2]).toEqual({ numerator: 4, denominator: 6, flag: 'none' });
  });

  it('flags upper when every record is workflow', () => {
    const w: RatingResult[] = ['workflow', 'workflow', 'workflow'];
    const s = scoreRatings(header({ 'wf-a': w, 'wf-b': w, 'wf-c': w }));
    expect(s.point[0]).toEqual({ numerator: 6, denominator: 6, flag: 'upper' });
  });

  it('flags lower when every record is baseline', () => {
    const b: RatingResult[] = ['baseline', 'baseline', 'baseline'];
    const s = scoreRatings(header({ 'wf-a': b, 'wf-b': b, 'wf-c': b }));
    expect(s.point[1]).toEqual({ numerator: 0, denominator: 6, flag: 'lower' });
  });

  it('gives 3/6 with flag none when every record is a tie', () => {
    const t: RatingResult[] = ['tie', 'tie', 'tie'];
    const s = scoreRatings(header({ 'wf-a': t, 'wf-b': t, 'wf-c': t }));
    expect(s.point[0]).toEqual({ numerator: 3, denominator: 6, flag: 'none' });
  });

  it('flags none when every decisive record is workflow but one is a tie', () => {
    const m: RatingResult[] = ['workflow', 'workflow', 'tie'];
    const s = scoreRatings(header({ 'wf-a': m, 'wf-b': m, 'wf-c': m }));
    expect(s.point[0]).toEqual({ numerator: 5, denominator: 6, flag: 'none' });
  });
});
