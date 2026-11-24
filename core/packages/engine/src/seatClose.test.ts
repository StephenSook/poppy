import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ROUND_PLAN,
  buildSchedule,
  closeSeat,
  createGenerator,
  createRoundState,
  recordSeatBallot,
  requestSeat,
} from './index.js';
import type { ExclusionRule, RoundPlan, RoundState } from './index.js';

const PLAN: RoundPlan = { ...DEFAULT_ROUND_PLAN };
const WORKFLOW_IDS = Array.from({ length: PLAN.workflowsPerArena }, (_, i) => `wf-${i}`);
const TASK_IDS = Array.from({ length: PLAN.tasksPerWorkflow }, (_, i) => `task-${i}`);
const FAST: ExclusionRule = { id: 'too-fast', kind: 'min-seat-duration', minMs: 1000 };
const DEADLINE = 10_000;
/** A Round_Deadline far beyond every time these tests use, so the round never closes here. */
const ROUND_DEADLINE = Number.MAX_SAFE_INTEGER;

function round(rules?: readonly ExclusionRule[]): RoundState {
  const g = createGenerator('seat-close-test-seed');
  if (!g.ok) throw new Error('setup failed');
  const s = buildSchedule(PLAN, g.value);
  if (!s.ok) throw new Error('setup failed');
  const r = createRoundState(PLAN, s.value, WORKFLOW_IDS, TASK_IDS, ROUND_DEADLINE, rules);
  if (!r.ok) throw new Error('setup failed');
  return r.value;
}

/** Seat assigned at time 0, with the first `count` scheduled ballots cast, the last at `lastAt`. */
function seated(rules: readonly ExclusionRule[], count: number, lastAt: number): { state: RoundState; seatId: string } {
  const taken = requestSeat(round(rules), 'voter-1', 0, DEADLINE);
  if (!taken.ok) throw new Error('setup failed');
  let state = taken.value.state;
  const seat = taken.value.seat;
  for (let i = 0; i < count; i++) {
    const entry = seat.ballots[i];
    if (entry === undefined) throw new Error('setup failed');
    const rec = recordSeatBallot(
      state,
      {
        ballotToken: `tok-${i}`,
        pairId: `pair-${i}`,
        choice: 'left',
        seatId: seat.seatId,
        evidenceClass: 'counted',
        taskId: entry.taskId,
        workflowId: entry.workflowId,
      },
      i === count - 1 ? lastAt : Math.min(lastAt, 1 + i),
    );
    if (!rec.ok) throw new Error('setup failed');
    state = rec.value;
  }
  return { state, seatId: seat.seatId };
}

function close(state: RoundState, seatId: string, now: number) {
  const r = closeSeat(state, seatId, now);
  if (!r.ok) throw new Error(`close failed: ${r.error.code}`);
  return r.value;
}

function statusOf(state: RoundState, seatId: string): string | undefined {
  return state.seats.find((s) => s.seatId === seatId)?.status;
}

