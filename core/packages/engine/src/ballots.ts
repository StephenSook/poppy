import { engineError } from './errors.js';
import type { EngineError } from './errors.js';
import type { ExclusionRecord, ExclusionRule } from './exclusion.js';
import { isVerified, markVerified } from './verified.js';
import type { SeatState } from './seats.js';
import type { Ballot, Choice, EvidenceClass, Result, RoundPlan } from './types.js';

/** A stored ballot. The time is set once, by the call that stored it. Frozen once stored. */
export interface RecordedBallot {
  readonly ballot: Ballot;
  /** The `now` argument of the call that stored this ballot. */
  readonly recordedAt: number;
}

/**
 * The ballot history of one round, in insertion order, and its seats. Exclusion, deadlines and
 * round status are added by later tasks.
 *
 * States share records with the states they came from, so every record and array the engine
 * creates is frozen before it is returned. A change through a later state cannot reach an
 * earlier one.
 */
export interface RoundState {
  readonly ballots: readonly RecordedBallot[];
  readonly seats: readonly SeatState[];
  /**
   * The validated Round_Plan, stored by `createRoundState` and frozen with the state. It is absent
   * only on `emptyRoundState`, a state with no seats that no plan describes. `restoreRoundState`
   * requires it on any state with a seat and checks the seats against it (Requirement 12.12).
   */
  readonly plan?: Readonly<RoundPlan>;
  /**
   * The Exclusion_Rules, fixed when the round was created and frozen with it (Requirements 7.1,
   * 7.2). Absent when the round was created without a list, and then no exclusion is accepted.
   */
  readonly exclusionRules?: readonly ExclusionRule[];
  /** One record per excluded seat, in order. Absent until a seat is excluded. */
  readonly exclusions?: readonly ExclusionRecord[];
  /**
   * The Round_Deadline (Requirement 8.9), a finite number passed in when the round is created and
   * stored with it. `advance` closes a round that is not complete at or after it.
   */
  readonly roundDeadline: number;
  /** Set by `advance` when the Round_Deadline passed while the round was not complete. Final status `closed`. */
  readonly closed?: true;
  /** The one Verdict request of a complete round (Requirements 8.4, 8.6). Set by `requestVerdictInput`. */
  readonly verdictRequest?: VerdictRequestRecord;
}

/**
 * The stored Verdict request: the `now` of the request and the Verdict input it returned. A later
 * request returns this record and computes nothing new.
 */
export interface VerdictRequestRecord {
  readonly requestedAt: number;
  readonly input: { readonly ballots: readonly RecordedBallot[] };
}

/**
 * Checks a Round_Deadline: a missing value is a ValidationError with details
 * `{ field: 'roundDeadline', reason: 'missing' }`, and a value that is not a finite number one with
 * reason `invalid`. Returns null for a finite number. Internal to the package.
 */
export function checkRoundDeadline(roundDeadline: unknown): { ok: false; error: EngineError } | null {
  if (roundDeadline === undefined) return invalid('A roundDeadline is required.', 'roundDeadline', 'missing');
  if (typeof roundDeadline !== 'number' || !Number.isFinite(roundDeadline)) {
    return invalid('roundDeadline must be a finite number.', 'roundDeadline', 'invalid');
  }
  return null;
}

/**
 * A round with no ballots and no seats and the given Round_Deadline. `createRoundState` seeds
 * seats from a schedule. The deadline is checked with the same rules as in `createRoundState`.
 * The result is an engine-built state, so transitions accept it.
 */
export function emptyRoundState(roundDeadline: number): Result<RoundState, EngineError> {
  const badDeadline = checkRoundDeadline(roundDeadline);
  if (badDeadline !== null) return badDeadline;
  return {
    ok: true,
    value: markVerified(Object.freeze({ ballots: Object.freeze([]), seats: Object.freeze([]), roundDeadline })),
  };
}

const CHOICES: readonly string[] = ['left', 'right', 'tie'] satisfies readonly Choice[];
const EVIDENCE_CLASSES: readonly string[] = ['counted', 'judge', 'guest'] satisfies readonly EvidenceClass[];

const ID_FIELDS = ['ballotToken', 'pairId', 'seatId', 'taskId', 'workflowId'] as const;

