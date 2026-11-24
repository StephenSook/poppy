import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ROUND_PLAN,
  advance,
  buildSchedule,
  closeSeat,
  createGenerator,
  createReplacementSeat,
  createRoundState,
  excludeSeat,
  recordSeatBallot,
  requestSeat,
  roundStatus,
  selectVerdictBallots,
} from './index.js';
import type { Ballot, ExclusionRule, RoundPlan, RoundState, SeatState } from './index.js';

const PLAN: RoundPlan = { ...DEFAULT_ROUND_PLAN };
const WORKFLOW_IDS = Array.from({ length: PLAN.workflowsPerArena }, (_, i) => `wf-${i}`);
const TASK_IDS = Array.from({ length: PLAN.tasksPerWorkflow }, (_, i) => `task-${i}`);
const SEAT_DEADLINE = 50_000;
const ROUND_DEADLINE = 100_000;
const RULES: readonly ExclusionRule[] = [{ id: 'too-fast', kind: 'min-seat-duration', minMs: 1 }];

function ok<T>(r: { ok: true; value: T } | { ok: false; error: { code: string } }): T {
  if (!r.ok) throw new Error(`unexpected error: ${r.error.code}`);
  return r.value;
}

function round(): RoundState {
  const g = ok(createGenerator('final-test-seed'));
  const s = ok(buildSchedule(PLAN, g));
  return ok(createRoundState(PLAN, s, WORKFLOW_IDS, TASK_IDS, ROUND_DEADLINE, RULES));
}

function ballot(seat: SeatState, i: number, token = `${seat.seatId}-tok-${i}`): Ballot {
  const entry = seat.ballots[i];
  if (entry === undefined) throw new Error('setup failed');
  return {
    ballotToken: token,
    pairId: `${seat.seatId}-pair-${i}`,
    choice: 'left',
    seatId: seat.seatId,
    evidenceClass: 'counted',
    taskId: entry.taskId,
    workflowId: entry.workflowId,
  };
}

function fill(start: RoundState, count: number): RoundState {
  let state = start;
  for (let v = 0; v < count; v++) {
    const taken = ok(requestSeat(state, `voter-${v}`, 0, SEAT_DEADLINE));
    state = taken.state;
    for (let i = 0; i < taken.seat.ballots.length; i++) {
      state = ok(recordSeatBallot(state, ballot(taken.seat, i), 1000));
    }
    state = ok(closeSeat(state, taken.seat.seatId, SEAT_DEADLINE, 2000)).state;
  }
  return state;
}

/** A complete round: every seat filled. */
function complete(): RoundState {
  return fill(round(), PLAN.seats);
}

/**
 * A round closed by the Round_Deadline. All seats but two are filled. One seat is held and open
 * with no ballots, and one seat is released for lateness with no replacement.
 */
function closedRound(): { state: RoundState; open: SeatState; released: SeatState } {
  let state = fill(round(), PLAN.seats - 2);
  const late = ok(requestSeat(state, 'late-voter', 0, 10));
  const open = ok(requestSeat(late.state, 'open-voter', 0, ROUND_DEADLINE * 10));
  state = ok(advance(open.state, 20));
  const closed = ok(advance(state, ROUND_DEADLINE));
  expect(closed.closed).toBe(true);
  const released = closed.seats.find((s) => s.seatId === late.seat.seatId) as SeatState;
  expect(released.status).toBe('released');
  return { state: closed, open: open.seat, released };
}

const status = (s: RoundState, now: number) => ok(roundStatus(s, now));
const verdictInput = (s: RoundState) => ok(selectVerdictBallots(s));
const snap = (s: RoundState) => JSON.stringify(s);

