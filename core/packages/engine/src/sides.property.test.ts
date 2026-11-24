import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { DEFAULT_ROUND_PLAN } from './plan.js';
import { createGenerator } from './random.js';
import type { Seed, SeededGenerator } from './random.js';
import { buildSchedule } from './schedule.js';
import { assignSides } from './sides.js';
import type { SeatPairInput, SidePlacement } from './sides.js';

const NUM_RUNS = 100;

interface Case {
  seed: Seed;
  pairs: SeatPairInput[];
}

function gen(seed: Seed): SeededGenerator {
  const g = createGenerator(seed);
  if (!g.ok) throw new Error('expected a generator');
  return g.value;
}

function place(seed: Seed, pairs: readonly SeatPairInput[]): readonly SidePlacement[] {
  const r = assignSides(pairs, gen(seed));
  if (!r.ok) throw new Error(`expected placements, got ${r.error.code}`);
  return r.value.placements;
}

const seedArb: fc.Arbitrary<Seed> = fc.oneof(
  fc.string({ minLength: 1, maxLength: 20 }),
  fc.double({ noNaN: true, noDefaultInfinity: true }),
  fc.integer(),
);

/**
 * Arbitrary seats built directly: 1 to 5 workflows with distinct, possibly sparse indices, 1 to 8
 * pairs each (odd counts included), pairs interleaved in arbitrary order. Output ids are made
 * from the final position, so they are unique across the seat.
 */
const arbitrarySeat: fc.Arbitrary<SeatPairInput[]> = fc
  .uniqueArray(fc.integer({ min: 0, max: 30 }), { minLength: 1, maxLength: 5 })
  .chain((indices) =>
    fc.tuple(...indices.map(() => fc.integer({ min: 1, max: 8 }))).chain((counts) => {
      const owners = indices.flatMap((w, k) => Array.from({ length: counts[k] as number }, () => w));
      return fc.shuffledSubarray(owners, { minLength: owners.length, maxLength: owners.length });
    }),
  )
  .map((owners) =>
    owners.map((workflowIndex, i) => ({
      workflowIndex,
      workflowOutputId: `w-${i}`,
      baselineOutputId: `b-${i}`,
    })),
  );

/** Seats taken from the default plan's schedule. */
const scheduledSeat: fc.Arbitrary<SeatPairInput[]> = fc
  .tuple(seedArb, fc.nat())
  .map(([seed, pick]) => {
    const s = buildSchedule(DEFAULT_ROUND_PLAN, gen(seed));
    if (!s.ok) throw new Error('expected a schedule');
    const seat = s.value.seats[pick % s.value.seats.length];
    if (seat === undefined) throw new Error('expected a seat');
    return seat.ballots.map((b, i) => ({
      workflowIndex: b.workflowIndex,
      workflowOutputId: `w-${i}`,
      baselineOutputId: `b-${i}`,
    }));
  });

const caseArb: fc.Arbitrary<Case> = fc.record({
  seed: seedArb,
  pairs: fc.oneof(arbitrarySeat, scheduledSeat),
});

function leftCounts(placements: readonly SidePlacement[]): { left: number; right: number } {
  let left = 0;
  let right = 0;
  for (const p of placements) {
    if (p.left === 'workflow') left++;
    else right++;
  }
  return { left, right };
}

function expectBalanced(placements: readonly SidePlacement[]): void {
  const { left, right } = leftCounts(placements);
  expect(Math.abs(left - right)).toBeLessThanOrEqual(1);
  if (placements.length % 2 === 0) expect(left).toBe(right);
}