function invalid(message: string, field: string, reason: string): { ok: false; error: EngineError } {
  return { ok: false, error: engineError('ValidationError', message, { field, reason }) };
}

/**
 * Records one server-side Ballot. It takes a Ballot, never a VoterBallotSubmission.
 *
 * Internal to the package: the package entry point does not export it. Callers record through
 * `recordSeatBallot`, which applies the seat rules to counted ballots before storing them.
 *
 * Returns a new state. The input state and the ballot are never changed, and a copy of the
 * ballot is stored. Extra fields on the ballot are not stored. Rejecting extra client fields
 * is the caller's job (Requirement 13.8).
 *
 * Rejected with a ValidationError (details name the field and a reason, never the value):
 * a choice that is not left, right or tie; a missing or unknown evidenceClass; an empty or
 * non-string ballotToken, pairId, seatId, taskId or workflowId; a `now` that is not finite.
 *
 * Repeat of a known ballotToken:
 * - same record: ok, and the returned state equals the input (one ballot stays stored);
 * - different choice: ConflictError, the first ballot is kept;
 * - same choice but a different pairId, seatId, taskId, workflowId or evidenceClass:
 *   ConflictError too, because it is not a retry of the stored ballot.
 * Conflict details name the field and a reason and never hold a choice.
 *
 * `now` is stored only as `recordedAt` on a newly stored ballot. No running total is kept.
 */
export function recordBallot(
  state: RoundState,
  ballot: Ballot,
  now: number,
): Result<RoundState, EngineError> {
  if (typeof ballot !== 'object' || ballot === null) {
    return invalid('A ballot is required.', 'ballot', 'missing');
  }
  const raw = ballot as unknown as Record<string, unknown>;

  for (const field of ID_FIELDS) {
    const v = raw[field];
    if (typeof v !== 'string' || v.length === 0) {
      return invalid(`${field} must be a non-empty string.`, field, v === undefined ? 'missing' : 'invalid');
    }
  }
  if (typeof raw.choice !== 'string' || !CHOICES.includes(raw.choice)) {
    return invalid('choice must be left, right or tie.', 'choice', raw.choice === undefined ? 'missing' : 'unknown');
  }
  if (typeof raw.evidenceClass !== 'string' || !EVIDENCE_CLASSES.includes(raw.evidenceClass)) {
    return invalid(
      'evidenceClass must be counted, judge or guest.',
      'evidenceClass',
      raw.evidenceClass === undefined ? 'missing' : 'unknown',
    );
  }
  if (typeof now !== 'number' || !Number.isFinite(now)) {
    return invalid('now must be a finite number.', 'now', 'invalid');
  }

  const copy: Ballot = Object.freeze({
    ballotToken: ballot.ballotToken,
    pairId: ballot.pairId,
    choice: ballot.choice,
    seatId: ballot.seatId,
    evidenceClass: ballot.evidenceClass,
    taskId: ballot.taskId,
    workflowId: ballot.workflowId,
  });

  const known = state.ballots.find((r) => r.ballot.ballotToken === copy.ballotToken);
  if (known !== undefined) {
    const first = known.ballot;
    if (first.choice !== copy.choice) {
      return {
        ok: false,
        error: engineError('ConflictError', 'The ballotToken is already recorded with a different choice.', {
          field: 'choice',
          reason: 'token-recorded-with-different-choice',
        }),
      };
    }
    if (
      first.pairId !== copy.pairId ||
      first.seatId !== copy.seatId ||
      first.taskId !== copy.taskId ||
      first.workflowId !== copy.workflowId ||
      first.evidenceClass !== copy.evidenceClass
    ) {
      return {
        ok: false,
        error: engineError('ConflictError', 'The ballotToken is already recorded with a different record.', {
          field: 'ballotToken',
          reason: 'token-recorded-with-different-record',
        }),
      };
    }
    return { ok: true, value: state };
  }

  const stored: RecordedBallot = Object.freeze({ ballot: copy, recordedAt: now });
  const next: RoundState = Object.freeze({ ...state, ballots: Object.freeze([...state.ballots, stored]) });
  // A state built from a trusted state and a frozen plain copy is trusted too. A state built
  // from any other input is not, so this internal writer cannot launder an untrusted state.
  if (isVerified(state)) markVerified(next);
  return { ok: true, value: next };
}
