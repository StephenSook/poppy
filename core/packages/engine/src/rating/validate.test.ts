import { describe, expect, it } from 'vitest';
import { validatePlan } from '../plan.js';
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

function good(): Record<string, unknown> {
  return {
    plan: { ...PLAN },
    workflowIds: ['wf-a', 'wf-b', 'wf-c'],
    taskIds: ['t1', 't2', 't3'],
    records: [],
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
