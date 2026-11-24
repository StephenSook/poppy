import { engineError } from './errors.js';
import type { EngineError } from './errors.js';
import type { RoundState } from './ballots.js';
import type { ScheduledBallot, SeatSchedule } from './schedule.js';
import type { Result } from './types.js';

export type SeatStatus = 'open' | 'filled' | 'excluded' | 'released';

/**
 * One seat of a round. Only the fields the seat-request task needs are here. The seat deadline,
 * `replacesSeatId` and every status change other than `open` belong to later tasks.
 */
export interface SeatState {
  /** Server-side id, derived from the schedule index. It is not a voter-facing id. */
  seatId: string;
  /** The holder, or null while the seat is unassigned. */
  studyIdentity: string | null;
  /** The planned ballots of this seat, copied from its SeatPlan. */
  ballots: readonly ScheduledBallot[];
  status: SeatStatus;
  /** The `now` argument of the request that assigned the seat, or null while unassigned. */
  assignedAt: number | null;
}

/** The state after a seat request and the seat that the identity holds. */
export interface SeatRequestResult {
  state: RoundState;
  seat: SeatState;
}

/**
 * Seeds a round with one open, unassigned seat per SeatPlan, in schedule order and with no
 * ballots. The seatId is `seat-<seatIndex>`: a seat id is server-side and stable, and the
 * schedule index is already unique, so no IdSource or generator is needed. The input schedule
 * is copied, never kept.
 */
export function createRoundState(schedule: SeatSchedule): RoundState {
  return {
    ballots: [],
    seats: schedule.seats.map((plan) => ({
      seatId: `seat-${plan.seatIndex}`,
      studyIdentity: null,
      ballots: plan.ballots.map((b) => ({ workflowIndex: b.workflowIndex, taskIndex: b.taskIndex })),
      status: 'open' as const,
      assignedAt: null,
    })),
  };
}

function invalid(message: string, field: string, reason: string): { ok: false; error: EngineError } {
  return { ok: false, error: engineError('ValidationError', message, { field, reason }) };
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
