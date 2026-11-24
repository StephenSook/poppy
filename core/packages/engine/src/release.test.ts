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
  restoreRoundState,
} from './index.js';
import type { Ballot, ExclusionRule, RoundPlan, RoundState, SeatState } from './index.js';

const PLAN: RoundPlan = { ...DEFAULT_ROUND_PLAN };
const WORKFLOW_IDS = Array.from({ length: PLAN.workflowsPerArena }, (_, i) => `wf-${i}`);
const TASK_IDS = Array.from({ length: PLAN.tasksPerWorkflow }, (_, i) => `task-${i}`);
const FAST: ExclusionRule = { id: 'too-fast', kind: 'min-seat-duration', minMs: 1000 };
const DEADLINE = 10_000;
/** A Round_Deadline far beyond every time these tests use, so the round never closes here. */
const ROUND_DEADLINE = Number.MAX_SAFE_INTEGER;

function ok<T>(r: { ok: true; value: T } | { ok: false; error: { code: string } }): T {
  if (!r.ok) throw new Error(`unexpected error: ${r.error.code}`);
  return r.value;
}

function round(rules?: readonly ExclusionRule[]): RoundState {
  const g = ok(createGenerator('release-test-seed'));
  const s = ok(buildSchedule(PLAN, g));
  return ok(createRoundState(PLAN, s, WORKFLOW_IDS, TASK_IDS, ROUND_DEADLINE, rules));
}

function ballot(seat: SeatState, i: number, prefix = 'tok'): Ballot {
  const entry = seat.ballots[i];
  if (entry === undefined) throw new Error('setup failed');
  return {
    ballotToken: `${prefix}-${i}`,
    pairId: `${prefix}-pair-${i}`,
    choice: 'left',
    seatId: seat.seatId,
    evidenceClass: 'counted',
    taskId: entry.taskId,
    workflowId: entry.workflowId,
  };
}

/** One seat held by voter-1, assigned at 0 with the deadline, and `count` ballots cast at `at`. */
function seated(count: number, at: number, rules: readonly ExclusionRule[] = []) {
  const taken = ok(requestSeat(round(rules), 'voter-1', 0, DEADLINE));
  let state = taken.state;
  for (let i = 0; i < count; i++) state = ok(recordSeatBallot(state, ballot(taken.seat, i), at));
  return { state, seat: taken.seat };
}

function statusOf(state: RoundState, seatId: string): string | undefined {
  return state.seats.find((s) => s.seatId === seatId)?.status;
}

describe('advance', () => {
  it('releases a seat whose deadline passed before all its ballots were cast (12.2)', () => {
    const { state, seat } = seated(PLAN.ballotsPerSeat - 1, 100);
    expect(ok(advance(state, DEADLINE - 1))).toBe(state);
    const after = ok(advance(state, DEADLINE));
    expect(statusOf(after, seat.seatId)).toBe('released');
    expect(statusOf(state, seat.seatId)).toBe('open');
    expect(after.ballots).toBe(state.ballots);
  });

  it('releases a seat whose last ballot would be cast at or after the deadline', () => {
    // Changed: advance now runs first in recordSeatBallot, so this ballot is rejected instead of
    // being stored late and swept afterwards. The seat ends released either way.
    const taken = ok(requestSeat(round(), 'voter-1', 0, DEADLINE));
    let state = taken.state;
    for (let i = 0; i < PLAN.ballotsPerSeat - 1; i++) {
      state = ok(recordSeatBallot(state, ballot(taken.seat, i), 100));
    }
    const last = recordSeatBallot(state, ballot(taken.seat, PLAN.ballotsPerSeat - 1), DEADLINE);
    expect(last.ok).toBe(false);
    if (!last.ok) expect(last.error.details).toEqual({ field: 'seat', reason: 'seat-not-open' });
    expect(statusOf(ok(advance(state, DEADLINE)), taken.seat.seatId)).toBe('released');
  });

  it('leaves a seat whose ballots were all cast in time for closeSeat', () => {
    const { state, seat } = seated(PLAN.ballotsPerSeat, 5000);
    expect(ok(advance(state, DEADLINE + 1))).toBe(state);
    expect(ok(closeSeat(state, seat.seatId, DEADLINE + 1)).outcome).toBe('filled');
  });

  it('never releases an unassigned seat', () => {
    const r = round();
    expect(ok(advance(r, 1e12))).toBe(r);
  });

  it('releases an excluded seat and keeps its exclusion record (12.1)', () => {
    const { state, seat } = seated(PLAN.ballotsPerSeat, 500, [FAST]);
    const closed = ok(closeSeat(state, seat.seatId, 600));
    expect(closed.outcome).toBe('excluded');
    const after = ok(advance(closed.state, 600));
    expect(statusOf(after, seat.seatId)).toBe('released');
    expect(after.exclusions).toEqual([{ seatId: seat.seatId, ruleId: 'too-fast' }]);
  });

  it('does not touch a filled seat, and a released seat is never filled (12.8)', () => {
    const done = seated(PLAN.ballotsPerSeat, 5000);
    const filled = ok(closeSeat(done.state, done.seat.seatId, 6000)).state;
    expect(ok(advance(filled, DEADLINE * 2))).toBe(filled);

    const late = seated(1, 100);
    const released = ok(advance(late.state, DEADLINE));
    const r = ok(closeSeat(released, late.seat.seatId, DEADLINE));
    expect(r.outcome).toBe('already-closed');
    expect(statusOf(r.state, late.seat.seatId)).toBe('released');
  });

  it('rejects a non-finite now and a state not built by the engine', () => {
    const r = round();
    const bad = advance(r, Number.NaN);
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error.details).toEqual({ field: 'now', reason: 'invalid' });
    const foreign = advance({ ...r }, 0);
    expect(foreign.ok).toBe(false);
    if (!foreign.ok) expect(foreign.error.details.reason).toBe('state-not-frozen');
  });
});

