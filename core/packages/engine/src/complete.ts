import type { RoundState } from './ballots.js';

/**
 * True when every Active_Seat of the round is a Filled_Seat (Requirement 8.1).
 *
 * A seat is covered when it is `filled`, or when it is `released` and another seat took over its
 * schedule (it then has a replacement and is not an Active_Seat). A released seat with no
 * replacement yet still owes its ballots, so it keeps the round incomplete. An unassigned or open
 * seat, and an excluded seat, are not filled. A round with no seat is never complete.
 *
 * It reads the state as given. Callers run `advance` first so releases are applied.
 */
export function isRoundComplete(state: RoundState): boolean {
  if (state.seats.length === 0) return false;
  return state.seats.every(
    (s) => s.status === 'filled' || (s.status === 'released' && state.seats.some((r) => r.replacesSeatId === s.seatId)),
  );
}