describe('closeSeat', () => {
  it('marks a complete, timely, non-excluded seat as filled', () => {
    const { state, seatId } = seated([FAST], PLAN.ballotsPerSeat, 5000);
    const r = close(state, seatId, 6000);
    expect(r.outcome).toBe('filled');
    expect(statusOf(r.state, seatId)).toBe('filled');
    expect(statusOf(state, seatId)).toBe('open');
  });

  it('decides exclusion before filling: a seat that would be filled is excluded instead', () => {
    const { state, seatId } = seated([FAST], PLAN.ballotsPerSeat, 500);
    const withoutRule = seated([], PLAN.ballotsPerSeat, 500);
    expect(close(withoutRule.state, withoutRule.seatId, 600).outcome).toBe('filled');
    const r = close(state, seatId, 600);
    expect(r.outcome).toBe('excluded');
    expect(statusOf(r.state, seatId)).toBe('excluded');
    expect(r.state.exclusions).toEqual([{ seatId, ruleId: 'too-fast' }]);
  });

  it('keeps every ballot of an excluded seat stored and outside any filled seat', () => {
    const { state, seatId } = seated([FAST], PLAN.ballotsPerSeat, 500);
    const r = close(state, seatId, 600);
    expect(r.state.ballots).toHaveLength(PLAN.ballotsPerSeat);
    expect(r.state.seats.filter((s) => s.status === 'filled')).toHaveLength(0);
  });

  it('releases, and never fills, a seat whose deadline passed before all ballots were cast', () => {
    const { state, seatId } = seated([FAST], 3, 5000);
    const r = close(state, seatId, DEADLINE);
    expect(r.outcome).toBe('released');
    expect(statusOf(r.state, seatId)).toBe('released');
    expect(statusOf(state, seatId)).toBe('open');
  });

  it('refuses a last ballot at the deadline, so the seat is released and never filled', () => {
    const { state, seatId } = seated([FAST], PLAN.ballotsPerSeat - 1, 5000);
    const seat = state.seats.find((s) => s.seatId === seatId);
    const entry = seat?.ballots[PLAN.ballotsPerSeat - 1];
    if (seat === undefined || entry === undefined) throw new Error('setup failed');
    const late = recordSeatBallot(
      state,
      {
        ballotToken: 'tok-late',
        pairId: 'pair-late',
        choice: 'left',
        seatId,
        evidenceClass: 'counted',
        taskId: entry.taskId,
        workflowId: entry.workflowId,
      },
      DEADLINE,
    );
    expect(late.ok).toBe(false);
    if (!late.ok) expect(late.error.details).toEqual({ field: 'seat', reason: 'seat-not-open' });
    const r = close(state, seatId, DEADLINE + 1);
    expect(r.outcome).toBe('released');
    expect(r.state.seats.filter((s) => s.status === 'filled')).toHaveLength(0);
  });

  it('is not at Seat_Close while ballots are missing and the deadline has not passed', () => {
    const { state, seatId } = seated([FAST], 3, 5000);
    const r = closeSeat(state, seatId, DEADLINE - 1);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.details).toEqual({ field: 'seat', reason: 'seat-not-closed' });
  });

  it('closing again returns the state unchanged', () => {
    const { state, seatId } = seated([], PLAN.ballotsPerSeat, 5000);
    const first = close(state, seatId, 6000);
    const second = close(first.state, seatId, 7000);
    expect(second.outcome).toBe('already-closed');
    expect(second.state).toBe(first.state);
  });

  it('uses only the stored deadline: a late ballot never reaches a filled seat', () => {
    const { state, seatId } = seated([], PLAN.ballotsPerSeat - 1, 5000);
    const seat = state.seats.find((s) => s.seatId === seatId);
    const entry = seat?.ballots[PLAN.ballotsPerSeat - 1];
    if (seat === undefined || entry === undefined) throw new Error('setup failed');
    const first = close(state, seatId, DEADLINE);
    expect(first.outcome).toBe('released');
    const late = recordSeatBallot(
      first.state,
      {
        ballotToken: 'tok-late',
        pairId: 'pair-late',
        choice: 'left',
        seatId,
        evidenceClass: 'counted',
        taskId: entry.taskId,
        workflowId: entry.workflowId,
      },
      DEADLINE + 1,
    );
    expect(late.ok).toBe(false);
    const again = close(first.state, seatId, DEADLINE * 2);
    expect(again.outcome).toBe('already-closed');
    expect(again.state.seats.filter((s) => s.status === 'filled')).toHaveLength(0);
    expect(again.state.ballots).toHaveLength(PLAN.ballotsPerSeat - 1);
  });

  it('stores the requested deadline on the seat', () => {
    const taken = requestSeat(round(), 'voter-1', 0, DEADLINE);
    expect(taken.ok && taken.value.seat.seatDeadline).toBe(DEADLINE);
  });

  it('requires a finite seat deadline when a seat is requested', () => {
    const missing = requestSeat(round(), 'voter-1', 0, undefined as unknown as number);
    expect(!missing.ok && missing.error.details).toEqual({ field: 'seatDeadline', reason: 'missing' });
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, '10' as unknown as number]) {
      const r = requestSeat(round(), 'voter-1', 0, bad);
      expect(!r.ok && r.error.details).toEqual({ field: 'seatDeadline', reason: 'invalid' });
    }
  });

  it('returns the held seat unchanged on a repeat request', () => {
    const first = requestSeat(round(), 'voter-1', 0, DEADLINE);
    if (!first.ok) throw new Error('setup failed');
    const again = requestSeat(first.value.state, 'voter-1', 1, DEADLINE * 2);
    expect(again.ok && again.value.seat).toBe(first.value.seat);
    expect(again.ok && again.value.state).toBe(first.value.state);
  });

  it('rejects an unknown seat, an unassigned seat and a bad time', () => {
    const { state } = seated([], 1, 5000);
    const unknown = closeSeat(state, 'nope', 1);
    expect(!unknown.ok && unknown.error.details).toEqual({ field: 'seat', reason: 'seat-not-found' });
    const open = round([]);
    const first = open.seats[0];
    if (first === undefined) throw new Error('setup failed');
    const unassigned = closeSeat(open, first.seatId, DEADLINE);
    expect(!unassigned.ok && unassigned.error.details).toEqual({ field: 'seat', reason: 'seat-not-assigned' });
    const badNow = closeSeat(state, 'seat-0', Number.NaN);
    expect(!badNow.ok && badNow.error.details).toEqual({ field: 'now', reason: 'invalid' });
  });
});
