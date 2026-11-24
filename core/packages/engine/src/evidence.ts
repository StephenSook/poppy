import type { EngineError } from './errors.js';
import type { RecordedBallot, RoundState } from './ballots.js';
import { checkFrozenState } from './verified.js';
import type { Result } from './types.js';

/**
 * The ballots a Verdict may be computed from. Each is a Counted_Ballot of a Filled_Seat, in
 * history order. No judge or guest ballot is here, and no ballot of an open, released or
 * excluded seat.
 */
export interface VerdictBallots {
  readonly ballots: readonly RecordedBallot[];
}

/**
 * Filters the ballot history down to the Verdict input (Requirements 6.2, 6.3, 6.4, 12.9).
 *
 * A ballot is kept only when its evidenceClass is `counted` and its seat exists in the state
 * with status `filled`. So these are all left out: `judge` and `guest` ballots (practice, 6.3),
 * ballots of an `open` seat that is not yet a Filled_Seat, ballots of a `released` seat (12.9),
 * ballots of an `excluded` seat (7.4), and ballots whose seat is not in the state. Because
 * practice ballots never reach this list, they cannot change a listing (6.4).
 *
 * Pure. The state is not changed and the stored records are returned as they are, in order.
 * The state must come from the engine or from `restoreRoundState`, else a ValidationError with
 * reason `state-not-frozen`. This is not the Verdict gate: it does not check that the round is
 * complete, and it computes no Verdict.
 */
export function selectVerdictBallots(state: RoundState): Result<VerdictBallots, EngineError> {
  const notFrozen = checkFrozenState(state);
  if (notFrozen !== null) return notFrozen;
  const filled = new Set<string>();
  for (const seat of state.seats) if (seat.status === 'filled') filled.add(seat.seatId);
  const ballots = state.ballots.filter(
    (r) => r.ballot.evidenceClass === 'counted' && filled.has(r.ballot.seatId),
  );
  return { ok: true, value: Object.freeze({ ballots: Object.freeze(ballots) }) };
}
