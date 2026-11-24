import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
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
  requestVerdictInput,
  roundStatus,
} from './index.js';
import type { Ballot, RoundPlan, RoundState, SeatState } from './index.js';

const PLAN: RoundPlan = { ...DEFAULT_ROUND_PLAN };
const WORKFLOW_IDS = Array.from({ length: PLAN.workflowsPerArena }, (_, i) => `wf-${i}`);
const TASK_IDS = Array.from({ length: PLAN.tasksPerWorkflow }, (_, i) => `task-${i}`);
const SEAT_DEADLINE = 50_000;
const ROUND_DEADLINE = 100_000;
const NUM_RUNS = 100;
const RULES = [{ id: 'too-fast', kind: 'min-seat-duration' as const, minMs: 1_000_000_000 }];

function ok<T>(r: { ok: true; value: T } | { ok: false; error: { code: string } }): T {
  if (!r.ok) throw new Error(`unexpected error: ${r.error.code}`);
  return r.value;
}

function round(seed: string): RoundState {
  const g = ok(createGenerator(seed));
  const s = ok(buildSchedule(PLAN, g));
  return ok(createRoundState(PLAN, s, WORKFLOW_IDS, TASK_IDS, ROUND_DEADLINE, RULES));
}

function ballot(seat: SeatState, i: number, choice: 'left' | 'right'): Ballot {
  const entry = seat.ballots[i];
  if (entry === undefined) throw new Error('setup failed');
  return {
    ballotToken: `${seat.seatId}-tok-${i}`,
    pairId: `${seat.seatId}-pair-${i}`,
    choice,
    seatId: seat.seatId,
    evidenceClass: 'counted',
    taskId: entry.taskId,
    workflowId: entry.workflowId,
  };
}

/** Fills `count` seats, then takes one more seat that casts nothing. */
function setup(seed: string, count: number, choice: 'left' | 'right'): { state: RoundState; stale: SeatState; filled: SeatState[] } {
  let state = round(seed);
  const filled: SeatState[] = [];
  for (let v = 0; v < count; v++) {
    const taken = ok(requestSeat(state, `voter-${v}`, 0, SEAT_DEADLINE));
    state = taken.state;
    for (let i = 0; i < taken.seat.ballots.length; i++) {
      state = ok(recordSeatBallot(state, ballot(taken.seat, i, choice), 1000));
    }
    state = ok(closeSeat(state, taken.seat.seatId, 2000)).state;
    filled.push(taken.seat);
  }
  const extra = ok(requestSeat(state, 'stale-voter', 0, SEAT_DEADLINE));
  return { state: extra.state, stale: extra.seat, filled };
}

const seedArb = fc.string({ minLength: 1, maxLength: 12 });
const choiceArb = fc.constantFrom<'left' | 'right'>('left', 'right');
const filledArb = fc.nat({ max: PLAN.seats - 2 });
const afterArb = fc.integer({ min: ROUND_DEADLINE, max: ROUND_DEADLINE * 100 });

describe('Feature: arena-core, Property 13: round deadline', () => {
  it('Feature: arena-core, Property 13: an incomplete round at the deadline is closed and gives no verdict input (8.3, 8.9, 8.10, 8.12)', () => {
    fc.assert(
      fc.property(seedArb, choiceArb, filledArb, afterArb, afterArb, (seed, choice, count, t1, t2) => {
        const { state } = setup(seed, count, choice);
        expect(ok(roundStatus(state, ROUND_DEADLINE - 1))).toBe('open');
        expect(ok(roundStatus(state, t1))).toBe('closed');
        for (const t of [t1, t2, ROUND_DEADLINE]) {
          expect(ok(roundStatus(state, t))).toBe('closed');
          const r = requestVerdictInput(state, t);
          expect(r.ok).toBe(false);
          if (r.ok) return;
          expect(r.error.code).toBe('VerdictGateError');
          expect(r.error.details).toEqual({ status: 'closed' });
          expect(state.verdictRequest).toBeUndefined();
        }
        // Closing then asking again, on the closed state itself, gives the same answer.
        const closed = ok(advance(state, t1));
        expect(closed.closed).toBe(true);
        expect(closed.verdictRequest).toBeUndefined();
        expect(ok(roundStatus(closed, t2))).toBe('closed');
        expect(requestVerdictInput(closed, t2).ok).toBe(false);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('Feature: arena-core, Property 13: later ballots, exclusions, releases and replacements do not change a closed round (8.11, 8.14)', () => {
    fc.assert(
      fc.property(seedArb, choiceArb, filledArb, afterArb, afterArb, (seed, choice, count, t1, t2) => {
        const { state, stale, filled } = setup(seed, count, choice);
        const closed = ok(advance(state, t1));
        expect(ok(roundStatus(closed, t1))).toBe('closed');
        const ballotsBefore = closed.ballots.length;
        const statusesBefore = closed.seats.map((s) => `${s.seatId}:${s.status}`);

        const afterStates: RoundState[] = [closed];
        const note = (r: { ok: true; value: RoundState } | { ok: false; error: { code: string } }) => {
          if (r.ok) afterStates.push(r.value);
        };

        // A later ballot for the stale seat, and a repeat for a filled seat.
        note(recordSeatBallot(closed, ballot(stale, 0, choice), t2));
        const first = filled[0];
        if (first !== undefined) note(recordSeatBallot(closed, ballot(first, 0, choice), t2));
        // A later exclusion of a filled seat.
        if (first !== undefined) note(excludeSeat(closed, first.seatId, 'too-fast', t2));
        // A later release sweep and a replacement of the stale seat.
        note(advance(closed, t2));
        const rep = createReplacementSeat(closed, stale.seatId, 'new-voter', t2 + 1000, t2);
        if (rep.ok) afterStates.push(rep.value.state);
        // A new seat request.
        const req = requestSeat(closed, 'another-voter', t2, t2 + 1000);
        if (req.ok) afterStates.push(req.value.state);

        for (const s of afterStates) {
          expect(ok(roundStatus(s, t2))).toBe('closed');
          expect(s.ballots.length).toBe(ballotsBefore);
          expect(s.seats.map((x) => `${x.seatId}:${x.status}`)).toEqual(statusesBefore);
          expect(s.verdictRequest).toBeUndefined();
          const v = requestVerdictInput(s, t2);
          expect(v.ok).toBe(false);
          if (!v.ok) expect(v.error.details).toEqual({ status: 'closed' });
        }
        // The closed state is only an input to these calls and is unchanged.
        expect(closed.ballots.length).toBe(ballotsBefore);
        expect(closed.closed).toBe(true);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('Feature: arena-core, Property 13: exclusion and replacement on a closed round are refused with round-closed (8.14)', () => {
    fc.assert(
      fc.property(seedArb, choiceArb, filledArb, afterArb, (seed, choice, count, t) => {
        fc.pre(count > 0);
        const { state, stale, filled } = setup(seed, count, choice);
        const closed = ok(advance(state, t));
        const first = filled[0];
        if (first === undefined) throw new Error('setup failed');
        const ex = excludeSeat(closed, first.seatId, 'too-fast', t);
        expect(ex.ok).toBe(false);
        if (!ex.ok) expect(ex.error.details).toMatchObject({ field: 'round', reason: 'round-closed' });
        const rep = createReplacementSeat(closed, stale.seatId, 'new-voter', t + 1000, t);
        expect(rep.ok).toBe(false);
        if (!rep.ok) expect(rep.error.details).toMatchObject({ field: 'round', reason: 'round-closed' });
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
