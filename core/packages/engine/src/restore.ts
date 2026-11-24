import { engineError } from './errors.js';
import type { EngineError } from './errors.js';
import type { RecordedBallot, RoundState, VerdictRequestRecord } from './ballots.js';
import { isRoundComplete } from './complete.js';
import { selectVerdictBallots } from './evidence.js';
import { validateExclusionRules } from './exclusion.js';
import type { ExclusionRecord, ExclusionRule } from './exclusion.js';
import type { SeatScheduleEntry, SeatState, SeatStatus } from './seats.js';
import { markVerified } from './verified.js';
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

function sameEntry(a: SeatScheduleEntry, b: SeatScheduleEntry): boolean {
  return (
    a.workflowIndex === b.workflowIndex &&
    a.taskIndex === b.taskIndex &&
    a.workflowId === b.workflowId &&
    a.taskId === b.taskId
  );
}

function pairKey(workflowId: string, taskId: string): string {
  return JSON.stringify([workflowId, taskId]);
}

/**
 * Refuses a state that the engine could never produce, though each part has a valid shape. Every
 * Invalid names a field and a reason, never an id or a value.
 */
function checkConsistency(
  ballots: readonly RecordedBallot[],
  seats: readonly SeatState[],
  roundDeadline: number,
): void {
  const tokens = new Set<string>();
  for (const r of ballots) {
    if (tokens.has(r.ballot.ballotToken)) throw new Invalid('ballots.ballotToken', 'duplicate-ballot-token');
    tokens.add(r.ballot.ballotToken);
  }

  const byId = new Map<string, SeatState>(seats.map((s) => [s.seatId, s]));
  const scheduleLength = seats.length === 0 ? 0 : (seats[0] as SeatState).ballots.length;
  for (const s of seats) {
    if (s.ballots.length === 0) throw new Invalid('seats.ballots', 'empty-schedule');
    if (s.ballots.length !== scheduleLength) throw new Invalid('seats.ballots', 'schedule-length-mismatch');
  }

  // Counted ballots per seat and per (workflowId, taskId) entry.
  const used = new Map<string, Map<string, number>>();
  const countedPerSeat = new Map<string, number>();
  for (const r of ballots) {
    const b = r.ballot;
    if (b.evidenceClass !== 'counted') continue;
    const seat = byId.get(b.seatId);
    if (seat === undefined) throw new Invalid('ballots.seatId', 'seat-not-found');
    if (seat.studyIdentity === null) throw new Invalid('ballots.seatId', 'seat-not-assigned');
    // The live writer refuses a ballot at or after either deadline.
    if (
      r.recordedAt >= roundDeadline ||
      (seat.seatDeadline !== undefined && r.recordedAt >= seat.seatDeadline)
    ) {
      throw new Invalid('ballots.recordedAt', 'after-deadline');
    }
    const perSeat = used.get(b.seatId) ?? new Map<string, number>();
    used.set(b.seatId, perSeat);
    const key = pairKey(b.workflowId, b.taskId);
    const n = (perSeat.get(key) ?? 0) + 1;
    perSeat.set(key, n);
    countedPerSeat.set(b.seatId, (countedPerSeat.get(b.seatId) ?? 0) + 1);
    const scheduled = seat.ballots.filter((e) => pairKey(e.workflowId, e.taskId) === key).length;
    if (n > scheduled) throw new Invalid('ballots', 'not-in-seat-schedule');
  }

  const replaced = new Set<string>();
  const position = new Map<string, number>(seats.map((s, i) => [s.seatId, i]));
  for (const [at, s] of seats.entries()) {
    if (s.studyIdentity === null && s.status !== 'open') throw new Invalid('seats.status', 'unassigned-seat-not-open');
    // Each counted ballot used a distinct scheduled entry, so a full count covers the schedule.
    if (s.status === 'filled' && (countedPerSeat.get(s.seatId) ?? 0) !== s.ballots.length) {
      throw new Invalid('seats.status', 'filled-seat-incomplete');
    }
    if (s.replacesSeatId !== undefined) {
      const origin = byId.get(s.replacesSeatId);
      if (origin === undefined) throw new Invalid('seats.replacesSeatId', 'seat-not-found');
      // The engine appends a replacement after the seat it replaces, so a link never points forward or at itself.
      if ((position.get(s.replacesSeatId) ?? Infinity) >= at) {
        throw new Invalid('seats.replacesSeatId', 'not-an-earlier-seat');
      }
      if (origin.status !== 'released') throw new Invalid('seats.replacesSeatId', 'seat-not-released');
      if (replaced.has(s.replacesSeatId)) throw new Invalid('seats.replacesSeatId', 'duplicate-replacement');
      replaced.add(s.replacesSeatId);
      // createReplacementSeat always names a replacement `${releasedSeatId}-r`, so an original
      // seat cannot pose as a replacement.
      if (s.seatId !== `${s.replacesSeatId}-r`) throw new Invalid('seats.replacesSeatId', 'not-a-replacement-id');
      if (origin.ballots.length !== s.ballots.length || !s.ballots.every((e, i) => sameEntry(e, origin.ballots[i] as SeatScheduleEntry))) {
        throw new Invalid('seats.ballots', 'replacement-schedule-mismatch');
      }
    } else if (s.seatId.endsWith('-r') && byId.has(s.seatId.slice(0, -2))) {
      // A seat named like the replacement of a stored seat must carry the link.
      throw new Invalid('seats.replacesSeatId', 'not-a-replacement-id');
    }
  }
}

