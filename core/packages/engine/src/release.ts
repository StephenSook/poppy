import { engineError } from './errors.js';
import type { EngineError } from './errors.js';
import type { RoundState } from './ballots.js';
import { finalRoundStatus, isRoundComplete } from './complete.js';
import { checkFrozenState, markVerified } from './verified.js';
import type { SeatState } from './seats.js';
import type { Result } from './types.js';

/** The state after a replacement and the new Replacement_Seat. */
export interface ReplacementResult {
  readonly state: RoundState;
  readonly seat: SeatState;
}

function invalid(message: string, field: string): { ok: false; error: EngineError } {
  return { ok: false, error: engineError('ValidationError', message, { field, reason: 'invalid' }) };
}

function seatError(message: string, field: string, reason: string): { ok: false; error: EngineError } {
  return { ok: false, error: engineError('SeatError', message, { field, reason }) };
}

function isFinite(n: unknown): n is number {
  return typeof n === 'number' && Number.isFinite(n);
}

/**
 * True when an open, assigned seat must be released for lateness: it has a Seat_Deadline, `now`
 * is at or after it, and its counted ballots were not all recorded before it (Requirement 12.2).
 * A seat with no stored deadline is never released for lateness.
 */
function isLate(state: RoundState, seat: SeatState, now: number): boolean {
  if (seat.status !== 'open' || seat.studyIdentity === null || seat.seatDeadline === undefined) return false;
  const deadline = seat.seatDeadline;
  if (now < deadline) return false;
  const castInTime = state.ballots.filter(
    (r) => r.ballot.seatId === seat.seatId && r.ballot.evidenceClass === 'counted' && r.recordedAt < deadline,
  ).length;
  return castInTime < seat.ballots.length;
}

/**
 * The sweep run before an operation (Requirements 12.1, 12.2). It releases:
 * - every `excluded` seat (12.1). Its exclusion record in `state.exclusions` is kept;
 * - every open, assigned seat whose stored Seat_Deadline is at or before `now` and whose counted
 *   ballots were not all recorded before that deadline (12.2).
 *
 * A released seat has status `released`, so it is never a Filled_Seat (12.8) and every later
 * counted ballot for it is rejected by `recordSeatBallot` with `seat-not-open` (12.10). Its
 * ballots are kept, not changed or removed. An open seat whose ballots were all cast in time is
 * left for `closeSeat`. Filled and released seats are not touched.
 *
 * A complete or closed round releases no seat (12.11): it is returned unchanged, the same object,
 * before any sweep. Making such a round reject later changes is not done here.
 *
 * It then applies the round close (8.10, 8.13): when `now` is at or after the state's
 * `roundDeadline` and the round is not complete, the returned state has `closed: true`. In the
 * call that closes the round the sweep uses `min(now, roundDeadline)` as its cutoff, so a seat
 * whose Seat_Deadline is after the Round_Deadline is not released, even when `now` is later. A
 * complete round is never closed.
 *
 * `now` is an argument and no clock is read. When nothing is released or closed the input state is
 * returned unchanged. The input state is never changed. The state must come from the engine or
 * from `restoreRoundState`, else a ValidationError with reason `state-not-frozen`.
 */
export function advance(state: RoundState, now: number): Result<RoundState, EngineError> {
  const notFrozen = checkFrozenState(state);
  if (notFrozen !== null) return notFrozen;
  if (!isFinite(now)) return invalid('now must be a finite number.', 'now');

  // Requirement 12.11: a complete or closed round releases no seat and is returned as is.
  if (finalRoundStatus(state) !== null) return { ok: true, value: state };

  // When this call closes the round, only deadlines at or before the Round_Deadline release.
  const closing = now >= state.roundDeadline;
  const cutoff = closing ? Math.min(now, state.roundDeadline) : now;

  let changed = false;
  const seats = state.seats.map((s) => {
    if (s.status === 'excluded' || isLate(state, s, cutoff)) {
      changed = true;
      return Object.freeze({ ...s, status: 'released' as const });
    }
    return s;
  });
  const next: RoundState = changed ? Object.freeze({ ...state, seats: Object.freeze(seats) }) : state;

  // The round close (Requirements 8.10, 8.13): at or after the Round_Deadline a round that is not
  // complete is closed. A complete round is never closed, so it stays complete.
  const closes =
    next.closed !== true &&
    now >= next.roundDeadline &&
    !isRoundComplete(next);
  if (closes) return { ok: true, value: markVerified(Object.freeze({ ...next, closed: true as const })) };
  if (!changed) return { ok: true, value: state };
  return { ok: true, value: markVerified(next) };
}

