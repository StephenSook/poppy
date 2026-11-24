import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ROUND_PLAN,
  advance,
  buildSchedule,
  closeSeat,
  createGenerator,
  createRoundState,
  emptyRoundState,
  recordSeatBallot,
  requestSeat,
  restoreRoundState,
  roundStatus,
} from './index.js';
import type { Ballot, RoundPlan, RoundState, SeatState } from './index.js';

const PLAN: RoundPlan = { ...DEFAULT_ROUND_PLAN };
const WORKFLOW_IDS = Array.from({ length: PLAN.workflowsPerArena }, (_, i) => `wf-${i}`);
const TASK_IDS = Array.from({ length: PLAN.tasksPerWorkflow }, (_, i) => `task-${i}`);
const SEAT_DEADLINE = 50_000;
const ROUND_DEADLINE = 100_000;

function ok<T>(r: { ok: true; value: T } | { ok: false; error: { code: string } }): T {
  if (!r.ok) throw new Error(`unexpected error: ${r.error.code}`);
  return r.value;
}

function round(): RoundState {
  const g = ok(createGenerator('round-test-seed'));
  const s = ok(buildSchedule(PLAN, g));
  return ok(createRoundState(PLAN, s, WORKFLOW_IDS, TASK_IDS, ROUND_DEADLINE));
}

function ballot(seat: SeatState, i: number): Ballot {
  const entry = seat.ballots[i];
  if (entry === undefined) throw new Error('setup failed');
  return {
    ballotToken: `${seat.seatId}-tok-${i}`,
    pairId: `${seat.seatId}-pair-${i}`,
    choice: 'left',
    seatId: seat.seatId,
    evidenceClass: 'counted',
    taskId: entry.taskId,
    workflowId: entry.workflowId,
  };
}

/** Seats `count` voters, casts every ballot at 1000 and closes each seat at 2000. */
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

const status = (s: RoundState, now: number) => ok(roundStatus(s, now));

describe('roundStatus', () => {
  it('is open while seats are not filled and the Round_Deadline has not passed (8.2)', () => {
    expect(status(round(), 0)).toBe('open');
    expect(status(fill(round(), PLAN.seats - 1), ROUND_DEADLINE - 1)).toBe('open');
  });

  it('is complete when every Active_Seat is a Filled_Seat (8.1)', () => {
    expect(status(fill(round(), PLAN.seats), 3000)).toBe('complete');
  });

  it('is closed when the Round_Deadline passes and the round is not complete (8.10)', () => {
    const partial = fill(round(), PLAN.seats - 1);
    expect(status(partial, ROUND_DEADLINE + 1)).toBe('closed');
    expect(ok(advance(partial, ROUND_DEADLINE + 1)).closed).toBe(true);
    expect(partial.closed).toBeUndefined();
  });

  it('stays complete after the Round_Deadline when it completed before it (8.13)', () => {
    const done = fill(round(), PLAN.seats);
    expect(status(done, ROUND_DEADLINE - 1)).toBe('complete');
    expect(status(done, ROUND_DEADLINE)).toBe('complete');
    expect(status(done, ROUND_DEADLINE * 10)).toBe('complete');
    expect(ok(advance(done, ROUND_DEADLINE * 10))).toBe(done);
  });

  it('closes at the Round_Deadline and not one tick before', () => {
    const partial = fill(round(), 1);
    expect(status(partial, ROUND_DEADLINE - 1)).toBe('open');
    expect(status(partial, ROUND_DEADLINE)).toBe('closed');
  });

  it('keeps a released seat without a replacement incomplete', () => {
    const taken = ok(requestSeat(round(), 'late-voter', 0, 10));
    const afterRelease = ok(advance(taken.state, 10));
    expect(afterRelease.seats.find((s) => s.seatId === taken.seat.seatId)?.status).toBe('released');
    expect(status(afterRelease, 10)).toBe('open');
  });

  it('keeps closed and the deadline through restoreRoundState', () => {
    const closed = ok(advance(fill(round(), 1), ROUND_DEADLINE));
    const restored = ok(restoreRoundState(JSON.parse(JSON.stringify(closed))));
    expect(restored.closed).toBe(true);
    expect(restored.roundDeadline).toBe(ROUND_DEADLINE);
    expect(status(restored, 0)).toBe('closed');
  });

  it('reports errors from advance', () => {
    expect(roundStatus(round(), Number.NaN).ok).toBe(false);
    const bad = roundStatus({ ballots: [], seats: [], roundDeadline: ROUND_DEADLINE }, 0);
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error.details).toEqual({ field: 'state', reason: 'state-not-frozen' });
  });
});

describe('the required Round_Deadline (8.9)', () => {
  const schedule = () => ok(buildSchedule(PLAN, ok(createGenerator('x'))));

  it('stores the deadline given to createRoundState', () => {
    expect(round().roundDeadline).toBe(ROUND_DEADLINE);
  });

  it.each([
    ['a missing deadline', undefined, 'missing'],
    ['NaN', Number.NaN, 'invalid'],
    ['Infinity', Number.POSITIVE_INFINITY, 'invalid'],
    ['-Infinity', Number.NEGATIVE_INFINITY, 'invalid'],
  ])('createRoundState rejects %s with field roundDeadline', (_name, deadline, reason) => {
    const r = createRoundState(PLAN, schedule(), WORKFLOW_IDS, TASK_IDS, deadline as number);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe('ValidationError');
    expect(r.error.details).toEqual({ field: 'roundDeadline', reason });
  });

  it('emptyRoundState applies the same deadline rules', () => {
    expect(ok(emptyRoundState(ROUND_DEADLINE)).roundDeadline).toBe(ROUND_DEADLINE);
    const missing = emptyRoundState(undefined as unknown as number);
    expect(!missing.ok && missing.error.details).toEqual({ field: 'roundDeadline', reason: 'missing' });
    const nan = emptyRoundState(Number.NaN);
    expect(!nan.ok && nan.error.details).toEqual({ field: 'roundDeadline', reason: 'invalid' });
  });

  it('restoreRoundState rejects a stored state with a missing or non-finite deadline', () => {
    const stored = JSON.parse(JSON.stringify(round())) as Record<string, unknown>;
    for (const value of [undefined, null, 'x', Number.NaN, Number.POSITIVE_INFINITY]) {
      const r = restoreRoundState({ ...stored, roundDeadline: value });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.details).toEqual({ field: 'roundDeadline', reason: 'not-a-finite-number' });
    }
  });
});
