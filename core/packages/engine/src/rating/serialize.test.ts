import { describe, expect, it } from 'vitest';
import { MAX_RESAMPLE_COUNT, MAX_RESAMPLE_DRAWS } from './constants.js';
import { parseRatingVerdict, serializeRatingVerdict } from './serialize.js';
import { makeWinShare } from './winShare.js';
import type { RatingVerdict, RatingWorkflowEntry } from './types.js';

// All fixtures here are synthetic. They are not real votes, runs, seeds or ids.
// The expected text below is copied from design.md, "Full worked example". It is not produced
// by the code under test. seedCommitment is the FIPS 180-2 SHA-256 test vector for "abc".
const DESIGN_EXAMPLE =
  '{"version":1,"percentileMethod":"hyndman-fan-1","plan":{"workflowsPerArena":3,"tasksPerWorkflow":3,"countedBallotsPerTaskPerWorkflow":1,"seats":3,"ballotsPerSeat":3,"tasksPerWorkflowPerSeat":1},"resampleCount":5,"seed":"abc","seedCommitment":"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad","workflows":[{"workflowId":"wf-a","attemptNumber":1,"lowerPercentileBp":250,"upperPercentileBp":9750,"point":{"numerator":6,"denominator":6,"flag":"upper"},"lower":{"numerator":6,"denominator":6,"flag":"upper"},"upper":{"numerator":6,"denominator":6,"flag":"upper"},"listed":true},{"workflowId":"wf-b","attemptNumber":2,"lowerPercentileBp":125,"upperPercentileBp":9875,"point":{"numerator":3,"denominator":6,"flag":"none"},"lower":{"numerator":3,"denominator":6,"flag":"none"},"upper":{"numerator":3,"denominator":6,"flag":"none"},"listed":false},{"workflowId":"wf-c","attemptNumber":1,"lowerPercentileBp":250,"upperPercentileBp":9750,"point":{"numerator":0,"denominator":6,"flag":"lower"},"lower":{"numerator":0,"denominator":6,"flag":"lower"},"upper":{"numerator":0,"denominator":6,"flag":"lower"},"listed":false}]}';

function entry(
  workflowId: string,
  attemptNumber: number,
  lowerBp: number,
  upperBp: number,
  numerator: number,
  listed: boolean,
): RatingWorkflowEntry {
  const s = makeWinShare(numerator, 6);
  return { workflowId, attemptNumber, lowerPercentileBp: lowerBp, upperPercentileBp: upperBp, point: s, lower: s, upper: s, listed };
}

const VERDICT: RatingVerdict = {
  version: 1,
  percentileMethod: 'hyndman-fan-1',
  plan: {
    workflowsPerArena: 3,
    tasksPerWorkflow: 3,
    countedBallotsPerTaskPerWorkflow: 1,
    seats: 3,
    ballotsPerSeat: 3,
    tasksPerWorkflowPerSeat: 1,
  },
  resampleCount: 5,
  seed: 'abc',
  seedCommitment: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  workflows: [
    entry('wf-a', 1, 250, 9750, 6, true),
    entry('wf-b', 2, 125, 9875, 3, false),
    entry('wf-c', 1, 250, 9750, 0, false),
  ],
};

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

function reasonOf(bytes: Uint8Array): { field: unknown; reason: unknown } {
  const r = parseRatingVerdict(bytes);
  if (r.ok) throw new Error('expected a parse error');
  expect(r.error.code).toBe('ValidationError');
  return r.error.details as { field: unknown; reason: unknown };
}

const replaceOnce = (from: string, to: string): Uint8Array => {
  expect(DESIGN_EXAMPLE).toContain(from);
  return enc(DESIGN_EXAMPLE.replace(from, to));
};

describe('serializeRatingVerdict', () => {
  it('writes the design.md example byte for byte', () => {
    expect(serializeRatingVerdict(VERDICT)).toEqual(enc(DESIGN_EXAMPLE));
  });

  it('writes no byte-order mark and no whitespace outside strings', () => {
    const bytes = serializeRatingVerdict(VERDICT);
    expect(bytes[0]).toBe(0x7b);
    expect(new TextDecoder().decode(bytes)).not.toMatch(/\s/);
  });

  it('escapes strings with JSON.stringify and encodes UTF-8', () => {
    const v = { ...VERDICT, seed: 'q"\n\u00e9\ud800' };
    const bytes = serializeRatingVerdict(v);
    const text = new TextDecoder().decode(bytes);
    expect(text).toContain('"seed":"q\\"\\n\u00e9\\ud800"');
    const back = parseRatingVerdict(bytes);
    expect(back.ok && back.value.seed).toBe(v.seed);
  });

  it('refuses a number that is not a non-negative safe integer', () => {
    expect(() => serializeRatingVerdict({ ...VERDICT, resampleCount: -1 })).toThrow(RangeError);
    expect(() => serializeRatingVerdict({ ...VERDICT, resampleCount: 1.5 })).toThrow(RangeError);
  });
});

