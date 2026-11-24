import { engineError } from './errors.js';
import type { EngineError } from './errors.js';
import { recordBallot } from './ballots.js';
import type { RoundState } from './ballots.js';
import { MAX_TASKS_PER_WORKFLOW_PER_SEAT } from './plan.js';
import type { ScheduledBallot, SeatSchedule } from './schedule.js';
import type { Ballot, Result } from './types.js';

export type SeatStatus = 'open' | 'filled' | 'excluded' | 'released';

/** A scheduled ballot with its plan position and the real ids it resolves to. */
export interface SeatScheduleEntry extends ScheduledBallot {
  workflowId: string;
  taskId: string;
}

/**
 * One seat of a round. Only the fields the seat-request task needs are here. The seat deadline,
 * `replacesSeatId` and every status change other than `open` belong to later tasks.
 */
export interface SeatState {
  /** Server-side id, derived from the schedule index. It is not a voter-facing id. */
  seatId: string;
  /** The holder, or null while the seat is unassigned. */
  studyIdentity: string | null;
  /** The planned ballots of this seat, copied from its SeatPlan and resolved to real ids. */
  ballots: readonly SeatScheduleEntry[];
  status: SeatStatus;
  /** The `now` argument of the request that assigned the seat, or null while unassigned. */
  assignedAt: number | null;
}

/** The state after a seat request and the seat that the identity holds. */
export interface SeatRequestResult {
  state: RoundState;
  seat: SeatState;
}

function invalid(message: string, field: string, reason: string): { ok: false; error: EngineError } {
  return { ok: false, error: engineError('ValidationError', message, { field, reason }) };
}

function isIndex(n: unknown): n is number {
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
}

function checkIds(ids: unknown, length: number, field: 'workflowIds' | 'taskIds'): EngineError | null {
  const fail = (reason: string): EngineError =>
    engineError('ValidationError', `${field} is not valid.`, { field, reason });
  if (!Array.isArray(ids) || ids.length !== length) return fail('wrong-length');
  if (!ids.every((id) => typeof id === 'string' && id.length > 0)) return fail('not-a-non-empty-string');
  if (new Set(ids).size !== ids.length) return fail('duplicate-id');
  return null;
}

/**
 * Seeds a round with one open, unassigned seat per SeatPlan, in schedule order and with no
 * ballots. The seatId is `seat-<seatIndex>`: a seat id is server-side and stable, and the
 * schedule index is already unique, so no IdSource or generator is needed. The input schedule
 * is copied, never kept.
 *
 * The schedule is linked to real ids here (Requirement 4.12). A SeatSchedule does not carry its
 * plan, so W (workflows) and T (the shared Task_Set size) are derived from the schedule as the
 * largest workflowIndex + 1 and the largest taskIndex + 1 (0 for an empty schedule). A valid
 * schedule uses every workflow and every task, so this is W and T. `workflowIds` must have
 * length W and `taskIds` length T, each id a non-empty string, unique within its list. Each seat
 * keeps its entries as `{ workflowId, taskId }` pairs resolved from the lists, in schedule
 * order, and also keeps `workflowIndex` and `taskIndex` so the plan position stays traceable.
 *
 * A bad list is a ValidationError with details `{ field: 'workflowIds' | 'taskIds', reason }`
 * and never an id. An entry whose index is not a non-negative integer is a ValidationError with
 * details `{ field: 'schedule', reason: 'index-out-of-range' }`.
 */
export function createRoundState(
  schedule: SeatSchedule,
  workflowIds: readonly string[],
  taskIds: readonly string[],
): Result<RoundState, EngineError> {
  let w = 0;
  let t = 0;
  for (const plan of schedule.seats) {
    for (const b of plan.ballots) {
      if (!isIndex(b.workflowIndex) || !isIndex(b.taskIndex)) {
        return invalid('A schedule entry is out of range.', 'schedule', 'index-out-of-range');
      }
      w = Math.max(w, b.workflowIndex + 1);
      t = Math.max(t, b.taskIndex + 1);
    }
  }
  const badWorkflows = checkIds(workflowIds, w, 'workflowIds');
  if (badWorkflows !== null) return { ok: false, error: badWorkflows };
  const badTasks = checkIds(taskIds, t, 'taskIds');
  if (badTasks !== null) return { ok: false, error: badTasks };

  return {
    ok: true,
    value: {
      ballots: [],
      seats: schedule.seats.map((plan) => ({
        seatId: `seat-${plan.seatIndex}`,
        studyIdentity: null,
        ballots: plan.ballots.map((b) => ({
          workflowIndex: b.workflowIndex,
          taskIndex: b.taskIndex,
          workflowId: workflowIds[b.workflowIndex] as string,
          taskId: taskIds[b.taskIndex] as string,
        })),
        status: 'open' as const,
        assignedAt: null,
      })),
    },
  };
}

