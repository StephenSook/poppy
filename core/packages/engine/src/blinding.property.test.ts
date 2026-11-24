import { Buffer } from 'node:buffer';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { buildPairView, serializePairView } from './blinding.js';
import type { IdSource } from './blinding.js';
import { createGenerator } from './random.js';
import type { Seed, SeededGenerator } from './random.js';
import { countedRoundSeed, createPracticeGenerator, practiceSeed } from './seeds.js';
import { assignSides } from './sides.js';
import type { SeatPairInput, SidePlacement } from './sides.js';
import type { PairView, PrivateMapping } from './types.js';

const NUM_RUNS = 100;
const VIEW_KEYS = ['pairId', 'leftOutputId', 'rightOutputId', 'leftOutput', 'rightOutput'] as const;

// ---------------------------------------------------------------------------------------------
// Generated inputs
// ---------------------------------------------------------------------------------------------

/** Output texts use this alphabet: no w, b, l, r, c, digits or a-f, so no marker or seed form can occur by chance. */
const SAFE_CHARS = 'ghijkmnopqstuvxyz .,';
const outputText: fc.Arbitrary<string> = fc
  .array(fc.constantFrom(...SAFE_CHARS.split('')), { minLength: 0, maxLength: 40 })
  .map((c) => c.join(''));

const HEX = '0123456789abcdef'.split('');
/** A distinctive token: unique prefix plus 12 to 20 random hex chars. */
function tokenArb(prefix: string): fc.Arbitrary<string> {
  return fc
    .array(fc.constantFrom(...HEX), { minLength: 12, maxLength: 20 })
    .map((c) => `${prefix}${c.join('')}`);
}

interface WorkflowRecord {
  workflowId: string;
  creator: string;
  model: string;
  version: string;
}
/** Everything the test's own records hold that must stay hidden from voters. */
interface Hidden {
  workflows: WorkflowRecord[]; // exactly 4
  taskIds: string[]; // exactly 8
}

const hiddenArb: fc.Arbitrary<Hidden> = fc.record({
  workflows: fc.array(
    fc.record({
      workflowId: tokenArb('wfid-'),
      creator: tokenArb('crt-'),
      model: tokenArb('mdl-'),
      version: tokenArb('ver-'),
    }),
    { minLength: 4, maxLength: 4 },
  ),
  taskIds: fc.array(tokenArb('tsk-'), { minLength: 8, maxLength: 8 }),
});

interface PairRecord {
  /** Which of the 4 workflow records this pair belongs to. */
  wf: number;
  workflowText: string;
  baselineText: string;
}
const pairsArb: fc.Arbitrary<PairRecord[]> = fc.array(
  fc.record({
    wf: fc.integer({ min: 0, max: 3 }),
    workflowText: outputText,
    baselineText: outputText,
  }),
  { minLength: 1, maxLength: 8 },
);

const ID_CHARS = 'ghijkmnopqsuvxyz'.split('');
const saltArb: fc.Arbitrary<string> = fc
  .array(fc.constantFrom(...ID_CHARS), { minLength: 12, maxLength: 12 })
  .map((c) => c.join(''));

/**
 * Counted seeds: a number of at least 1e9, or a string of at least 12 alphanumeric chars. Both are
 * long enough not to collide with ids (letters g-z plus a short counter) or output texts.
 */
const ALNUM = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'.split('');
const numericSeedArb: fc.Arbitrary<Seed> = fc.integer({ min: 1e9, max: Number.MAX_SAFE_INTEGER });
const stringSeedArb: fc.Arbitrary<Seed> = fc
  .array(fc.constantFrom(...ALNUM), { minLength: 12, maxLength: 24 })
  .map((c) => c.join(''));
const seedArb: fc.Arbitrary<Seed> = fc.oneof(numericSeedArb, stringSeedArb);

// ---------------------------------------------------------------------------------------------
// Test id source and pipeline
// ---------------------------------------------------------------------------------------------