describe('parseRatingVerdict', () => {
  it('round-trips the design.md example', () => {
    const r = parseRatingVerdict(enc(DESIGN_EXAMPLE));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value).toEqual(VERDICT);
    expect(serializeRatingVerdict(r.value)).toEqual(enc(DESIGN_EXAMPLE));
  });

  it('not-utf8: names field bytes', () => {
    expect(reasonOf(new Uint8Array([0x7b, 0xff, 0x7d]))).toEqual({ field: 'bytes', reason: 'not-utf8' });
  });

  it('a byte-order mark is refused as a format error', () => {
    const bom = new Uint8Array([0xef, 0xbb, 0xbf, ...enc(DESIGN_EXAMPLE)]);
    expect(reasonOf(bom).reason).toBe('wrong-type');
  });

  it('missing-field', () => {
    expect(reasonOf(replaceOnce(',"tasksPerWorkflowPerSeat":1', ''))).toEqual({
      field: 'plan.tasksPerWorkflowPerSeat',
      reason: 'missing-field',
    });
  });

  it('unknown-field', () => {
    expect(reasonOf(replaceOnce('"seed":"abc"', '"sneed":"abc"'))).toEqual({
      field: 'sneed',
      reason: 'unknown-field',
    });
    expect(reasonOf(replaceOnce('"listed":true}', '"listed":true,"extra":1}')).reason).toBe(
      'unknown-field',
    );
  });

  it('wrong-order', () => {
    expect(
      reasonOf(replaceOnce('"resampleCount":5,"seed":"abc"', '"seed":"abc","resampleCount":5')),
    ).toEqual({ field: 'seed', reason: 'wrong-order' });
  });

  it('not-canonical-number', () => {
    for (const bad of ['05', '5.0', '-5', '5e0', '+5', '9007199254740993']) {
      expect(reasonOf(replaceOnce('"resampleCount":5', `"resampleCount":${bad}`))).toEqual({
        field: 'resampleCount',
        reason: 'not-canonical-number',
      });
    }
  });

  it('not-canonical-string', () => {
    expect(reasonOf(replaceOnce('"seed":"abc"', '"seed":"\\u0061bc"'))).toEqual({
      field: 'seed',
      reason: 'not-canonical-string',
    });
  });

  it('wrong-type', () => {
    expect(reasonOf(replaceOnce('"resampleCount":5', '"resampleCount":"5"'))).toEqual({
      field: 'resampleCount',
      reason: 'wrong-type',
    });
    expect(reasonOf(replaceOnce('"listed":true', '"listed":1')).reason).toBe('wrong-type');
  });

  it('trailing-bytes', () => {
    expect(reasonOf(enc(`${DESIGN_EXAMPLE}\n`))).toEqual({ field: 'bytes', reason: 'trailing-bytes' });
  });

  it('refuses a version other than 1', () => {
    expect(reasonOf(replaceOnce('"version":1', '"version":2'))).toEqual({
      field: 'version',
      reason: 'unsupported-version',
    });
  });

  it('refuses a percentile method other than hyndman-fan-1', () => {
    expect(reasonOf(replaceOnce('"hyndman-fan-1"', '"hyndman-fan-7"'))).toEqual({
      field: 'percentileMethod',
      reason: 'unsupported-percentile-method',
    });
  });
});

