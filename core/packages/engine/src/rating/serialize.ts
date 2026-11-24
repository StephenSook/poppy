import { engineError } from '../errors.js';
import type { EngineError } from '../errors.js';
import { PLAN_FIELDS, validatePlan } from '../plan.js';
import type { Result, RoundPlan } from '../types.js';
import { computeRatingVerdict, isListed } from './compute.js';
import {
  GATE_PERCENTILES_BP,
  MAX_RESAMPLE_COUNT,
  MAX_RESAMPLE_DRAWS,
  PERCENTILE_METHOD,
} from './constants.js';
import type {
  BoundaryFlag,
  RatingInput,
  RatingVerdict,
  RatingWorkflowEntry,
  WinShare,
} from './types.js';
import { boundaryFlag } from './winShare.js';

// The engine compiles with lib ES2023 and no DOM or Node types, so the two UTF-8 codecs
// (present in every browser and in Node) are declared here with only what this file uses.
declare const TextEncoder: new () => { encode(input: string): Uint8Array };
declare const TextDecoder: new (
  label: 'utf-8',
  options: { fatal: boolean; ignoreBOM: boolean },
) => { decode(input: Uint8Array): string };

const ENTRY_FIELDS = [
  'workflowId',
  'attemptNumber',
  'lowerPercentileBp',
  'upperPercentileBp',
  'point',
  'lower',
  'upper',
  'listed',
] as const;
const SHARE_FIELDS = ['numerator', 'denominator', 'flag'] as const;
const TOP_FIELDS = [
  'version',
  'percentileMethod',
  'plan',
  'resampleCount',
  'seed',
  'seedCommitment',
  'workflows',
] as const;
const FLAGS: readonly string[] = ['none', 'upper', 'lower'];
const CANONICAL_NUMBER = /^(0|[1-9][0-9]*)$/;

// ---------------------------------------------------------------- serializer

function num(n: number): string {
  if (!Number.isSafeInteger(n) || n < 0 || Object.is(n, -0)) {
    throw new RangeError('Rating verdict numbers must be non-negative safe integers');
  }
  return String(n);
}

function share(s: WinShare): string {
  return `{"numerator":${num(s.numerator)},"denominator":${num(s.denominator)},"flag":${JSON.stringify(s.flag)}}`;
}

function entry(e: RatingWorkflowEntry): string {
  return (
    `{"workflowId":${JSON.stringify(e.workflowId)},"attemptNumber":${num(e.attemptNumber)}` +
    `,"lowerPercentileBp":${num(e.lowerPercentileBp)},"upperPercentileBp":${num(e.upperPercentileBp)}` +
    `,"point":${share(e.point)},"lower":${share(e.lower)},"upper":${share(e.upper)}` +
    `,"listed":${e.listed ? 'true' : 'false'}}`
  );
}

/** The one stored and compared form of a verdict: compact UTF-8 JSON in a fixed key order. */
export function serializeRatingVerdict(verdict: RatingVerdict): Uint8Array {
  const plan = PLAN_FIELDS.map((f) => `${JSON.stringify(f)}:${num(verdict.plan[f])}`).join(',');
  const text =
    `{"version":${num(verdict.version)},"percentileMethod":${JSON.stringify(verdict.percentileMethod)}` +
    `,"plan":{${plan}},"resampleCount":${num(verdict.resampleCount)}` +
    `,"seed":${JSON.stringify(verdict.seed)},"seedCommitment":${JSON.stringify(verdict.seedCommitment)}` +
    `,"workflows":[${verdict.workflows.map(entry).join(',')}]}`;
  return new TextEncoder().encode(text);
}

/**
 * The one call the Server and the Verify action share: computeRatingVerdict, then
 * serializeRatingVerdict. A failure returns the compute error unchanged.
 */
export function recomputeRatingVerdict(input: RatingInput): Result<Uint8Array, EngineError> {
  const computed = computeRatingVerdict(input);
  if (!computed.ok) return computed;
  return { ok: true, value: serializeRatingVerdict(computed.value) };
}

// ------------------------------------------------------------------- parser

class ParseFailure {
  readonly field: string;
  readonly reason: string;
  constructor(field: string, reason: string) {
    this.field = field;
    this.reason = reason;
  }
}

function fail(field: string, reason: string): never {
  throw new ParseFailure(field, reason);
}

class Reader {
  readonly text: string;
  pos = 0;
  constructor(text: string) {
    this.text = text;
  }

  peek(): string {
    return this.text.charAt(this.pos);
  }

  expect(ch: string, field: string): void {
    if (this.peek() !== ch) fail(field, 'wrong-type');
    this.pos += 1;
  }