/** An id source for tests. It records everything it returns. Ids are tag + salt + counter. */
function makeIdSource(tag: string, salt: string): { source: IdSource; returned: string[] } {
  const returned: string[] = [];
  const source: IdSource = () => {
    const id = `${tag}${salt}-${returned.length}`;
    returned.push(id);
    return id;
  };
  return { source, returned };
}

interface RoundOutput {
  views: PairView[];
  mappings: PrivateMapping[];
  placements: readonly SidePlacement[];
}

interface PipelineInput {
  seed: Seed;
  pairs: readonly PairRecord[];
  hidden: Hidden;
  /** Maps a workflow record number to the workflowIndex handed to assignSides. */
  indexOf: (wf: number) => number;
  idSource: IdSource;
  /** Texts to use instead of the pairs' own, per pair index. */
  texts?: readonly { workflowText: string; baselineText: string }[];
  wrapGenerator?: (g: SeededGenerator) => SeededGenerator;
}

/** The server-side round pipeline: assignSides, then buildPairView for each placement. */
function runPipeline(input: PipelineInput): RoundOutput {
  const g = createGenerator(input.seed);
  if (!g.ok) throw new Error('expected a generator');
  const generator = input.wrapGenerator ? input.wrapGenerator(g.value) : g.value;
  const seat: SeatPairInput[] = input.pairs.map((p, i) => ({
    workflowIndex: input.indexOf(p.wf),
    workflowOutputId: `internal-w-${i}`,
    baselineOutputId: `internal-b-${i}`,
  }));
  const sides = assignSides(seat, generator);
  if (!sides.ok) throw new Error(`expected placements, got ${sides.error.code}`);

  const views: PairView[] = [];
  const mappings: PrivateMapping[] = [];
  let issued: ReadonlySet<string> = new Set<string>();
  for (const pl of sides.value.placements) {
    const pair = input.pairs[pl.pairIndex] as PairRecord;
    const t = input.texts?.[pl.pairIndex] ?? pair;
    const wfRecord = input.hidden.workflows[pair.wf] as WorkflowRecord;
    const built = buildPairView(
      {
        left: pl.left,
        right: pl.right,
        leftOutput: pl.left === 'workflow' ? t.workflowText : t.baselineText,
        rightOutput: pl.right === 'workflow' ? t.workflowText : t.baselineText,
        workflowId: wfRecord.workflowId,
        taskId: input.hidden.taskIds[pl.pairIndex] as string,
      },
      input.idSource,
      issued,
    );
    if (!built.ok) throw new Error(`expected a view, got ${built.error.code}`);
    views.push(built.value.view);
    mappings.push(built.value.mapping);
    issued = built.value.issuedIds;
  }
  return { views, mappings, placements: sides.value.placements };
}

const identity = (wf: number): number => wf;

function ids(view: PairView): string[] {
  return [view.pairId, view.leftOutputId, view.rightOutputId];
}

/** Every string in a view: keys and values. */
function hiddenTerms(hidden: Hidden): string[] {
  const terms = ['workflow', 'baseline', 'left', 'right'];
  for (const w of hidden.workflows) terms.push(w.workflowId, w.creator, w.model, w.version);
  terms.push(...hidden.taskIds);
  return terms.map((t) => t.toLowerCase());
}

function hits(text: string, terms: readonly string[]): string[] {
  const lower = text.toLowerCase();
  return terms.filter((t) => lower.includes(t));
}

/** Serialized view with the five allowed key names removed, so key names are not scanned. */
function withoutAllowedKeys(serialized: string): string {
  let out = serialized;
  for (const key of VIEW_KEYS) out = out.split(`"${key}":`).join('');
  return out;
}

function stripOutputs(view: PairView): Omit<PairView, 'leftOutput' | 'rightOutput'> {
  return { pairId: view.pairId, leftOutputId: view.leftOutputId, rightOutputId: view.rightOutputId };
}

function b64(text: string): string {
  return Buffer.from(text, 'utf8').toString('base64');
}

