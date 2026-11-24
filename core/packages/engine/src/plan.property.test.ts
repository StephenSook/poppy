import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { DEFAULT_ROUND_PLAN, validatePlan } from './plan.js';
import type { PartialRoundPlan } from './plan.js';
import { createGenerator } from './random.js';
import { buildSchedule } from './schedule.js';
import type { SeatSchedule } from './schedule.js';
import type { RoundPlan } from './types.js';

const NUM_RUNS = 100;

const FIELDS = [
  'workflowsPerArena',
  'tasksPerWorkflow',
  'countedBallotsPerTaskPerWorkflow',
  'seats',
  'ballotsPerSeat',
  'tasksPerWorkflowPerSeat',
] as const satisfies readonly (keyof RoundPlan)[];

const TWENTY_FIVE_SEAT_PLAN: RoundPlan = {
  ...DEFAULT_ROUND_PLAN,
  seats: 25,
  countedBallotsPerTaskPerWorkflow: 5,
};

const W_MAX = 4;
const K_MAX = 4;
const T_MAX = 30;
const M_MAX = 2;

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

/**
 * General valid-plan generator. W workflows, k tasks per workflow per seat, T tasks, B counted
 * ballots per task per workflow, S seats.
 *
 * Reachability. The valid plans are exactly those with S*k = T*B, W*k <= T and
 * ballotsPerSeat = W*k (k <= 4). For fixed W, k, T and B, S is forced to be T*B/k, so a plan
 * exists iff k divides T*B. Let g = gcd(k, T) and step = k/g. Then k | T*B iff (k/g) | (T/g)*B,
 * and gcd(k/g, T/g) = 1, so this holds iff step | B. Hence B ranges over exactly the positive
 * multiples of step, B = step*m. Picking W in 1..W_MAX, k in 1..K_MAX, T in W*k..T_MAX and
 * m in 1..M_MAX reaches every valid plan with those bounds and B <= step*M_MAX. Since
 * S = (T/g)*m <= T_MAX*M_MAX = 60, every plan is far inside PLAN_SIZE_LIMITS.
 */
const generalPlan: fc.Arbitrary<RoundPlan> = fc
  .tuple(fc.integer({ min: 1, max: W_MAX }), fc.integer({ min: 1, max: K_MAX }))
  .chain(([w, k]) =>
    fc.integer({ min: w * k, max: T_MAX }).chain((t) => {
      const step = k / gcd(k, t);
      return fc.integer({ min: 1, max: M_MAX }).map((m): RoundPlan => {
        const b = step * m;
        return {
          workflowsPerArena: w,
          tasksPerWorkflow: t,
          countedBallotsPerTaskPerWorkflow: b,
          seats: (t * b) / k,
          ballotsPerSeat: w * k,
          tasksPerWorkflowPerSeat: k,
        };
      });
    }),
  );

/**
 * Every valid single-seat plan. S = 1 forces T*B = k <= 4, and W*k <= T <= T*B = k forces
 * T = k, so B = 1 and W = 1. (B = 2 would need T*2 = k with T >= k, which is impossible.)
 * The plans are T = k in 1..4. Each is checked against validatePlan below.
 */
const SINGLE_SEAT_PLANS: readonly RoundPlan[] = [1, 2, 3, 4].map((k) => ({
  workflowsPerArena: 1,
  tasksPerWorkflow: k,
  countedBallotsPerTaskPerWorkflow: 1,
  seats: 1,
  ballotsPerSeat: k,
  tasksPerWorkflowPerSeat: k,
}));

/** The reviewer's example: S*k = 20 = T*B, but 4 divides neither T = 10 nor B = 2. */
const REVIEWER_PLAN: RoundPlan = {
  workflowsPerArena: 2,
  tasksPerWorkflow: 10,
  countedBallotsPerTaskPerWorkflow: 2,
  seats: 5,
  ballotsPerSeat: 8,
  tasksPerWorkflowPerSeat: 4,
};

const validPlan: fc.Arbitrary<RoundPlan> = fc.oneof(
  { arbitrary: generalPlan, weight: 3 },
  { arbitrary: fc.constantFrom(...SINGLE_SEAT_PLANS), weight: 1 },
);

const seedArb = fc.string({ minLength: 1, maxLength: 20 });

