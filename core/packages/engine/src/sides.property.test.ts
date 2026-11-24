import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { DEFAULT_ROUND_PLAN, validatePlan } from './plan.js';
import { createGenerator } from './random.js';
import type { Seed, SeededGenerator } from './random.js';
import { buildSchedule } from './schedule.js';
import { assignSides } from './sides.js';
import type { SeatPairInput, SidePlacement } from './sides.js';
import type { Arm, RoundPlan } from './types.js';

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

/**
 * Plans for scheduled seats. The default plan has k = 4. The other two have odd k, so a
 * scheduled seat has an odd number of pairs per workflow. Each is checked with validatePlan.
 *  - W = 3, k = 3, T = 9, B = 3, S = 9, ballotsPerSeat = 9 (S*k = 27 = T*B, W*k = 9 <= T).
 *  - W = 2, k = 1, T = 4, B = 1, S = 4, ballotsPerSeat = 2 (S*k = 4 = T*B, W*k = 2 <= T).
 */
const ODD_K_PLANS: RoundPlan[] = [
  {
    workflowsPerArena: 3,
    tasksPerWorkflow: 9,
    countedBallotsPerTaskPerWorkflow: 3,
    seats: 9,
    ballotsPerSeat: 9,
    tasksPerWorkflowPerSeat: 3,
  },
  {
    workflowsPerArena: 2,
    tasksPerWorkflow: 4,
    countedBallotsPerTaskPerWorkflow: 1,
    seats: 4,
    ballotsPerSeat: 2,
    tasksPerWorkflowPerSeat: 1,
  },
];
for (const plan of ODD_K_PLANS) {
  if (!validatePlan(plan).ok) throw new Error('test plan is not valid');
}
const SCHEDULE_PLANS: RoundPlan[] = [{ ...DEFAULT_ROUND_PLAN }, ...ODD_K_PLANS];
const planArb: fc.Arbitrary<RoundPlan> = fc.constantFrom(...SCHEDULE_PLANS);

/** Seats taken from the schedule of the default plan or of an odd-k plan. */
const scheduledSeat: fc.Arbitrary<SeatPairInput[]> = fc
  .tuple(seedArb, fc.nat(), planArb)
  .map(([seed, pick, plan]) => {
    const s = buildSchedule(plan, gen(seed));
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

  // Feature: arena-core, Property 2
  it('Feature: arena-core, Property 2: the first extra-side draw decides the side of a one-pair seat', () => {
    // A one-pair seat has one odd workflow. Shuffling one item draws nothing, so the only draw
    // is the first extra-side draw, nextInt(2): 0 puts the workflow on the left, 1 on the right.
    // Any other nextInt call is answered 0. nextUint32 and nextFloat are never called by sides.ts,
    // so the stubs throw if they are.
    const stub = (extraSideDraw: number): SeededGenerator => ({
      nextUint32: () => {
        throw new Error('assignSides called nextUint32');
      },
      nextFloat: () => {
        throw new Error('assignSides called nextFloat');
      },
      nextInt: (max) => (max === 2 ? extraSideDraw : 0),
    });
    const pairs: SeatPairInput[] = [
      { workflowIndex: 0, workflowOutputId: 'w-0', baselineOutputId: 'b-0' },
    ];
    const left = assignSides(pairs, stub(0));
    const right = assignSides(pairs, stub(1));
    if (!left.ok || !right.ok) throw new Error('expected placements');
    expect(left.value.placements[0]?.left).toBe('workflow');
    expect(left.value.placements[0]?.leftOutputId).toBe('w-0');
    expect(right.value.placements[0]?.left).toBe('baseline');
    expect(right.value.placements[0]?.rightOutputId).toBe('w-0');
  });

  // Feature: arena-core, Property 2
  it('Feature: arena-core, Property 2: a one-pair seat gets both sides across seeds', () => {
    // A correct implementation fails this with probability about 2^-63 per run
    // (64 fair, independent-looking draws all landing on one side).
    const pairs: SeatPairInput[] = [
      { workflowIndex: 0, workflowOutputId: 'w-0', baselineOutputId: 'b-0' },
    ];
    fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 20 }), (base) => {
        const sides = new Set<Arm>();
        for (let i = 0; i < 64; i++) {
          const p = place(`${base}:${i}`, pairs)[0] as SidePlacement;
          sides.add(p.left);
        }
        expect(sides.has('workflow')).toBe(true);
        expect(sides.has('baseline')).toBe(true);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});

describe('side assignment, per-pair variation and bad indices', () => {
  // Feature: arena-core, Property 2
  it('Feature: arena-core, Property 2: every pair of a seat gets both sides across 32 seeds', () => {
    // Why each pair varies: a pair's side comes from a shuffle of its workflow's slots (half
    // left, half right, plus one extra slot if the count is odd) dealt in input order. For an
    // even count, a pair is left with probability exactly 1/2 by symmetry of the shuffle. For
    // an odd count, the extra slot's side is the first extra-side draw, nextInt(2), or its
    // opposite. The odd workflows are put in a shuffled order first, so every odd workflow gets
    // either role with probability 1/2, and its extra side is fair. No pair is forced.
    //
    // Failure odds for a correct implementation: a single pair misses one given side in all 32
    // independent runs with probability 2^-32, so it misses some side with probability
    // 2 x 2^-32 = 2^-31. The generated seats have at most 5 x 8 = 40 pairs, so by the union
    // bound one run fails with probability at most 40 x 2^-31, about 2^-26.
    fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 20 }), fc.oneof(arbitrarySeat, scheduledSeat), (base, pairs) => {
        const leftSeen = pairs.map(() => new Set<Arm>());
        for (let i = 0; i < 32; i++) {
          place(`${base}:${i}`, pairs).forEach((p, idx) => {
            (leftSeen[idx] as Set<Arm>).add(p.left);
          });
        }
        leftSeen.forEach((seen) => {
          expect(seen.has('workflow')).toBe(true);
          expect(seen.has('baseline')).toBe(true);
        });
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: arena-core, Property 2
  it('Feature: arena-core, Property 2: a workflowIndex that is negative or not an integer is a ValidationError', () => {
    for (const bad of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      const pairs: SeatPairInput[] = [
        { workflowIndex: 0, workflowOutputId: 'w-0', baselineOutputId: 'b-0' },
        { workflowIndex: bad, workflowOutputId: 'w-1', baselineOutputId: 'b-1' },
        { workflowIndex: 1, workflowOutputId: 'w-2', baselineOutputId: 'b-2' },
      ];
      const r = assignSides(pairs, gen('bad-index'));
      expect(r.ok).toBe(false);
      if (r.ok) continue;
      expect(r.error.code).toBe('ValidationError');
      expect(r.error.details.field).toBe('workflowIndex');
      expect(r.error.details.pairIndex).toBe(1);
    }
  });
});
