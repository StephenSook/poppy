import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { buildPracticePair, createGenerator, isRetired, redactForCreator, REDACTED_TEXT } from './index.js';
import type { HashFn, TaskSet } from './index.js';

const NUM_RUNS = 100;

// A small non-cryptographic test hash. The engine takes the hash function as an argument.
const hash: HashFn = (text) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `t${h.toString(16)}`;
};

// ---------------------------------------------------------------------------------------------
// Synthetic fixtures. Every body starts with its own token, `qbody-<set>-<task>-end`, and the
// filler words never hold the text "qbody", so a body is never a substring of another body or of
// filler by accident.
// ---------------------------------------------------------------------------------------------

const WORDS = ['red', 'blue', 'lorem', 'ipsum', 'delta', 'plain', 'sample', 'text', 'north', 'quartz'] as const;

type Status = 'retired' | 'no-marker' | 'other-id' | 'missing' | 'extra' | 'repeated' | 'hash-mismatch';
const NOT_RETIRED: readonly Status[] = ['no-marker', 'other-id', 'missing', 'extra', 'repeated', 'hash-mismatch'];

interface SetSpec {
  status: Status;
  wordLists: string[][];
}

interface BuiltSet {
  set: TaskSet;
  status: Status;
  bodies: string[];
  taskIds: string[];
  /** Every body the set's marker names, valid or not. */
  markerBodies: string[];
}

function buildSet(s: number, spec: SetSpec): BuiltSet {
  const id = `set-${s}`;
  const taskIds = spec.wordLists.map((_, t) => `task-${s}-${t}`);
  const bodies = spec.wordLists.map((w, t) => `qbody-${s}-${t}-end ${w.join(' ')}`);
  const commitments = taskIds.map((taskId, t) => ({ taskId, commitment: hash(bodies[t] as string) }));
  const revealedAll = taskIds.map((taskId, t) => ({ taskId, body: bodies[t] as string }));
  let marker: TaskSet['retirement'];
  switch (spec.status) {
    case 'retired':
      marker = { taskSetId: id, revealed: revealedAll };
      break;
    case 'no-marker':
      marker = undefined;
      break;
    case 'other-id':
      marker = { taskSetId: `${id}-other`, revealed: revealedAll };
      break;
    case 'missing':
      marker = { taskSetId: id, revealed: revealedAll.slice(0, -1) };
      break;
    case 'extra':
      marker = {
        taskSetId: id,
        revealed: [...revealedAll, { taskId: `task-${s}-extra`, body: `qbody-${s}-extra-end spare text` }],
      };
      break;
    case 'repeated':
      marker = { taskSetId: id, revealed: [...revealedAll.slice(0, -1), revealedAll[0] as (typeof revealedAll)[0]] };
      break;
    case 'hash-mismatch':
      marker = {
        taskSetId: id,
        revealed: revealedAll.map((r, i) => (i === 0 ? { ...r, body: `${r.body} tampered` } : r)),
      };
      break;
  }
  const set: TaskSet = {
    id,
    commitments,
    // A retired set needs no sealed bodies. Any other set gets bodies that cover its commitments.
    ...(spec.status === 'retired' ? {} : { sealedBodies: bodies }),
    ...(marker === undefined ? {} : { retirement: marker }),
  };
  return {
    set,
    status: spec.status,
    bodies,
    taskIds,
    markerBodies: marker === undefined ? [] : marker.revealed.map((r) => r.body),
  };
}

const norm = (s: string): string => s.toLowerCase().replace(/\s+/gu, ' ');

const wordList = fc.array(fc.constantFrom(...WORDS), { minLength: 1, maxLength: 4 });
const setSpec = (statuses: readonly Status[]): fc.Arbitrary<SetSpec> =>
  fc.record({
    status: fc.constantFrom(...statuses),
    wordLists: fc.array(wordList, { minLength: 2, maxLength: 3 }),
  });

/** A list of sets, with at least one retired and one not retired. */
const setSpecs: fc.Arbitrary<SetSpec[]> = fc
  .tuple(
    setSpec(['retired']),
    setSpec(NOT_RETIRED),
    fc.array(setSpec(['retired', ...NOT_RETIRED]), { maxLength: 3 }),
    fc.nat(5),
  )
  .map(([r, n, rest, at]) => {
    const all = [r, n, ...rest];
    const moved = all.splice(at % all.length, 1)[0] as SetSpec;
    return [...all, moved];
  });

interface Ref {
  set: number;
  task: number;
  upper: boolean;
  seps: string[];
  pre: string;
  post: string;
}

const ref: fc.Arbitrary<Ref> = fc.record({
  set: fc.nat(20),
  task: fc.nat(20),
  upper: fc.boolean(),
  seps: fc.array(fc.constantFrom(' ', '  ', '\n', '\t ', ' \r\n ', '   '), { minLength: 1, maxLength: 6 }),
  pre: fc.constantFrom('', ' ', 'see: ', 'x', '"'),
  post: fc.constantFrom('', ' ', ' end', '!', '"'),
});

