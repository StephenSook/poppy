import type { EngineError } from './errors.js';
import type { RoundState } from './ballots.js';
import { isRoundComplete } from './complete.js';
import { advance } from './release.js';
import type { Result } from './types.js';

/**
 * Machine codes for the round status. The UI maps them to words. Neither `open` nor `closed` is
 * a loss for any workflow (Requirements 8.3, 8.11).
 */
export type RoundStatus = 'open' | 'complete' | 'closed';

/**
 * The status of the round at `now` (Requirements 8.1, 8.2, 8.10, 8.13).
 *
 * `advance(state, now)` runs first, so its errors come first (`state-not-frozen`, then a `now`
 * that is not finite), and the status is read from the state it returns:
 * - `closed` when the round was closed, that is the Round_Deadline passed while it was not complete;
 * - `complete` when every Active_Seat is a Filled_Seat. A round that completed before the
 *   Round_Deadline stays `complete` after it, because `advance` never closes a complete round;
 * - `open` otherwise.
 *
 * The Round_Deadline is stored in the state when the round is created. No clock is read.
 */
export function roundStatus(state: RoundState, now: number): Result<RoundStatus, EngineError> {
  const advanced = advance(state, now);
  if (!advanced.ok) return advanced;
  const s = advanced.value;
  if (s.closed === true) return { ok: true, value: 'closed' };
  return { ok: true, value: isRoundComplete(s) ? 'complete' : 'open' };
}
