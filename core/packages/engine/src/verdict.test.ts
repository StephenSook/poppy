import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ROUND_PLAN,
  buildSchedule,
  closeSeat,
  createGenerator,
  createRoundState,
  recordSeatBallot,
  requestSeat,
  requestVerdictInput,
  restoreRoundState,
} from './index.js';
import type { Ballot, RoundPlan, RoundState, SeatState } from './index.js';

const PLAN: RoundPlan = { ...DEFAULT_ROUND_PLAN };
const WORKFLOW_IDS = Array.from({ length: PLAN.workflowsPerArena }, (_, i) => `wf-${i}`);
const TASK_IDS = Array.from({ length: PLAN.tasksPerWorkflow }, (_, i) => `task-${i}`);
const SEAT_DEADLINE = 50_000;
const ROUND_DEADLINE = 100_000;
const PLANNED_TOTAL =
  PLAN.workflowsPerArena * PLAN.tasksPerWorkflow * PLAN.countedBallotsPerTaskPerWorkflow;

function ok<T>(r: { ok: true; value: T } | { ok: false; error: { code: string } }): T {
  if (!r.ok) throw new Error(`unexpected error: ${r.error.code}`);
  return r.value;
}

function round(): RoundState {
  const g = ok(createGenerator('verdict-test-seed'));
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

function gateStatus(r: ReturnType<typeof requestVerdictInput>): unknown {
  if (r.ok) throw new Error('expected an error');
  expect(r.error.code).toBe('VerdictGateError');
  expect(Object.keys(r.error.details)).toEqual(['status']);
  return r.error.details.status;
}

describe('requestVerdictInput', () => {
  it('returns the Verdict input once on a complete round and stores the record (8.4)', () => {
    const done = fill(round(), PLAN.seats);
    const first = ok(requestVerdictInput(done, 3000));
    expect(first.record.requestedAt).toBe(3000);
    expect(first.state.verdictRequest).toBe(first.record);
    expect(done.verdictRequest).toBeUndefined();
  });

  it('returns the same record on a later request and computes nothing new (8.6)', () => {
    const first = ok(requestVerdictInput(fill(round(), PLAN.seats), 3000));
    const again = ok(requestVerdictInput(first.state, 9000));
    expect(again.record).toBe(first.record);
    expect(again.record.requestedAt).toBe(3000);
    expect(again.state).toBe(first.state);
  });

  it('holds exactly the planned total of Counted_Ballots (8.8)', () => {
    const first = ok(requestVerdictInput(fill(round(), PLAN.seats), 3000));
    expect(first.record.input.ballots).toHaveLength(PLANNED_TOTAL);
    expect(first.record.input.ballots.every((r) => r.ballot.evidenceClass === 'counted')).toBe(true);
  });

  it('returns a VerdictGateError with status open on an open round (8.5)', () => {
    const partial = fill(round(), PLAN.seats - 1);
    expect(gateStatus(requestVerdictInput(partial, 3000))).toBe('open');
    expect(gateStatus(requestVerdictInput(round(), 0))).toBe('open');
  });

  it('returns a VerdictGateError with status closed at the closing time and later (8.12)', () => {
    const partial = fill(round(), PLAN.seats - 1);
    expect(gateStatus(requestVerdictInput(partial, ROUND_DEADLINE))).toBe('closed');
    expect(gateStatus(requestVerdictInput(partial, ROUND_DEADLINE + 1))).toBe('closed');
    expect(gateStatus(requestVerdictInput(partial, ROUND_DEADLINE * 10))).toBe('closed');
  });

  it('can be requested after the Round_Deadline when the round completed before it (8.13)', () => {
    const done = fill(round(), PLAN.seats);
    const late = ok(requestVerdictInput(done, ROUND_DEADLINE * 10));
    expect(late.record.input.ballots).toHaveLength(PLANNED_TOTAL);
  });

  it('keeps the record through restoreRoundState (JSON round trip)', () => {
    const first = ok(requestVerdictInput(fill(round(), PLAN.seats), 3000));
    const restored = ok(restoreRoundState(JSON.parse(JSON.stringify(first.state))));
    const again = ok(requestVerdictInput(restored, 9000));
    expect(again.record).toEqual(first.record);
    expect(again.state).toBe(restored);
  });

  it('refuses a bad stored record with a field and a reason', () => {
    const json = JSON.parse(JSON.stringify(ok(requestVerdictInput(fill(round(), PLAN.seats), 3000)).state));
    const bad = (mutate: (s: Record<string, any>) => void) => {
      const copy = JSON.parse(JSON.stringify(json)) as Record<string, any>;
      mutate(copy);
      const r = restoreRoundState(copy);
      if (r.ok) throw new Error('expected a refusal');
      return r.error.details;
    };
    expect(bad((s) => (s.verdictRequest.requestedAt = 'x'))).toEqual({
      field: 'verdictRequest.requestedAt',
      reason: 'not-a-finite-number',
    });
    expect(bad((s) => (s.verdictRequest = 5))).toEqual({ field: 'verdictRequest', reason: 'not-an-object' });
    expect(bad((s) => delete s.verdictRequest.input.ballots)).toEqual({
      field: 'verdictRequest.input.ballots',
      reason: 'not-an-array',
    });
    expect(bad((s) => (s.verdictRequest.input.ballots[0].ballot.choice = 'up'))).toEqual({
      field: 'ballots.ballot.choice',
      reason: 'unknown',
    });
  });

  describe('restoreRoundState checks the stored record against the state', () => {
    const stored = () =>
      JSON.parse(JSON.stringify(ok(requestVerdictInput(fill(round(), PLAN.seats), 3000)).state)) as Record<
        string,
        any
      >;
    const refusal = (s: Record<string, any>) => {
      const r = restoreRoundState(s);
      if (r.ok) throw new Error('expected a refusal');
      return r.error.details;
    };

    it('restores the untouched round trip', () => {
      expect(restoreRoundState(stored()).ok).toBe(true);
    });

    it('refuses a record on a closed round', () => {
      const s = stored();
      s.closed = true;
      expect(refusal(s)).toEqual({ field: 'verdictRequest', reason: 'round-not-complete' });
    });

    it('refuses a record on a round with a seat that is no longer filled', () => {
      const s = stored();
      s.seats[0].status = 'open';
      expect(refusal(s)).toEqual({ field: 'verdictRequest', reason: 'round-not-complete' });
    });

    it('refuses a record whose input lacks a ballot', () => {
      const s = stored();
      s.verdictRequest.input.ballots.pop();
      expect(refusal(s)).toEqual({ field: 'verdictRequest.input', reason: 'input-mismatch' });
    });

    it('refuses a record whose input has a changed ballot', () => {
      const s = stored();
      const b = s.verdictRequest.input.ballots[0].ballot;
      b.choice = b.choice === 'left' ? 'right' : 'left';
      expect(refusal(s)).toEqual({ field: 'verdictRequest.input', reason: 'input-mismatch' });
    });
  });

  it('refuses a state the engine did not build', () => {
    const r = requestVerdictInput({ ballots: [], seats: [], roundDeadline: 1 }, 0);
    expect(r.ok).toBe(false);
  });
});
