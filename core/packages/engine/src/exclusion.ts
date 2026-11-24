import { engineError } from './errors.js';
import type { EngineError } from './errors.js';
import type { RoundState } from './ballots.js';
import { finalRoundStatus } from './complete.js';
import { advance } from './release.js';
import { checkFrozenState, markVerified } from './verified.js';
import type { Result } from './types.js';

/**
 * An Exclusion_Rule is plain data, so it can be stored and restored. One kind exists today:
 * `min-seat-duration` applies to a seat whose counted ballots were all cast less than `minMs`
 * after the seat was assigned. More kinds are added here, each one reading only the fields of
 * `SeatExclusionInput`.
 */
export interface ExclusionRule {
  /** The reason a caller names to exclude a seat. Unique within the list. */
  readonly id: string;
  readonly kind: 'min-seat-duration';
  readonly minMs: number;
}

/** The record of one exclusion (Requirement 7.8): the seat id and the rule that applied. */
export interface ExclusionRecord {
  readonly seatId: string;
  readonly ruleId: string;
}

/**
 * The only input a rule sees (Requirement 7.5). It holds timing and counts and no Choice, no
 * Arm result, no pair id, no task id and no workflow id. It is built from a seat and the
 * recorded times of its counted ballots, never from a ballot's choice.
 */
export interface SeatExclusionInput {
  readonly seatId: string;
  readonly assignedAt: number | null;
  readonly countedBallotCount: number;
  /** The latest `recordedAt` among the seat's counted ballots, or null when it has none. */
  readonly lastBallotAt: number | null;
}

const RULE_KINDS: readonly string[] = ['min-seat-duration'] satisfies readonly ExclusionRule['kind'][];

function bad(field: string, reason: string): { ok: false; error: EngineError } {
  return {
    ok: false,
    error: engineError('ValidationError', 'The exclusion rules are not valid.', { field, reason }),
  };
}

/**
 * Checks and copies a rule list into a fresh frozen list that holds only the known fields.
 * Each rule needs a non-empty string id that is unique in the list, a known kind and a finite
 * `minMs` of at least 0. An empty list is valid and means no seat can be excluded. A bad list is
 * a ValidationError with details `{ field: 'exclusionRules', reason }`.
 */
export function validateExclusionRules(rules: unknown): Result<readonly ExclusionRule[], EngineError> {
  if (!Array.isArray(rules)) return bad('exclusionRules', 'not-an-array');
  const copy: ExclusionRule[] = [];
  const length = rules.length;
  for (let i = 0; i < length; i++) {
    const raw: unknown = rules[i];
    if (typeof raw !== 'object' || raw === null) return bad('exclusionRules', 'not-an-object');
    const r = raw as Record<string, unknown>;
    const id = r.id;
    const kind = r.kind;
    const minMs = r.minMs;
    if (typeof id !== 'string' || id.length === 0) return bad('exclusionRules.id', 'not-a-non-empty-string');
    if (typeof kind !== 'string' || !RULE_KINDS.includes(kind)) return bad('exclusionRules.kind', 'unknown');
    if (typeof minMs !== 'number' || !Number.isFinite(minMs) || minMs < 0) {
      return bad('exclusionRules.minMs', 'not-a-non-negative-number');
    }
    copy.push(Object.freeze({ id, kind: kind as ExclusionRule['kind'], minMs }));
  }
  if (new Set(copy.map((r) => r.id)).size !== copy.length) return bad('exclusionRules.id', 'duplicate-id');
  return { ok: true, value: Object.freeze(copy) };
}

/** Evaluates one rule on one seat input. Pure, and it reads nothing but the input. */
export function ruleApplies(rule: ExclusionRule, input: SeatExclusionInput): boolean {
  if (input.assignedAt === null || input.lastBallotAt === null || input.countedBallotCount === 0) return false;
  return input.lastBallotAt - input.assignedAt < rule.minMs;
}

function exclusionError(message: string, field: string, reason: string): { ok: false; error: EngineError } {
  return { ok: false, error: engineError('ExclusionError', message, { field, reason }) };
}

/** Builds the rule input for a seat. Only the recorded times and the count are read. */
function seatInput(state: RoundState, seatId: string): SeatExclusionInput | null {
  const seat = state.seats.find((s) => s.seatId === seatId);
  if (seat === undefined) return null;
  let count = 0;
  let last: number | null = null;
  for (const r of state.ballots) {
    if (r.ballot.seatId !== seatId || r.ballot.evidenceClass !== 'counted') continue;
    count += 1;
    last = last === null ? r.recordedAt : Math.max(last, r.recordedAt);
  }
  return Object.freeze({
    seatId,
    assignedAt: seat.assignedAt,
    countedBallotCount: count,
    lastBallotAt: last,
  });
}

