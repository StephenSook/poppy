import { engineError } from './errors.js';
import type { EngineError } from './errors.js';
import type { Result, RoundPlan } from './types.js';

export const DEFAULT_ROUND_PLAN: Readonly<RoundPlan> = Object.freeze({
  workflowsPerArena: 3,
  tasksPerWorkflow: 20,
  countedBallotsPerTaskPerWorkflow: 8,
  seats: 40,
  ballotsPerSeat: 12,
  tasksPerWorkflowPerSeat: 4,
});

/** Most tasks of one workflow that one seat may be scheduled (Requirement 3.10). */
export const MAX_TASKS_PER_WORKFLOW_PER_SEAT = 4;

export const PLAN_FIELDS = [
  'workflowsPerArena',
  'tasksPerWorkflow',
  'countedBallotsPerTaskPerWorkflow',
  'seats',
  'ballotsPerSeat',
  'tasksPerWorkflowPerSeat',
] as const;

/** A plan as a caller may supply it: any field may be missing, and values are checked here. */
export type PartialRoundPlan = { readonly [K in keyof RoundPlan]?: unknown };

/** Upper bounds that keep every plan small enough to schedule and to compute exactly. */
export const PLAN_SIZE_LIMITS = Object.freeze({
  workflowsPerArena: 50,
  tasksPerWorkflow: 10000,
  countedBallotsPerTaskPerWorkflow: 1000,
  seats: 100000,
  ballotsPerSeat: 200,
  totalBallots: 1000000,
});

const SIZE_LIMITED_FIELDS = [
  'workflowsPerArena',
  'tasksPerWorkflow',
  'countedBallotsPerTaskPerWorkflow',
  'seats',
  'ballotsPerSeat',
] as const;

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

