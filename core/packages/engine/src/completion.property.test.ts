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
  selectVerdictBallots,
} from './index.js';
import type { Ballot, RoundPlan, RoundState, SeatState } from './index.js';

const PLAN: RoundPlan = { ...DEFAULT_ROUND_PLAN };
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

/** Fills `count` seats completely. Returns the state and the filled seats. */
function fill(start: RoundState, count: number, choice: 'left' | 'right'): { state: RoundState; seats: SeatState[] } {
  let state = start;
  const seats: SeatState[] = [];
  for (let v = 0; v < count; v++) {
    const taken = ok(requestSeat(state, `voter-${v}`, 0, SEAT_DEADLINE));
    state = taken.state;
    for (let i = 0; i < taken.seat.ballots.length; i++) {
      state = ok(recordSeatBallot(state, ballot(taken.seat, i, choice), 1000));
    }
    state = ok(closeSeat(state, taken.seat.seatId, 2000)).state;
    seats.push(taken.seat);
  }
  return { state, seats };
}

const seedArb = fc.string({ minLength: 1, maxLength: 12 });
const choiceArb = fc.constantFrom<'left' | 'right'>('left', 'right');

describe('Feature: arena-core, Property 4: completion', () => {
  it('Feature: arena-core, Property 4: adding a ballot never makes a complete round incomplete (8.1, 8.2, 8.7)', () => {
    fc.assert(
      fc.property(
        seedArb,
        choiceArb,
        fc.integer({ min: 0, max: ROUND_DEADLINE - 1 }),
        fc.nat({ max: PLAN.seats - 1 }),
        fc.nat({ max: 50 }),
        (seed, choice, now, seatIdx, ballotIdx) => {
          const { state, seats } = fill(round(seed), PLAN.seats, choice);
          expect(ok(roundStatus(state, now))).toBe('complete');
          const seat = seats[seatIdx];
          if (seat === undefined) throw new Error('setup failed');
          const entryIdx = ballotIdx % seat.ballots.length;
          // Extra ballot attempts: a repeat of a stored ballot, and a new seat request.
          const again = recordSeatBallot(state, ballot(seat, entryIdx, choice), now);
          const after = again.ok ? again.value : state;
          expect(ok(roundStatus(after, now))).toBe('complete');
          const extra = requestSeat(after, 'late-voter', now, SEAT_DEADLINE);
          const afterExtra = extra.ok ? extra.value.state : after;
          expect(ok(roundStatus(afterExtra, now))).toBe('complete');
          // Fresh practice ballots are accepted on a complete round, and change neither the
          // status nor the Counted_Ballots the verdict reads. They carry the seatId of a filled
          // seat, so only the evidence-class rule keeps them out of the verdict, not the seat filter.
          const counted = ok(selectVerdictBallots(state)).ballots;
          const inputBefore = ok(requestVerdictInput(state, now)).record.input;
          let current = afterExtra;
          for (const evidenceClass of ['judge', 'guest'] as const) {
            const entry = seat.ballots[entryIdx];
            if (entry === undefined) throw new Error('setup failed');
            const practice: Ballot = {
              ballotToken: `${evidenceClass}-tok-${now}`,
              pairId: `${evidenceClass}-pair-${now}`,
              choice,
              seatId: seat.seatId,
              evidenceClass,
              taskId: entry.taskId,
              workflowId: entry.workflowId,
            };
            const before = current.ballots.length;
            current = ok(recordSeatBallot(current, practice, now));
            expect(current.ballots).toHaveLength(before + 1);
            expect(current.ballots.filter((r) => r.ballot.ballotToken === practice.ballotToken)).toEqual([
              { ballot: practice, recordedAt: now },
            ]);
            expect(ok(roundStatus(current, now))).toBe('complete');
            expect(ok(selectVerdictBallots(current)).ballots).toEqual(counted);
          }
          // Neither state has an earlier verdict request, so each call builds its record input.
          expect(current.verdictRequest).toBeUndefined();
          expect(state.verdictRequest).toBeUndefined();
          expect(ok(requestVerdictInput(current, now)).record.input).toEqual(inputBefore);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it('Feature: arena-core, Property 4: statuses never go from complete back to open while filling (8.1)', () => {
    fc.assert(
      fc.property(seedArb, choiceArb, (seed, choice) => {
        let state = round(seed);
        let wasComplete = false;
        for (let v = 0; v < PLAN.seats; v++) {
          const taken = ok(requestSeat(state, `voter-${v}`, 0, SEAT_DEADLINE));
          state = taken.state;
          for (let i = 0; i < taken.seat.ballots.length; i++) {
            state = ok(recordSeatBallot(state, ballot(taken.seat, i, choice), 1000));
            const complete = ok(roundStatus(state, 1000)) === 'complete';
            if (wasComplete) expect(complete).toBe(true);
            wasComplete = wasComplete || complete;
          }
          state = ok(closeSeat(state, taken.seat.seatId, 2000)).state;
          const complete = ok(roundStatus(state, 2000)) === 'complete';
          if (wasComplete) expect(complete).toBe(true);
          wasComplete = wasComplete || complete;
        }
        expect(wasComplete).toBe(true);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('Feature: arena-core, Property 4: a verdict request on an open round errors with open and makes no input (8.5)', () => {
    fc.assert(
      fc.property(
        seedArb,
        choiceArb,
        fc.nat({ max: PLAN.seats - 1 }),
        fc.integer({ min: 2000, max: ROUND_DEADLINE - 1 }),
        (seed, choice, filled, now) => {
          const { state } = fill(round(seed), filled, choice);
          expect(ok(roundStatus(state, now))).toBe('open');
          const r = requestVerdictInput(state, now);
          expect(r.ok).toBe(false);
          if (r.ok) return;
          expect(r.error.code).toBe('VerdictGateError');
          expect(r.error.details).toEqual({ status: 'open' });
          expect('value' in r).toBe(false);
          expect(state.verdictRequest).toBeUndefined();
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it('Feature: arena-core, Property 4: a round complete before the deadline stays complete after it (8.13)', () => {
    fc.assert(
      fc.property(
        seedArb,
        choiceArb,
        fc.integer({ min: 2000, max: ROUND_DEADLINE - 1 }),
        fc.integer({ min: ROUND_DEADLINE, max: ROUND_DEADLINE * 100 }),
        (seed, choice, before, after) => {
          const { state } = fill(round(seed), PLAN.seats, choice);
          expect(ok(roundStatus(state, before))).toBe('complete');
          expect(ok(roundStatus(state, after))).toBe('complete');
          const r = requestVerdictInput(state, after);
          expect(r.ok).toBe(true);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });
});