/**
 * Gives a Study_Identity its seat.
 *
 * - An identity that already holds a seat gets that seat back and the input state is returned
 *   unchanged (Requirement 4.1). So an identity holds at most one seat (4.2).
 * - A new identity gets the first open, unassigned seat in schedule order. `assignedAt` is set
 *   to `now`. No generator is used, so the choice is deterministic.
 * - When no unassigned seat is left, a SeatError says no seat is available (4.8). Its details
 *   name the field and a reason and never hold the identity.
 * - An empty or non-string identity, or a `now` that is not finite, is a ValidationError that
 *   names the field and never the value.
 *
 * The input state is never changed. No clock is read, and no seat deadline is set here.
 */
export function requestSeat(
  state: RoundState,
  studyIdentity: string,
  now: number,
): Result<SeatRequestResult, EngineError> {
  if (typeof studyIdentity !== 'string' || studyIdentity.length === 0) {
    return invalid('studyIdentity must be a non-empty string.', 'studyIdentity', 'invalid');
  }
  if (typeof now !== 'number' || !Number.isFinite(now)) {
    return invalid('now must be a finite number.', 'now', 'invalid');
  }

  const held = state.seats.find((s) => s.studyIdentity === studyIdentity);
  if (held !== undefined) return { ok: true, value: { state, seat: held } };

  const index = state.seats.findIndex((s) => s.studyIdentity === null && s.status === 'open');
  if (index < 0) {
    return {
      ok: false,
      error: engineError('SeatError', 'No seat is available.', {
        field: 'seat',
        reason: 'no-seat-available',
      }),
    };
  }
  const free = state.seats[index] as SeatState;
  const seat: SeatState = { ...free, studyIdentity, assignedAt: now };
  const seats = state.seats.map((s, i) => (i === index ? seat : s));
  return { ok: true, value: { state: { ...state, seats }, seat } };
}

function seatError(message: string, field: string, reason: string): { ok: false; error: EngineError } {
  return { ok: false, error: engineError('SeatError', message, { field, reason }) };
}

/**
 * Records a ballot and enforces the seat ballot rules (Requirements 4.3, 4.5, 4.6, 4.7).
 *
 * It wraps `recordBallot`, which is unchanged. `recordBallot` runs first, so its validation,
 * idempotent retry and conflict results come first. A same-token retry of a stored ballot
 * returns ok with the input state and is never reported as a repeated task.
 *
 * Judge and guest ballots are practice and hold no seat in the counted sense, so the seat
 * rules do not apply and they go straight to `recordBallot`.
 *
 * For a new counted ballot, in this order, each a SeatError with details `{ field, reason }`
 * and never an id, token or choice:
 * - the seat does not exist in `state.seats`: reason `seat-not-found`;
 * - the seat has no studyIdentity: `seat-not-assigned`;
 * - the seat status is not `open`: `seat-not-open`;
 * - the seat already holds MAX_TASKS_PER_WORKFLOW_PER_SEAT counted ballots with this
 *   workflowId: `workflow-cap-reached` (4.6);
 * - the seat already holds a counted ballot with this taskId: `task-already-shown` (4.7);
 * - the (workflowId, taskId) is not an unused scheduled entry of the seat, details
 *   `{ field: 'schedule', reason: 'not-in-seat-schedule' }` (4.12).
 *
 * The schedule check runs last so the cap and the repeated task keep their own, more specific
 * reasons: a repeated scheduled task is a used entry and would otherwise read as off schedule.
 * A valid schedule never has a fifth entry on one workflow, so the cap check is a second guard
 * behind the schedule; its tests use a hand-made schedule. Identity is the Ballot's own
 * workflowId and taskId strings. The input state is never changed.
 */
export function recordSeatBallot(
  state: RoundState,
  ballot: Ballot,
  now: number,
): Result<RoundState, EngineError> {
  const recorded = recordBallot(state, ballot, now);
  if (!recorded.ok) return recorded;
  if (recorded.value === state) return recorded;
  if (ballot.evidenceClass !== 'counted') return recorded;

  const seat = state.seats.find((s) => s.seatId === ballot.seatId);
  if (seat === undefined) return seatError('The seat does not exist.', 'seat', 'seat-not-found');
  if (seat.studyIdentity === null) return seatError('The seat is not assigned.', 'seat', 'seat-not-assigned');
  if (seat.status !== 'open') return seatError('The seat is not open.', 'seat', 'seat-not-open');

  const inSeat = state.ballots.filter(
    (r) => r.ballot.seatId === ballot.seatId && r.ballot.evidenceClass === 'counted',
  );
  if (inSeat.filter((r) => r.ballot.workflowId === ballot.workflowId).length >= MAX_TASKS_PER_WORKFLOW_PER_SEAT) {
    return seatError('The seat has reached its ballot cap on this workflow.', 'workflowId', 'workflow-cap-reached');
  }
  if (inSeat.some((r) => r.ballot.taskId === ballot.taskId)) {
    return seatError('The task was already shown in this seat.', 'taskId', 'task-already-shown');
  }
  const scheduled = seat.ballots.filter(
    (e) => e.workflowId === ballot.workflowId && e.taskId === ballot.taskId,
  ).length;
  const used = inSeat.filter(
    (r) => r.ballot.workflowId === ballot.workflowId && r.ballot.taskId === ballot.taskId,
  ).length;
  if (scheduled <= used) {
    return seatError('The ballot is not in the seat schedule.', 'schedule', 'not-in-seat-schedule');
  }
  return recorded;
}
