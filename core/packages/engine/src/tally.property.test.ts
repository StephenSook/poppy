import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ROUND_PLAN,
  buildSchedule,
  closeSeat,
  createGenerator,
  createRoundState,
  recordSeatBallot,
  requestSeat,
  tally,
} from './index.js';
import type { Arm, Ballot, Choice, RoundState, SeatState, Tally, TallyHistoryEntry } from './index.js';

const NUM_RUNS = 100;
const DEADLINE = 10_000;
/** A Round_Deadline far beyond every time these properties use, so the round never closes. */
const ROUND_DEADLINE = Number.MAX_SAFE_INTEGER;
const CAST_AT = 5_000;
const CLOSE_AT = 6_000;
const MAX_SEATS = 8;
const CHOICES: readonly Choice[] = ['left', 'right', 'tie'];

const WORKFLOW_IDS = Array.from({ length: DEFAULT_ROUND_PLAN.workflowsPerArena }, (_, i) => `wf-${i}`);
const TASK_IDS = Array.from({ length: DEFAULT_ROUND_PLAN.tasksPerWorkflow }, (_, i) => `task-${i}`);

function at<T>(items: readonly T[], i: number): T {
  const v = items[i % items.length];
  if (v === undefined) throw new Error(`index ${i} out of range`);
  return v;
}

interface Scenario {
  seed: string;
  seatCount: number;
  /** Per requested seat, how many of its scheduled ballots are cast. Clamped to the schedule. */
  casts: number[];
  choiceKeys: number[];
  flips: boolean[];
  /** Keys that fix the casting order and the history order. */
  orderKeys: number[];
  practice: { kind: 'judge' | 'guest'; seat: number; entry: number; choice: number }[];
  dupMask: boolean[];
}

const scenarioArb: fc.Arbitrary<Scenario> = fc.record({
  seed: fc.string({ minLength: 1, maxLength: 12 }),
  seatCount: fc.integer({ min: 0, max: MAX_SEATS }),
  casts: fc.array(fc.integer({ min: 0, max: 12 }), { minLength: MAX_SEATS, maxLength: MAX_SEATS }),
  choiceKeys: fc.array(fc.nat(2), { minLength: 1, maxLength: 96 }),
  flips: fc.array(fc.boolean(), { minLength: 1, maxLength: 96 }),
  orderKeys: fc.array(fc.nat(1000), { minLength: 1, maxLength: 96 }),
  practice: fc.array(
    fc.record({
      kind: fc.constantFrom('judge' as const, 'guest' as const),
      seat: fc.nat(MAX_SEATS),
      entry: fc.nat(11),
      choice: fc.nat(2),
    }),
    { maxLength: 6 },
  ),
  dupMask: fc.array(fc.boolean(), { minLength: 1, maxLength: 96 }),
});

interface Item {
  ballot: Ballot;
  mapping: TallyHistoryEntry['mapping'];
}

interface Built {
  state: RoundState;
  history: TallyHistoryEntry[];
  /** Every counted ballot that was accepted, for a later re-record check. */
  accepted: Ballot[];
}

function initial(seed: string): RoundState {
  const g = createGenerator(seed);
  if (!g.ok) throw new Error('expected a generator');
  const s = buildSchedule({ ...DEFAULT_ROUND_PLAN }, g.value);
  if (!s.ok) throw new Error('expected a schedule');
  const r = createRoundState({ ...DEFAULT_ROUND_PLAN }, s.value, WORKFLOW_IDS, TASK_IDS, ROUND_DEADLINE);
  if (!r.ok) throw new Error('expected a round state');
  return r.value;
}

function reorder<T>(items: readonly T[], keys: readonly number[]): T[] {
  return items
    .map((x, i) => ({ x, key: at(keys, i) * 1000 + i }))
    .sort((a, b) => a.key - b.key)
    .map((e) => e.x);
}

/**
 * Seats `seatCount` identities, casts a prefix of each seat's scheduled ballots in an order fixed
 * by `orderKeys`, adds practice ballots, and closes every requested seat. With `twice`, each
 * masked counted ballot is recorded again right after it is first recorded. Tokens and mappings
 * depend only on the seat and the schedule position, so every build of one scenario (with the
 * same `twice`) produces the same ballots.
 */
