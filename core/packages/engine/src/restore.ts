import { engineError } from './errors.js';
import type { EngineError } from './errors.js';
import type { RecordedBallot, RoundState } from './ballots.js';
import type { SeatScheduleEntry, SeatState, SeatStatus } from './seats.js';
import type { Ballot, Choice, EvidenceClass, Result } from './types.js';

const CHOICES: readonly string[] = ['left', 'right', 'tie'] satisfies readonly Choice[];
const EVIDENCE_CLASSES: readonly string[] = ['counted', 'judge', 'guest'] satisfies readonly EvidenceClass[];
const SEAT_STATUSES: readonly string[] = ['open', 'filled', 'excluded', 'released'] satisfies readonly SeatStatus[];
const BALLOT_ID_FIELDS = ['ballotToken', 'pairId', 'seatId', 'taskId', 'workflowId'] as const;

class Invalid {
  constructor(
    readonly field: string,
    readonly reason: string,
  ) {}
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.length === 0) throw new Invalid(field, 'not-a-non-empty-string');
  return value;
}

function finiteNumber(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Invalid(field, 'not-a-finite-number');
  return value;
}

function index(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Invalid(field, 'not-an-index');
  }
  return value;
}

function oneOf<T extends string>(value: unknown, allowed: readonly string[], field: string): T {
  if (typeof value !== 'string' || !allowed.includes(value)) throw new Invalid(field, 'unknown');
  return value as T;
}

function array(value: unknown, field: string): readonly unknown[] {
  if (!Array.isArray(value)) throw new Invalid(field, 'not-an-array');
  return value;
}

function object(value: unknown, field: string): Record<string, unknown> {
  if (!isRecord(value)) throw new Invalid(field, 'not-an-object');
  return value;
}

function copyBallot(value: unknown): Ballot {
  const raw = object(value, 'ballots.ballot');
  const ids = {} as Record<(typeof BALLOT_ID_FIELDS)[number], string>;
  for (const f of BALLOT_ID_FIELDS) ids[f] = nonEmptyString(raw[f], `ballots.ballot.${f}`);
  return Object.freeze({
    ballotToken: ids.ballotToken,
    pairId: ids.pairId,
    choice: oneOf<Choice>(raw['choice'], CHOICES, 'ballots.ballot.choice'),
    seatId: ids.seatId,
    evidenceClass: oneOf<EvidenceClass>(raw['evidenceClass'], EVIDENCE_CLASSES, 'ballots.ballot.evidenceClass'),
    taskId: ids.taskId,
    workflowId: ids.workflowId,
  });
}

function copyRecorded(value: unknown): RecordedBallot {
  const raw = object(value, 'ballots');
  const ballot = copyBallot(raw['ballot']);
  return Object.freeze({ ballot, recordedAt: finiteNumber(raw['recordedAt'], 'ballots.recordedAt') });
}

function copyEntry(value: unknown): SeatScheduleEntry {
  const raw = object(value, 'seats.ballots');
  return Object.freeze({
    workflowIndex: index(raw['workflowIndex'], 'seats.ballots.workflowIndex'),
    taskIndex: index(raw['taskIndex'], 'seats.ballots.taskIndex'),
    workflowId: nonEmptyString(raw['workflowId'], 'seats.ballots.workflowId'),
    taskId: nonEmptyString(raw['taskId'], 'seats.ballots.taskId'),
  });
}

function copySeat(value: unknown): SeatState {
  const raw = object(value, 'seats');
  const identity = raw['studyIdentity'];
  const assignedAt = raw['assignedAt'];
  return Object.freeze({
    seatId: nonEmptyString(raw['seatId'], 'seats.seatId'),
    studyIdentity: identity === null ? null : nonEmptyString(identity, 'seats.studyIdentity'),
    ballots: Object.freeze(array(raw['ballots'], 'seats.ballots').map(copyEntry)),
    status: oneOf<SeatStatus>(raw['status'], SEAT_STATUSES, 'seats.status'),
    assignedAt: assignedAt === null ? null : finiteNumber(assignedAt, 'seats.assignedAt'),
  });
}

/**
 * Rebuilds a RoundState from a stored value, for example one parsed from JSON.
 *
 * The full shape is validated: the state, every recorded ballot and its Ballot (the five id
 * fields non-empty strings, a known choice and evidenceClass, a finite recordedAt), and every
 * seat (a non-empty seatId, a non-empty studyIdentity or null, a known status, a finite
 * assignedAt or null, and scheduled entries with index positions and non-empty ids). A bad value
 * is a ValidationError with details `{ field, reason }`, where field is a path such as
 * `seats.status`, and never the value itself.
 *
 * The result is a deep copy that holds only the known fields, and every record and array in it
 * is frozen. The input is never kept or changed.
 *
 * Transitions accept only a frozen state. Callers must pass a state returned by
 * `restoreRoundState` or by another engine function; any other state is refused with reason
 * `state-not-frozen`.
 */
export function restoreRoundState(value: unknown): Result<RoundState, EngineError> {
  try {
    const raw = object(value, 'state');
    const ballots = Object.freeze(array(raw['ballots'], 'ballots').map(copyRecorded));
    const seats = Object.freeze(array(raw['seats'], 'seats').map(copySeat));
    return { ok: true, value: markVerified(Object.freeze({ ballots, seats })) };
  } catch (e) {
    if (!(e instanceof Invalid)) throw e;
    return {
      ok: false,
      error: engineError('ValidationError', 'The stored round state is not valid.', {
        field: e.field,
        reason: e.reason,
      }),
    };
  }
}

/**
 * States known to be deeply frozen: those that passed the full check, and those the engine built
 * from such a state. A frozen state cannot change, so the memo never goes stale, and it changes
 * no result; it only saves repeating the deep walk on every transition.
 */
const verified = new WeakSet<object>();

/** Records a state the engine built from a verified state and frozen records. Returns it. */
export function markVerified<T extends RoundState>(state: T): T {
  verified.add(state);
  return state;
}

/**
 * Returns a ValidationError with reason `state-not-frozen` unless the state, its ballot history,
 * each recorded ballot and Ballot, its seats, each seat and each scheduled entry are frozen.
 * Every transition calls it first.
 */
export function checkFrozenState(state: unknown): { ok: false; error: EngineError } | null {
  if (typeof state === 'object' && state !== null && verified.has(state)) return null;
  const frozen = (v: unknown): boolean => typeof v === 'object' && v !== null && Object.isFrozen(v);
  const s = state as RoundState;
  const ok =
    frozen(s) &&
    frozen(s.ballots) &&
    frozen(s.seats) &&
    Array.isArray(s.ballots) &&
    Array.isArray(s.seats) &&
    s.ballots.every((r) => frozen(r) && frozen(r.ballot)) &&
    s.seats.every((seat) => frozen(seat) && frozen(seat.ballots) && seat.ballots.every(frozen));
  if (ok) {
    verified.add(s);
    return null;
  }
  return {
    ok: false,
    error: engineError('ValidationError', 'The round state must be restored or produced by the engine.', {
      field: 'state',
      reason: 'state-not-frozen',
    }),
  };
}