/** The forms of a counted seed that must never reach the browser. */
function seedForms(seed: Seed): string[] {
  if (typeof seed === 'number') {
    const dec = String(seed);
    const hex = seed.toString(16);
    const forms = [dec, hex, `0x${hex}`, hex.toUpperCase(), `0x${hex.toUpperCase()}`, b64(dec)];
    return forms.flatMap((f) => (f.endsWith('=') ? [f, f.replace(/=+$/, '')] : [f]));
  }
  const forms = [seed, b64(seed)];
  return forms.flatMap((f) => (f.endsWith('=') ? [f, f.replace(/=+$/, '')] : [f]));
}

// ---------------------------------------------------------------------------------------------

describe('blinding', () => {
  // Feature: arena-core, Property 1
  it('Feature: arena-core, Property 1: a view has exactly the five fields and no hidden key or value', () => {
    // Validates: Requirements 1.1, 1.2, 1.3, 1.7
    fc.assert(
      fc.property(seedArb, pairsArb, hiddenArb, saltArb, (seed, pairs, hidden, salt) => {
        const { views, mappings } = runPipeline({
          seed,
          pairs,
          hidden,
          indexOf: identity,
          idSource: makeIdSource('k', salt).source,
        });
        const terms = hiddenTerms(hidden);
        expect(views).toHaveLength(pairs.length);
        views.forEach((view, i) => {
          expect(Object.keys(view)).toEqual([...VIEW_KEYS]);
          for (const [key, value] of Object.entries(view)) {
            expect(VIEW_KEYS as readonly string[]).toContain(key);
            expect(typeof value).toBe('string');
            expect(hits(value, terms)).toEqual([]);
          }
          const serialized = serializePairView(view);
          expect(hits(withoutAllowedKeys(serialized), terms)).toEqual([]);
          // The hidden facts did reach the private mapping, so the scan above is meaningful.
          const m = mappings[i] as PrivateMapping;
          expect(hits(JSON.stringify(m), terms).length).toBeGreaterThan(0);
        });
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: arena-core, Property 1
  it('Feature: arena-core, Property 1: views differ only in outputs and opaque ids when hidden fields differ', () => {
    // Validates: Requirements 1.1, 1.2, 1.4, 13.1
    fc.assert(
      fc.property(
        seedArb,
        pairsArb,
        hiddenArb,
        hiddenArb,
        fc.array(fc.record({ workflowText: outputText, baselineText: outputText }), {
          minLength: 8,
          maxLength: 8,
        }),
        saltArb,
        (seed, pairs, hiddenA, hiddenB, altTexts, salt) => {
          // Hidden fields change: ids, creator, model, version, and workflowIndex values. The
          // index remap is one-to-one and keeps order (i -> 2i + 3), because sides.ts visits
          // workflows in index order, so a reordering remap could legitimately change placement.
          const a = runPipeline({ seed, pairs, hidden: hiddenA, indexOf: identity, idSource: makeIdSource('k', salt).source });
          const b = runPipeline({ seed, pairs, hidden: hiddenB, indexOf: (wf) => 2 * wf + 3, idSource: makeIdSource('k', salt).source });
          expect(b.views.map(serializePairView)).toEqual(a.views.map(serializePairView));

          // Only the output texts change.
          const c = runPipeline({
            seed,
            pairs,
            hidden: hiddenA,
            indexOf: identity,
            idSource: makeIdSource('k', salt).source,
            texts: altTexts,
          });
          expect(c.views.map(stripOutputs)).toEqual(a.views.map(stripOutputs));
          c.views.forEach((view, i) => {
            const pl = c.placements[i] as SidePlacement;
            const t = altTexts[pl.pairIndex] as { workflowText: string; baselineText: string };
            expect(view.leftOutput).toBe(pl.left === 'workflow' ? t.workflowText : t.baselineText);
            expect(view.rightOutput).toBe(pl.right === 'workflow' ? t.workflowText : t.baselineText);
          });
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: arena-core, Property 1
  it('Feature: arena-core, Property 1: the counted seed is absent from every view in decimal, hex and base64', () => {
    // Validates: Requirements 1.3, 13.1, 13.2
    fc.assert(
      fc.property(seedArb, pairsArb, hiddenArb, saltArb, (seed, pairs, hidden, salt) => {
        const counted = countedRoundSeed(seed);
        if (!counted.ok) throw new Error('expected a counted seed');
        const { views } = runPipeline({
          seed: counted.value,
          pairs,
          hidden,
          indexOf: identity,
          idSource: makeIdSource('k', salt).source,
        });
        const forms = seedForms(seed);
        for (const view of views) {
          const texts = [serializePairView(view), ...Object.values(view)];
          for (const text of texts) {
            for (const form of forms) expect(text.includes(form)).toBe(false);
          }
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: arena-core, Property 1
  it('Feature: arena-core, Property 1: a practice seed equal to a counted seed is rejected, a different one is accepted', () => {
    // Validates: Requirements 13.3, 13.4
    fc.assert(
      fc.property(
        fc.array(seedArb, { minLength: 1, maxLength: 4 }),
        fc.nat(),
        stringSeedArb,
        (seeds, pick, fresh) => {
          fc.pre(!seeds.includes(fresh));
          const counted = seeds.map((s) => {
            const r = countedRoundSeed(s);
            if (!r.ok) throw new Error('expected a counted seed');
            return r.value;
          });
          const same = practiceSeed(seeds[pick % seeds.length]);
          const other = practiceSeed(fresh);
          if (!same.ok || !other.ok) throw new Error('expected practice seeds');
          const rejected = createPracticeGenerator(same.value, counted);
          expect(rejected.ok).toBe(false);
          if (!rejected.ok) expect(rejected.error.code).toBe('ValidationError');
          expect(createPracticeGenerator(other.value, counted).ok).toBe(true);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: arena-core, Property 1
  it('Feature: arena-core, Property 1: the same seed with different id sources gives the same placement and different ids', () => {
    // Validates: Requirements 1.3, 13.1
    fc.assert(
      fc.property(seedArb, pairsArb, hiddenArb, saltArb, saltArb, (seed, pairs, hidden, s1, s2) => {
        const a = runPipeline({ seed, pairs, hidden, indexOf: identity, idSource: makeIdSource('k', s1).source });
        // A different tag keeps the two sources disjoint even if the salts match.
        const b = runPipeline({ seed, pairs, hidden, indexOf: identity, idSource: makeIdSource('m', s2).source });
        expect(b.placements.map((p) => [p.left, p.right])).toEqual(a.placements.map((p) => [p.left, p.right]));
        expect(b.mappings.map((m) => [m.left, m.right])).toEqual(a.mappings.map((m) => [m.left, m.right]));
        const idsA = new Set(a.views.flatMap(ids));
        for (const id of b.views.flatMap(ids)) expect(idsA.has(id)).toBe(false);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: arena-core, Property 1
  it('Feature: arena-core, Property 1: the same id source output with different seeds gives the same ids', () => {
    // Validates: Requirements 1.3, 13.1
    fc.assert(
      fc.property(seedArb, seedArb, pairsArb, hiddenArb, saltArb, (s1, s2, pairs, hidden, salt) => {
        fc.pre(s1 !== s2);
        const a = runPipeline({ seed: s1, pairs, hidden, indexOf: identity, idSource: makeIdSource('k', salt).source });
        const b = runPipeline({ seed: s2, pairs, hidden, indexOf: identity, idSource: makeIdSource('k', salt).source });
        expect(b.views.flatMap(ids)).toEqual(a.views.flatMap(ids));
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: arena-core, Property 1
  it('Feature: arena-core, Property 1: every id in a view came from the id source and none repeats', () => {
    // Validates: Requirements 1.3, 13.1
    fc.assert(
      fc.property(seedArb, pairsArb, hiddenArb, saltArb, (seed, pairs, hidden, salt) => {
        const { source, returned } = makeIdSource('k', salt);
        const { views } = runPipeline({ seed, pairs, hidden, indexOf: identity, idSource: source });
        const all = views.flatMap(ids);
        const fromSource = new Set(returned);
        expect(all).toHaveLength(3 * pairs.length);
        expect(new Set(all).size).toBe(all.length);
        for (const id of all) expect(fromSource.has(id)).toBe(true);
        expect(all).toEqual(returned);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: arena-core, Property 1
  it('Feature: arena-core, Property 1: no id equals or encodes any generator output', () => {
    // Validates: Requirements 1.3, 13.1, 13.4
    fc.assert(
      fc.property(seedArb, pairsArb, hiddenArb, saltArb, (seed, pairs, hidden, salt) => {
        const log: number[] = [];
        let wrapped: SeededGenerator | undefined;
        const { views } = runPipeline({
          seed,
          pairs,
          hidden,
          indexOf: identity,
          idSource: makeIdSource('k', salt).source,
          wrapGenerator: (g) => {
            wrapped = {
              nextUint32: () => {
                const v = g.nextUint32();
                log.push(v);
                return v;
              },
              nextFloat: () => {
                const v = g.nextFloat();
                log.push(v);
                return v;
              },
              nextInt: (max) => {
                const v = g.nextInt(max);
                log.push(v);
                return v;
              },
            };
            return wrapped;
          },
        });
        // assignSides only calls nextInt. Draw more of every kind from the same generator so the
        // log holds large values too: those are the ones a leak could plausibly encode.
        if (wrapped === undefined) throw new Error('expected a wrapped generator');
        for (let i = 0; i < 20; i++) {
          wrapped.nextUint32();
          wrapped.nextFloat();
          wrapped.nextInt(0x100000000);
        }
        expect(log.length).toBeGreaterThan(60);

        const allIds = views.flatMap(ids);
        const leaks: string[] = [];
        for (const value of log) {
          const dec = String(value);
          const forms = [dec, value.toString(16), b64(dec)];
          // Equality is checked for every logged value. Containment only for values with at least
          // 6 digits in decimal: a small value such as a nextInt(2) result 0 or 1 is trivially a
          // substring of a random id and says nothing about a leak.
          const contain = dec.replace(/\D/g, '').length >= 6;
          for (const id of allIds) {
            for (const form of forms) {
              if (id === form || (contain && id.includes(form))) leaks.push(`${id} ~ ${form}`);
            }
          }
        }
        expect(leaks).toEqual([]);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: arena-core, Property 1
  it('Feature: arena-core, Property 1: no view is built when an output contains the pair\'s workflowId or taskId', () => {
    // Validates: Requirements 1.1, 1.2
    type IdName = 'workflowId' | 'taskId';
    const which = fc.subarray<IdName>(['workflowId', 'taskId']);
    const embedded = fc
      .tuple(which, which)
      .filter(([l, r]) => l.length + r.length > 0);
    fc.assert(
      fc.property(
        tokenArb('wfid-'),
        tokenArb('tsk-'),
        fc.array(outputText, { minLength: 6, maxLength: 6 }),
        embedded,
        fc.boolean(),
        (workflowId, taskId, parts, [inLeft, inRight], workflowOnLeft) => {
          const ids = { workflowId, taskId };
          const text = (ix: number, names: readonly IdName[]): string =>
            [parts[ix], ...names.map((n, j) => `${ids[n]}${parts[ix + 1 + j] ?? ''}`)].join('');
          const leftOutput = text(0, inLeft);
          const rightOutput = text(3, inRight);
          let calls = 0;
          const source: IdSource = () => `k-${calls++}`;
          const r = buildPairView(
            {
              left: workflowOnLeft ? 'workflow' : 'baseline',
              right: workflowOnLeft ? 'baseline' : 'workflow',
              leftOutput,
              rightOutput,
              workflowId,
              taskId,
            },
            source,
          );
          expect(r.ok).toBe(false);
          if (r.ok) return;
          expect(r.error.code).toBe('ValidationError');
          expect(r.error.details).toEqual({
            field: inLeft.length > 0 ? 'leftOutput' : 'rightOutput',
            reason: 'contains-private-id',
          });
          expect(calls).toBe(0);
          // Each rejected text contains an id, so an error free of both ids is free of those texts.
          const shown = JSON.stringify(r.error) + r.error.message;
          expect(shown).not.toContain(workflowId);
          expect(shown).not.toContain(taskId);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });
});