function build(sc: Scenario, reverseHistory: boolean, twice: boolean): Built {
  let state = initial(sc.seed);
  const seats: SeatState[] = [];
  for (let i = 0; i < sc.seatCount; i++) {
    const r = requestSeat(state, `voter-${i}`, 0, DEADLINE);
    if (!r.ok) break;
    state = r.value.state;
    seats.push(r.value.seat);
  }

  const todo: Item[] = [];
  seats.forEach((seat, si) => {
    const n = Math.min(at(sc.casts, si), seat.ballots.length);
    seat.ballots.slice(0, n).forEach((entry, i) => {
      const k = si * 12 + i;
      const token = `tok-${si}-${i}`;
      const pairId = `pair-${si}-${i}`;
      const left: Arm = at(sc.flips, k) ? 'workflow' : 'baseline';
      const right: Arm = left === 'workflow' ? 'baseline' : 'workflow';
      todo.push({
        ballot: {
          ballotToken: token,
          pairId,
          choice: at(CHOICES, at(sc.choiceKeys, k)),
          seatId: seat.seatId,
          evidenceClass: 'counted',
          taskId: entry.taskId,
          workflowId: entry.workflowId,
        },
        mapping: { pairId, left, right, workflowId: entry.workflowId, taskId: entry.taskId },
      });
    });
  });
  const casting = reorder(todo, sc.orderKeys);

  const accepted: Ballot[] = [];
  casting.forEach((item, i) => {
    const r = recordSeatBallot(state, item.ballot, CAST_AT);
    if (!r.ok) throw new Error(`setup failed: ${r.error.code} ${JSON.stringify(r.error.details)}`);
    state = r.value;
    accepted.push(item.ballot);
    if (twice && at(sc.dupMask, i)) {
      const again = recordSeatBallot(state, item.ballot, CAST_AT + 1);
      if (!again.ok) throw new Error('setup failed on repeat');
      state = again.value;
    }
  });

  sc.practice.forEach((p, i) => {
    if (seats.length === 0) return;
    const seat = at(seats, p.seat);
    const entry = at(seat.ballots, p.entry);
    const ballot: Ballot = {
      ballotToken: `practice-${i}`,
      pairId: `practice-pair-${i}`,
      choice: at(CHOICES, p.choice),
      seatId: p.seat % 2 === 0 ? seat.seatId : 'nobody',
      evidenceClass: p.kind,
      taskId: entry.taskId,
      workflowId: entry.workflowId,
    };
    const r = recordSeatBallot(state, ballot, CAST_AT);
    if (r.ok) {
      state = r.value;
      if (twice && at(sc.dupMask, i)) {
        const again = recordSeatBallot(state, ballot, CAST_AT + 1);
        if (again.ok) state = again.value;
      }
    }
  });

  for (const seat of seats) {
    const c = closeSeat(state, seat.seatId, DEADLINE, CLOSE_AT);
    if (c.ok) state = c.value.state;
  }

  const history = (reverseHistory ? [...todo].reverse() : todo).map((t) => ({
    ballotToken: t.ballot.ballotToken,
    mapping: t.mapping,
  }));
  return { state, history, accepted };
}

function mustTally(history: readonly TallyHistoryEntry[], state: RoundState): Tally {
  const r = tally(history, state);
  if (!r.ok) throw new Error(`tally failed: ${r.error.code} ${JSON.stringify(r.error.details)}`);
  return r.value;
}

interface Count {
  left: number;
  right: number;
  tie: number;
  workflowWins: number;
  baselineWins: number;
  total: number;
}

function blankCount(): Count {
  return { left: 0, right: 0, tie: 0, workflowWins: 0, baselineWins: 0, total: 0 };
}

/**
 * A recount straight from the state's stored ballots and the history, done without calling
 * `tally`. Mirrors the rules in the design and docstrings: only `counted` ballots of `filled`
 * seats count, once per ballotToken, and `choice: tie` is a tie regardless of the mapping.
 */