  string(field: string): string {
    if (this.peek() !== '"') fail(field, 'wrong-type');
    const start = this.pos;
    let i = start + 1;
    for (;;) {
      if (i >= this.text.length) fail(field, 'wrong-type');
      const c = this.text.charAt(i);
      if (c === '\\') i += 2;
      else if (c === '"') break;
      else i += 1;
    }
    const token = this.text.slice(start, i + 1);
    this.pos = i + 1;
    let value: unknown;
    try {
      value = JSON.parse(token);
    } catch {
      return fail(field, 'not-canonical-string');
    }
    if (typeof value !== 'string' || JSON.stringify(value) !== token) {
      fail(field, 'not-canonical-string');
    }
    return value;
  }

  number(field: string): number {
    const start = this.pos;
    let i = start;
    while (i < this.text.length && /[-+0-9.eE]/.test(this.text.charAt(i))) i += 1;
    if (i === start) fail(field, 'wrong-type');
    const token = this.text.slice(start, i);
    this.pos = i;
    if (!CANONICAL_NUMBER.test(token)) fail(field, 'not-canonical-number');
    const n = Number(token);
    if (!Number.isSafeInteger(n)) fail(field, 'not-canonical-number');
    return n;
  }

  boolean(field: string): boolean {
    if (this.text.startsWith('true', this.pos)) {
      this.pos += 4;
      return true;
    }
    if (this.text.startsWith('false', this.pos)) {
      this.pos += 5;
      return false;
    }
    return fail(field, 'wrong-type');
  }

  /**
   * Reads an object whose keys must be exactly `keys`, in order. `read` is called for each
   * value with the key's field path.
   */
  object(path: string, keys: readonly string[], read: (key: string, field: string) => void): void {
    const at = (k: string): string => (path === '' ? k : `${path}.${k}`);
    this.expect('{', path === '' ? 'bytes' : path);
    for (let n = 0; n < keys.length; n += 1) {
      const expected = keys[n] as string;
      if (n > 0) {
        if (this.peek() === ',') this.pos += 1;
        else if (this.peek() === '}') fail(at(expected), 'missing-field');
        else fail(at(expected), 'wrong-type');
      }
      if (this.peek() === '}') fail(at(expected), 'missing-field');
      const key = this.string(at(expected));
      if (key !== expected) {
        fail(at(key), keys.includes(key) ? 'wrong-order' : 'unknown-field');
      }
      this.expect(':', at(expected));
      read(expected, at(expected));
    }
    if (this.peek() === ',') {
      this.pos += 1;
      const extra = this.string(at('?'));
      fail(at(extra), keys.includes(extra) ? 'wrong-order' : 'unknown-field');
    }
    this.expect('}', path === '' ? 'bytes' : path);
  }

  array(field: string, readItem: (index: number) => void): void {
    this.expect('[', field);
    if (this.peek() === ']') {
      this.pos += 1;
      return;
    }
    for (let index = 0; ; index += 1) {
      readItem(index);
      if (this.peek() === ',') this.pos += 1;
      else break;
    }
    this.expect(']', field);
  }
}

function readShare(r: Reader, path: string): WinShare {
  const out: { numerator?: number; denominator?: number; flag?: BoundaryFlag } = {};
  r.object(path, SHARE_FIELDS, (key, field) => {
    if (key === 'flag') {
      const flag = r.string(field);
      if (!FLAGS.includes(flag)) fail(field, 'wrong-type');
      out.flag = flag as BoundaryFlag;
    } else if (key === 'numerator') out.numerator = r.number(field);
    else out.denominator = r.number(field);
  });
  const numerator = out.numerator as number;
  const denominator = out.denominator as number;
  const flag = out.flag as BoundaryFlag;
  // The serializer only writes shares the engine can compute, so the parser refuses the rest.
  if (denominator === 0) fail(`${path}.denominator`, 'zero-denominator');
  if (numerator > denominator) fail(`${path}.numerator`, 'numerator-above-denominator');
  if (flag !== boundaryFlag(numerator, denominator)) fail(`${path}.flag`, 'flag-mismatch');
  return Object.freeze({ numerator, denominator, flag });
}

function readEntry(r: Reader, path: string): RatingWorkflowEntry {
  const o: Record<string, unknown> = {};
  r.object(path, ENTRY_FIELDS, (key, field) => {
    if (key === 'workflowId') o[key] = r.string(field);
    else if (key === 'listed') o[key] = r.boolean(field);
    else if (key === 'point' || key === 'lower' || key === 'upper') o[key] = readShare(r, field);
    else o[key] = r.number(field);
  });
  return Object.freeze(o) as unknown as RatingWorkflowEntry;
}