type Node =
  | { t: 'leaf'; ref: Ref }
  | { t: 'plain'; s: string }
  | { t: 'num'; n: number }
  | { t: 'arr'; items: Node[] }
  | { t: 'obj'; entries: Array<{ key: { ref: Ref } | { s: string }; value: Node }> };

const keyArb = fc.oneof(
  fc.record({ ref }),
  fc.record({ s: fc.constantFrom('a', 'b', 'note', 'text', 'k1', 'k2') }),
);

const tree = fc.letrec<{ node: Node }>((tie) => ({
  node: fc.oneof(
    { depthSize: 'small', maxDepth: 4 },
    fc.record({ t: fc.constant('leaf' as const), ref }),
    fc.record({ t: fc.constant('leaf' as const), ref }),
    fc.record({ t: fc.constant('plain' as const), s: fc.constantFrom('hello', 'filler words', 'ok') }),
    fc.record({ t: fc.constant('num' as const), n: fc.integer({ min: -5, max: 5 }) }),
    fc.record({ t: fc.constant('arr' as const), items: fc.array(tie('node'), { maxLength: 4 }) }),
    fc.record({
      t: fc.constant('obj' as const),
      entries: fc.array(fc.record({ key: keyArb, value: tie('node') }), { maxLength: 4 }),
    }),
  ),
})).node;

/** The text of a body as a creator output might quote it: changed case and runs of whitespace. */
function quote(built: BuiltSet[], r: Ref): string {
  const b = built[r.set % built.length] as BuiltSet;
  const body = b.bodies[r.task % b.bodies.length] as string;
  const text = body.split(' ').reduce((acc, w, i) => (i === 0 ? w : acc + (r.seps[(i - 1) % r.seps.length] as string) + w), '');
  return r.pre + (r.upper ? text.toUpperCase() : text) + r.post;
}

function render(built: BuiltSet[], n: Node): unknown {
  switch (n.t) {
    case 'leaf':
      return quote(built, n.ref);
    case 'plain':
      return n.s;
    case 'num':
      return n.n;
    case 'arr':
      return n.items.map((i) => render(built, i));
    case 'obj':
      return Object.fromEntries(
        n.entries.map((e) => ['ref' in e.key ? quote(built, e.key.ref) : e.key.s, render(built, e.value)] as const),
      );
  }
}

/** Every string in a value, object keys included. */
function strings(v: unknown, out: string[] = []): string[] {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) for (const x of v) strings(x, out);
  else if (typeof v === 'object' && v !== null) {
    for (const [k, x] of Object.entries(v)) {
      out.push(k);
      strings(x, out);
    }
  }
  return out;
}

const forbiddenOf = (built: BuiltSet[]): string[] =>
  built.filter((b) => b.status !== 'retired').flatMap((b) => [...b.bodies, ...b.markerBodies].map((x) => norm(x).trim()));
const retiredOf = (built: BuiltSet[]): string[] =>
  built.filter((b) => b.status === 'retired').flatMap((b) => b.bodies.map((x) => norm(x).trim()));