function schedule(plan: PartialRoundPlan, seed: string) {
  const g = createGenerator(seed);
  if (!g.ok) throw new Error('expected a generator');
  return buildSchedule(plan, g.value);
}

function assertScheduleMeetsPlan(plan: RoundPlan, s: SeatSchedule): void {
  expect(s.seats).toHaveLength(plan.seats);
  const counts = new Map<string, number>();
  let total = 0;
  for (const seat of s.seats) {
    expect(seat.ballots).toHaveLength(plan.ballotsPerSeat);
    const tasks = new Set<number>();
    for (let w = 0; w < plan.workflowsPerArena; w++) {
      expect(seat.ballots.filter((b) => b.workflowIndex === w)).toHaveLength(
        plan.tasksPerWorkflowPerSeat,
      );
    }
    for (const b of seat.ballots) {
      expect(Number.isInteger(b.workflowIndex)).toBe(true);
      expect(b.workflowIndex).toBeGreaterThanOrEqual(0);
      expect(b.workflowIndex).toBeLessThan(plan.workflowsPerArena);
      expect(Number.isInteger(b.taskIndex)).toBe(true);
      expect(b.taskIndex).toBeGreaterThanOrEqual(0);
      expect(b.taskIndex).toBeLessThan(plan.tasksPerWorkflow);
      tasks.add(b.taskIndex);
      const key = `${b.workflowIndex}:${b.taskIndex}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
      total++;
    }
    // No seat repeats a task identity across any workflow.
    expect(tasks.size).toBe(seat.ballots.length);
  }
  expect(total).toBe(plan.seats * plan.ballotsPerSeat);
  expect(total).toBe(
    plan.workflowsPerArena * plan.tasksPerWorkflow * plan.countedBallotsPerTaskPerWorkflow,
  );
  const expectedKeys = new Set<string>();
  for (let w = 0; w < plan.workflowsPerArena; w++) {
    for (let t = 0; t < plan.tasksPerWorkflow; t++) expectedKeys.add(`${w}:${t}`);
  }
  for (const key of expectedKeys) expect(counts.has(key), `missing key ${key}`).toBe(true);
  for (const key of counts.keys()) expect(expectedKeys.has(key), `unexpected key ${key}`).toBe(true);
  expect(counts.size).toBe(plan.workflowsPerArena * plan.tasksPerWorkflow);
  for (const n of counts.values()) expect(n).toBe(plan.countedBallotsPerTaskPerWorkflow);
}

function failedByEquations(p: RoundPlan): string[] {
  const out: string[] = [];
  if (p.seats * p.ballotsPerSeat !== p.workflowsPerArena * p.tasksPerWorkflow * p.countedBallotsPerTaskPerWorkflow) {
    out.push('total-ballots');
  }
  if (p.ballotsPerSeat !== p.workflowsPerArena * p.tasksPerWorkflowPerSeat) {
    out.push('ballots-per-seat');
  }
  if (p.seats * p.tasksPerWorkflowPerSeat !== p.tasksPerWorkflow * p.countedBallotsPerTaskPerWorkflow) {
    out.push('per-workflow-ballots');
  }
  return out;
}

function errorOf(plan: PartialRoundPlan) {
  const r = validatePlan(plan);
  if (r.ok) throw new Error('expected a PlanError');
  return r.error;
}

describe('plan arithmetic and schedule', () => {
  // Feature: arena-core, Property 8
  it('Feature: arena-core, Property 8: valid plans pass and the schedule meets the plan', () => {
    fc.assert(
      fc.property(validPlan, seedArb, (plan, seed) => {
        expect(validatePlan(plan).ok).toBe(true);
        const a = schedule(plan, seed);
        expect(a.ok).toBe(true);
        if (!a.ok) return;
        assertScheduleMeetsPlan(plan, a.value);
        const b = schedule(plan, seed);
        expect(b).toEqual(a);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: arena-core, Property 8
  it('Feature: arena-core, Property 8: the reviewer plan and every single-seat plan schedule exactly', () => {
    const plans = [REVIEWER_PLAN, ...SINGLE_SEAT_PLANS];
    fc.assert(
      fc.property(fc.constantFrom(...plans), seedArb, (plan, seed) => {
        expect(validatePlan(plan).ok).toBe(true);
        const r = schedule(plan, seed);
        expect(r.ok).toBe(true);
        if (r.ok) assertScheduleMeetsPlan(plan, r.value);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: arena-core, Property 8
  it('Feature: arena-core, Property 8: the default plan and the 25-seat plan schedule exactly', () => {
    fc.assert(
      fc.property(fc.constantFrom(DEFAULT_ROUND_PLAN, TWENTY_FIVE_SEAT_PLAN), seedArb, (plan, seed) => {
        expect(validatePlan(plan).ok).toBe(true);
        const r = schedule(plan, seed);
        expect(r.ok).toBe(true);
        if (r.ok) assertScheduleMeetsPlan(plan, r.value);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: arena-core, Property 8
  it('Feature: arena-core, Property 8: a non-positive or non-integer field names positive-integer', () => {
    const badValue = fc.oneof(
      fc.integer({ max: 0 }),
      fc.double({ noInteger: true, noNaN: true, min: -1000, max: 1000 }),
      fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, '5', null),
    );
    fc.assert(
      fc.property(fc.constantFrom(...FIELDS), badValue, (field, value) => {
        const e = errorOf({ [field]: value });
        expect(e.code).toBe('PlanError');
        expect(e.details['check']).toBe('positive-integer');
        expect(e.details['field']).toBe(field);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: arena-core, Property 8
  it('Feature: arena-core, Property 8: more than 4 tasks per workflow per seat names per-seat-cap', () => {
    const pos = fc.integer({ min: 1, max: 100 });
    fc.assert(
      fc.property(
        fc.record({
          // Within PLAN_SIZE_LIMITS (50): per-field limits now run before per-seat-cap.
          workflowsPerArena: fc.integer({ min: 1, max: 50 }),
          tasksPerWorkflow: pos,
          countedBallotsPerTaskPerWorkflow: pos,
          seats: pos,
          ballotsPerSeat: pos,
          tasksPerWorkflowPerSeat: fc.integer({ min: 5, max: 100 }),
        }),
        (plan) => {
          const e = errorOf(plan);
          expect(e.code).toBe('PlanError');
          expect(e.details['check']).toBe('per-seat-cap');
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: arena-core, Property 8
  it('Feature: arena-core, Property 8: W*k above T names distinct-tasks-per-seat', () => {
    const pos = fc.integer({ min: 1, max: 100 });
    const shape = fc
      .tuple(fc.integer({ min: 2, max: 10 }), fc.integer({ min: 1, max: 4 }))
      .chain(([w, k]) =>
        fc.record({
          workflowsPerArena: fc.constant(w),
          tasksPerWorkflow: fc.integer({ min: 1, max: w * k - 1 }),
          countedBallotsPerTaskPerWorkflow: pos,
          seats: pos,
          ballotsPerSeat: pos,
          tasksPerWorkflowPerSeat: fc.constant(k),
        }),
      );
    fc.assert(
      fc.property(shape, (plan) => {
        const e = errorOf(plan);
        expect(e.code).toBe('PlanError');
        expect(e.details['check']).toBe('distinct-tasks-per-seat');
        expect(e.details['workflowsPerArena']).toBe(plan.workflowsPerArena);
        expect(e.details['tasksPerWorkflowPerSeat']).toBe(plan.tasksPerWorkflowPerSeat);
        expect(e.details['tasksPerWorkflow']).toBe(plan.tasksPerWorkflow);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: arena-core, Property 8
  it('Feature: arena-core, Property 8: broken arithmetic reports every false equation', () => {
    const perturbed = fc
      .tuple(validPlan, fc.constantFrom(...FIELDS), fc.integer({ min: 1, max: 100 }))
      .map(([plan, field, value]): RoundPlan => ({ ...plan, [field]: value }))
      .filter(
        (p) =>
          p.tasksPerWorkflowPerSeat <= 4 &&
          p.workflowsPerArena <= 50 &&
          p.workflowsPerArena * p.tasksPerWorkflowPerSeat <= p.tasksPerWorkflow &&
          failedByEquations(p).length > 0,
      );
    fc.assert(
      fc.property(perturbed, (plan) => {
        const expected = failedByEquations(plan);
        const e = errorOf(plan);
        expect(e.code).toBe('PlanError');
        expect(expected).toContain(e.details['check']);
        const failed = e.details['failedChecks'] as { check: string }[];
        expect(failed.map((f) => f.check).sort()).toEqual([...expected].sort());
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