function readVerdict(r: Reader): RatingVerdict {
  const o: Record<string, unknown> = {};
  r.object('', TOP_FIELDS, (key, field) => {
    switch (key) {
      case 'version': {
        const v = r.number(field);
        if (v !== 1) fail(field, 'unsupported-version');
        o[key] = 1;
        break;
      }
      case 'percentileMethod': {
        const m = r.string(field);
        if (m !== PERCENTILE_METHOD) fail(field, 'unsupported-percentile-method');
        o[key] = PERCENTILE_METHOD;
        break;
      }
      case 'plan': {
        const plan: Record<string, number> = {};
        r.object(field, PLAN_FIELDS, (k, f) => {
          plan[k] = r.number(f);
        });
        o[key] = Object.freeze(plan) as unknown as RoundPlan;
        break;
      }
      case 'resampleCount':
        o[key] = r.number(field);
        break;
      case 'workflows': {
        const list: RatingWorkflowEntry[] = [];
        r.array(field, (i) => {
          const item = readEntry(r, `${field}[${String(i)}]`);
          const previous = list[i - 1];
          // Entries are written in ascending code-unit order of workflowId, each id once.
          if (previous !== undefined) {
            const at = `${field}[${String(i)}].workflowId`;
            if (item.workflowId === previous.workflowId) fail(at, 'duplicate');
            if (item.workflowId < previous.workflowId) fail(at, 'not-sorted');
          }
          list.push(item);
        });
        o[key] = Object.freeze(list);
        break;
      }
      default:
        o[key] = r.string(field);
    }
  });
  return Object.freeze(o) as unknown as RatingVerdict;
}

/**
 * The rules computeWith keeps in every verdict it returns, checked on the parsed value. Each is a
 * test of the writer's own output (a range, a count, a relation between two stored numbers). None
 * reads a vote or draws a resample, so nothing is recomputed. The first failure is thrown.
 */
function checkWriterRules(v: RatingVerdict): void {
  if (v.seed === '') fail('seed', 'empty-string');
  if (v.seedCommitment === '') fail('seedCommitment', 'empty-string');

  if (!validatePlan(v.plan).ok) fail('plan', 'plan-refused');
  if (v.resampleCount < 1 || v.resampleCount > MAX_RESAMPLE_COUNT) {
    fail('resampleCount', 'out-of-range');
  }
  if (v.resampleCount * v.plan.tasksPerWorkflow > MAX_RESAMPLE_DRAWS) {
    fail('resampleCount', 'work-limit');
  }

  if (v.workflows.length === 0) fail('workflows', 'empty');
  if (v.workflows.length !== v.plan.workflowsPerArena) fail('workflows', 'count-mismatch');

  const denominator = 2 * v.plan.countedBallotsPerTaskPerWorkflow * v.plan.tasksPerWorkflow;
  v.workflows.forEach((e, i) => {
    const at = `workflows[${String(i)}]`;
    if (e.workflowId === '') fail(`${at}.workflowId`, 'empty-string');
    if (e.attemptNumber !== 1 && e.attemptNumber !== 2) fail(`${at}.attemptNumber`, 'not-1-or-2');
    const gate = GATE_PERCENTILES_BP[e.attemptNumber];
    if (e.lowerPercentileBp !== gate.lower) fail(`${at}.lowerPercentileBp`, 'percentile-mismatch');
    if (e.upperPercentileBp !== gate.upper) fail(`${at}.upperPercentileBp`, 'percentile-mismatch');
    for (const name of ['point', 'lower', 'upper'] as const) {
      if (e[name].denominator !== denominator) fail(`${at}.${name}.denominator`, 'denominator-mismatch');
    }
    // Same denominator on both sides, so comparing numerators is comparing the fractions.
    if (e.lower.numerator * e.upper.denominator > e.upper.numerator * e.lower.denominator) {
      fail(`${at}.lower`, 'lower-above-upper');
    }
    if (e.listed !== isListed(e.lower)) fail(`${at}.listed`, 'listed-mismatch');
  });
}

/**
 * Reads serialized bytes back. Checks the format, then the rules the writer keeps in every
 * verdict it writes. It never recomputes anything.
 */
export function parseRatingVerdict(bytes: Uint8Array): Result<RatingVerdict, EngineError> {
  const error = (field: string, reason: string): Result<RatingVerdict, EngineError> => ({
    ok: false,
    error: engineError('ValidationError', `Rating verdict bytes are invalid: ${field} (${reason})`, {
      field,
      reason,
    }),
  });
  let text: string;
  try {
    // ignoreBOM keeps a leading byte-order mark in the text, so it fails as a format error.
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return error('bytes', 'not-utf8');
  }
  const reader = new Reader(text);
  try {
    const verdict = readVerdict(reader);
    if (reader.pos !== text.length) return error('bytes', 'trailing-bytes');
    checkWriterRules(verdict);
    return { ok: true, value: verdict };
  } catch (e) {
    if (e instanceof ParseFailure) return error(e.field, e.reason);
    throw e;
  }
}
