import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  DEFAULT_ROUND_PLAN,
  buildSchedule,
  closeSeat,
  createGenerator,
  createRoundState,
  decideSeatExclusion,
  excludeSeat,
  recordSeatBallot,
  requestSeat,
  roundStatus,
} from './index.js';
import type { Choice, ExclusionRule, RoundPlan, RoundState, SeatState } from './index.js';

const PLAN: RoundPlan = { ...DEFAULT_ROUND_PLAN };
const WORKFLOW_IDS = Array.from({ length: PLAN.workflowsPerArena }, (_, i) => `wf-${i}`);
const TASK_IDS = Array.from({ length: PLAN.tasksPerWorkflow }, (_, i) => `task-${i}`);
const SEAT_DEADLINE = 50_000;
const ROUND_DEADLINE = 100_000;
const RULE_ID = 'too-fast';
const NUM_RUNS = 100;

function ok<T>(r: { ok: true; value: T } | { ok: false; error: { code: string } }): T {
  if (!r.ok) throw new Error(`unexpected error: ${r.error.code}`);
  return r.value;
}

function round(seed: string, minMs: number): RoundState {
  const rules: ExclusionRule[] = [{ id: RULE_ID, kind: 'min-seat-duration', minMs }];
  const g = ok(createGenerator(seed));
  const s = ok(buildSchedule(PLAN, g));
  return ok(createRoundState(PLAN, s, WORKFLOW_IDS, TASK_IDS, ROUND_DEADLINE, rules));
}

/** Takes a seat at time 0 and records every scheduled counted ballot at `at`, with the given choices. */
function fillSeat(
  start: RoundState,
  voter: string,
  at: number,
  choiceFor: (i: number) => Choice,
  close: boolean,
): { state: RoundState; seat: SeatState } {
  const taken = ok(requestSeat(start, voter, 0, SEAT_DEADLINE));
  let state = taken.state;
  taken.seat.ballots.forEach((entry, i) => {
    state = ok(
      recordSeatBallot(
        state,
        {
          ballotToken: `${taken.seat.seatId}-tok-${i}`,
          pairId: `${taken.seat.seatId}-pair-${i}`,
          choice: choiceFor(i),
          seatId: taken.seat.seatId,
          evidenceClass: 'counted',
          taskId: entry.taskId,
          workflowId: entry.workflowId,
        },
        at,
      ),
    );
  });
  if (close) state = ok(closeSeat(state, taken.seat.seatId, at + 1)).state;
  return { state, seat: taken.seat };
}

const seedArb = fc.string({ minLength: 1, maxLength: 12 });
const choiceArb = fc.constantFrom<Choice>('left', 'right', 'tie');
const choicesArb = fc.array(choiceArb, { minLength: 64, maxLength: 64 });
const atArb = fc.integer({ min: 0, max: 5000 });
const minMsArb = fc.integer({ min: 0, max: 5000 });

/** The exclusion decision and the outcome of excluding, reduced to values that ignore Choice by construction. */
function decision(state: RoundState, seatId: string, now: number): { rule: string | null; excluded: boolean; code: string } {
  const d = ok(decideSeatExclusion(state, seatId));
  const e = excludeSeat(state, seatId, RULE_ID, now);
  return {
    rule: d?.id ?? null,
    excluded: e.ok,
    code: e.ok ? 'ok' : String((e.error.details as { reason?: unknown } | undefined)?.reason),
  };
}

