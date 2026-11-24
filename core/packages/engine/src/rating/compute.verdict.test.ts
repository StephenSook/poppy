import { describe, expect, it } from 'vitest';
import { computeRatingVerdict, computeWith } from './compute.js';
import type { SeededGenerator } from '../random.js';
import { recomputeRatingVerdict } from './serialize.js';
import type { RatingInput, RatingRecord, RatingResult } from './types.js';

// All fixtures here are synthetic. They are not real votes, runs, seeds or ids.
const PLAN = {
  workflowsPerArena: 3,
  tasksPerWorkflow: 3,
  countedBallotsPerTaskPerWorkflow: 1,
  seats: 3,
  ballotsPerSeat: 3,
  tasksPerWorkflowPerSeat: 1,
};
const WORKFLOWS = ['wf-c', 'wf-a', 'wf-b'];
const TASKS = ['t3', 't1', 't2'];

function input(result: RatingResult, seed = 'synthetic-seed'): RatingInput {
  const records: RatingRecord[] = [];
  for (const workflowId of WORKFLOWS) {
    for (const taskId of TASKS) records.push({ taskId, workflowId, result });
  }
  return {
    plan: PLAN,
    workflowIds: WORKFLOWS,
    taskIds: TASKS,
    records,
    attempts: [
      { workflowId: 'wf-a', attemptNumber: 1 },
      { workflowId: 'wf-b', attemptNumber: 2 },
      { workflowId: 'wf-c', attemptNumber: 1 },
    ],
    resampleCount: 50,
    seed,
    seedCommitment: seed,
    hash: (t) => t,
  };
}

function scripted(values: readonly number[]): SeededGenerator {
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
  };
}

describe('computeRatingVerdict', () => {
  it('orders workflows by UTF-16 code unit, not by locale, and writes those exact bytes', () => {
    // Code-unit order is Z (0x5A), a (0x61), then e-acute (0xE9). A locale order would put the
    // upper-case Z after both lower-case letters, so this input tells the two orders apart.
    const e = '\u00e9';
    const workflowIds = [e, 'a', 'Z'];
    const taskIds = ['task-10', `task-${e}`, 'task-1'];
    const records: RatingRecord[] = [];
    for (const workflowId of workflowIds) {
      for (const taskId of taskIds) records.push({ taskId, workflowId, result: 'workflow' });
    }
    const checked: RatingInput = {
      plan: PLAN,
      workflowIds,
      taskIds,
      records,
      attempts: [
        { workflowId: e, attemptNumber: 1 },
        { workflowId: 'a', attemptNumber: 1 },
        { workflowId: 'Z', attemptNumber: 2 },
      ],
      resampleCount: 50,
      seed: 'synthetic-seed',
      seedCommitment: 'synthetic-seed',
      hash: (t) => t,
    };
    const r = computeRatingVerdict(checked);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.workflows.map((w) => w.workflowId)).toEqual(['Z', 'a', e]);

    // Hand-written expected text. Every ballot is a workflow win, so each share is 6/6.
    const share = '{"numerator":6,"denominator":6,"flag":"upper"}';
    const entry = (id: string, attempt: number, lowerBp: number, upperBp: number): string =>
      `{"workflowId":"${id}","attemptNumber":${String(attempt)},"lowerPercentileBp":${String(lowerBp)}` +
      `,"upperPercentileBp":${String(upperBp)},"point":${share},"lower":${share},"upper":${share},"listed":true}`;
    const expected =
      '{"version":1,"percentileMethod":"hyndman-fan-1","plan":{"workflowsPerArena":3,' +
      '"tasksPerWorkflow":3,"countedBallotsPerTaskPerWorkflow":1,"seats":3,"ballotsPerSeat":3,' +
      '"tasksPerWorkflowPerSeat":1},"resampleCount":50,"seed":"synthetic-seed",' +
      '"seedCommitment":"synthetic-seed","workflows":[' +
      `${entry('Z', 2, 125, 9875)},${entry('a', 1, 250, 9750)},${entry(e, 1, 250, 9750)}]}`;
    const bytes = recomputeRatingVerdict(checked);
    expect(bytes.ok).toBe(true);
    if (!bytes.ok) return;
    expect(Array.from(bytes.value)).toEqual(Array.from(new TextEncoder().encode(expected)));
  });

  it('returns ok with every design field, sorted by workflow id, deep frozen', () => {
    const r = computeRatingVerdict(input('tie'));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const v = r.value;
    expect(Object.keys(v)).toEqual([
      'version',
      'percentileMethod',
      'plan',
      'resampleCount',
      'seed',
      'seedCommitment',
      'workflows',
    ]);
    expect(v.version).toBe(1);
    expect(v.percentileMethod).toBe('hyndman-fan-1');
    expect(v.plan).toEqual(PLAN);
    expect(v.resampleCount).toBe(50);
    expect(v.seed).toBe('synthetic-seed');
    expect(v.seedCommitment).toBe('synthetic-seed');
    expect(v.workflows.map((w) => w.workflowId)).toEqual(['wf-a', 'wf-b', 'wf-c']);
    expect(Object.keys(v.workflows[0] as object)).toEqual([
      'workflowId',
      'attemptNumber',
      'lowerPercentileBp',
      'upperPercentileBp',
      'point',
      'lower',
      'upper',
      'listed',
    ]);
    expect(v.workflows.map((w) => [w.attemptNumber, w.lowerPercentileBp, w.upperPercentileBp])).toEqual([
      [1, 250, 9750],
      [2, 125, 9875],
      [1, 250, 9750],
    ]);
    expect(Object.isFrozen(v)).toBe(true);
    expect(Object.isFrozen(v.plan)).toBe(true);
    expect(Object.isFrozen(v.workflows)).toBe(true);
    expect(Object.isFrozen(v.workflows[0])).toBe(true);
    expect(Object.isFrozen(v.workflows[0]?.lower)).toBe(true);
  });

  it.each(['synthetic-seed-one', 'synthetic-seed-two'])(
    'all won lists every workflow and flags upper (seed %s)',
    (seed) => {
      const r = computeRatingVerdict(input('workflow', seed));
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      for (const w of r.value.workflows) {
        const full = { numerator: 6, denominator: 6, flag: 'upper' };
        expect(w.point).toEqual(full);
        expect(w.lower).toEqual(full);
        expect(w.upper).toEqual(full);
        expect(w.listed).toBe(true);
      }
    },
  );

  it('all lost lists nothing and flags lower', () => {
    const r = computeRatingVerdict(input('baseline'));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    for (const w of r.value.workflows) {
      const zero = { numerator: 0, denominator: 6, flag: 'lower' };
      expect(w.point).toEqual(zero);
      expect(w.lower).toEqual(zero);
      expect(w.upper).toEqual(zero);
      expect(w.listed).toBe(false);
    }
  });

  it('all ties give 3/6 with flag none and are not listed', () => {
    const r = computeRatingVerdict(input('tie'));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    for (const w of r.value.workflows) {
      const half = { numerator: 3, denominator: 6, flag: 'none' };
      expect(w.point).toEqual(half);
      expect(w.lower).toEqual(half);
      expect(w.upper).toEqual(half);
      expect(w.listed).toBe(false);
    }
  });
});

