import { describe, expect, it } from 'vitest';
import { validatePlan } from './plan.js';
import type { RoundPlan } from './types.js';

function fail(input: Parameters<typeof validatePlan>[0]) {
  const r = validatePlan(input);
  if (r.ok) throw new Error('expected a PlanError');
  return r.error;
}

function checksOf(input: Parameters<typeof validatePlan>[0]): string[] {
  const failed = fail(input).details['failedChecks'] as { check: string }[];
  return failed.map((f) => f.check);
}

describe('validatePlan', () => {
  it('accepts the default plan: 40 seats, 480 ballots', () => {
    const r = validatePlan({});
    expect(r).toEqual({
      ok: true,
      value: {
        workflowsPerArena: 3,
        tasksPerWorkflow: 20,
        countedBallotsPerTaskPerWorkflow: 8,
        seats: 40,
        ballotsPerSeat: 12,
        tasksPerWorkflowPerSeat: 4,
      },
    });
    if (r.ok) expect(r.value.seats * r.value.ballotsPerSeat).toBe(480);
  });

  it('uses the defaults when called with no argument', () => {
    expect(validatePlan()).toEqual(validatePlan({}));
  });

  it('accepts the 25-seat plan: 300 ballots', () => {
    const r = validatePlan({ countedBallotsPerTaskPerWorkflow: 5, seats: 25 });
    expect(r.ok).toBe(true);
    if (r.ok) {
      const plan: RoundPlan = r.value;
      expect(plan.seats * plan.ballotsPerSeat).toBe(300);
      expect(plan.tasksPerWorkflow).toBe(20);
    }
  });

  it('fails the total-ballots check (3.3) and names the values', () => {
    // 41 x 12 = 492, 3 x 20 x 8 = 480. Per-workflow 41 x 4 = 164 vs 160 also fails.
    const e = fail({ seats: 41 });
    expect(e.code).toBe('PlanError');
    expect(e.details).toMatchObject({ check: 'total-ballots', left: 492, right: 480 });
    expect(e.message).toContain('492');
    expect(e.message).toContain('480');
    expect(checksOf({ seats: 41 })).toEqual(['total-ballots', 'per-workflow-ballots']);
  });

  it('fails the ballots-per-seat check (3.4) and names the values', () => {
    // 13 != 3 x 4. Total 40 x 13 = 520 vs 480 also fails.
    const e = fail({ ballotsPerSeat: 13 });
    expect(e.details).toMatchObject({ check: 'total-ballots' });
    expect(checksOf({ ballotsPerSeat: 13 })).toEqual(['total-ballots', 'ballots-per-seat']);
    expect(e.message).toContain('ballotsPerSeat = 13');
    expect(e.message).toContain('= 12');
  });

  it('fails the per-workflow-ballots check (3.5) and names the values', () => {
    // 40 x 4 = 160 vs 20 x 9 = 180. Total 480 vs 3 x 20 x 9 = 540 also fails.
    const input = { countedBallotsPerTaskPerWorkflow: 9 };
    expect(checksOf(input)).toEqual(['total-ballots', 'per-workflow-ballots']);
    const failed = fail(input).details['failedChecks'] as { check: string; left: number; right: number }[];
    expect(failed[1]).toEqual({ check: 'per-workflow-ballots', left: 160, right: 180 });
    expect(fail(input).message).toContain('160');
    expect(fail(input).message).toContain('180');
  });

  it('rejects a non-integer field and names it', () => {
    const e = fail({ seats: 40.5 });
    expect(e.code).toBe('PlanError');
    expect(e.details).toMatchObject({ check: 'positive-integer', field: 'seats', value: 40.5 });
    expect(e.message).toContain('seats');
  });

  it.each([0, -3, Number.NaN, Number.POSITIVE_INFINITY, '12', null])(
    'rejects %s as a field value',
    (bad) => {
      const e = fail({ ballotsPerSeat: bad });
      expect(e.details).toMatchObject({ check: 'positive-integer', field: 'ballotsPerSeat' });
    },
  );

  it('rejects tasks per workflow per seat above 4 and names the cap', () => {
    // A consistent plan apart from the cap: 3 x 5 = 15 per seat, 40 x 15 = 600 = 3 x 20 x 10.
    const e = fail({
      countedBallotsPerTaskPerWorkflow: 10,
      ballotsPerSeat: 15,
      tasksPerWorkflowPerSeat: 5,
    });
    expect(e.details).toMatchObject({ check: 'per-seat-cap', value: 5, cap: 4 });
  });

  it('accepts a plan at the cap of 4', () => {
    expect(validatePlan({ tasksPerWorkflowPerSeat: 4 }).ok).toBe(true);
  });

  it('rejects a plan whose seat cannot hold distinct tasks (3.13) though the arithmetic holds', () => {
    const input = {
      workflowsPerArena: 3,
      tasksPerWorkflow: 2,
      countedBallotsPerTaskPerWorkflow: 2,
      seats: 1,
      ballotsPerSeat: 12,
      tasksPerWorkflowPerSeat: 4,
    };
    // The three arithmetic equations hold:
    expect(input.seats * input.ballotsPerSeat).toBe(12); // 1 x 12 = 12
    expect(input.workflowsPerArena * input.tasksPerWorkflow * input.countedBallotsPerTaskPerWorkflow).toBe(12); // 3 x 2 x 2
    expect(input.ballotsPerSeat).toBe(input.workflowsPerArena * input.tasksPerWorkflowPerSeat); // 12 = 3 x 4
    expect(input.seats * input.tasksPerWorkflowPerSeat).toBe(4); // 1 x 4
    expect(input.tasksPerWorkflow * input.countedBallotsPerTaskPerWorkflow).toBe(4); // 2 x 2
    // Only the distinct-tasks check fails: 3 x 4 = 12 > 2.
    const e = fail(input);
    expect(e.code).toBe('PlanError');
    expect(e.details).toMatchObject({
      check: 'distinct-tasks-per-seat',
      left: 12,
      right: 2,
      workflowsPerArena: 3,
      tasksPerWorkflowPerSeat: 4,
      product: 12,
      tasksPerWorkflow: 2,
    });
    expect(e.message).toContain('distinct-tasks-per-seat');
  });

  it('accepts the default plan on the distinct-tasks check: 3 x 4 = 12 <= 20', () => {
    expect(validatePlan({}).ok).toBe(true);
  });

  it('accepts the 25-seat plan on the distinct-tasks check', () => {
    expect(validatePlan({ countedBallotsPerTaskPerWorkflow: 5, seats: 25 }).ok).toBe(true);
  });

  it('accepts a plan where the product equals tasksPerWorkflow', () => {
    // workflows 3 x per-seat 2 = 6 = tasksPerWorkflow 6.
    // total: 6 x 6 = 36 = 3 x 6 x 2. per seat: 6 = 3 x 2. per workflow: 6 x 2 = 12 = 6 x 2.
    const r = validatePlan({
      workflowsPerArena: 3,
      tasksPerWorkflow: 6,
      countedBallotsPerTaskPerWorkflow: 2,
      seats: 6,
      ballotsPerSeat: 6,
      tasksPerWorkflowPerSeat: 2,
    });
    expect(r.ok).toBe(true);
  });
});
