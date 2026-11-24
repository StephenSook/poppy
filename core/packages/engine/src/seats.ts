import { engineError } from './errors.js';
import type { EngineError } from './errors.js';
import { checkRoundDeadline, recordBallot } from './ballots.js';
import { finalRoundStatus } from './complete.js';
import { decideSeatExclusion, excludeSeat, validateExclusionRules } from './exclusion.js';
import type { ExclusionRule } from './exclusion.js';
import type { RoundState } from './ballots.js';
import { advance } from './release.js';
import { MAX_TASKS_PER_WORKFLOW_PER_SEAT, validatePlan } from './plan.js';
import { markVerified } from './verified.js';
import type { ScheduledBallot, SeatSchedule } from './schedule.js';
import type { Ballot, Result, RoundPlan } from './types.js';

export type SeatStatus = 'open' | 'filled' | 'excluded' | 'released';

/** A scheduled ballot with its plan position and the real ids it resolves to. */
export interface SeatScheduleEntry extends Readonly<ScheduledBallot> {
  readonly workflowId: string;
  readonly taskId: string;
}

/**
 * One seat of a round. `seatDeadline` is set when the seat is assigned and is absent only on an
 * unassigned seat. `replacesSeatId` is set only on a Replacement_Seat.
 */
export interface SeatState {
  /** Server-side id, derived from the schedule index. It is not a voter-facing id. */
  readonly seatId: string;
  /** The holder, or null while the seat is unassigned. */
  readonly studyIdentity: string | null;
  /** The planned ballots of this seat, copied from its SeatPlan and resolved to real ids. */
  readonly ballots: readonly SeatScheduleEntry[];
  readonly status: SeatStatus;
  /** The `now` argument of the request that assigned the seat, or null while unassigned. */
  readonly assignedAt: number | null;
  /**
   * The Seat_Deadline, passed in by the caller when the seat is assigned and then fixed. Every
   * assigned seat has one. `advance` and `closeSeat` use only this stored value.
   */
  readonly seatDeadline?: number;
  /** The id of the Released_Seat whose schedule this Replacement_Seat took over. */
  readonly replacesSeatId?: string;
}

/** The state after a seat request and the seat that the identity holds. */
export interface SeatRequestResult {
  readonly state: RoundState;
  readonly seat: SeatState;
}

function invalid(message: string, field: string, reason: string): { ok: false; error: EngineError } {
  return { ok: false, error: engineError('ValidationError', message, { field, reason }) };
}

function isIndex(n: unknown): n is number {
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
}

/** One entry of the plain schedule snapshot. Values are as read, before any check. */
export interface EntrySnapshot {
  readonly workflowIndex: unknown;
  readonly taskIndex: unknown;
}

/** One seat of the snapshot. `ballots` is null when the caller's value was not an array. */
export interface SeatPlanSnapshot {
  readonly seatIndex: unknown;
  readonly ballots: readonly EntrySnapshot[] | null;
}

export interface ScheduleSnapshot {
  readonly seats: readonly SeatPlanSnapshot[];
}

/** Copies an array slot by slot. Each slot and the length are read exactly once. */
function copySlots<T>(items: readonly unknown[], copy: (item: unknown) => T): T[] {
  const length = items.length;
  const out: T[] = [];
  for (let i = 0; i < length; i++) out.push(copy(items[i]));
  return out;
}

function field(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[key] : undefined;
}

/**
 * Reads the caller's schedule once into plain data. Every later check and the built state use
 * only this snapshot. Returns null when the schedule or its seats is not an array.
 */
function snapshotSchedule(schedule: unknown): ScheduleSnapshot | null {
  const seats = field(schedule, 'seats');
  if (!Array.isArray(seats)) return null;
  return {
    seats: copySlots(seats, (plan) => {
      const seatIndex = field(plan, 'seatIndex');
      const ballots = field(plan, 'ballots');
      return {
        seatIndex,
        ballots: Array.isArray(ballots)
          ? copySlots(ballots, (b) => {
              const workflowIndex = field(b, 'workflowIndex');
              const taskIndex = field(b, 'taskIndex');
              return { workflowIndex, taskIndex };
            })
          : null,
      };
    }),
  };
}

/** Reads an id list once into a plain array, or returns null when it is not an array. */
function snapshotIds(ids: unknown): unknown[] | null {
  return Array.isArray(ids) ? copySlots(ids, (id) => id) : null;
}

