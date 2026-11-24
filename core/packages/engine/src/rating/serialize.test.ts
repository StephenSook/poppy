import { describe, expect, it } from 'vitest';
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
    expect(parseRatingVerdict(withWorkflows([upper, lower])).ok).toBe(true);
    expect(reasonOf(withWorkflows([lower, upper]))).toEqual({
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
