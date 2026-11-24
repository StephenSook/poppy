import { describe, expect, it } from 'vitest';
import { DEFAULT_ROUND_PLAN, validatePlan } from '../plan.js';
import { DEFAULT_RESAMPLE_COUNT, MAX_RESAMPLE_DRAWS } from './constants.js';
import { validateRatingInput } from './validate.js';

// All fixtures here are synthetic. They are not real votes, runs or ids.
// The hash is a toy function, not SHA-256.
const toyHash = (t: string): string => `toy:${t}`;
const SEED = 'synthetic-seed';
const PLAN = {
  workflowsPerArena: 3,
  tasksPerWorkflow: 3,
  countedBallotsPerTaskPerWorkflow: 1,
  seats: 3,
  ballotsPerSeat: 3,
  tasksPerWorkflowPerSeat: 1,
};

function goodRecords(): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const workflowId of ['wf-a', 'wf-b', 'wf-c']) {
    for (const taskId of ['t1', 't2', 't3']) out.push({ taskId, workflowId, result: 'workflow' });
  }
  return out;
}

function good(): Record<string, unknown> {
  return {
    plan: { ...PLAN },
    workflowIds: ['wf-a', 'wf-b', 'wf-c'],
    taskIds: ['t1', 't2', 't3'],
    records: goodRecords(),
    attempts: [
      { workflowId: 'wf-a', attemptNumber: 1 },
      { workflowId: 'wf-b', attemptNumber: 2 },
      { workflowId: 'wf-c', attemptNumber: 1 },
    ],
    resampleCount: 5,
    seed: SEED,
    seedCommitment: toyHash(SEED),
    hash: toyHash,
  };
}

function expectFail(input: unknown, field: string, reason: string): void {
  const r = validateRatingInput(input);
  expect(r.ok).toBe(false);
  if (r.ok) return;
  expect(r.error.code).toBe('RatingInputError');
  expect(r.error.details).toEqual({ field, reason });
}

function mutated(patch: Record<string, unknown>): Record<string, unknown> {
  return { ...good(), ...patch };
}

