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

/**
 * Valid plans built constructively. W workflows, k tasks per workflow per seat (k <= 4),
 * T tasks with T >= W*k, B counted ballots per task per workflow, S seats, with S*k = T*B and
 * ballotsPerSeat = W*k. Two shapes: T = k*q (then S = q*B), or any T with B = k*c (then S = T*c).
 */
const validPlan: fc.Arbitrary<RoundPlan> = fc
  .tuple(fc.integer({ min: 1, max: 4 }), fc.integer({ min: 1, max: 4 }))
  .chain(([w, k]) => {
    const viaMultiple = fc
      .tuple(fc.integer({ min: w, max: 10 }), fc.integer({ min: 1, max: 8 }))
      .map(
        ([q, b]): RoundPlan => ({
          workflowsPerArena: w,
          tasksPerWorkflow: k * q,
          countedBallotsPerTaskPerWorkflow: b,
          seats: q * b,
          ballotsPerSeat: w * k,
          tasksPerWorkflowPerSeat: k,
        }),
      );
    const viaBallots = fc
      .tuple(fc.integer({ min: w * k, max: 40 }), fc.integer({ min: 1, max: 2 }))
      .map(
        ([t, c]): RoundPlan => ({
          workflowsPerArena: w,
          tasksPerWorkflow: t,
          countedBallotsPerTaskPerWorkflow: k * c,
          seats: t * c,
          ballotsPerSeat: w * k,
          tasksPerWorkflowPerSeat: k,
        }),
      );
    return fc.oneof(viaMultiple, viaBallots);
  });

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
          workflowsPerArena: pos,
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