function checkIds(ids: readonly unknown[] | null, length: number, field: 'workflowIds' | 'taskIds'): EngineError | null {
  const fail = (reason: string): EngineError =>
    engineError('ValidationError', `${field} is not valid.`, { field, reason });
  if (ids === null || ids.length !== length) return fail('wrong-length');
  if (!ids.every((id) => typeof id === 'string' && id.length > 0)) return fail('not-a-non-empty-string');
  if (new Set(ids).size !== ids.length) return fail('duplicate-id');
  return null;
}

/** Checks the schedule snapshot against the plan. Returns the reason of the first mismatch, or null. */
export function checkSchedule(schedule: ScheduleSnapshot | null, p: RoundPlan): string | null {
  if (schedule === null) return 'not-a-schedule';
  if (schedule.seats.length !== p.seats) return 'seat-count-mismatch';
  const seen = new Set<number>();
  for (const plan of schedule.seats) {
    if (!isIndex(plan.seatIndex) || plan.seatIndex >= p.seats) return 'seat-index-out-of-range';
    if (seen.has(plan.seatIndex)) return 'duplicate-seat-index';
    seen.add(plan.seatIndex);
  }
  let total = 0;
  const perPair = new Array<number>(p.workflowsPerArena * p.tasksPerWorkflow).fill(0);
  for (const plan of schedule.seats) {
    if (plan.ballots === null) return 'not-a-schedule';
    const perWorkflow = new Array<number>(p.workflowsPerArena).fill(0);
    const tasksInSeat = new Set<number>();
    let repeated = false;
    for (const b of plan.ballots) {
      if (
        !isIndex(b.workflowIndex) ||
        !isIndex(b.taskIndex) ||
        b.workflowIndex >= p.workflowsPerArena ||
        b.taskIndex >= p.tasksPerWorkflow
      ) {
        return 'index-out-of-range';
      }
      perWorkflow[b.workflowIndex] = (perWorkflow[b.workflowIndex] as number) + 1;
      const pair = b.workflowIndex * p.tasksPerWorkflow + b.taskIndex;
      perPair[pair] = (perPair[pair] as number) + 1;
      if (tasksInSeat.has(b.taskIndex)) repeated = true;
      tasksInSeat.add(b.taskIndex);
    }
    if (plan.ballots.length !== p.ballotsPerSeat) return 'ballots-per-seat-mismatch';
    if (perWorkflow.some((n) => n !== p.tasksPerWorkflowPerSeat)) return 'tasks-per-workflow-per-seat-mismatch';
    if (repeated) return 'duplicate-task-in-seat';
    total += plan.ballots.length;
  }
  const planned = p.workflowsPerArena * p.tasksPerWorkflow * p.countedBallotsPerTaskPerWorkflow;
  if (total !== planned) return 'total-ballots-mismatch';
  if (perPair.some((n) => n !== p.countedBallotsPerTaskPerWorkflow)) return 'task-quota-mismatch';
  return null;
}