describe('validateRatingInput', () => {
  it('accepts a good input and reads the header', () => {
    const r = validateRatingInput(good());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.resampleCount).toBe(5);
    expect(r.value.plan).toEqual(PLAN);
    expect(r.value.attemptNumbers.get('wf-b')).toBe(2);
  });

  it('uses 1000 when resampleCount is absent', () => {
    const input = good();
    delete input['resampleCount'];
    const r = validateRatingInput(input);
    expect(r.ok && r.value.resampleCount).toBe(1000);
  });

  it('refuses a resampleCount that is a getter, and never calls it', () => {
    let called = 0;
    const input = good();
    Object.defineProperty(input, 'resampleCount', {
      get: () => {
        called += 1;
        return 5;
      },
      enumerable: true,
      configurable: true,
    });
    expectFail(input, 'resampleCount', 'not-an-integer');
    expect(called).toBe(0);
  });

  it('refuses an inherited resampleCount instead of using 1000', () => {
    const input = Object.create({ resampleCount: 5 }) as Record<string, unknown>;
    Object.assign(input, good());
    delete input['resampleCount'];
    expectFail(input, 'resampleCount', 'not-an-integer');
  });

  it('refuses an own resampleCount whose value is undefined', () => {
    expectFail(mutated({ resampleCount: undefined }), 'resampleCount', 'not-an-integer');
  });

  describe('a record read once', () => {
    /** A record whose field answers `first` on the first descriptor read and `later` after. */
    function flipping(field: string, first: unknown, later: unknown): { rec: object; reads: () => number } {
      const target: Record<string, unknown> = { taskId: 't1', workflowId: 'wf-a', result: 'workflow' };
      let reads = 0;
      const rec = new Proxy(target, {
        getOwnPropertyDescriptor(t, key) {
          const d = Reflect.getOwnPropertyDescriptor(t, key);
          if (key !== field || d === undefined) return d;
          reads += 1;
          return { ...d, value: reads === 1 ? first : later };
        },
      });
      return { rec, reads: () => reads };
    }
    const withFirstRecord = (rec: object): Record<string, unknown> => {
      const input = good();
      (input['records'] as unknown[])[0] = rec;
      return input;
    };

    it('a result that answers workflow then bogus is counted as workflow, never NaN', () => {
      const { rec, reads } = flipping('result', 'workflow', 'bogus');
      const r = validateRatingInput(withFirstRecord(rec));
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.value.records[0]).toEqual({ taskId: 't1', workflowId: 'wf-a', result: 'workflow' });
      expect(reads()).toBe(1);
    });

    it('a result that answers bogus first is refused', () => {
      const { rec } = flipping('result', 'bogus', 'workflow');
      expectFail(withFirstRecord(rec), 'result', 'unknown-result');
    });

    it('a workflowId and a taskId that change after the first read cannot change the record', () => {
      for (const field of ['workflowId', 'taskId']) {
        const { rec, reads } = flipping(field, field === 'taskId' ? 't1' : 'wf-a', 'not-in-the-ids');
        const r = validateRatingInput(withFirstRecord(rec));
        expect(r.ok).toBe(true);
        expect(reads()).toBe(1);
      }
    });
  });

  it.each([null, 5, 'x', [], undefined])('input %j gives input / not-an-object', (v) => {
    expectFail(v, 'input', 'not-an-object');
  });

  it.each([null, 5, [], undefined])('plan %j gives plan / not-an-object', (v) => {
    expectFail(mutated({ plan: v }), 'plan', 'not-an-object');
  });

  it.each(Object.keys(PLAN))('plan without %s gives plan / missing-field', (key) => {
    const plan: Record<string, unknown> = { ...PLAN };
    delete plan[key];
    expectFail(mutated({ plan }), 'plan', 'missing-field');
  });

  it('treats a plan field that is an accessor as missing and never calls it', () => {
    let called = 0;
    const plan: Record<string, unknown> = { ...PLAN };
    Object.defineProperty(plan, 'seats', {
      enumerable: true,
      get() {
        called++;
        return 3;
      },
    });
    expectFail(mutated({ plan }), 'plan', 'missing-field');
    expect(called).toBe(0);
  });

  it('returns a PlanError from validatePlan unchanged', () => {
    const plan = { ...PLAN, seats: 4 };
    const expected = validatePlan(plan);
    expect(expected.ok).toBe(false);
    const r = validateRatingInput(mutated({ plan }));
    expect(r).toEqual(expected);
    if (!r.ok) expect(r.error.code).toBe('PlanError');
  });

  it('checks the plan before the ids', () => {
    const r = validateRatingInput(mutated({ plan: { ...PLAN, seats: 4 }, workflowIds: 'x' }));
    expect(!r.ok && r.error.code).toBe('PlanError');
  });

  describe.each(['workflowIds', 'taskIds'])('%s', (field) => {
    it('not-an-array', () => expectFail(mutated({ [field]: 'abc' }), field, 'not-an-array'));
    it('not-a-non-empty-string', () =>
      expectFail(mutated({ [field]: ['a', '', 'c'] }), field, 'not-a-non-empty-string'));
    it('not-a-non-empty-string for a non-string', () =>
      expectFail(mutated({ [field]: ['a', 2, 'c'] }), field, 'not-a-non-empty-string'));
    it('duplicate', () => expectFail(mutated({ [field]: ['a', 'b', 'a'] }), field, 'duplicate'));
    it('count-mismatch', () => expectFail(mutated({ [field]: ['a', 'b'] }), field, 'count-mismatch'));
  });

  it('attempts: not-an-array', () =>
    expectFail(mutated({ attempts: {} }), 'attemptNumber', 'not-an-array'));
  it('attempts: unknown-workflow', () =>
    expectFail(
      mutated({
        attempts: [
          { workflowId: 'wf-a', attemptNumber: 1 },
          { workflowId: 'wf-b', attemptNumber: 1 },
          { workflowId: 'wf-zzz', attemptNumber: 1 },
        ],
      }),
      'attemptNumber',
      'unknown-workflow',
    ));
  it('attempts: duplicate', () =>
    expectFail(
      mutated({
        attempts: [
          { workflowId: 'wf-a', attemptNumber: 1 },
          { workflowId: 'wf-a', attemptNumber: 1 },
          { workflowId: 'wf-c', attemptNumber: 1 },
        ],
      }),
      'attemptNumber',
      'duplicate',
    ));
  it('attempts: missing', () =>
    expectFail(
      mutated({
        attempts: [
          { workflowId: 'wf-a', attemptNumber: 1 },
          { workflowId: 'wf-b', attemptNumber: 1 },
        ],
      }),
      'attemptNumber',
      'missing',
    ));
  it.each([0, 3, 1.5, '1', undefined])('attempts: attemptNumber %j is not-1-or-2', (n) =>
    expectFail(
      mutated({
        attempts: [
          { workflowId: 'wf-a', attemptNumber: 1 },
          { workflowId: 'wf-b', attemptNumber: n },
          { workflowId: 'wf-c', attemptNumber: 1 },
        ],
      }),
      'attemptNumber',
      'not-1-or-2',
    ));

  it.each([1.5, '5', Number.NaN, null])('resampleCount %j is not-an-integer', (v) =>
    expectFail(mutated({ resampleCount: v }), 'resampleCount', 'not-an-integer'));
  it.each([0, -1, 100001])('resampleCount %j is out-of-range', (v) =>
    expectFail(mutated({ resampleCount: v }), 'resampleCount', 'out-of-range'));
  it.each([1, 100000])('resampleCount %j is accepted', (v) => {
    expect(validateRatingInput(mutated({ resampleCount: v })).ok).toBe(true);
  });

  describe('work limit', () => {
    /** A valid one-workflow input with taskCount tasks, one counted ballot each. */
    function withTasks(taskCount: number, resampleCount: number): Record<string, unknown> {
      const taskIds = Array.from({ length: taskCount }, (_, i) => `t${String(i)}`);
      return {
        ...good(),
        plan: {
          workflowsPerArena: 1,
          tasksPerWorkflow: taskCount,
          countedBallotsPerTaskPerWorkflow: 1,
          seats: taskCount,
          ballotsPerSeat: 1,
          tasksPerWorkflowPerSeat: 1,
        },
        workflowIds: ['wf-a'],
        taskIds,
        records: taskIds.map((taskId) => ({ taskId, workflowId: 'wf-a', result: 'workflow' })),
        attempts: [{ workflowId: 'wf-a', attemptNumber: 1 }],
        resampleCount,
      };
    }

    it('names the limit as 10,000,000 draws', () => {
      expect(MAX_RESAMPLE_DRAWS).toBe(10_000_000);
    });

    it('accepts exactly resampleCount x task ids = the limit', () => {
      const r = validateRatingInput(withTasks(100, 100000));
      expect(r.ok).toBe(true);
      expect(100 * 100000).toBe(MAX_RESAMPLE_DRAWS);
    });

    it('accepts the limit reached with the most tasks the plan allows', () => {
      expect(validateRatingInput(withTasks(10000, 1000)).ok).toBe(true);
    });

    it('refuses one task more', () => {
      expectFail(withTasks(101, 100000), 'resampleCount', 'work-limit');
    });

    it('refuses the largest plan at the largest resample count', () => {
      expectFail(withTasks(10000, 100000), 'resampleCount', 'work-limit');
    });

    it('is checked after the range check and before the seed checks', () => {
      expectFail({ ...withTasks(101, 100000), seed: '', hash: 1 }, 'resampleCount', 'work-limit');
      expectFail({ ...withTasks(101, 100001), seed: '' }, 'resampleCount', 'out-of-range');
    });

    it('leaves the default plan and the default resample count far below the limit', () => {
      expect(DEFAULT_ROUND_PLAN.tasksPerWorkflow * DEFAULT_RESAMPLE_COUNT).toBeLessThan(
        MAX_RESAMPLE_DRAWS / 100,
      );
    });
  });

  it.each(['', 5, undefined])('seed %j is not-a-non-empty-string', (v) =>
    expectFail(mutated({ seed: v }), 'seed', 'not-a-non-empty-string'));
  it.each(['', 5, undefined])('seedCommitment %j is not-a-non-empty-string', (v) =>
    expectFail(mutated({ seedCommitment: v }), 'seedCommitment', 'not-a-non-empty-string'));
  it.each([undefined, 'sha', {}])('hash %j is not-a-function', (v) =>
    expectFail(mutated({ hash: v }), 'hash', 'not-a-function'));

  it('returns the first failure when several checks fail', () => {
    expectFail(
      mutated({ workflowIds: 'x', taskIds: 'y', resampleCount: 0, seed: '', hash: 1 }),
      'workflowIds',
      'not-an-array',
    );
    expectFail(mutated({ resampleCount: 0, seed: '', hash: 1 }), 'resampleCount', 'out-of-range');
    expectFail(mutated({ seedCommitment: '', hash: 1 }), 'seedCommitment', 'not-a-non-empty-string');
  });

  it('never echoes an id, seed or commitment in the error', () => {
    const r = validateRatingInput(mutated({ workflowIds: ['secret-id', 'secret-id', 'q'] }));
    expect(JSON.stringify(r)).not.toContain('secret');
    expect(!r.ok && Object.keys(r.error.details).sort()).toEqual(['field', 'reason']);
  });

  it('does not call a getter on the input and does not change it', () => {
    let called = 0;
    const input = good();
    Object.defineProperty(input, 'seed', {
      enumerable: true,
      get() {
        called++;
        return 'synthetic-seed';
      },
    });
    expectFail(input, 'seed', 'not-a-non-empty-string');
    expect(called).toBe(0);

    const ok = good();
    const before = JSON.stringify(ok);
    const frozen = Object.freeze(ok);
    expect(validateRatingInput(frozen).ok).toBe(true);
    expect(JSON.stringify(ok)).toBe(before);
  });
});

