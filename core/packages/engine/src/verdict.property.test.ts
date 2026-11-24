import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  DEFAULT_ROUND_PLAN,
  buildSchedule,
  closeSeat,
  createGenerator,
  createRoundState,
  recordSeatBallot,
  requestSeat,
  requestVerdictInput,
  roundStatus,
} from './index.js';
import type { Ballot, RoundPlan, RoundState, SeatState } from './index.js';

const PLAN: RoundPlan = { ...DEFAULT_ROUND_PLAN };
const PLANNED_TOTAL = PLAN.seats * PLAN.ballotsPerSeat;
const WORKFLOW_IDS = Array.from({ length: PLAN.workflowsPerArena }, (_, i) => `wf-${i}`);
const TASK_IDS = Array.from({ length: PLAN.tasksPerWorkflow }, (_, i) => `task-${i}`);
const SEAT_DEADLINE = 50_000;
const ROUND_DEADLINE = 100_000;
const NUM_RUNS = 100;

function ok<T>(r: { ok: true; value: T } | { ok: false; error: { code: string } }): T {
  if (!r.ok) throw new Error(`unexpected error: ${r.error.code}`);
  return r.value;
}

function round(seed: string): RoundState {
  const g = ok(createGenerator(seed));
  const s = ok(buildSchedule(PLAN, g));
  return ok(createRoundState(PLAN, s, WORKFLOW_IDS, TASK_IDS, ROUND_DEADLINE));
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

function fillAll(start: RoundState, choice: 'left' | 'right'): RoundState {
  let state = start;
  for (let v = 0; v < PLAN.seats; v++) {
    const taken = ok(requestSeat(state, `voter-${v}`, 0, SEAT_DEADLINE));
    state = taken.state;
    for (let i = 0; i < taken.seat.ballots.length; i++) {
      state = ok(recordSeatBallot(state, ballot(taken.seat, i, choice), 1000));
    }
    state = ok(closeSeat(state, taken.seat.seatId, 2000)).state;
  }
  return state;
}

const seedArb = fc.string({ minLength: 1, maxLength: 12 });
const choiceArb = fc.constantFrom<'left' | 'right'>('left', 'right');
const laterTimesArb = fc.array(fc.integer({ min: 2000, max: ROUND_DEADLINE * 100 }), {
  minLength: 1,
  maxLength: 5,
});

describe('Feature: arena-core, Property 14: verdict gate', () => {
  it('Feature: arena-core, Property 14: the first request returns the input and every later one returns the earlier record (8.4, 8.6)', () => {
    fc.assert(
      fc.property(
        seedArb,
        choiceArb,
        fc.integer({ min: 2000, max: ROUND_DEADLINE * 100 }),
        laterTimesArb,
        (seed, choice, firstAt, laterAts) => {
          const done = fillAll(round(seed), choice);
          expect(done.verdictRequest).toBeUndefined();
          expect(ok(roundStatus(done, firstAt))).toBe('complete');
          const first = ok(requestVerdictInput(done, firstAt));
          expect(first.record.requestedAt).toBe(firstAt);
          expect(first.state.verdictRequest).toBe(first.record);
          // The input state is untouched.
          expect(done.verdictRequest).toBeUndefined();
          let current = first.state;
          for (const at of laterAts) {
            const again = ok(requestVerdictInput(current, at));
            expect(again.record).toBe(first.record);
            expect(again.record.requestedAt).toBe(firstAt);
            expect(again.record.input).toBe(first.record.input);
            expect(again.state.verdictRequest).toBe(first.record);
            current = again.state;
          }
          // A repeat on the original (unrecorded) state computes an equal input, not a different one.
          const replay = ok(requestVerdictInput(done, firstAt));
          expect(replay.record).toEqual(first.record);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it('Feature: arena-core, Property 14: the Verdict input holds exactly the planned total of Counted_Ballots (8.8)', () => {
    fc.assert(
      fc.property(seedArb, choiceArb, fc.integer({ min: 2000, max: ROUND_DEADLINE * 100 }), (seed, choice, at) => {
        const done = fillAll(round(seed), choice);
        const { record } = ok(requestVerdictInput(done, at));
        const ballots = record.input.ballots;
        expect(ballots.length).toBe(PLANNED_TOTAL);
        expect(new Set(ballots.map((b) => b.ballot.ballotToken)).size).toBe(PLANNED_TOTAL);
        for (const b of ballots) expect(b.ballot.evidenceClass).toBe('counted');
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