/**
 * Seeds a round with one open, unassigned seat per SeatPlan, in schedule order and with no
 * ballots. The seatId is `seat-<seatIndex>`: a seat id is server-side and stable, and the
 * schedule index is already unique, so no IdSource or generator is needed. The input schedule
 * is copied, never kept. Every record and array of the returned state is frozen.
 *
 * The plan is validated with `validatePlan`, and its PlanError is returned unchanged. W
 * (workflows) and T (the shared Task_Set size) come from the plan, never from the schedule.
 *
 * The schedule must match the plan. Each mismatch is a ValidationError with details
 * `{ field: 'schedule', reason }`, checked in this order:
 * - `not-a-schedule`: the schedule or a seat's ballots is not an array;
 * - `seat-count-mismatch`: the number of seats is not the plan's seats (S);
 * - `seat-index-out-of-range`: a seatIndex is not an integer in 0..S-1;
 * - `duplicate-seat-index`: two seats share a seatIndex. With S seats, all in range and none
 *   repeated, the seatIndex values are exactly 0..S-1;
 * - `index-out-of-range`: an entry's workflowIndex is not in 0..W-1 or its taskIndex not in 0..T-1;
 * - `ballots-per-seat-mismatch`: a seat does not hold ballotsPerSeat entries;
 * - `tasks-per-workflow-per-seat-mismatch`: a seat does not hold tasksPerWorkflowPerSeat entries
 *   for each of the W workflows;
 * - `duplicate-task-in-seat`: a seat holds the same taskIndex twice, across any workflows;
 * - `total-ballots-mismatch`: the schedule's total is not W x T x countedBallotsPerTaskPerWorkflow;
 * - `task-quota-mismatch`: some (workflowIndex, taskIndex) pair, including a pair with no entry,
 *   does not appear exactly countedBallotsPerTaskPerWorkflow times across all seats.
 *
 * The schedule is linked to real ids here (Requirement 4.12). `workflowIds` must have length W
 * and `taskIds` length T, each id a non-empty string, unique within its list. Each seat keeps
 * its entries as `{ workflowId, taskId }` pairs resolved from the lists, in schedule order, and
 * also keeps `workflowIndex` and `taskIndex` so the plan position stays traceable. A bad list is
 * a ValidationError with details `{ field: 'workflowIds' | 'taskIds', reason }` and never an id.
 *
 * The required `roundDeadline` is the Round_Deadline (Requirement 8.9). It is stored in the
 * state, and `advance` closes the round at or after it. A missing value is a ValidationError with
 * details `{ field: 'roundDeadline', reason: 'missing' }`, and a value that is not a finite number
 * one with reason `invalid`. It is checked after the plan and before everything else.
 *
 * The optional `exclusionRules` list is checked with `validateExclusionRules` and frozen into the
 * state (Requirements 7.1, 7.2). A bad list is a ValidationError with field `exclusionRules...`.
 *
 * The schedule and both id lists are read once, at entry, into one plain snapshot: each array
 * slot and each `seatIndex`, `ballots`, `workflowIndex` and `taskIndex` field is read exactly
 * once. Every check above runs on that snapshot, and the state is built from the same snapshot,
 * so a getter that returns a different value on a later read cannot pass the checks with one
 * value and build the state with another.
 */