/** Names the type of a value without coercing it. */
function describeType(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

/**
 * Applies the defaults, then runs the checks in this order. Each pre-check returns early.
 *  1. positive-integer: every field is a positive safe integer.
 *  2. plan-size, per field: each of the five size-limited fields is within its limit.
 *  3. per-seat-cap: tasksPerWorkflowPerSeat is at most 4.
 *  4. distinct-tasks-per-seat: workflowsPerArena x tasksPerWorkflowPerSeat <= tasksPerWorkflow.
 *  5. plan-size, field 'totalBallots': both ballot totals are within the total limit.
 *  6. The three arithmetic equations, all failures reported together.
 * Returns the full plan or a PlanError.
 */
export function validatePlan(partial: PartialRoundPlan = {}): Result<RoundPlan, EngineError> {
  const plan: Record<string, number> = {};
  for (const field of PLAN_FIELDS) {
    const supplied = partial[field];
    const value = supplied === undefined ? DEFAULT_ROUND_PLAN[field] : supplied;
    if (!isPositiveInteger(value)) {
      return {
        ok: false,
        error: engineError('PlanError', `${field} must be a positive integer`, {
          check: 'positive-integer',
          field,
          value: typeof value === 'number' ? value : describeType(value),
          type: describeType(value),
        }),
      };
    }
    plan[field] = value;
  }
  const p = plan as unknown as RoundPlan;

  for (const field of SIZE_LIMITED_FIELDS) {
    const limit = PLAN_SIZE_LIMITS[field];
    if (p[field] > limit) {
      return {
        ok: false,
        error: engineError('PlanError', `plan-size: ${field} = ${p[field]} is above the limit of ${limit}`, {
          check: 'plan-size',
          field,
          limit,
          value: p[field],
        }),
      };
    }
  }

  if (p.tasksPerWorkflowPerSeat > MAX_TASKS_PER_WORKFLOW_PER_SEAT) {
    return {
      ok: false,
      error: engineError(
        'PlanError',
        `tasksPerWorkflowPerSeat ${p.tasksPerWorkflowPerSeat} is above the cap of ${MAX_TASKS_PER_WORKFLOW_PER_SEAT}`,
        {
          check: 'per-seat-cap',
          field: 'tasksPerWorkflowPerSeat',
          value: p.tasksPerWorkflowPerSeat,
          cap: MAX_TASKS_PER_WORKFLOW_PER_SEAT,
        },
      ),
    };
  }

  // All workflows share one Task_Set and a seat's tasks differ across workflows (Requirement
  // 3.13), so a seat needs workflowsPerArena x tasksPerWorkflowPerSeat distinct tasks. Like the
  // cap, this is a pre-check that returns on failure: it is a property of the plan's shape, and
  // the arithmetic checks below only compare ballot counts.
  const bigDistinct = BigInt(p.workflowsPerArena) * BigInt(p.tasksPerWorkflowPerSeat);
  const distinctTasksNeeded = Number(bigDistinct);
  if (bigDistinct > BigInt(p.tasksPerWorkflow)) {
    return {
      ok: false,
      error: engineError(
        'PlanError',
        `distinct-tasks-per-seat: workflowsPerArena x tasksPerWorkflowPerSeat = ${p.workflowsPerArena} x ${p.tasksPerWorkflowPerSeat} = ${distinctTasksNeeded}, which is more than tasksPerWorkflow = ${p.tasksPerWorkflow}`,
        {
          check: 'distinct-tasks-per-seat',
          left: distinctTasksNeeded,
          right: p.tasksPerWorkflow,
          workflowsPerArena: p.workflowsPerArena,
          tasksPerWorkflowPerSeat: p.tasksPerWorkflowPerSeat,
          product: distinctTasksNeeded,
          tasksPerWorkflow: p.tasksPerWorkflow,
          plan: { ...p },
        },
      ),
    };
  }

  const bigSeatsTotal = BigInt(p.seats) * BigInt(p.ballotsPerSeat);
  const bigTasksTotal =
    BigInt(p.workflowsPerArena) * BigInt(p.tasksPerWorkflow) * BigInt(p.countedBallotsPerTaskPerWorkflow);
  const totalLimit = BigInt(PLAN_SIZE_LIMITS.totalBallots);
  if (bigSeatsTotal > totalLimit || bigTasksTotal > totalLimit) {
    const left = Number(bigSeatsTotal);
    const right = Number(bigTasksTotal);
    return {
      ok: false,
      error: engineError(
        'PlanError',
        `plan-size: totalBallots (seats x ballotsPerSeat = ${left}, workflowsPerArena x tasksPerWorkflow x countedBallotsPerTaskPerWorkflow = ${right}) is above the limit of ${PLAN_SIZE_LIMITS.totalBallots}`,
        {
          check: 'plan-size',
          field: 'totalBallots',
          limit: PLAN_SIZE_LIMITS.totalBallots,
          value: Math.max(left, right),
          left,
          right,
        },
      ),
    };
  }

  // Exact BigInt comparisons. Within the size limits every product also fits in a number, so
  // the numbers below are only for the error details.
  const bigPerWorkflowBySeats = BigInt(p.seats) * BigInt(p.tasksPerWorkflowPerSeat);
  const bigPerWorkflowByTasks =
    BigInt(p.tasksPerWorkflow) * BigInt(p.countedBallotsPerTaskPerWorkflow);
  const totalBySeats = Number(bigSeatsTotal);
  const totalByTasks = Number(bigTasksTotal);
  const ballotsFromWorkflows = distinctTasksNeeded;
  const perWorkflowBySeats = Number(bigPerWorkflowBySeats);
  const perWorkflowByTasks = Number(bigPerWorkflowByTasks);

  // Any two of the three checks passing imply the third, so a bad plan usually fails more
  // than one. Every failing check is reported, in the order 3.3, 3.4, 3.5.
  const failed: { check: string; left: number; right: number; description: string }[] = [];
  if (bigSeatsTotal !== bigTasksTotal) {
    failed.push({
      check: 'total-ballots',
      left: totalBySeats,
      right: totalByTasks,
      description: `total-ballots: seats x ballotsPerSeat = ${totalBySeats}, but workflowsPerArena x tasksPerWorkflow x countedBallotsPerTaskPerWorkflow = ${totalByTasks}`,
    });
  }
  if (BigInt(p.ballotsPerSeat) !== bigDistinct) {
    failed.push({
      check: 'ballots-per-seat',
      left: p.ballotsPerSeat,
      right: ballotsFromWorkflows,
      description: `ballots-per-seat: ballotsPerSeat = ${p.ballotsPerSeat}, but workflowsPerArena x tasksPerWorkflowPerSeat = ${ballotsFromWorkflows}`,
    });
  }
  if (bigPerWorkflowBySeats !== bigPerWorkflowByTasks) {
    failed.push({
      check: 'per-workflow-ballots',
      left: perWorkflowBySeats,
      right: perWorkflowByTasks,
      description: `per-workflow-ballots: seats x tasksPerWorkflowPerSeat = ${perWorkflowBySeats}, but tasksPerWorkflow x countedBallotsPerTaskPerWorkflow = ${perWorkflowByTasks}`,
    });
  }
  const first = failed[0];
  if (first !== undefined) {
    return {
      ok: false,
      error: engineError(
        'PlanError',
        `Round plan check failed: ${failed.map((f) => f.description).join('; ')}`,
        {
          check: first.check,
          left: first.left,
          right: first.right,
          failedChecks: failed.map((f) => ({ check: f.check, left: f.left, right: f.right })),
          plan: { ...p },
        },
      ),
    };
  }

  return { ok: true, value: p };
}