describe('validateRatingInput seed commitment check', () => {
  function expectCode(input: unknown, code: string, field: string, reason: string): void {
    const r = validateRatingInput(input);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe(code);
    expect(r.error.details).toEqual({ field, reason });
  }

  it('passes when hash(seed) equals the commitment exactly', () => {
    const r = validateRatingInput(good());
    expect(r.ok).toBe(true);
  });

  it('calls hash with the seed', () => {
    const calls: string[] = [];
    const hash = (t: string): string => {
      calls.push(t);
      return toyHash(t);
    };
    expect(validateRatingInput(mutated({ hash })).ok).toBe(true);
    expect(calls).toEqual([SEED]);
  });

  it('mismatch gives SeedCommitmentError seed / commitment-mismatch', () => {
    expectCode(
      mutated({ seedCommitment: 'toy:other' }),
      'SeedCommitmentError',
      'seed',
      'commitment-mismatch',
    );
  });

  it('compares as exact strings, with no case or whitespace folding', () => {
    for (const c of [toyHash(SEED).toUpperCase(), ` ${toyHash(SEED)}`, `${toyHash(SEED)} `]) {
      expectCode(mutated({ seedCommitment: c }), 'SeedCommitmentError', 'seed', 'commitment-mismatch');
    }
  });

  it('a hash that throws gives RatingInputError hash / threw', () => {
    const hash = (): string => {
      throw new Error('secret-detail');
    };
    const r = validateRatingInput(mutated({ hash }));
    expectCode(mutated({ hash }), 'RatingInputError', 'hash', 'threw');
    expect(JSON.stringify(r)).not.toContain('secret-detail');
  });

  it.each([42, undefined, null, {}, ['toy:synthetic-seed']])(
    'a hash that returns %j gives hash / not-a-string',
    (out) => {
      const hash = ((): unknown => out) as unknown as (t: string) => string;
      expectCode(mutated({ hash }), 'RatingInputError', 'hash', 'not-a-string');
    },
  );

  describe('order', () => {
    it('seedCommitment check comes before the hash is called', () => {
      let called = 0;
      const hash = (): string => {
        called++;
        return 'x';
      };
      expectCode(
        mutated({ seedCommitment: '', hash }),
        'RatingInputError',
        'seedCommitment',
        'not-a-non-empty-string',
      );
      expect(called).toBe(0);
    });

    it('threw comes before commitment-mismatch', () => {
      const hash = (): string => {
        throw new Error('x');
      };
      expectCode(
        mutated({ hash, seedCommitment: 'never-matches' }),
        'RatingInputError',
        'hash',
        'threw',
      );
    });

    it('not-a-string comes before commitment-mismatch', () => {
      const hash = ((): unknown => 7) as unknown as (t: string) => string;
      expectCode(
        mutated({ hash, seedCommitment: 'never-matches' }),
        'RatingInputError',
        'hash',
        'not-a-string',
      );
    });
  });
});