describe('computeWith', () => {
  it('matches the hand-worked scripted-generator case', () => {
    const records: RatingRecord[] = [
      { taskId: 't1', workflowId: 'wf-a', result: 'workflow' },
      { taskId: 't2', workflowId: 'wf-a', result: 'tie' },
      { taskId: 't3', workflowId: 'wf-a', result: 'baseline' },
    ];
    const hand: RatingInput = {
      plan: {
        workflowsPerArena: 1,
        tasksPerWorkflow: 3,
        countedBallotsPerTaskPerWorkflow: 1,
        seats: 3,
        ballotsPerSeat: 1,
        tasksPerWorkflowPerSeat: 1,
      },
      workflowIds: ['wf-a'],
      taskIds: ['t1', 't2', 't3'],
      records,
      attempts: [{ workflowId: 'wf-a', attemptNumber: 1 }],
      resampleCount: 4,
      seed: 'synthetic-seed',
      seedCommitment: 'synthetic-seed',
      hash: (t) => t,
    };
    const script = [0, 0, 0, 0xffffffff, 1, 2, 2, 3, 4, 5, 2, 2, 1];
    const r = computeWith(hand, () => ({ ok: true, value: scripted(script) }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const w = r.value.workflows[0];
    expect(w?.lower).toEqual({ numerator: 1, denominator: 6, flag: 'none' });
    expect(w?.upper).toEqual({ numerator: 6, denominator: 6, flag: 'upper' });
    expect(w?.point).toEqual({ numerator: 3, denominator: 6, flag: 'none' });
    expect(w?.listed).toBe(false);
  });

  it('never calls the generator factory on a failing input', () => {
    let calls = 0;
    const bad = { ...input('tie'), seedCommitment: 'wrong' };
    const r = computeWith(bad, () => {
      calls++;
      return { ok: true, value: scripted([]) };
    });
    expect(r.ok).toBe(false);
    expect(calls).toBe(0);
  });
});
