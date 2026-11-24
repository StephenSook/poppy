import { engineError } from './errors.js';
import type { EngineError } from './errors.js';
import type { RoundState, VerdictRequestRecord } from './ballots.js';
import { selectVerdictBallots } from './evidence.js';
import { roundStatus } from './round.js';
import { advance } from './release.js';
import { markVerified } from './verified.js';
import type { Result } from './types.js';

/**
 * The result of a Verdict request: the state that holds the request record, and the record.
 * The engine is pure, so the stored record comes back in the returned state.
 */
export interface VerdictRequestResult {
  readonly state: RoundState;
  readonly record: VerdictRequestRecord;
}

/**
 * The Verdict gate (Requirements 8.4, 8.5, 8.6, 8.8, 8.12).
 *
 * - `complete` round, no earlier request: stores one request record `{ requestedAt: now, input }`
 *   in the returned state. The input is the Counted_Ballots of the Filled_Seats, which are exactly
 *   the Round_Plan's planned total when the round is complete (8.8).
 * - `complete` round with a stored record: returns that record and the same state. Nothing is
 *   computed again and `now` is not stored (8.6).
 * - `open` or `closed` round, now or later: a VerdictGateError whose details are
 *   `{ status: 'open' | 'closed' }`, a status code and never display text, an id, a choice or an
 *   Arm (8.5, 8.12). No Verdict input is computed and no record is stored.
 *
 * A state the engine did not build, or a `now` that is not finite, is the same error as in
 * `roundStatus`. The input state is never changed.
 */
export function requestVerdictInput(
  state: RoundState,
  now: number,
): Result<VerdictRequestResult, EngineError> {
  const status = roundStatus(state, now);
  if (!status.ok) return status;
  if (status.value !== 'complete') {
    return {
      ok: false,
      error: engineError('VerdictGateError', 'A Verdict can be requested only for a complete round.', {
        status: status.value,
      }),
    };
  }
  const advanced = advance(state, now);
  if (!advanced.ok) return advanced;
  const current = advanced.value;
  if (current.verdictRequest !== undefined) {
    return { ok: true, value: Object.freeze({ state: current, record: current.verdictRequest }) };
  }
  const selected = selectVerdictBallots(current);
  if (!selected.ok) return selected;
  const record: VerdictRequestRecord = Object.freeze({
    requestedAt: now,
    input: Object.freeze({ ballots: selected.value.ballots }),
  });
  const next: RoundState = markVerified(Object.freeze({ ...current, verdictRequest: record }));
  return { ok: true, value: Object.freeze({ state: next, record }) };
}
