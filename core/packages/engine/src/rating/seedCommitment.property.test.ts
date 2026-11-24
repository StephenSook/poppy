import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { createGenerator } from '../random.js';
import { computeWith } from './compute.js';
import type { GeneratorFactory } from './compute.js';
import type { RatingInput, RatingResult } from './types.js';

// All fixtures here are synthetic. They are not real votes, runs or ids.
// The hash is a toy function, not SHA-256.
const NUM_RUNS = 200;
const toyHash = (t: string): string => `toy:${t}`;

type Input = Record<string, unknown>;

const resultArb = fc.constantFrom<RatingResult>('workflow', 'tie', 'baseline');

/** A valid input (passes Requirement 1 through criterion 13) plus a different seed. */
const validDataArb: fc.Arbitrary<{ input: Input; otherSeed: string }> = fc
  .record({
    w: fc.integer({ min: 1, max: 5 }),
    tpp: fc.integer({ min: 1, max: 3 }),
    k: fc.integer({ min: 1, max: 3 }),
    b: fc.integer({ min: 1, max: 3 }),
    seed: fc.string({ minLength: 1, maxLength: 8 }),
    otherSeed: fc.string({ minLength: 1, maxLength: 8 }),
    resampleCount: fc.integer({ min: 1, max: 100 }),
    attempts: fc.array(fc.constantFrom(1, 2), { minLength: 5, maxLength: 5 }),
  })
  .chain((p) => {
    const t = p.w * p.tpp * p.k;
    const n = p.w * t * p.b;
    return fc.array(resultArb, { minLength: n, maxLength: n }).map((results) => {
      const workflowIds = Array.from({ length: p.w }, (_, i) => `wf-${i}`);
      const taskIds = Array.from({ length: t }, (_, i) => `task-${i}`);
      const records: Record<string, unknown>[] = [];
      let r = 0;
      for (const workflowId of workflowIds) {
        for (const taskId of taskIds) {
          for (let j = 0; j < p.b; j++) {
            records.push({ taskId, workflowId, result: results[r] as RatingResult });
            r++;
          }
        }
      }
      const input: Input = {
        plan: {
          workflowsPerArena: p.w,
          tasksPerWorkflow: t,
          countedBallotsPerTaskPerWorkflow: p.b,
          seats: p.w * p.k * p.b,
          ballotsPerSeat: p.w * p.tpp,
          tasksPerWorkflowPerSeat: p.tpp,
        },
        workflowIds,
        taskIds,
        records,
        attempts: workflowIds.map((workflowId, i) => ({
          workflowId,
          attemptNumber: p.attempts[i] as number,
        })),
        resampleCount: p.resampleCount,
        seed: p.seed,
        seedCommitment: toyHash(p.seed),
        hash: toyHash,
      };
      // The second seed always differs from the first.
      return { input, otherSeed: p.otherSeed === p.seed ? `${p.otherSeed}!` : p.otherSeed };
    });
  });

/** Every Proxy trap that could observe or touch an array. Each one counts, then forwards. */
function countingProxy<T extends object>(target: T): { proxy: T; traps: () => number } {
  let count = 0;
  const handler: Required<ProxyHandler<T>> = {
    get: (t, k, r) => (count++, Reflect.get(t, k, r)),
    set: (t, k, v, r) => (count++, Reflect.set(t, k, v, r)),
    has: (t, k) => (count++, Reflect.has(t, k)),
    deleteProperty: (t, k) => (count++, Reflect.deleteProperty(t, k)),
    ownKeys: (t) => (count++, Reflect.ownKeys(t)),
    getOwnPropertyDescriptor: (t, k) => (count++, Reflect.getOwnPropertyDescriptor(t, k)),
    defineProperty: (t, k, d) => (count++, Reflect.defineProperty(t, k, d)),
    getPrototypeOf: (t) => (count++, Reflect.getPrototypeOf(t)),
    setPrototypeOf: (t, p) => (count++, Reflect.setPrototypeOf(t, p)),
    isExtensible: (t) => (count++, Reflect.isExtensible(t)),
    preventExtensions: (t) => (count++, Reflect.preventExtensions(t)),
    apply: (t, thisArg, args) => (count++, Reflect.apply(t as never, thisArg, args)),
    construct: (t, args, nt) => (count++, Reflect.construct(t as never, args, nt)),
  };
  return { proxy: new Proxy(target, handler), traps: () => count };
}

function countingFactory(): { factory: GeneratorFactory; calls: () => number } {
  let calls = 0;
  return {
    factory: (seed) => {
      calls++;
      return createGenerator(seed);
    },
    calls: () => calls,
  };
}

describe('seed commitment (Property 2)', () => {
  it(
    'Feature: rating-engine, Property 2: a mismatching seed fails before any record is read. ' +
      '**Validates: Requirements 2.1, 2.2, 2.3**',
    () => {
      fc.assert(
        fc.property(validDataArb, ({ input, otherSeed }) => {
          const spy = countingProxy(input['records'] as unknown[]);
          const counter = countingFactory();
          // The commitment belongs to a different seed, so hash(seed) differs from it.
          const bad = { ...input, records: spy.proxy, seedCommitment: toyHash(otherSeed) };

          const out = computeWith(bad as unknown as RatingInput, counter.factory);

          expect(out.ok).toBe(false);
          if (out.ok) return;
          expect(out.error.code).toBe('SeedCommitmentError');
          expect(out.error.details).toStrictEqual({ field: 'seed', reason: 'commitment-mismatch' });
          expect(spy.traps()).toBe(0);
          expect(counter.calls()).toBe(0);
        }),
        { numRuns: NUM_RUNS },
      );
    },
  );

  it(
    'Feature: rating-engine, Property 2: a matching seed passes the check and computes. ' +
      '**Validates: Requirements 2.1, 2.2, 2.3**',
    () => {
      fc.assert(
        fc.property(validDataArb, ({ input }) => {
          const spy = countingProxy(input['records'] as unknown[]);
          const counter = countingFactory();
          const good = { ...input, records: spy.proxy };

          const out = computeWith(good as unknown as RatingInput, counter.factory);

          expect(out.ok).toBe(true);
          expect(counter.calls()).toBe(1);
          // The records are read once the commitment holds.
          expect(spy.traps()).toBeGreaterThan(0);
        }),
        { numRuns: NUM_RUNS },
      );
    },
  );
});