/**
 * Gives the ballot schedule of one Released_Seat to exactly one new Replacement_Seat
 * (Requirements 12.3 to 12.7).
 *
 * The new seat is `open`, held by `studyIdentity`, assigned at `now`, has the caller's
 * `seatDeadline` (12.6), records `replacesSeatId`, and holds the same planned ballots, entry for
 * entry and in order (12.3). It is appended to `state.seats`, and from then on every seat rule
 * applies to it as to any other seat (12.7), including release by `advance`. Its seat id is the
 * released seat's id with `-r` appended, so it is stable and server-side.
 *
 * Errors, checked in this order:
 * - a state not built by the engine: ValidationError, reason `state-not-frozen`, then a `now`
 *   that is not finite (both from `advance`);
 * - an empty or non-string identity, or a `seatDeadline` that is not finite:
 *   ValidationError with `{ field, reason: 'invalid' }`;
 * - SeatError `{ field: 'seat', reason }`: `seat-not-found`, `seat-not-released` and
 *   `already-replaced` (a second replacement of one seat, 12.3), and `seat-id-taken` when the
 *   derived id already exists;
 * - SeatError `{ field: 'studyIdentity', reason: 'identity-already-seated' }` when the identity
 *   holds or held any seat in the round, released ones included (12.4, 12.5).
 *
 * No error detail holds the identity. The input state is never changed. `advance(state, now)` runs
 * first and the rest works on its result, so a seat past its stored deadline is already released
 * and can be replaced. The returned state includes that release.
 */
export function createReplacementSeat(
  input: RoundState,
  releasedSeatId: string,
  studyIdentity: string,
  seatDeadline: number,
  now: number,
): Result<ReplacementResult, EngineError> {
  const advanced = advance(input, now);
  if (!advanced.ok) return advanced;
  const state = advanced.value;
  // Requirements 8.14, 12.11: no replacement once the round is complete or closed.
  const final = finalRoundStatus(state);
  if (final !== null) {
    return seatError('The round is final.', 'round', final === 'complete' ? 'round-complete' : 'round-closed');
  }
  if (typeof studyIdentity !== 'string' || studyIdentity.length === 0) {
    return invalid('studyIdentity must be a non-empty string.', 'studyIdentity');
  }
  if (!isFinite(seatDeadline)) return invalid('seatDeadline must be a finite number.', 'seatDeadline');

  const released = state.seats.find((s) => s.seatId === releasedSeatId);
  if (released === undefined) return seatError('The seat does not exist.', 'seat', 'seat-not-found');
  if (released.status !== 'released') return seatError('The seat is not released.', 'seat', 'seat-not-released');
  if (state.seats.some((s) => s.replacesSeatId === releasedSeatId)) {
    return seatError('The seat already has a replacement.', 'seat', 'already-replaced');
  }
  const seatId = `${releasedSeatId}-r`;
  if (state.seats.some((s) => s.seatId === seatId)) {
    return seatError('The replacement seat id is already in use.', 'seat', 'seat-id-taken');
  }
  if (state.seats.some((s) => s.studyIdentity === studyIdentity)) {
    return seatError(
      'The identity already holds or held a seat in this round.',
      'studyIdentity',
      'identity-already-seated',
    );
  }

  const seat: SeatState = Object.freeze({
    seatId,
    studyIdentity,
    ballots: released.ballots,
    status: 'open' as const,
    assignedAt: now,
    seatDeadline,
    replacesSeatId: releasedSeatId,
  });
  const seats = Object.freeze([...state.seats, seat]);
  return { ok: true, value: { state: markVerified(Object.freeze({ ...state, seats })), seat } };
}
