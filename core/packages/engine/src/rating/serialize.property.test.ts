import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { isListed, computeRatingVerdict, makeWinShare } from './compute.js';
import { GATE_PERCENTILES_BP } from './constants.js';
import { parseRatingVerdict, serializeRatingVerdict } from './serialize.js';
import type {
  RatingInput,
  RatingResult,
  RatingVerdict,
  RatingWorkflowEntry,
  WinShare,
} from './types.js';

// All fixtures here are synthetic. They are not real votes, runs, seeds or ids.
// The hash is a toy function, not SHA-256.
const NUM_RUNS = 100;
const toyHash = (t: string): string => `toy:${t}`;

const REASONS = new Set([
  'not-utf8',
  'missing-field',
  'unknown-field',
  'wrong-order',
  'not-canonical-number',
  'not-canonical-string',
  'wrong-type',
  'trailing-bytes',
  'unsupported-version',
  'unsupported-percentile-method',
  'not-sorted',
  'duplicate',
  'flag-mismatch',
  'numerator-above-denominator',
  'zero-denominator',
]);

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const dec = (b: Uint8Array): string => new TextDecoder().decode(b);

// ---- Arbitraries -----------------------------------------------------------------------------

// Strings with quotes, backslashes, control characters and multi-byte characters, but no lone
// surrogates (those cannot survive a UTF-8 round trip and are not valid verdict text).
const textArb = fc
  .array(fc.constantFrom('a', 'Z', '7', ' ', '"', '\\', '\n', '\t', 'é', '日', '😀', '{', ':'), {
    maxLength: 12,
  })
  .map((cs) => cs.join(''));

// A verdict the writer can produce. It keeps every rule computeWith keeps: a valid plan, a
// resampleCount in range, non-empty seed, commitment and ids, one entry per planned workflow in
// ascending code-unit order, gate percentiles that match the attempt, the one denominator
// 2 x b x T on every share, lower at or below upper, a flag from the integers, and listed from the
// lower bound. Numbers stay small because the plan rules bound them; the serializer's own range
// check is covered by serialize.test.ts.
const idArb = fc
  .array(fc.constantFrom('a', 'Z', '7', ' ', '"', '\\', '\n', '\t', '\u00e9', '?', '{', ':'), {
    minLength: 1,
    maxLength: 12,
  })
  .map((cs) => cs.join(''));

const verdictArb: fc.Arbitrary<RatingVerdict> = fc
  .record({
    w: fc.integer({ min: 1, max: 4 }),
    tpp: fc.integer({ min: 1, max: 3 }),
    k: fc.integer({ min: 1, max: 3 }),
    b: fc.integer({ min: 1, max: 4 }),
  })
  .chain((p) => {
    const t = p.w * p.tpp * p.k;
    const d = 2 * p.b * t;
    const shareOf = (numerator: number): WinShare => makeWinShare(numerator, d);
    const entryFor = (workflowId: string): fc.Arbitrary<RatingWorkflowEntry> =>
      fc
        .record({
          attempt: fc.constantFrom(1 as const, 2 as const),
          point: fc.integer({ min: 0, max: d }),
          bounds: fc.tuple(fc.integer({ min: 0, max: d }), fc.integer({ min: 0, max: d })),
        })
        .map(({ attempt, point, bounds }) => {
          const lo = Math.min(...bounds);
          const hi = Math.max(...bounds);
          const gate = GATE_PERCENTILES_BP[attempt];
          const lower = shareOf(lo);
          return {
            workflowId,
            attemptNumber: attempt,
            lowerPercentileBp: gate.lower,
            upperPercentileBp: gate.upper,
            point: shareOf(point),
            lower,
            upper: shareOf(hi),
            listed: isListed(lower),
          };
        });
    return fc
      .record({
        ids: fc.uniqueArray(idArb, { minLength: p.w, maxLength: p.w }),
        resampleCount: fc.integer({ min: 1, max: 1000 }),
        seed: idArb,
        seedCommitment: idArb,
      })
      .chain(({ ids, resampleCount, seed, seedCommitment }) => {
        const sorted = [...ids].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
        return fc.tuple(...sorted.map(entryFor)).map(
          (workflows): RatingVerdict => ({
            version: 1,
            percentileMethod: 'hyndman-fan-1',
            plan: {
              workflowsPerArena: p.w,
              tasksPerWorkflow: t,
              countedBallotsPerTaskPerWorkflow: p.b,
              seats: p.w * p.k * p.b,
              ballotsPerSeat: p.w * p.tpp,
              tasksPerWorkflowPerSeat: p.tpp,
            },
            resampleCount,
            seed,
            seedCommitment,
            workflows,
          }),
        );
      });
  });