describe('Property 6: Held-out isolation', () => {
  it('Feature: arena-core, Property 6: sets with an invalid marker are not retired, and only a valid marker retires', () => {
    // **Validates: Requirements 10.2, 10.7**
    fc.assert(
      fc.property(setSpecs, (specs) => {
        for (const [i, spec] of specs.entries()) {
          const b = buildSet(i, spec);
          expect(isRetired(b.set, hash)).toBe(spec.status === 'retired');
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('Feature: arena-core, Property 6: no creator-facing output holds a body of a set that is not retired', () => {
    // **Validates: Requirements 10.1, 10.2, 10.6, 10.7**
    let sawHeldBody = 0;
    let sawRetiredBody = 0;
    fc.assert(
      fc.property(setSpecs, tree, (specs, node) => {
        const built = specs.map((s, i) => buildSet(i, s));
        const input = render(built, node);
        const forbidden = forbiddenOf(built);
        const retired = retiredOf(built);
        const inStrings = strings(input).map(norm);
        if (inStrings.some((s) => forbidden.some((f) => s.includes(f)))) sawHeldBody++;

        const r = redactForCreator(
          built.map((b) => b.set),
          input,
          hash,
        );
        expect(r.ok).toBe(true);
        if (!r.ok) return;
        const out = strings(r.value);
        // No body of a set that is not retired appears anywhere, keys included.
        for (const s of out.map(norm)) {
          for (const f of forbidden) expect(s.includes(f)).toBe(false);
        }
        // A string that quotes a body of a retired set is left as it was.
        const outSet = new Set(out);
        for (const s of strings(input)) {
          const n = norm(s);
          if (retired.some((x) => n.includes(x)) && !forbidden.some((f) => n.includes(f))) {
            sawRetiredBody++;
            expect(outSet.has(s)).toBe(true);
          }
        }
      }),
      { numRuns: NUM_RUNS },
    );
    expect(sawHeldBody).toBeGreaterThan(0);
    expect(sawRetiredBody).toBeGreaterThan(0);
  });

  it('Feature: arena-core, Property 6: an output that quotes only retired bodies comes back equal', () => {
    // **Validates: Requirements 10.2**
    fc.assert(
      fc.property(setSpecs, tree, (specs, node) => {
        const built = specs.map((s, i) => buildSet(i, s)).filter((b) => b.status === 'retired');
        fc.pre(built.length > 0);
        const input = render(built, node);
        const r = redactForCreator(
          built.map((b) => b.set),
          input,
          hash,
        );
        expect(r.ok).toBe(true);
        if (!r.ok) return;
        expect(r.value).toEqual(input);
        expect(strings(r.value).some((s) => s.includes(REDACTED_TEXT))).toBe(false);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('Feature: arena-core, Property 6: a set that is not retired without covering sealed bodies gives an error and no output', () => {
    // **Validates: Requirements 10.6**
    const variant = fc.constantFrom('absent', 'empty', 'wrong', 'partial', 'foreign');
    fc.assert(
      fc.property(setSpecs, tree, variant, fc.nat(5), (specs, node, v, pick) => {
        const built = specs.map((s, i) => buildSet(i, s));
        const idxs = built.flatMap((b, i) => (b.status === 'retired' ? [] : [i]));
        const target = idxs[pick % idxs.length] as number;
        const t = built[target] as BuiltSet;
        const { sealedBodies: _drop, ...rest } = t.set;
        let broken: TaskSet;
        let reason: string;
        switch (v) {
          case 'absent':
            broken = rest;
            reason = 'sealed-bodies-missing';
            break;
          case 'empty':
            broken = { ...rest, sealedBodies: [] };
            reason = 'sealed-bodies-missing';
            break;
          case 'wrong':
            broken = { ...rest, sealedBodies: ['synthetic unrelated text'] };
            reason = 'sealed-bodies-mismatch';
            break;
          case 'partial':
            broken = { ...rest, sealedBodies: t.bodies.slice(0, -1) };
            reason = 'sealed-bodies-mismatch';
            break;
          default:
            broken = { ...rest, sealedBodies: [...t.bodies, 'synthetic unrelated text'] };
            reason = 'sealed-bodies-mismatch';
        }
        const sets = built.map((b, i) => (i === target ? broken : b.set));
        const r = redactForCreator(sets, render(built, node), hash);
        expect(r.ok).toBe(false);
        if (r.ok) return;
        expect('value' in r).toBe(false);
        expect(r.error.code).toBe('HeldOutError');
        expect(r.error.details).toEqual({ reason });
        const text = JSON.stringify(r.error);
        for (const b of built) {
          for (const secret of [...b.bodies, ...b.markerBodies, ...b.set.commitments.map((c) => c.commitment), b.set.id]) {
            expect(text).not.toContain(secret);
          }
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('Feature: arena-core, Property 6: a Practice_Pair is built only from a retired set', () => {
    // **Validates: Requirements 10.3, 10.4, 10.7**
    fc.assert(
      fc.property(setSpecs, fc.nat(100000), (specs, seed) => {
        for (const [i, spec] of specs.entries()) {
          const b = buildSet(i, spec);
          for (const [t, taskId] of [...b.taskIds, 'task-unknown'].entries()) {
            const g = createGenerator(seed);
            if (!g.ok) throw new Error('generator');
            let n = 0;
            const r = buildPracticePair(
              { taskId, workflowId: 'wf-1', workflowOutput: 'workflow text', baselineOutput: 'baseline text' },
              b.set,
              g.value,
              () => `id-${n++}`,
              hash,
            );
            if (spec.status === 'retired' && t < b.taskIds.length) {
              expect(r.ok).toBe(true);
              if (!r.ok) return;
              expect(r.value.taskBody).toBe(b.bodies[t]);
              expect([r.value.view.leftOutput, r.value.view.rightOutput].sort()).toEqual(['baseline text', 'workflow text']);
            } else {
              expect(r.ok).toBe(false);
              if (r.ok) return;
              expect(r.error.code).toBe('HeldOutError');
              expect(r.error.details).toEqual({
                reason: spec.status === 'retired' ? 'task-not-in-set' : 'task-set-not-retired',
              });
              const text = JSON.stringify(r.error);
              for (const secret of [...b.bodies, ...b.markerBodies, b.set.id, taskId]) {
                expect(text).not.toContain(secret);
              }
            }
          }
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