describe('parseRatingVerdict refuses bytes the serializer cannot write', () => {
  const POINT_A = '"point":{"numerator":6,"denominator":6,"flag":"upper"}';
  const withWorkflows = (workflows: RatingWorkflowEntry[]): Uint8Array =>
    serializeRatingVerdict({ ...VERDICT, workflows });
  const [a, b, c] = VERDICT.workflows as [RatingWorkflowEntry, RatingWorkflowEntry, RatingWorkflowEntry];

  it('not-sorted: the entries of a valid verdict reversed', () => {
    expect(reasonOf(withWorkflows([c, b, a]))).toEqual({
      field: 'workflows[1].workflowId',
      reason: 'not-sorted',
    });
  });

  it('not-sorted: ascending order is by UTF-16 code unit, not by locale', () => {
    const upper = { ...a, workflowId: 'B' };
    const lower = { ...b, workflowId: 'a' };
    const last = { ...c, workflowId: 'b' };
    expect(parseRatingVerdict(withWorkflows([upper, lower, last])).ok).toBe(true);
    expect(reasonOf(withWorkflows([lower, upper, last]))).toEqual({
      field: 'workflows[1].workflowId',
      reason: 'not-sorted',
    });
  });

  it('duplicate: the same workflow id twice', () => {
    expect(reasonOf(withWorkflows([a, a, b]))).toEqual({
      field: 'workflows[1].workflowId',
      reason: 'duplicate',
    });
  });

  it('flag-mismatch: flag upper with numerator below denominator', () => {
    expect(reasonOf(replaceOnce(POINT_A, '"point":{"numerator":5,"denominator":6,"flag":"upper"}'))).toEqual({
      field: 'workflows[0].point.flag',
      reason: 'flag-mismatch',
    });
  });

  it('flag-mismatch: flag none where the numerator is 0', () => {
    expect(
      reasonOf(replaceOnce(POINT_A, '"point":{"numerator":0,"denominator":6,"flag":"none"}')),
    ).toEqual({ field: 'workflows[0].point.flag', reason: 'flag-mismatch' });
  });

  it('numerator-above-denominator', () => {
    expect(
      reasonOf(replaceOnce(POINT_A, '"point":{"numerator":7,"denominator":6,"flag":"none"}')),
    ).toEqual({ field: 'workflows[0].point.numerator', reason: 'numerator-above-denominator' });
  });

  it('zero-denominator', () => {
    expect(
      reasonOf(replaceOnce(POINT_A, '"point":{"numerator":0,"denominator":0,"flag":"lower"}')),
    ).toEqual({ field: 'workflows[0].point.denominator', reason: 'zero-denominator' });
  });

  it('names the lower and upper shares by their own path', () => {
    const text = DESIGN_EXAMPLE.replace(
      '"lower":{"numerator":6,"denominator":6,"flag":"upper"}',
      '"lower":{"numerator":6,"denominator":6,"flag":"none"}',
    );
    expect(reasonOf(enc(text))).toEqual({ field: 'workflows[0].lower.flag', reason: 'flag-mismatch' });
  });

  it('a valid verdict still round-trips', () => {
    const bytes = serializeRatingVerdict(VERDICT);
    const r = parseRatingVerdict(bytes);
    expect(r.ok && serializeRatingVerdict(r.value)).toEqual(bytes);
  });
});