function sameRecorded(a: RecordedBallot, b: RecordedBallot | undefined): boolean {
  if (b === undefined || a.recordedAt !== b.recordedAt) return false;
  return (
    a.ballot.ballotToken === b.ballot.ballotToken &&
    a.ballot.pairId === b.ballot.pairId &&
    a.ballot.choice === b.ballot.choice &&
    a.ballot.seatId === b.ballot.seatId &&
    a.ballot.evidenceClass === b.ballot.evidenceClass &&
    a.ballot.taskId === b.ballot.taskId &&
    a.ballot.workflowId === b.ballot.workflowId
  );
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
  const seatDeadline = read('seatDeadline');
  const replacesSeatId = read('replacesSeatId');
  const seat: { -readonly [K in keyof SeatState]: SeatState[K] } = {
    seatId,
    studyIdentity,
    ballots,
    status,
    assignedAt: assignedAt === null ? null : finiteNumber(assignedAt, 'seats.assignedAt'),
  };
  if (seatDeadline !== undefined) seat.seatDeadline = finiteNumber(seatDeadline, 'seats.seatDeadline');
  // An assigned seat must carry its stored Seat_Deadline, which `closeSeat` and `advance` rely on.
  if (studyIdentity !== null && seat.seatDeadline === undefined) throw new Invalid('seats.seatDeadline', 'missing');
  if (replacesSeatId !== undefined) seat.replacesSeatId = nonEmptyString(replacesSeatId, 'seats.replacesSeatId');
  return Object.freeze(seat);
}