function recount(history: readonly TallyHistoryEntry[], state: RoundState): Map<string, Count> {
  const mappings = new Map(history.map((h) => [h.ballotToken, h.mapping]));
  const filled = new Set(state.seats.filter((s) => s.status === 'filled').map((s) => s.seatId));
  const seen = new Set<string>();
  const out = new Map<string, Count>();
  for (const { ballot: b } of state.ballots) {
    if (b.evidenceClass !== 'counted' || !filled.has(b.seatId) || seen.has(b.ballotToken)) continue;
    seen.add(b.ballotToken);
    const m = mappings.get(b.ballotToken);
    if (m === undefined) throw new Error('history is missing a counted ballot');
    const c = out.get(b.workflowId) ?? blankCount();
    c[b.choice] += 1;
    c.total += 1;
    const arm: Arm | 'tie' = b.choice === 'tie' ? 'tie' : b.choice === 'left' ? m.left : m.right;
    if (arm === 'workflow') c.workflowWins += 1;
    if (arm === 'baseline') c.baselineWins += 1;
    out.set(b.workflowId, c);
  }
  return out;
}

function toCount(c: { left: number; right: number; tie: number; workflowWins: number; baselineWins: number; total: number }): Count {
  return { left: c.left, right: c.right, tie: c.tie, workflowWins: c.workflowWins, baselineWins: c.baselineWins, total: c.total };
}

describe('ballots and tally', () => {
  // Feature: arena-core, Property 3
  it('Feature: arena-core, Property 3: recording any ballot twice gives the same state as once', () => {
    fc.assert(
      fc.property(scenarioArb, (sc) => {
        const once = build(sc, false, false);
        const twiceBuilt = build(sc, false, true);
        expect(twiceBuilt.state).toEqual(once.state);

        // Re-recording each already-accepted ballot on the final state changes nothing.
        for (const ballot of once.accepted) {
          const r = recordSeatBallot(once.state, ballot, CLOSE_AT);
          expect(r.ok).toBe(true);
          if (r.ok) expect(r.value).toEqual(once.state);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: arena-core, Property 3
  it('Feature: arena-core, Property 3: the counted tally equals a recount, in any order, with or without duplicates', () => {
    fc.assert(
      fc.property(scenarioArb, (sc) => {
        const built = build(sc, false, false);
        const expected = recount(built.history, built.state);

        const variants: readonly TallyHistoryEntry[][] = [
          built.history,
          [...built.history].reverse(),
          reorder(built.history, sc.orderKeys),
          [...built.history, ...built.history],
        ];
        for (const history of variants) {
          const t = mustTally(history, built.state);
          expect(t.perWorkflow).toHaveLength(expected.size);
          for (const row of t.perWorkflow) {
            const want = expected.get(row.workflowId);
            expect(want).toBeDefined();
            if (want !== undefined) expect(toCount(row.counts)).toEqual(want);
          }
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: arena-core, Property 3
  it('Feature: arena-core, Property 3: per workflow, left, right and tie sum to the counted ballots of filled seats', () => {
    fc.assert(
      fc.property(scenarioArb, (sc) => {
        const built = build(sc, false, false);
        const t = mustTally(built.history, built.state);

        const filled = new Set(built.state.seats.filter((s) => s.status === 'filled').map((s) => s.seatId));
        const perWorkflowFromState = new Map<string, number>();
        const seen = new Set<string>();
        for (const { ballot: b } of built.state.ballots) {
          if (b.evidenceClass !== 'counted' || !filled.has(b.seatId) || seen.has(b.ballotToken)) continue;
          seen.add(b.ballotToken);
          perWorkflowFromState.set(b.workflowId, (perWorkflowFromState.get(b.workflowId) ?? 0) + 1);
        }

        expect(t.perWorkflow).toHaveLength(perWorkflowFromState.size);
        for (const row of t.perWorkflow) {
          const c = row.counts;
          expect(c.left + c.right + c.tie).toBe(c.total);
          expect(c.workflowWins + c.baselineWins + c.tie).toBe(c.total);
          expect(c.total).toBe(perWorkflowFromState.get(row.workflowId));
        }
        const grandTotal = [...perWorkflowFromState.values()].reduce((a, b) => a + b, 0);
        expect(t.perWorkflow.reduce((a, r) => a + r.counts.total, 0)).toBe(grandTotal);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