describe('advance runs first in every operation', () => {
  it('rejects a counted ballot at or after the stored seat deadline with seat-not-open', () => {
    const { state, seat } = seated(1, 100);
    for (const at of [DEADLINE, DEADLINE + 5]) {
      const r = recordSeatBallot(state, ballot(seat, 1), at);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.details).toEqual({ field: 'seat', reason: 'seat-not-open' });
    }
    expect(ok(recordSeatBallot(state, ballot(seat, 1), DEADLINE - 1)).ballots).toHaveLength(2);
  });

  it('reports a seat past its stored deadline as released by closeSeat, not filled', () => {
    const { state, seat } = seated(PLAN.ballotsPerSeat - 1, 100);
    const r = ok(closeSeat(state, seat.seatId, DEADLINE));
    expect(r.outcome).toBe('released');
    expect(statusOf(r.state, seat.seatId)).toBe('released');
    expect(r.state.seats.filter((s) => s.status === 'filled')).toHaveLength(0);
  });

  it('uses the stored deadline: a seat with all ballots cast in time fills before it', () => {
    const { state, seat } = seated(PLAN.ballotsPerSeat, 5000);
    const r = ok(closeSeat(state, seat.seatId, DEADLINE - 1));
    expect(r.outcome).toBe('filled');
  });

  it('releases a late seat before createReplacementSeat and requestSeat', () => {
    const { state, seat } = seated(1, 100);
    const rep = ok(createReplacementSeat(state, seat.seatId, 'voter-2', 25_000, DEADLINE));
    expect(statusOf(rep.state, seat.seatId)).toBe('released');
    const again = ok(requestSeat(state, 'voter-1', DEADLINE, DEADLINE * 2));
    expect(again.seat.status).toBe('released');
    expect(statusOf(again.state, seat.seatId)).toBe('released');
  });

  it('does not exclude a seat that advance released for lateness', () => {
    const { state, seat } = seated(PLAN.ballotsPerSeat - 1, 100, [FAST]);
    const r = excludeSeat(state, seat.seatId, 'too-fast', DEADLINE);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.details).toEqual({ field: 'seat', reason: 'seat-released' });
  });
});