describe('validateRatingInput record checks', () => {
  // Synthetic records only. Each test breaks exactly one thing in an otherwise valid input.
  function withRecords(records: unknown): Record<string, unknown> {
    return mutated({ records });
  }

  it('records: not-a-list', () => {
    for (const v of [undefined, null, 'x', {}, 3]) {
      expectFail(withRecords(v), 'record', 'not-a-list');
    }
  });

  it('record: not-an-object', () => {
    for (const bad of [null, 5, 'x', undefined, [], ['t1']]) {
      const records: unknown[] = goodRecords();
      records[4] = bad;
      expectFail(withRecords(records), 'record', 'not-an-object');
    }
  });

  it.each(['side', 'ballotToken', 'seatId', 'voterId'])('record: extra-field %s', (key) => {
    const records = goodRecords();
    (records[2] as Record<string, unknown>)[key] = 'synthetic';
    expectFail(withRecords(records), 'record', 'extra-field');
  });

  it('record: a non-enumerable or symbol field is an extra-field', () => {
    const a = goodRecords();
    Object.defineProperty(a[0], 'hidden', { value: 1, enumerable: false });
    expectFail(withRecords(a), 'record', 'extra-field');
    const b = goodRecords();
    (b[0] as Record<symbol, unknown>)[Symbol('x')] = 1;
    expectFail(withRecords(b), 'record', 'extra-field');
  });

  it('workflowId: not-in-workflow-ids', () => {
    for (const v of ['wf-zzz', 7, undefined]) {
      const records = goodRecords();
      records[3] = { ...records[3], workflowId: v };
      expectFail(withRecords(records), 'workflowId', 'not-in-workflow-ids');
    }
  });

  it('taskId: not-in-task-ids', () => {
    for (const v of ['t9', 7, undefined]) {
      const records = goodRecords();
      records[3] = { ...records[3], taskId: v };
      expectFail(withRecords(records), 'taskId', 'not-in-task-ids');
    }
  });

  it('result: unknown-result', () => {
    for (const v of ['win', 'TIE', 1, undefined]) {
      const records = goodRecords();
      records[3] = { ...records[3], result: v };
      expectFail(withRecords(records), 'result', 'unknown-result');
    }
  });

  it('countPerTaskWorkflow: count-mismatch for a missing, an extra and a swapped record', () => {
    const missing = goodRecords();
    missing.pop();
    expectFail(withRecords(missing), 'countPerTaskWorkflow', 'count-mismatch');

    const extra = goodRecords();
    extra.push({ taskId: 't1', workflowId: 'wf-a', result: 'tie' });
    expectFail(withRecords(extra), 'countPerTaskWorkflow', 'count-mismatch');

    // Right total, wrong spread: one pair has two records and another has none.
    const swapped = goodRecords();
    swapped[1] = { taskId: 't1', workflowId: 'wf-a', result: 'baseline' };
    expectFail(withRecords(swapped), 'countPerTaskWorkflow', 'count-mismatch');

    expectFail(withRecords([]), 'countPerTaskWorkflow', 'count-mismatch');
  });

  it('refuses a partial round through the count check', () => {
    expectFail(withRecords(goodRecords().slice(0, 5)), 'countPerTaskWorkflow', 'count-mismatch');
  });

  describe('order', () => {
    it('not-a-list comes before every per-record check', () => {
      expectFail(withRecords('x'), 'record', 'not-a-list');
    });

    it('within the shape check the first failing record in input order decides', () => {
      const a: unknown[] = goodRecords();
      (a[0] as Record<string, unknown>)['side'] = 'left';
      a[5] = null;
      expectFail(withRecords(a), 'record', 'extra-field');
      const b: unknown[] = goodRecords();
      b[1] = null;
      (b[5] as Record<string, unknown>)['side'] = 'left';
      expectFail(withRecords(b), 'record', 'not-an-object');
    });

    it('a shape failure on a late record comes before an id failure on an early one', () => {
      const records: unknown[] = goodRecords();
      records[0] = { taskId: 't1', workflowId: 'wf-zzz', result: 'workflow' };
      records[8] = { ...(records[8] as object), side: 'left' };
      expectFail(withRecords(records), 'record', 'extra-field');
    });

    it('workflowId comes before taskId, taskId before result, result before count', () => {
      const records: unknown[] = goodRecords();
      records[0] = { taskId: 't1', workflowId: 'wf-a', result: 'nope' };
      records[1] = { taskId: 't9', workflowId: 'wf-a', result: 'workflow' };
      records[2] = { taskId: 't1', workflowId: 'wf-zzz', result: 'workflow' };
      expectFail(withRecords(records), 'workflowId', 'not-in-workflow-ids');
      records[2] = { taskId: 't3', workflowId: 'wf-a', result: 'workflow' };
      expectFail(withRecords(records), 'taskId', 'not-in-task-ids');
      records[1] = { taskId: 't2', workflowId: 'wf-a', result: 'workflow' };
      expectFail(withRecords(records), 'result', 'unknown-result');
      records[0] = { taskId: 't1', workflowId: 'wf-a', result: 'tie' };
      records.pop();
      expectFail(withRecords(records), 'countPerTaskWorkflow', 'count-mismatch');
    });

    it('within one check the first record in input order decides', () => {
      const a = goodRecords();
      a[2] = { ...a[2], result: 'bad' };
      a[6] = { ...a[6], result: 'worse' };
      expectFail(withRecords(a), 'result', 'unknown-result');
    });

    it('an earlier input failure wins over a record failure', () => {
      expectFail(mutated({ records: 'x', hash: 1 }), 'hash', 'not-a-function');
      const r = validateRatingInput(mutated({ records: 'x', seedCommitment: 'toy:other' }));
      expect(!r.ok && r.error.code).toBe('SeedCommitmentError');
    });
  });

  it('reads no record before the commitment check passes', () => {
    const touched: string[] = [];
    const watched = new Proxy(goodRecords(), {
      get(target, key, receiver) {
        touched.push(String(key));
        return Reflect.get(target, key, receiver) as unknown;
      },
      getOwnPropertyDescriptor(target, key) {
        touched.push(String(key));
        return Reflect.getOwnPropertyDescriptor(target, key);
      },
      has(target, key) {
        touched.push(String(key));
        return Reflect.has(target, key);
      },
    });
    const bad = validateRatingInput(mutated({ records: watched, seedCommitment: 'toy:other' }));
    expect(!bad.ok && bad.error.code).toBe('SeedCommitmentError');
    const early = validateRatingInput(mutated({ records: watched, resampleCount: 0 }));
    expect(!early.ok && early.error.code).toBe('RatingInputError');
    expect(touched).toEqual([]);
    expect(validateRatingInput(mutated({ records: watched })).ok).toBe(true);
    expect(touched.length).toBeGreaterThan(0);
  });

  it('never echoes an id or a value from a record', () => {
    const records = goodRecords();
    records[0] = { taskId: 'secret-task', workflowId: 'secret-wf', result: 'secret-result' };
    const r = validateRatingInput(withRecords(records));
    expect(JSON.stringify(r)).not.toContain('secret');
    expect(!r.ok && Object.keys(r.error.details).sort()).toEqual(['field', 'reason']);
  });

  it('a valid input gives workflows x tasks x counted ballots records and is left unchanged', () => {
    const plan = { ...PLAN, countedBallotsPerTaskPerWorkflow: 2, seats: 6 };
    const records: Record<string, unknown>[] = [];
    const results = ['workflow', 'baseline', 'tie'];
    let n = 0;
    for (const workflowId of ['wf-a', 'wf-b', 'wf-c']) {
      for (const taskId of ['t1', 't2', 't3']) {
        for (let k = 0; k < 2; k++) records.push({ taskId, workflowId, result: results[n++ % 3] });
      }
    }
    const input = mutated({ plan, records });
    const before = JSON.stringify(input);
    const frozen = Object.freeze(input);
    records.forEach((rec) => Object.freeze(rec));
    Object.freeze(records);
    const r = validateRatingInput(frozen);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.records.length).toBe(
      r.value.plan.workflowsPerArena *
        r.value.plan.tasksPerWorkflow *
        r.value.plan.countedBallotsPerTaskPerWorkflow,
    );
    expect(r.value.records).toEqual(records);
    expect(JSON.stringify(frozen)).toBe(before);
  });
});