/**
 * Rebuilds a RoundState from a stored value, for example one parsed from JSON.
 *
 * The full shape is validated: the state, every recorded ballot and its Ballot (the five id
 * fields non-empty strings, a known choice and evidenceClass, a finite recordedAt), and every
 * seat (a non-empty seatId, a non-empty studyIdentity or null, a known status, a finite
 * assignedAt or null, a finite seatDeadline on every assigned seat (a missing one is refused with
 * `{ field: 'seats.seatDeadline', reason: 'missing' }`, a non-finite one with reason
 * `not-a-finite-number`), and scheduled entries with index positions and non-empty ids), and a finite
 * `roundDeadline`, which is required: a missing or non-finite one is refused with details
 * `{ field: 'roundDeadline', reason: 'not-a-finite-number' }`. A bad value
 * is a ValidationError with details `{ field, reason }`, where field is a path such as
 * `seats.status`, and never the value itself.
 *
 * Only plain data is copied. Each known field is read once, as an own data property; a getter or
 * setter is refused with reason `accessor-property`. The ballots, the seats and each seat's
 * scheduled entries are copied slot by slot into fresh arrays, and a missing slot (an array hole)
 * is refused with reason `missing-array-slot`. Two seats with the same seatId are refused with
 * details `{ field: 'seats.seatId', reason: 'duplicate-seat-id' }`.
 *
 * Each exclusion rule is copied through the same own-data-property check, so a getter on a rule
 * field is refused with reason `accessor-property` and is never called.
 *
 * A state the engine could never produce is refused, with a field and a reason and never an id:
 * two ballots with one ballotToken (`ballots.ballotToken`, `duplicate-ballot-token`); a seat with
 * an empty schedule (`seats.ballots`, `empty-schedule`) or a schedule of another length than the
 * first seat's (`schedule-length-mismatch`); an unassigned seat that is not open
 * (`seats.status`, `unassigned-seat-not-open`); a counted ballot whose seat is missing
 * (`ballots.seatId`, `seat-not-found`) or unassigned (`seat-not-assigned`, so an unassigned seat can
 * hold no counted ballot), or that has no unused
 * scheduled entry in its seat (`ballots`, `not-in-seat-schedule`); a filled seat whose counted
 * ballots do not cover its schedule (`seats.status`, `filled-seat-incomplete`); and a
 * `replacesSeatId` that names no seat (`seat-not-found`), a seat that is not released
 * (`seat-not-released`), a seat that comes later in the stored array or is the seat itself
 * (`not-an-earlier-seat`, so no cycle exists), a seat that has another replacement
 * (`duplicate-replacement`), a replacement whose seatId is not `replacesSeatId + '-r'`
 * (`not-a-replacement-id`, the id `createReplacementSeat` gives, so an original seat cannot pose
 * as a replacement), or a seat with another schedule (`seats.ballots`,
 * `replacement-schedule-mismatch`). A seat whose seatId is another stored seat's id + `-r` but
 * that has no `replacesSeatId` is refused with the same field and reason. A counted ballot whose
 * `recordedAt` is at or after its seat's
 * `seatDeadline` or at or after the `roundDeadline` is refused with `{ field: 'ballots.recordedAt',
 * reason: 'after-deadline' }`.
 *
 * A stored `verdictRequest` is accepted only for the restored state itself: the round must be
 * complete and not closed, else `{ field: 'verdictRequest', reason: 'round-not-complete' }`, and
 * its `input.ballots` must equal `selectVerdictBallots(state)` (same records, same order), else
 * `{ field: 'verdictRequest.input', reason: 'input-mismatch' }` (Requirement 8.8).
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
    const extra: {
      exclusionRules?: readonly ExclusionRule[];
      exclusions?: readonly ExclusionRecord[];
      closed?: true;
      verdictRequest?: VerdictRequestRecord;
    } = {};
    // The Round_Deadline is required, so a missing or non-finite value is refused.
    const roundDeadline = finiteNumber(dataValue(raw, 'roundDeadline', 'roundDeadline'), 'roundDeadline');
    const closedRaw = dataValue(raw, 'closed', 'closed');
    if (closedRaw !== undefined) {
      if (closedRaw !== true) throw new Invalid('closed', 'unknown');
      extra.closed = true;
    }
    const requestRaw = dataValue(raw, 'verdictRequest', 'verdictRequest');
    if (requestRaw !== undefined) {
      const rec = object(requestRaw, 'verdictRequest');
      const requestedAt = finiteNumber(
        dataValue(rec, 'requestedAt', 'verdictRequest.requestedAt'),
        'verdictRequest.requestedAt',
      );
      const input = object(dataValue(rec, 'input', 'verdictRequest.input'), 'verdictRequest.input');
      const inputBallots = copyArray(
        dataValue(input, 'ballots', 'verdictRequest.input.ballots'),
        'verdictRequest.input.ballots',
        copyRecorded,
      );
      extra.verdictRequest = Object.freeze({ requestedAt, input: Object.freeze({ ballots: inputBallots }) });
    }
    if (rulesRaw !== undefined) {
      // Each rule is copied through own data properties, so a getter is refused and never invoked.
      const plainRules = copyArray(rulesRaw, 'exclusionRules', (item) => {
        const rec = object(item, 'exclusionRules');
        return {
          id: dataValue(rec, 'id', 'exclusionRules.id'),
          kind: dataValue(rec, 'kind', 'exclusionRules.kind'),
          minMs: dataValue(rec, 'minMs', 'exclusionRules.minMs'),
        };
      });
      const checked = validateExclusionRules(plainRules);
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
    checkConsistency(ballots, seats, roundDeadline);
    const restored = markVerified(Object.freeze({ ballots, seats, roundDeadline, ...extra }));
    if (extra.verdictRequest !== undefined) {
      // A stored request must belong to this state: the round is complete and not closed, and
      // its input is exactly the Counted_Ballots that the state selects (Requirement 8.8).
      if (restored.closed === true || !isRoundComplete(restored)) {
        throw new Invalid('verdictRequest', 'round-not-complete');
      }
      const selected = selectVerdictBallots(restored);
      if (!selected.ok) throw new Invalid('verdictRequest.input', 'input-mismatch');
      const stored = extra.verdictRequest.input.ballots;
      const expected = selected.value.ballots;
      if (stored.length !== expected.length || !stored.every((r, i) => sameRecorded(r, expected[i]))) {
        throw new Invalid('verdictRequest.input', 'input-mismatch');
      }
    }
    return { ok: true, value: restored };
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