// A verdict computed by the engine from a small valid synthetic input.
const computedVerdictArb: fc.Arbitrary<RatingVerdict> = fc
  .record({
    w: fc.integer({ min: 1, max: 3 }),
    tpp: fc.integer({ min: 1, max: 2 }),
    b: fc.integer({ min: 1, max: 2 }),
    seed: fc.string({ minLength: 1, maxLength: 6 }),
    resampleCount: fc.integer({ min: 1, max: 30 }),
  })
  .chain((p) => {
    const t = p.w * p.tpp;
    const n = p.w * t * p.b;
    return fc
      .array(fc.constantFrom<RatingResult>('workflow', 'tie', 'baseline'), {
        minLength: n,
        maxLength: n,
      })
      .map((results) => {
        const workflowIds = Array.from({ length: p.w }, (_, i) => `wf-${i}`);
        const taskIds = Array.from({ length: t }, (_, i) => `task-${i}`);
        const records: { taskId: string; workflowId: string; result: RatingResult }[] = [];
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
          attempts: workflowIds.map((workflowId) => ({ workflowId, attemptNumber: 1 })),
          resampleCount: p.resampleCount,
          seed: p.seed,
          seedCommitment: toyHash(p.seed),
          hash: toyHash,
        } as unknown as RatingInput;
        const out = computeRatingVerdict(input);
        if (!out.ok) throw new Error('synthetic input was refused');
        return out.value;
      });
  });

const anyVerdictArb = fc.oneof(verdictArb, computedVerdictArb);

// ---- Mutation helpers ------------------------------------------------------------------------

interface Node {
  path: string; // '' for the top object
  obj: Record<string, unknown>;
}

/** Every JSON object of a serialized verdict, with the field path the parser reports for it. */
function objects(root: Record<string, unknown>): Node[] {
  const out: Node[] = [{ path: '', obj: root }];
  const at = (p: string, k: string): string => (p === '' ? k : `${p}.${k}`);
  out.push({ path: 'plan', obj: root['plan'] as Record<string, unknown> });
  (root['workflows'] as Record<string, unknown>[]).forEach((e, i) => {
    const p = `workflows[${String(i)}]`;
    out.push({ path: p, obj: e });
    for (const s of ['point', 'lower', 'upper'])
      out.push({ path: at(p, s), obj: e[s] as Record<string, unknown> });
  });
  return out;
}

function reorder(obj: Record<string, unknown>, keys: string[]): void {
  const copy = { ...obj };
  for (const k of Object.keys(obj)) delete obj[k];
  for (const k of keys) obj[k] = copy[k];
}

function expectRefusal(
  bytes: Uint8Array,
  field: string,
  reason: string,
): void {
  const out = parseRatingVerdict(bytes);
  expect(out.ok).toBe(false);
  if (out.ok) return;
  expect(out.error.code).toBe('ValidationError');
  const details = out.error.details as { field: string; reason: string };
  expect(REASONS.has(details.reason)).toBe(true);
  expect(details.field).toBe(field);
  expect(details.reason).toBe(reason);
}

const TAG = 'Feature: rating-engine, Property 6';
const REQS = '**Validates: Requirements 6.1, 6.2, 6.5, 6.6, 6.7, 6.8**';