describe('parseRatingVerdict refuses verdicts computeWith never produces', () => {
  // The serializer writes any non-negative safe integers, so a changed verdict object gives the
  // bytes of a verdict the engine could not have computed.
  const withEntry0 = (patch: Partial<RatingWorkflowEntry>): Uint8Array =>
    serializeRatingVerdict({
      ...VERDICT,
      workflows: [{ ...(VERDICT.workflows[0] as RatingWorkflowEntry), ...patch }, ...VERDICT.workflows.slice(1)],
    });
  const withTop = (patch: Partial<RatingVerdict>): Uint8Array =>
    serializeRatingVerdict({ ...VERDICT, ...patch });
  const refused = (bytes: Uint8Array, field: string, reason: string): void => {
    expect(reasonOf(bytes)).toEqual({ field, reason });
  };

  /** One workflow, `tasks` tasks, one counted ballot per task, so the denominator is 2 x tasks. */
  const single = (tasks: number, resampleCount: number): RatingVerdict => {
    const s = makeWinShare(tasks, 2 * tasks);
    return {
      ...VERDICT,
      plan: {
        workflowsPerArena: 1,
        tasksPerWorkflow: tasks,
        countedBallotsPerTaskPerWorkflow: 1,
        seats: tasks,
        ballotsPerSeat: 1,
        tasksPerWorkflowPerSeat: 1,
      },
      resampleCount,
      workflows: [
        {
          workflowId: 'wf-a',
          attemptNumber: 1,
          lowerPercentileBp: 250,
          upperPercentileBp: 9750,
          point: s,
          lower: s,
          upper: s,
          listed: false,
        },
      ],
    };
  };

  it('attemptNumber other than 1 or 2', () => {
    for (const n of [0, 3]) {
      refused(withEntry0({ attemptNumber: n }), 'workflows[0].attemptNumber', 'not-1-or-2');
    }
  });

  it('percentiles that differ from the gate for the attempt', () => {
    refused(withEntry0({ lowerPercentileBp: 125 }), 'workflows[0].lowerPercentileBp', 'percentile-mismatch');
    refused(withEntry0({ upperPercentileBp: 9875 }), 'workflows[0].upperPercentileBp', 'percentile-mismatch');
    // Attempt 2 with the attempt 1 percentiles.
    refused(withEntry0({ attemptNumber: 2 }), 'workflows[0].lowerPercentileBp', 'percentile-mismatch');
  });

  it('listed that differs from 2 x lower.numerator > lower.denominator', () => {
    refused(withEntry0({ listed: false }), 'workflows[0].listed', 'listed-mismatch');
    // Exactly half is not listed, so listed true is refused.
    const half = { ...(VERDICT.workflows[1] as RatingWorkflowEntry), listed: true };
    refused(
      serializeRatingVerdict({ ...VERDICT, workflows: [VERDICT.workflows[0] as RatingWorkflowEntry, half, VERDICT.workflows[2] as RatingWorkflowEntry] }),
      'workflows[1].listed',
      'listed-mismatch',
    );
  });

  it('lower bound above the upper bound', () => {
    refused(
      withEntry0({ lower: makeWinShare(5, 6), upper: makeWinShare(3, 6), listed: true }),
      'workflows[0].lower',
      'lower-above-upper',
    );
  });

  it('a share denominator that is not 2 x counted ballots x tasks', () => {
    for (const name of ['point', 'lower', 'upper'] as const) {
      refused(
        withEntry0({ [name]: makeWinShare(3, 12) }),
        `workflows[0].${name}.denominator`,
        'denominator-mismatch',
      );
    }
  });

  it('a plan that validatePlan refuses', () => {
    refused(withTop({ plan: { ...VERDICT.plan, seats: 4 } }), 'plan', 'plan-refused');
    refused(withTop({ plan: { ...VERDICT.plan, tasksPerWorkflowPerSeat: 0 } }), 'plan', 'plan-refused');
  });

  it('a resampleCount outside 1 to MAX_RESAMPLE_COUNT', () => {
    refused(withTop({ resampleCount: 0 }), 'resampleCount', 'out-of-range');
    refused(withTop({ resampleCount: MAX_RESAMPLE_COUNT + 1 }), 'resampleCount', 'out-of-range');
    for (const n of [1, MAX_RESAMPLE_COUNT]) {
      expect(parseRatingVerdict(withTop({ resampleCount: n })).ok).toBe(true);
    }
  });

  it('resampleCount x tasksPerWorkflow above MAX_RESAMPLE_DRAWS', () => {
    const atLimit = single(MAX_RESAMPLE_DRAWS / MAX_RESAMPLE_COUNT, MAX_RESAMPLE_COUNT);
    expect(parseRatingVerdict(serializeRatingVerdict(atLimit)).ok).toBe(true);
    const over = single(MAX_RESAMPLE_DRAWS / MAX_RESAMPLE_COUNT + 1, MAX_RESAMPLE_COUNT);
    refused(serializeRatingVerdict(over), 'resampleCount', 'work-limit');
  });

  it('an empty workflows list', () => {
    refused(withTop({ workflows: [] }), 'workflows', 'empty');
  });

  it('a number of entries other than workflowsPerArena', () => {
    const [a, b] = VERDICT.workflows as [RatingWorkflowEntry, RatingWorkflowEntry];
    refused(withTop({ workflows: [a, b] }), 'workflows', 'count-mismatch');
    const d = { ...a, workflowId: 'wf-d' };
    refused(withTop({ workflows: [...VERDICT.workflows, d] }), 'workflows', 'count-mismatch');
  });

  it('an empty workflowId, seed or seedCommitment', () => {
    refused(withEntry0({ workflowId: '' }), 'workflows[0].workflowId', 'empty-string');
    refused(withTop({ seed: '' }), 'seed', 'empty-string');
    refused(withTop({ seedCommitment: '' }), 'seedCommitment', 'empty-string');
  });

  it('a format error is still reported before a rule error', () => {
    const text = DESIGN_EXAMPLE.replace('"resampleCount":5', '"resampleCount":0');
    refused(enc(`${text}\n`), 'bytes', 'trailing-bytes');
  });
});