describe('side assignment', () => {
  // Feature: arena-core, Property 2
  it('Feature: arena-core, Property 2: each output appears once per pair with consistent arms', () => {
    fc.assert(
      fc.property(caseArb, ({ seed, pairs }) => {
        const placements = place(seed, pairs);
        expect(placements).toHaveLength(pairs.length);
        placements.forEach((p, i) => {
          const input = pairs[i] as SeatPairInput;
          expect(p.pairIndex).toBe(i);
          expect(p.workflowIndex).toBe(input.workflowIndex);
          expect([p.leftOutputId, p.rightOutputId].sort()).toEqual(
            [input.workflowOutputId, input.baselineOutputId].sort(),
          );
          expect(p.left).not.toBe(p.right);
          expect([p.left, p.right].sort()).toEqual(['baseline', 'workflow']);
          const workflowId = p.left === 'workflow' ? p.leftOutputId : p.rightOutputId;
          const baselineId = p.left === 'workflow' ? p.rightOutputId : p.leftOutputId;
          expect(workflowId).toBe(input.workflowOutputId);
          expect(baselineId).toBe(input.baselineOutputId);
        });
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: arena-core, Property 2
  it('Feature: arena-core, Property 2: the same seed and inputs give the same sides', () => {
    fc.assert(
      fc.property(caseArb, ({ seed, pairs }) => {
        const a = assignSides(pairs, gen(seed));
        const b = assignSides(pairs, gen(seed));
        expect(a.ok).toBe(true);
        expect(b).toEqual(a);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: arena-core, Property 2
  it('Feature: arena-core, Property 2: the workflow Arm is on the left in half of a seat (within 1)', () => {
    fc.assert(
      fc.property(caseArb, ({ seed, pairs }) => {
        expectBalanced(place(seed, pairs));
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: arena-core, Property 2
  it('Feature: arena-core, Property 2: the same balance holds within each workflow', () => {
    fc.assert(
      fc.property(caseArb, ({ seed, pairs }) => {
        const placements = place(seed, pairs);
        const byWorkflow = new Map<number, SidePlacement[]>();
        for (const p of placements) {
          const list = byWorkflow.get(p.workflowIndex);
          if (list === undefined) byWorkflow.set(p.workflowIndex, [p]);
          else list.push(p);
        }
        expect(byWorkflow.size).toBe(new Set(pairs.map((p) => p.workflowIndex)).size);
        for (const group of byWorkflow.values()) expectBalanced(group);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: arena-core, Property 2
  it('Feature: arena-core, Property 2: sides depend only on the generator draw stream', () => {
    fc.assert(
      fc.property(caseArb, ({ seed, pairs }) => {
        // Record every draw a real generator makes during assignSides.
        const real = gen(seed);
        const draws: { max: number; value: number }[] = [];
        const unexpected = (name: string) => () => {
          throw new Error(`assignSides called ${name}`);
        };
        const recording: SeededGenerator = {
          nextUint32: unexpected('nextUint32'),
          nextFloat: unexpected('nextFloat'),
          nextInt: (max) => {
            const value = real.nextInt(max);
            draws.push({ max, value });
            return value;
          },
        };
        const recorded = assignSides(pairs, recording);

        // Replay the recorded draws into a stub that has no seed and no state of its own.
        let cursor = 0;
        const replay: SeededGenerator = {
          nextUint32: unexpected('nextUint32'),
          nextFloat: unexpected('nextFloat'),
          nextInt: (max) => {
            const next = draws[cursor++];
            if (next === undefined) throw new Error('more draws than recorded');
            expect(max).toBe(next.max);
            return next.value;
          },
        };
        const replayed = assignSides(pairs, replay);

        expect(recorded.ok).toBe(true);
        expect(replayed).toEqual(recorded);
        expect(cursor).toBe(draws.length);
        // The recorded run matches a plain run on the real generator too.
        expect(recorded).toEqual(assignSides(pairs, gen(seed)));
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: arena-core, Property 2
  it('Feature: arena-core, Property 2: different seeds give different placements for some seat', () => {
    // Not a universal claim: only that chance is actually used. One 8-pair seat, 40 seeds.
    const pairs: SeatPairInput[] = Array.from({ length: 8 }, (_, i) => ({
      workflowIndex: 0,
      workflowOutputId: `w-${i}`,
      baselineOutputId: `b-${i}`,
    }));
    const distinct = new Set<string>();
    for (let s = 0; s < 40; s++) {
      distinct.add(JSON.stringify(place(`seed-${s}`, pairs).map((p) => p.left)));
    }
    expect(distinct.size).toBeGreaterThan(1);
  });
});