describe('serialization round trip and malformed variants (Property 6)', () => {
  it(`${TAG}: parse(serialize(v)) equals v and re-serializing gives identical bytes. ${REQS}`, () => {
    fc.assert(
      fc.property(anyVerdictArb, (verdict) => {
        const bytes = serializeRatingVerdict(verdict);
        const parsed = parseRatingVerdict(bytes);
        expect(parsed.ok).toBe(true);
        if (!parsed.ok) return;
        expect(parsed.value).toStrictEqual(verdict);
        expect(Array.from(serializeRatingVerdict(parsed.value))).toStrictEqual(Array.from(bytes));
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it(`${TAG}: removing one field is refused, naming the field. ${REQS}`, () => {
    fc.assert(
      fc.property(anyVerdictArb, fc.nat(), fc.nat(), (verdict, a, b) => {
        const root = JSON.parse(dec(serializeRatingVerdict(verdict))) as Record<string, unknown>;
        const nodes = objects(root);
        const node = nodes[a % nodes.length] as Node;
        const keys = Object.keys(node.obj);
        const i = b % keys.length;
        const removed = keys[i] as string;
        const at = (k: string): string => (node.path === '' ? k : `${node.path}.${k}`);
        const next = keys[i + 1];
        delete node.obj[removed];
        const bytes = enc(JSON.stringify(root));
        // Removing the last key leaves the object short: missing-field on that key.
        // Removing an earlier key leaves its successor where the removed key was expected.
        if (next === undefined) expectRefusal(bytes, at(removed), 'missing-field');
        else expectRefusal(bytes, at(next), 'wrong-order');
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it(`${TAG}: adding an unknown field is refused, naming the field. ${REQS}`, () => {
    fc.assert(
      fc.property(anyVerdictArb, fc.nat(), fc.nat(), (verdict, a, b) => {
        const root = JSON.parse(dec(serializeRatingVerdict(verdict))) as Record<string, unknown>;
        const nodes = objects(root);
        const node = nodes[a % nodes.length] as Node;
        const keys = Object.keys(node.obj);
        const pos = b % (keys.length + 1);
        const extra = 'extraField';
        const withExtra = [...keys.slice(0, pos), extra, ...keys.slice(pos)];
        node.obj[extra] = 1;
        reorder(node.obj, withExtra);
        const field = node.path === '' ? extra : `${node.path}.${extra}`;
        expectRefusal(enc(JSON.stringify(root)), field, 'unknown-field');
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it(`${TAG}: swapping two adjacent keys is refused as wrong-order. ${REQS}`, () => {
    fc.assert(
      fc.property(anyVerdictArb, fc.nat(), fc.nat(), (verdict, a, b) => {
        const root = JSON.parse(dec(serializeRatingVerdict(verdict))) as Record<string, unknown>;
        const nodes = objects(root);
        const node = nodes[a % nodes.length] as Node;
        const keys = Object.keys(node.obj);
        const i = b % (keys.length - 1);
        const swapped = [...keys];
        swapped[i] = keys[i + 1] as string;
        swapped[i + 1] = keys[i] as string;
        reorder(node.obj, swapped);
        const name = keys[i + 1] as string;
        const field = node.path === '' ? name : `${node.path}.${name}`;
        expectRefusal(enc(JSON.stringify(root)), field, 'wrong-order');
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it(`${TAG}: a non-canonical integer (1.0, 1e3, -0, leading zero) is refused. ${REQS}`, () => {
    // Integer fields that appear before any free text, or whose key cannot occur inside a string.
    const targets = [
      { key: 'resampleCount', field: 'resampleCount', pattern: /"resampleCount":(\d+)/ },
      { key: 'seats', field: 'plan.seats', pattern: /"seats":(\d+)/ },
      {
        key: 'attemptNumber',
        field: 'workflows[0].attemptNumber',
        pattern: /"attemptNumber":(\d+)/,
      },
      { key: 'numerator', field: 'workflows[0].point.numerator', pattern: /"numerator":(\d+)/ },
    ];
    fc.assert(
      fc.property(
        anyVerdictArb,
        fc.constantFrom(...targets),
        fc.constantFrom('1.0', '1e3', '-0', 'lead0'),
        (verdict, target, variant) => {
          const text = dec(serializeRatingVerdict(verdict));
          const m = target.pattern.exec(text);
          expect(m).not.toBeNull();
          if (m === null) return;
          const digits = m[1] as string;
          const token = variant === 'lead0' ? `0${digits}` : variant;
          const mutated = text.replace(m[0], `"${target.key}":${token}`);
          expectRefusal(enc(mutated), target.field, 'not-canonical-number');
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it(`${TAG}: a changed version is refused as unsupported-version. ${REQS}`, () => {
    fc.assert(
      fc.property(
        anyVerdictArb,
        fc.integer({ min: 0, max: 1000 }).filter((n) => n !== 1),
        (verdict, other) => {
          const text = dec(serializeRatingVerdict(verdict));
          const mutated = text.replace('"version":1', `"version":${String(other)}`);
          expectRefusal(enc(mutated), 'version', 'unsupported-version');
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it(`${TAG}: a changed percentileMethod is refused as unsupported-percentile-method. ${REQS}`, () => {
    fc.assert(
      fc.property(
        anyVerdictArb,
        textArb.filter((s) => s !== 'hyndman-fan-1'),
        (verdict, other) => {
          const text = dec(serializeRatingVerdict(verdict));
          const mutated = text.replace(
            '"percentileMethod":"hyndman-fan-1"',
            `"percentileMethod":${JSON.stringify(other)}`,
          );
          expectRefusal(enc(mutated), 'percentileMethod', 'unsupported-percentile-method');
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it(`${TAG}: one corrupted byte that breaks UTF-8 is refused as not-utf8 on bytes. ${REQS}`, () => {
    fc.assert(
      fc.property(anyVerdictArb, fc.nat(), (verdict, at) => {
        const bytes = serializeRatingVerdict(verdict).slice();
        // 0xFF never occurs in valid UTF-8.
        bytes[at % bytes.length] = 0xff;
        expectRefusal(bytes, 'bytes', 'not-utf8');
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
