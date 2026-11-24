import { engineError } from './errors.js';
import type { EngineError } from './errors.js';
import { validatePlan } from './plan.js';
import type { PartialRoundPlan } from './plan.js';
import type { SeededGenerator } from './random.js';
import type { Result } from './types.js';

/** One planned ballot: which workflow and which task of the shared Task_Set (both 0-based). */
export interface ScheduledBallot {
  workflowIndex: number;
  taskIndex: number;
}

export interface SeatPlan {
  seatIndex: number;
  ballots: readonly ScheduledBallot[];
}

export interface SeatSchedule {
  seats: readonly SeatPlan[];
}

/** Fisher-Yates shuffle of a fresh array, drawing only from the passed-in generator. */
function shuffled<T>(items: readonly T[], generator: SeededGenerator): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = generator.nextInt(i + 1);
    const a = out[i] as T;
    out[i] = out[j] as T;
    out[j] = a;
  }
  return out;
}

/**
 * Builds the seat schedule for a plan. A missing generator is a ValidationError, checked first
 * (as assignSides does), so a missing generator is reported whatever the plan is. Then the plan
 * is validated and its PlanError is returned unchanged.
 *
 * Construction (no retries, so it cannot fail or hang for a valid plan). Let W = workflows,
 * T = tasks per workflow, B = counted ballots per task per workflow, S = seats, k = tasks per
 * workflow per seat. A valid plan has S*k = T*B and W*k <= T. Draw one permutation pi of the T
 * task indices. Workflow w, seat s and slot j (0 <= j < k) get the task pi[((s + w) * k + j) mod T].
 *
 * Counts: for one workflow w the positions s*k + j run over 0..S*k-1 = 0..T*B-1 once each, so
 * each residue mod T, and so each task, is hit exactly B times. Each seat has k slots per
 * workflow, so W*k = ballotsPerSeat ballots.
 *
 * Distinctness: seat s uses the residues (s*k .. s*k + W*k - 1) mod T, which are W*k consecutive
 * integers. Because W*k <= T they are pairwise different mod T, and pi is a bijection, so the
 * W*k tasks of a seat are pairwise different across all workflows.
 *
 * Chance enters only through pi and a per-seat shuffle of the ballot order, so the same plan and
 * the same generator state always give the same schedule.
 */
export function buildSchedule(
  plan: PartialRoundPlan,
  generator: SeededGenerator | undefined,
): Result<SeatSchedule, EngineError> {
  if (generator === undefined || generator === null) {
    return {
      ok: false,
      error: engineError('ValidationError', 'A generator is required to build a schedule.', {
        field: 'generator',
      }),
    };
  }
  const g = generator;
  const validated = validatePlan(plan);
  if (!validated.ok) return validated;
  const p = validated.value;

  const taskIndices = Array.from({ length: p.tasksPerWorkflow }, (_, i) => i);
  const pi = shuffled(taskIndices, g);

  const seats: SeatPlan[] = [];
  for (let s = 0; s < p.seats; s++) {
    const ballots: ScheduledBallot[] = [];
    for (let w = 0; w < p.workflowsPerArena; w++) {
      for (let j = 0; j < p.tasksPerWorkflowPerSeat; j++) {
        const position = (s + w) * p.tasksPerWorkflowPerSeat + j;
        ballots.push({ workflowIndex: w, taskIndex: pi[position % p.tasksPerWorkflow] as number });
      }
    }
    seats.push({ seatIndex: s, ballots: shuffled(ballots, g) });
  }
  return { ok: true, value: { seats } };
}