describe('a counted ballot that closes the round inside advance (8.14)', () => {
  it('is refused and the round still reads closed', () => {
    const { state } = (() => {
      const filled = fill(round(), PLAN.seats - 1);
      const taken = ok(requestSeat(filled, 'last-voter', 0, SEAT_DEADLINE * 10));
      return { state: taken };
    })();
    const before = snap(state.state);
    expect(state.state.closed).toBeUndefined();
    const r = recordSeatBallot(state.state, ballot(state.seat, 0), ROUND_DEADLINE);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe('SeatError');
      expect(r.error.details).toEqual({ field: 'round', reason: 'round-closed' });
    }
    expect(snap(state.state)).toBe(before);
    expect(status(state.state, ROUND_DEADLINE)).toBe('closed');
  });
});

describe('a complete round is final (7.10, 8.7)', () => {
  it('rejects an exclusion with an error and changes no seat, status or verdict input', () => {
    const state = complete();
    const before = snap(state);
    const input = verdictInput(state);
    const r = excludeSeat(state, 'seat-0', 'too-fast', 3000);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe('ExclusionError');
      expect(r.error.details).toEqual({ field: 'round', reason: 'round-complete' });
    }
    expect(snap(state)).toBe(before);
    expect(status(state, 3000)).toBe('complete');
    expect(verdictInput(state)).toEqual(input);
    expect(state.seats.every((s) => s.status === 'filled')).toBe(true);
  });

  it('refuses requestSeat, recordSeatBallot, closeSeat, excludeSeat and createReplacementSeat', () => {
    const state = complete();
    const before = snap(state);
    const input = verdictInput(state);
    const filledSeat = state.seats[0] as SeatState;

    const results = [
      requestSeat(state, 'newcomer', 3000, SEAT_DEADLINE),
      excludeSeat(state, filledSeat.seatId, 'too-fast', 3000),
      createReplacementSeat(state, filledSeat.seatId, 'newcomer', SEAT_DEADLINE, 3000),
    ];
    for (const r of results) {
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.details).toMatchObject({ field: 'round', reason: 'round-complete' });
    }
    // A complete round has no open seat, so a counted ballot is refused by the seat check.
    const late = recordSeatBallot(state, ballot(filledSeat, 0, 'fresh-token'), 3000);
    expect(late.ok).toBe(false);
    if (!late.ok) expect(late.error.details).toEqual({ field: 'seat', reason: 'seat-not-open' });
    // closeSeat on a filled seat is the no-op `already-closed`.
    const closed = ok(closeSeat(state, filledSeat.seatId, SEAT_DEADLINE, 3000));
    expect(closed.outcome).toBe('already-closed');
    expect(closed.state).toBe(state);

    expect(snap(state)).toBe(before);
    expect(status(state, 3000)).toBe('complete');
    expect(verdictInput(state)).toEqual(input);
  });

  it('still returns the held seat to its holder and keeps a stored-ballot retry a no-op', () => {
    const state = complete();
    const held = ok(requestSeat(state, 'voter-0', 3000, SEAT_DEADLINE));
    expect(held.state).toBe(state);
    const seat = state.seats.find((s) => s.studyIdentity === 'voter-0') as SeatState;
    const retry = ok(recordSeatBallot(state, ballot(seat, 0), 3000));
    expect(retry).toBe(state);
  });
});

