import { engineError } from './errors.js';
import type { EngineError } from './errors.js';
import type { RecordedBallot, RoundState } from './ballots.js';
import { validateExclusionRules } from './exclusion.js';
import type { ExclusionRecord, ExclusionRule } from './exclusion.js';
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

/**
 * Reads one own property as a plain data value. A getter or setter is refused, so a value cannot
 * change between the check and the copy. A missing own property reads as undefined.
 */
function dataValue(target: object, key: string, field: string): unknown {
  const d = Object.getOwnPropertyDescriptor(target, key);
  if (d === undefined) return undefined;
  if (!('value' in d)) throw new Invalid(field, 'accessor-property');
  return d.value;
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

/**
 * Copies an array slot by slot into a fresh frozen array. A missing slot (a hole or a short
 * length) is refused with `missing-array-slot`, and an accessor slot with `accessor-property`.
 */
function copyArray<T>(value: unknown, field: string, copy: (item: unknown) => T): readonly T[] {
  if (!Array.isArray(value)) throw new Invalid(field, 'not-an-array');
  const length = dataValue(value, 'length', field);
  if (typeof length !== 'number' || !Number.isSafeInteger(length) || length < 0) {
    throw new Invalid(field, 'not-an-array');
  }
  const out: T[] = [];
  for (let i = 0; i < length; i++) {
    const d = Object.getOwnPropertyDescriptor(value, String(i));
    if (d === undefined) throw new Invalid(field, 'missing-array-slot');
    if (!('value' in d)) throw new Invalid(field, 'accessor-property');
    out.push(copy(d.value));
  }
  return Object.freeze(out);
}

function object(value: unknown, field: string): Record<string, unknown> {
  if (!isRecord(value)) throw new Invalid(field, 'not-an-object');
  return value;
}

function copyBallot(value: unknown): Ballot {
  const raw = object(value, 'ballots.ballot');
  const read = (key: string): unknown => dataValue(raw, key, `ballots.ballot.${key}`);
  const ids = {} as Record<(typeof BALLOT_ID_FIELDS)[number], string>;
  for (const f of BALLOT_ID_FIELDS) ids[f] = nonEmptyString(read(f), `ballots.ballot.${f}`);
  return Object.freeze({
    ballotToken: ids.ballotToken,
    pairId: ids.pairId,
    choice: oneOf<Choice>(read('choice'), CHOICES, 'ballots.ballot.choice'),
    seatId: ids.seatId,
    evidenceClass: oneOf<EvidenceClass>(read('evidenceClass'), EVIDENCE_CLASSES, 'ballots.ballot.evidenceClass'),
    taskId: ids.taskId,
    workflowId: ids.workflowId,
  });
}

function copyRecorded(value: unknown): RecordedBallot {
  const raw = object(value, 'ballots');
  const ballot = copyBallot(dataValue(raw, 'ballot', 'ballots.ballot'));
  return Object.freeze({
    ballot,
    recordedAt: finiteNumber(dataValue(raw, 'recordedAt', 'ballots.recordedAt'), 'ballots.recordedAt'),
  });
}

function copyEntry(value: unknown): SeatScheduleEntry {
  const raw = object(value, 'seats.ballots');
  const read = (key: string): unknown => dataValue(raw, key, `seats.ballots.${key}`);
  return Object.freeze({
    workflowIndex: index(read('workflowIndex'), 'seats.ballots.workflowIndex'),
    taskIndex: index(read('taskIndex'), 'seats.ballots.taskIndex'),
    workflowId: nonEmptyString(read('workflowId'), 'seats.ballots.workflowId'),
    taskId: nonEmptyString(read('taskId'), 'seats.ballots.taskId'),
  });
}

function copySeat(value: unknown): SeatState {
  const raw = object(value, 'seats');
  const read = (key: string): unknown => dataValue(raw, key, `seats.${key}`);
  const seatId = nonEmptyString(read('seatId'), 'seats.seatId');
  const identity = read('studyIdentity');
  const studyIdentity = identity === null ? null : nonEmptyString(identity, 'seats.studyIdentity');
  const ballots = copyArray(read('ballots'), 'seats.ballots', copyEntry);
  const status = oneOf<SeatStatus>(read('status'), SEAT_STATUSES, 'seats.status');
  const assignedAt = read('assignedAt');
  return Object.freeze({
    seatId,
    studyIdentity,
    ballots,
    status,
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
 * Only plain data is copied. Each known field is read once, as an own data property; a getter or
 * setter is refused with reason `accessor-property`. The ballots, the seats and each seat's
 * scheduled entries are copied slot by slot into fresh arrays, and a missing slot (an array hole)
 * is refused with reason `missing-array-slot`. Two seats with the same seatId are refused with
 * details `{ field: 'seats.seatId', reason: 'duplicate-seat-id' }`.
 *
 * The result is a deep copy that holds only the known fields, and every record and array in it
 * is frozen. The input is never kept or changed.
 *
 * Transitions accept only a state returned by `restoreRoundState` or built by an engine function
 * (`emptyRoundState`, `createRoundState`, `requestSeat`, `recordSeatBallot`). Any other state,
 * even a deeply frozen one, is refused with reason `state-not-frozen`.
 */
export function restoreRoundState(value: unknown): Result<RoundState, EngineError> {
  try {
    const raw = object(value, 'state');
    const ballots = copyArray(dataValue(raw, 'ballots', 'ballots'), 'ballots', copyRecorded);
    const seats = copyArray(dataValue(raw, 'seats', 'seats'), 'seats', copySeat);
    const seatIds = new Set(seats.map((s) => s.seatId));
    if (seatIds.size !== seats.length) throw new Invalid('seats.seatId', 'duplicate-seat-id');
    const rulesRaw = dataValue(raw, 'exclusionRules', 'exclusionRules');
    const exclusionsRaw = dataValue(raw, 'exclusions', 'exclusions');
    const extra: { exclusionRules?: readonly ExclusionRule[]; exclusions?: readonly ExclusionRecord[] } = {};
    if (rulesRaw !== undefined) {
      const checked = validateExclusionRules(copyArray(rulesRaw, 'exclusionRules', (r) => r));
      if (!checked.ok) {
        throw new Invalid(String(checked.error.details.field), String(checked.error.details.reason));
      }
      extra.exclusionRules = checked.value;
    }
    if (exclusionsRaw !== undefined) {
      extra.exclusions = copyArray(exclusionsRaw, 'exclusions', (item) => {
        const rec = object(item, 'exclusions');
        return Object.freeze({
          seatId: nonEmptyString(dataValue(rec, 'seatId', 'exclusions.seatId'), 'exclusions.seatId'),
          ruleId: nonEmptyString(dataValue(rec, 'ruleId', 'exclusions.ruleId'), 'exclusions.ruleId'),
        });
      });
    }
    return { ok: true, value: markVerified(Object.freeze({ ballots, seats, ...extra })) };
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
 * The states transitions trust: those returned by `restoreRoundState` and those built by engine
 * functions from frozen records of plain data. There is no structural fallback, because a frozen
 * object can still hold a getter whose value changes.
 */
const verified = new WeakSet<object>();

/** Records a state that the engine built itself. Returns it. Internal to the package. */
export function markVerified<T extends RoundState>(state: T): T {
  verified.add(state);
  return state;
}

/** True when the state was built by the engine or returned by `restoreRoundState`. */
export function isVerified(state: unknown): boolean {
  return typeof state === 'object' && state !== null && verified.has(state);
}

/**
 * Returns a ValidationError with reason `state-not-frozen` unless the state was built by the
 * engine or returned by `restoreRoundState`. Every transition calls it first.
 */
export function checkFrozenState(state: unknown): { ok: false; error: EngineError } | null {
  if (isVerified(state)) return null;
  return {
    ok: false,
    error: engineError('ValidationError', 'The round state must be restored or produced by the engine.', {
      field: 'state',
      reason: 'state-not-frozen',
    }),
  };
}