/**
 * Decides the exclusion of one seat from the frozen rules (Requirements 7.5, 7.7). Returns the
 * first rule, in list order, that applies, or null. It reads no Choice and no Arm result. It
 * changes nothing. A seat that is not in the state is an ExclusionError with reason
 * `seat-not-found`.
 */
export function decideSeatExclusion(
  state: RoundState,
  seatId: string,
): Result<ExclusionRule | null, EngineError> {
  const notFrozen = checkFrozenState(state);
  if (notFrozen !== null) return notFrozen;
  const input = seatInput(state, seatId);
  if (input === null) return exclusionError('The seat does not exist.', 'seat', 'seat-not-found');
  const rule = (state.exclusionRules ?? []).find((r) => ruleApplies(r, input));
  return { ok: true, value: rule ?? null };
}

/**
 * Excludes one whole seat for a named reason (Requirements 7.3, 7.7, 7.8).
 *
 * `reason` must be the id of a rule in the frozen list, else an ExclusionError with details
 * `{ field: 'reason', reason: 'reason-not-in-frozen-list' }` and the value is never echoed. The
 * rule must also apply to the seat when it is evaluated on the choice-free input
 * (`rule-does-not-apply`). A seat that is not found is `seat-not-found`, and one already
 * excluded is `already-excluded`. A seat whose counted ballots do not cover its whole schedule is
 * refused with `{ field: 'seat', reason: 'seat-not-complete' }` and nothing changes, because
 * exclusion is decided at Seat_Close (Requirement 7.9). That check runs after the seat status
 * checks and before the rule check. `now` must be a finite number.
 *
 * `advance(state, now)` runs first and the rest works on its result, so a seat past its stored
 * deadline is already released. A released seat is not excluded: one that was excluded earlier is
 * `already-excluded`, and one released for lateness is `seat-released`.
 *
 * On a complete or closed round it returns an ExclusionError `{ field: 'round', reason:
 * 'round-complete' | 'round-closed' }`, checked right after `advance`, and nothing changes
 * (Requirements 7.10, 8.14).
 *
 * On success the seat's status is `excluded` and the record `{ seatId, ruleId }` is appended to
 * `state.exclusions`. No ballot is changed or removed, so only whole seats are excluded. The
 * input state is never changed.
 */
export function excludeSeat(
  state: RoundState,
  seatId: string,
  reason: string,
  now: number,
): Result<RoundState, EngineError> {
  const advanced = advance(state, now);
  if (!advanced.ok) return advanced;
  const current = advanced.value;
  // Requirements 7.10, 8.14: a complete or closed round is final. No seat, status or verdict changes.
  const final = finalRoundStatus(current);
  if (final !== null) {
    return exclusionError('The round is final.', 'round', final === 'complete' ? 'round-complete' : 'round-closed');
  }
  const rule = typeof reason === 'string' ? (current.exclusionRules ?? []).find((r) => r.id === reason) : undefined;
  if (rule === undefined) {
    return exclusionError('The reason is not in the frozen exclusion rules.', 'reason', 'reason-not-in-frozen-list');
  }
  const input = seatInput(current, seatId);
  if (input === null) return exclusionError('The seat does not exist.', 'seat', 'seat-not-found');
  const seat = current.seats.find((s) => s.seatId === seatId);
  if (seat === undefined || seat.status === 'excluded') {
    return exclusionError('The seat is already excluded.', 'seat', 'already-excluded');
  }
  if (seat.status === 'released') {
    // advance releases an excluded seat and keeps its record, so a record means excluded earlier.
    return (current.exclusions ?? []).some((e) => e.seatId === seatId)
      ? exclusionError('The seat is already excluded.', 'seat', 'already-excluded')
      : exclusionError('The seat was released.', 'seat', 'seat-released');
  }
  // Requirement 7.9: exclusion is decided at Seat_Close, when every ballot is cast. A seat whose
  // counted ballots do not cover its schedule could still finish, so it is not excluded early.
  if (input.countedBallotCount < seat.ballots.length) {
    return exclusionError('The seat has not cast all its ballots.', 'seat', 'seat-not-complete');
  }
  if (!ruleApplies(rule, input)) {
    return exclusionError('The rule does not apply to the seat.', 'reason', 'rule-does-not-apply');
  }
  const seats = Object.freeze(
    current.seats.map((s) => (s.seatId === seatId ? Object.freeze({ ...s, status: 'excluded' as const }) : s)),
  );
  const record: ExclusionRecord = Object.freeze({ seatId, ruleId: rule.id });
  const exclusions = Object.freeze([...(current.exclusions ?? []), record]);
  return { ok: true, value: markVerified(Object.freeze({ ...current, seats, exclusions })) };
}