describe('Feature: arena-core, Property 11: exclusion independence', () => {
  it('Feature: arena-core, Property 11: changing every Choice in a seat leaves its exclusion decision unchanged (7.5, 7.7)', () => {
    fc.assert(
      fc.property(seedArb, atArb, minMsArb, choicesArb, choicesArb, (seed, at, minMs, a, b) => {
        const one = fillSeat(round(seed, minMs), 'voter-1', at, (i) => a[i] ?? 'left', false);
        const two = fillSeat(round(seed, minMs), 'voter-1', at, (i) => b[i] ?? 'left', false);
        const flipped = fillSeat(round(seed, minMs), 'voter-1', at, (i) => (a[i] === 'left' ? 'right' : 'left'), false);
        const now = at + 10;
        const base = decision(one.state, one.seat.seatId, now);
        expect(decision(two.state, two.seat.seatId, now)).toEqual(base);
        expect(decision(flipped.state, flipped.seat.seatId, now)).toEqual(base);
        // The decision follows timing alone: the rule applies exactly when the last ballot came within minMs.
        expect(base.rule !== null).toBe(at < minMs);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('Feature: arena-core, Property 11: exclusion removes whole seats only and changes no ballot or other seat (7.3, 7.4, 7.6)', () => {
    fc.assert(
      fc.property(seedArb, fc.integer({ min: 0, max: 999 }), choicesArb, (seed, at, choices) => {
        const first = fillSeat(round(seed, 1000), 'voter-1', at, (i) => choices[i] ?? 'left', false);
        const second = fillSeat(first.state, 'voter-2', at, (i) => choices[i + 1] ?? 'right', false);
        const before = JSON.stringify(second.state);
        const r = ok(excludeSeat(second.state, first.seat.seatId, RULE_ID, at + 10));
        expect(JSON.stringify(second.state)).toBe(before);
        expect(r.ballots).toEqual(second.state.ballots);
        expect(r.ballots.filter((x) => x.ballot.seatId === first.seat.seatId)).toHaveLength(first.seat.ballots.length);
        expect(r.exclusions).toEqual([{ seatId: first.seat.seatId, ruleId: RULE_ID }]);
        r.seats.forEach((s, i) => {
          const was = second.state.seats[i];
          if (s.seatId === first.seat.seatId) expect(s.status).toBe('excluded');
          else expect(s).toEqual(was);
        });
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('Feature: arena-core, Property 11: a reason outside the frozen list is rejected and changes nothing (7.3, 7.6)', () => {
    fc.assert(
      fc.property(
        seedArb,
        fc.string({ maxLength: 20 }).filter((s) => s !== RULE_ID),
        choicesArb,
        (seed, reason, choices) => {
          const { state, seat } = fillSeat(round(seed, 1000), 'voter-1', 5, (i) => choices[i] ?? 'left', false);
          const before = JSON.stringify(state);
          const r = excludeSeat(state, seat.seatId, reason, 20);
          expect(r.ok).toBe(false);
          if (r.ok) return;
          expect(r.error.code).toBe('ExclusionError');
          expect(r.error.details).toEqual({ field: 'reason', reason: 'reason-not-in-frozen-list' });
          expect(JSON.stringify(state)).toBe(before);
          expect(state.exclusions).toBeUndefined();
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it('Feature: arena-core, Property 11: an exclusion on a complete round returns an error and changes nothing (7.10)', () => {
    fc.assert(
      fc.property(
        seedArb,
        // Ballots at or after minMs (1000) so Seat_Close fills every seat instead of excluding it.
        fc.integer({ min: 1000, max: 5000 }),
        choiceArb,
        fc.integer({ min: 6000, max: ROUND_DEADLINE - 1 }),
        (seed, at, choice, now) => {
          let state = round(seed, 1000);
          let firstSeat: SeatState | undefined;
          for (let v = 0; v < PLAN.seats; v++) {
            const f = fillSeat(state, `voter-${v}`, at, () => choice, true);
            state = f.state;
            firstSeat ??= f.seat;
          }
          expect(ok(roundStatus(state, now))).toBe('complete');
          if (firstSeat === undefined) throw new Error('setup failed');
          const before = JSON.stringify(state);
          const r = excludeSeat(state, firstSeat.seatId, RULE_ID, now);
          expect(r.ok).toBe(false);
          if (r.ok) return;
          expect(r.error.code).toBe('ExclusionError');
          expect(r.error.details).toEqual({ field: 'round', reason: 'round-complete' });
          expect(JSON.stringify(state)).toBe(before);
          expect(state.exclusions).toBeUndefined();
          expect(ok(roundStatus(state, now))).toBe('complete');
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });
});