describe('a closed round is final (8.14, 12.11)', () => {
  it('refuses requestSeat, recordSeatBallot, closeSeat, excludeSeat and createReplacementSeat', () => {
    const { state, open, released } = closedRound();
    const before = snap(state);
    const input = verdictInput(state);
    const later = ROUND_DEADLINE + 5;
    const results = [
      requestSeat(state, 'newcomer', later, SEAT_DEADLINE),
      recordSeatBallot(state, ballot(open, 0), later),
      closeSeat(state, open.seatId, SEAT_DEADLINE, later),
      excludeSeat(state, open.seatId, 'too-fast', later),
      createReplacementSeat(state, released.seatId, 'newcomer', SEAT_DEADLINE, later),
    ];
    for (const r of results) {
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.details).toMatchObject({ field: 'round', reason: 'round-closed' });
    }
    expect(snap(state)).toBe(before);
    expect(status(state, later)).toBe('closed');
    expect(verdictInput(state)).toEqual(input);
  });

  it('keeps the closed status and verdict input through advance at a later time', () => {
    const { state } = closedRound();
    const input = verdictInput(state);
    const later = ok(advance(state, ROUND_DEADLINE * 5));
    expect(status(later, ROUND_DEADLINE * 5)).toBe('closed');
    expect(verdictInput(later)).toEqual(input);
    expect(later).toBe(state);
    expect(later.seats.map((s) => s.status)).toEqual(state.seats.map((s) => s.status));
    expect(later.seats.find((s) => s.studyIdentity === 'open-voter')?.status).toBe('open');
  });

  it('releases no seat in a later advance after the round closed at its deadline (12.11)', () => {
    const filled = fill(round(), PLAN.seats - 1);
    const taken = ok(requestSeat(filled, 'slow-voter', 0, ROUND_DEADLINE * 2));
    const closed = ok(advance(taken.state, ROUND_DEADLINE));
    expect(closed.closed).toBe(true);
    expect(closed.seats.find((s) => s.seatId === taken.seat.seatId)?.status).toBe('open');
    const later = ok(advance(closed, ROUND_DEADLINE * 2));
    expect(later).toBe(closed);
    expect(later.seats.find((s) => s.seatId === taken.seat.seatId)?.status).toBe('open');
  });

  it('on the first advance after the deadline releases only seats due by the round deadline', () => {
    const filled = fill(round(), PLAN.seats - 2);
    const early = ok(requestSeat(filled, 'early-voter', 0, ROUND_DEADLINE / 2));
    const lateSeat = ok(requestSeat(early.state, 'late-voter', 0, ROUND_DEADLINE * 2));
    const closed = ok(advance(lateSeat.state, ROUND_DEADLINE * 3));
    expect(closed.closed).toBe(true);
    const statusOf = (id: string) => closed.seats.find((s) => s.seatId === id)?.status;
    expect(statusOf(early.seat.seatId)).toBe('released');
    expect(statusOf(lateSeat.seat.seatId)).toBe('open');
  });

  it('error details name a field and a reason and never an id', () => {
    const { state, open } = closedRound();
    const r = recordSeatBallot(state, ballot(open, 0), ROUND_DEADLINE + 1);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(Object.keys(r.error.details).sort()).toEqual(['field', 'reason']);
      expect(JSON.stringify(r.error)).not.toContain(open.seatId);
      expect(JSON.stringify(r.error)).not.toContain('open-voter');
    }
  });
});

describe('writes that stay allowed on a final round: judge and guest ballots (6.3, 6.4, 6.5)', () => {
  const practice = (seatId: string, evidenceClass: 'judge' | 'guest', token: string): Ballot => ({
    ballotToken: token,
    pairId: `p-${token}`,
    choice: 'right',
    seatId,
    evidenceClass,
    taskId: 'task-0',
    workflowId: 'wf-0',
  });

  it.each(['judge', 'guest'] as const)('a %s ballot on a complete round leaves status and verdict input unchanged', (cls) => {
    const state = complete();
    const input = verdictInput(state);
    const next = ok(recordSeatBallot(state, practice('practice-seat', cls, `tok-${cls}`), 3000));
    expect(next.ballots.length).toBe(state.ballots.length + 1);
    expect(status(next, 3000)).toBe('complete');
    expect(verdictInput(next)).toEqual(input);
  });

  it.each(['judge', 'guest'] as const)('a %s ballot on a closed round leaves status and verdict input unchanged', (cls) => {
    const { state } = closedRound();
    const input = verdictInput(state);
    const later = ROUND_DEADLINE + 1;
    const next = ok(recordSeatBallot(state, practice('practice-seat', cls, `tok-${cls}`), later));
    expect(next.ballots.length).toBe(state.ballots.length + 1);
    expect(status(next, later)).toBe('closed');
    expect(verdictInput(next)).toEqual(input);
  });
});
