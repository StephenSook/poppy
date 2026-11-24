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

const PLAN_FIELDS = [
  'workflowsPerArena',
  'tasksPerWorkflow',
  'countedBallotsPerTaskPerWorkflow',
  'seats',
  'ballotsPerSeat',
  'tasksPerWorkflowPerSeat',
] as const;

/** A plan as a caller may supply it: any field may be missing, and values are checked here. */
export type PartialRoundPlan = { readonly [K in keyof RoundPlan]?: unknown };

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

/**
 * Applies the defaults, then checks every field is a positive integer, the per-seat cap,
 * distinct tasks per seat, and the three arithmetic checks. Returns the full plan or a PlanError.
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
          value: typeof value === 'number' ? value : String(value),
        }),
      };
    }
    plan[field] = value;
  }
  const p = plan as unknown as RoundPlan;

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
  const distinctTasksNeeded = p.workflowsPerArena * p.tasksPerWorkflowPerSeat;
  if (distinctTasksNeeded > p.tasksPerWorkflow) {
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

  const totalBySeats = p.seats * p.ballotsPerSeat;
  const totalByTasks =
    p.workflowsPerArena * p.tasksPerWorkflow * p.countedBallotsPerTaskPerWorkflow;
  const ballotsFromWorkflows = p.workflowsPerArena * p.tasksPerWorkflowPerSeat;
  const perWorkflowBySeats = p.seats * p.tasksPerWorkflowPerSeat;
  const perWorkflowByTasks = p.tasksPerWorkflow * p.countedBallotsPerTaskPerWorkflow;

  // Any two of the three checks passing imply the third, so a bad plan usually fails more
  // than one. Every failing check is reported, in the order 3.3, 3.4, 3.5.
  const failed: { check: string; left: number; right: number; description: string }[] = [];
  if (totalBySeats !== totalByTasks) {
    failed.push({
      check: 'total-ballots',
      left: totalBySeats,
      right: totalByTasks,
      description: `total-ballots: seats x ballotsPerSeat = ${totalBySeats}, but workflowsPerArena x tasksPerWorkflow x countedBallotsPerTaskPerWorkflow = ${totalByTasks}`,
    });
  }
  if (p.ballotsPerSeat !== ballotsFromWorkflows) {
    failed.push({
      check: 'ballots-per-seat',
      left: p.ballotsPerSeat,
      right: ballotsFromWorkflows,
      description: `ballots-per-seat: ballotsPerSeat = ${p.ballotsPerSeat}, but workflowsPerArena x tasksPerWorkflowPerSeat = ${ballotsFromWorkflows}`,
    });
  }
  if (perWorkflowBySeats !== perWorkflowByTasks) {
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