export function createRoundState(
  plan: RoundPlan,
  schedule: SeatSchedule,
  workflowIds: readonly string[],
  taskIds: readonly string[],
  roundDeadline: number,
  exclusionRules?: readonly ExclusionRule[],
): Result<RoundState, EngineError> {
  const validated = validatePlan(plan);
  if (!validated.ok) return validated;
  const p = validated.value;
  const badDeadline = checkRoundDeadline(roundDeadline);
  if (badDeadline !== null) return badDeadline;
  // The rule list is fixed here, before the round starts, and frozen into the state
  // (Requirements 7.1, 7.2). No later call can add, remove or change a rule.
  let rules: readonly ExclusionRule[] | undefined;
  if (exclusionRules !== undefined) {
    const checked = validateExclusionRules(exclusionRules);
    if (!checked.ok) return checked;
    rules = checked.value;
  }

  // One read of each caller value. Every check below and the built state use these snapshots,
  // so a getter cannot pass the checks with one value and build the state with another.
  const snap = snapshotSchedule(schedule);
  const wfIds = snapshotIds(workflowIds);
  const tkIds = snapshotIds(taskIds);

  const badSchedule = checkSchedule(snap, p);
  if (badSchedule !== null || snap === null) {
    return invalid('The schedule does not match the round plan.', 'schedule', badSchedule ?? 'not-a-schedule');
  }
  const badWorkflows = checkIds(wfIds, p.workflowsPerArena, 'workflowIds');
  if (badWorkflows !== null) return { ok: false, error: badWorkflows };
  const badTasks = checkIds(tkIds, p.tasksPerWorkflow, 'taskIds');
  if (badTasks !== null) return { ok: false, error: badTasks };
  // The checks passed, so the snapshots hold valid indices and non-empty string ids.
  const wf = wfIds as readonly string[];
  const tk = tkIds as readonly string[];

  const seats: readonly SeatState[] = Object.freeze(
    snap.seats.map((seatPlan) =>
      Object.freeze({
        seatId: `seat-${seatPlan.seatIndex as number}`,
        studyIdentity: null,
        ballots: Object.freeze(
          (seatPlan.ballots ?? []).map((b) => {
            const workflowIndex = b.workflowIndex as number;
            const taskIndex = b.taskIndex as number;
            return Object.freeze({
              workflowIndex,
              taskIndex,
              workflowId: wf[workflowIndex] as string,
              taskId: tk[taskIndex] as string,
            });
          }),
        ),
        status: 'open' as const,
        assignedAt: null,
      }),
    ),
  );
  const base = { ballots: Object.freeze([]), seats, plan: Object.freeze({ ...p }) };
  const withRules = rules === undefined ? base : { ...base, exclusionRules: rules };
  return {
    ok: true,
    value: markVerified(Object.freeze({ ...withRules, roundDeadline })),
  };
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
 * The input state is never changed. The new seat, the seats array and the new state are frozen.
 * No clock is read. The required `seatDeadline` is the Seat_Deadline of a newly assigned seat and
 * is stored on it. A missing value is a ValidationError with details `{ field: 'seatDeadline',
 * reason: 'missing' }`, and a value that is not a finite number one with reason `invalid`. It is
 * checked after the identity and before the seat lookup, so it is required on a repeat request
 * too, but a repeat request by the holder ignores its value and returns the held seat
 * unchanged. The state must come from the engine or from
 * `restoreRoundState`; any other state, even a deeply frozen one, is a ValidationError with
 * details `{ field: 'state', reason: 'state-not-frozen' }`, checked first. `advance(state, now)`
 * runs first, so every later step works on its result and the returned state includes any
 * release it made. An identity that holds a seat gets it back as it stands after that sweep.
 */
export function requestSeat(
  input: RoundState,
  studyIdentity: string,
  now: number,
  seatDeadline: number,
): Result<SeatRequestResult, EngineError> {
  // advance runs first (state-not-frozen, then a non-finite now), and the rest works on its result.
  const advanced = advance(input, now);
  if (!advanced.ok) return advanced;
  const state = advanced.value;
  if (typeof studyIdentity !== 'string' || studyIdentity.length === 0) {
    return invalid('studyIdentity must be a non-empty string.', 'studyIdentity', 'invalid');
  }
  if (seatDeadline === undefined) return invalid('seatDeadline is required.', 'seatDeadline', 'missing');
  if (typeof seatDeadline !== 'number' || !Number.isFinite(seatDeadline)) {
    return invalid('seatDeadline must be a finite number.', 'seatDeadline', 'invalid');
  }

  const held = state.seats.find((s) => s.studyIdentity === studyIdentity);
  if (held !== undefined) return { ok: true, value: { state, seat: held } };

  // Requirements 8.14, 12.11: a complete or closed round assigns no new seat.
  const final = finalRoundStatus(state);
  if (final !== null) return roundFinal(final);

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
  const seat: SeatState = Object.freeze({ ...free, studyIdentity, assignedAt: now, seatDeadline });
  const seats = Object.freeze(state.seats.map((s, i) => (i === index ? seat : s)));
  return { ok: true, value: { state: markVerified(Object.freeze({ ...state, seats })), seat } };
}

function seatError(message: string, field: string, reason: string): { ok: false; error: EngineError } {
  return { ok: false, error: engineError('SeatError', message, { field, reason }) };
}

function roundFinal(final: 'complete' | 'closed'): { ok: false; error: EngineError } {
  return seatError('The round is final.', 'round', final === 'complete' ? 'round-complete' : 'round-closed');
}

/**
 * Records a ballot and enforces the seat ballot rules (Requirements 4.3, 4.5, 4.6, 4.7).
 * It is the only ballot writer the package entry point exports.
 *
 * It wraps `recordBallot`, which is unchanged. `recordBallot` runs first, so its validation,
 * idempotent retry and conflict results come first. A same-token retry of a stored ballot
 * returns ok with the input state and is never reported as a repeated task.
 *
 * Judge and guest ballots are practice and hold no seat in the counted sense, so the seat
 * rules do not apply and they go straight to `recordBallot`.
 *
 * For a new counted ballot, in this order, each a SeatError with details `{ field, reason }`
 * and never an id, token or choice:
 * - the seat does not exist in `state.seats`: reason `seat-not-found`;
 * - the seat has no studyIdentity: `seat-not-assigned`;
 * - the seat status is not `open`: `seat-not-open`;
 * - the seat already holds MAX_TASKS_PER_WORKFLOW_PER_SEAT counted ballots with this
 *   workflowId: `workflow-cap-reached` (4.6);
 * - the seat already holds a counted ballot with this taskId: `task-already-shown` (4.7);
 * - the (workflowId, taskId) is not an unused scheduled entry of the seat, details
 *   `{ field: 'schedule', reason: 'not-in-seat-schedule' }` (4.12).
 *
 * The schedule check runs last so the cap and the repeated task keep their own, more specific
 * reasons: a repeated scheduled task is a used entry and would otherwise read as off schedule.
 * A valid schedule never has a fifth entry on one workflow, so the cap check is a second guard
 * behind the schedule; its tests use a hand-made schedule. Identity is the Ballot's own
 * workflowId and taskId strings. The input state is never changed.
 *
 * The ballot is read once: each of its seven fields is copied into a plain snapshot at entry,
 * and only that snapshot is validated, compared for retries, checked against the seat rules
 * and stored. A ballot object whose getters return different values on later reads cannot pass
 * the checks as one ballot and be stored as another.
 *
 * The state must come from the engine or from `restoreRoundState`. Any other state, even a
 * deeply frozen one, is a ValidationError with details `{ field: 'state', reason:
 * 'state-not-frozen' }`, checked before the ballot is read. `advance(state, now)` runs next, so a
 * counted ballot recorded at or after its seat's stored deadline finds the seat released and is
 * rejected with `seat-not-open`. The returned state includes any release it made.
 */
export function recordSeatBallot(
  input: RoundState,
  ballot: Ballot,
  now: number,
): Result<RoundState, EngineError> {
  const advanced = advance(input, now);
  if (!advanced.ok) return advanced;
  const state = advanced.value;
  if (typeof ballot !== 'object' || ballot === null) return recordBallot(state, ballot, now);
  const snapshot: Ballot = {
    ballotToken: ballot.ballotToken,
    pairId: ballot.pairId,
    choice: ballot.choice,
    seatId: ballot.seatId,
    evidenceClass: ballot.evidenceClass,
    taskId: ballot.taskId,
    workflowId: ballot.workflowId,
  };
  const result = recordSnapshot(state, snapshot, now);
  if (result.ok) markVerified(result.value);
  return result;
}

function recordSnapshot(state: RoundState, ballot: Ballot, now: number): Result<RoundState, EngineError> {
  const recorded = recordBallot(state, ballot, now);
  if (!recorded.ok) return recorded;
  if (recorded.value === state) return recorded;
  if (ballot.evidenceClass !== 'counted') return recorded;

  const seat = state.seats.find((s) => s.seatId === ballot.seatId);
  if (seat === undefined) return seatError('The seat does not exist.', 'seat', 'seat-not-found');
  if (seat.studyIdentity === null) return seatError('The seat is not assigned.', 'seat', 'seat-not-assigned');
  if (seat.status !== 'open') return seatError('The seat is not open.', 'seat', 'seat-not-open');

  // Requirements 8.7, 8.14: a counted ballot can reach the Verdict input, so a complete or closed
  // round refuses it. Checked after the seat checks, so a ballot for a filled, excluded or
  // released seat keeps its own reason, and before the schedule rules.
  const final = finalRoundStatus(state);
  if (final !== null) return roundFinal(final);

  const inSeat = state.ballots.filter(
    (r) => r.ballot.seatId === ballot.seatId && r.ballot.evidenceClass === 'counted',
  );
  if (inSeat.filter((r) => r.ballot.workflowId === ballot.workflowId).length >= MAX_TASKS_PER_WORKFLOW_PER_SEAT) {
    return seatError('The seat has reached its ballot cap on this workflow.', 'workflowId', 'workflow-cap-reached');
  }
  if (inSeat.some((r) => r.ballot.taskId === ballot.taskId)) {
    return seatError('The task was already shown in this seat.', 'taskId', 'task-already-shown');
  }
  const scheduled = seat.ballots.filter(
    (e) => e.workflowId === ballot.workflowId && e.taskId === ballot.taskId,
  ).length;
  const used = inSeat.filter(
    (r) => r.ballot.workflowId === ballot.workflowId && r.ballot.taskId === ballot.taskId,
  ).length;
  if (scheduled <= used) {
    return seatError('The ballot is not in the seat schedule.', 'schedule', 'not-in-seat-schedule');
  }
  return recorded;
}

/**
 * What happened to a seat at Seat_Close.
 * - `filled`: all ballots cast before the deadline and not excluded. Status is now `filled`.
 * - `excluded`: an Exclusion_Rule applied. Status is now `excluded`.
 * - `not-filled`: the last ballot was cast at or after the deadline. The seat is not a Filled_Seat
 *   and its status is unchanged.
 * - `released`: the seat was open, but `advance` released it first because its deadline passed
 *   before all its ballots were cast in time. It is not a Filled_Seat. Status is now `released`.
 * - `already-closed`: the seat was not open. The state is returned unchanged.
 */
export type SeatCloseOutcome = 'filled' | 'excluded' | 'not-filled' | 'released' | 'already-closed';

export interface SeatCloseResult {
  readonly state: RoundState;
  readonly outcome: SeatCloseOutcome;
}

/**
 * Closes one seat at Seat_Close (Requirements 4.9, 4.10, 4.11, 7.9).
 *
 * A seat is at Seat_Close when all its scheduled ballots are cast as counted ballots, or when
 * `now >= seatDeadline`. Before that, a SeatError with reason `seat-not-closed`. `now` must be a
 * finite number and is an argument, so no clock is read.
 *
 * `advance(state, now)` runs first and the rest works on its result. The deadline used is only
 * the seat's stored `seatDeadline`, fixed when the seat was assigned. No caller can pass another,
 * so a late ballot cannot be made timely by a later call. A seat that `advance` released for
 * lateness is reported with outcome `released`, never `filled`.
 *
 * The exclusion is decided first, with `decideSeatExclusion`. When a rule applies the seat is
 * excluded with `excludeSeat` and is never filled, whatever its timing. Only then is the seat
 * marked `filled`, and only when all its ballots are cast and the last one was recorded before
 * the deadline. A seat that closes late stays as it was.
 *
 * An excluded seat has status `excluded`, so none of its ballots belong to a Filled_Seat and
 * none reach the Verdict input (Requirement 7.4). Its ballots are not changed or removed.
 *
 * Errors, each a SeatError with `{ field: 'seat', reason }`: `seat-not-found`,
 * `seat-not-assigned`. A seat that is not `open` returns the state with `already-closed`.
 * The input state is never changed.
 */
export function closeSeat(
  input: RoundState,
  seatId: string,
  now: number,
): Result<SeatCloseResult, EngineError> {
  const advanced = advance(input, now);
  if (!advanced.ok) return advanced;
  const state = advanced.value;
  const seat = state.seats.find((s) => s.seatId === seatId);
  if (seat === undefined) return seatError('The seat does not exist.', 'seat', 'seat-not-found');
  if (seat.studyIdentity === null) return seatError('The seat is not assigned.', 'seat', 'seat-not-assigned');
  if (seat.status !== 'open') {
    const wasOpen = input.seats.find((s) => s.seatId === seatId)?.status === 'open';
    const outcome = wasOpen && seat.status === 'released' ? 'released' : 'already-closed';
    return { ok: true, value: { state, outcome } };
  }
  // Every assigned seat of an engine or restored state has a stored deadline; this guards the type.
  const deadline = seat.seatDeadline;
  if (deadline === undefined) return invalid('The seat has no stored deadline.', 'seatDeadline', 'missing');

  // Requirements 8.14, 12.11: closing an open seat could fill it and change the Verdict input.
  const final = finalRoundStatus(state);
  if (final !== null) return roundFinal(final);

  const counted = state.ballots.filter(
    (r) => r.ballot.seatId === seatId && r.ballot.evidenceClass === 'counted',
  );
  const allCast = counted.length >= seat.ballots.length;
  if (!allCast && now < deadline) {
    return seatError('The seat has not reached Seat_Close.', 'seat', 'seat-not-closed');
  }

  // Requirement 7.9: the exclusion is decided before the seat can be marked filled.
  const decided = decideSeatExclusion(state, seatId);
  if (!decided.ok) return decided;
  if (decided.value !== null) {
    const excluded = excludeSeat(state, seatId, decided.value.id, now);
    if (!excluded.ok) return excluded;
    return { ok: true, value: { state: excluded.value, outcome: 'excluded' } };
  }

  const lastAt = counted.reduce((m, r) => Math.max(m, r.recordedAt), Number.NEGATIVE_INFINITY);
  if (!allCast || lastAt >= deadline) return { ok: true, value: { state, outcome: 'not-filled' } };

  const filled: SeatState = Object.freeze({ ...seat, status: 'filled' as const });
  const seats = Object.freeze(state.seats.map((s) => (s.seatId === seatId ? filled : s)));
  return {
    ok: true,
    value: { state: markVerified(Object.freeze({ ...state, seats })), outcome: 'filled' },
  };
}