describe('createReplacementSeat', () => {
  function releasedRound() {
    const { state, seat } = seated(1, 100);
    return { state: ok(advance(state, DEADLINE)), seat };
  }

  it('gives the released schedule to one new seat with the caller deadline (12.3, 12.6)', () => {
    const { state, seat } = releasedRound();
    const r = ok(createReplacementSeat(state, seat.seatId, 'voter-2', 25_000, DEADLINE));
    expect(r.seat).toEqual({
      seatId: `${seat.seatId}-r`,
      studyIdentity: 'voter-2',
      ballots: seat.ballots,
      status: 'open',
      assignedAt: DEADLINE,
      seatDeadline: 25_000,
      replacesSeatId: seat.seatId,
    });
    expect(r.state.seats).toHaveLength(state.seats.length + 1);
    expect(state.seats).toHaveLength(PLAN.seats);
    expect(Object.isFrozen(r.seat)).toBe(true);
  });

  it('creates exactly one replacement per released seat (12.3)', () => {
    const { state, seat } = releasedRound();
    const once = ok(createReplacementSeat(state, seat.seatId, 'voter-2', 25_000, DEADLINE)).state;
    const twice = createReplacementSeat(once, seat.seatId, 'voter-3', 25_000, DEADLINE);
    expect(twice.ok).toBe(false);
    if (!twice.ok) expect(twice.error.details).toEqual({ field: 'seat', reason: 'already-replaced' });
  });

  it('rejects a seat that is not released', () => {
    const { state, seat } = seated(1, 100);
    const r = createReplacementSeat(state, seat.seatId, 'voter-2', 25_000, 100);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.details).toEqual({ field: 'seat', reason: 'seat-not-released' });
    const missing = createReplacementSeat(state, 'seat-x', 'voter-2', 25_000, 100);
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.error.details).toEqual({ field: 'seat', reason: 'seat-not-found' });
  });

  it('rejects an identity that held the released seat or holds another seat (12.4, 12.5)', () => {
    const { state, seat } = releasedRound();
    const withOther = ok(requestSeat(state, 'voter-2', DEADLINE, DEADLINE * 2)).state;
    for (const identity of ['voter-1', 'voter-2']) {
      const r = createReplacementSeat(withOther, seat.seatId, identity, 25_000, DEADLINE);
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.error.code).toBe('SeatError');
        expect(r.error.details).toEqual({ field: 'studyIdentity', reason: 'identity-already-seated' });
        expect(JSON.stringify(r.error)).not.toContain(identity);
      }
    }
  });

  it('rejects an identity that held an earlier released seat in a chain', () => {
    const { state, seat } = releasedRound();
    const first = ok(createReplacementSeat(state, seat.seatId, 'voter-2', 25_000, DEADLINE));
    const released = ok(advance(first.state, 25_000));
    expect(statusOf(released, first.seat.seatId)).toBe('released');
    const again = createReplacementSeat(released, first.seat.seatId, 'voter-2', 40_000, 25_000);
    expect(again.ok).toBe(false);
    const fresh = ok(createReplacementSeat(released, first.seat.seatId, 'voter-3', 40_000, 25_000));
    expect(fresh.seat.ballots).toEqual(seat.ballots);
  });

  it('rejects bad arguments', () => {
    const { state, seat } = releasedRound();
    const cases: [string, number, number, string][] = [
      ['', 25_000, DEADLINE, 'studyIdentity'],
      ['voter-2', Number.POSITIVE_INFINITY, DEADLINE, 'seatDeadline'],
      ['voter-2', 25_000, Number.NaN, 'now'],
    ];
    for (const [identity, deadline, now, field] of cases) {
      const r = createReplacementSeat(state, seat.seatId, identity, deadline, now);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.details).toEqual({ field, reason: 'invalid' });
    }
  });
});

describe('ballots and replacement seats', () => {
  it('rejects a ballot for a released seat (12.10)', () => {
    const { state, seat } = seated(1, 100);
    const released = ok(advance(state, DEADLINE));
    const r = recordSeatBallot(released, ballot(seat, 1), DEADLINE);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.details).toEqual({ field: 'seat', reason: 'seat-not-open' });
  });

  it('applies the seat rules to a replacement seat in the same way (12.7)', () => {
    const { state, seat } = seated(1, 100);
    const released = ok(advance(state, DEADLINE));
    const rep = ok(createReplacementSeat(released, seat.seatId, 'voter-2', 25_000, DEADLINE));
    let s = rep.state;
    for (let i = 0; i < PLAN.ballotsPerSeat; i++) s = ok(recordSeatBallot(s, ballot(rep.seat, i, 'rep'), 20_000));
    const repeat = recordSeatBallot(s, { ...ballot(rep.seat, 0, 'rep'), ballotToken: 'rep-again' }, 20_000);
    expect(repeat.ok).toBe(false);
    expect(ok(advance(s, 30_000))).toBe(s);
    const closed = ok(closeSeat(s, rep.seat.seatId, 21_000));
    expect(closed.outcome).toBe('filled');
    expect(statusOf(closed.state, seat.seatId)).toBe('released');
  });

  it('requires a finite stored deadline on every assigned seat (restore)', () => {
    const { state } = seated(1, 100);
    const plain = JSON.parse(JSON.stringify(state)) as { seats: Record<string, unknown>[] };
    const idx = plain.seats.findIndex((s) => s.studyIdentity !== null);
    expect(idx).toBeGreaterThanOrEqual(0);
    const seat = plain.seats[idx] as Record<string, unknown>;

    delete seat.seatDeadline;
    const missing = restoreRoundState(plain);
    expect(!missing.ok && missing.error.details).toEqual({ field: 'seats.seatDeadline', reason: 'missing' });

    seat.seatDeadline = 'soon';
    const nonFinite = restoreRoundState(plain);
    expect(!nonFinite.ok && nonFinite.error.details).toEqual({
      field: 'seats.seatDeadline',
      reason: 'not-a-finite-number',
    });

    seat.seatDeadline = DEADLINE;
    expect(restoreRoundState(plain).ok).toBe(true);
  });

  it('keeps the deadline and replacement link through a restore', () => {
    const { state, seat } = seated(1, 100);
    const rep = ok(createReplacementSeat(ok(advance(state, DEADLINE)), seat.seatId, 'voter-2', 25_000, DEADLINE));
    const restored = ok(restoreRoundState(JSON.parse(JSON.stringify(rep.state))));
    expect(restored).toEqual(rep.state);
    expect(statusOf(ok(advance(restored, 25_000)), rep.seat.seatId)).toBe('released');
  });
});
