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
  selectVerdictBallots,
  tally,
} from './index.js';
import type {
  Arm,
  Ballot,
  Choice,
  ExclusionRule,
  RoundState,
  SeatState,
  Tally,
  TallyHistoryEntry,
  VerdictBallots,
} from './index.js';

const NUM_RUNS = 100;
const DEADLINE = 10_000;
const SHORT_DEADLINE = 100;
/** A Round_Deadline far beyond every time these properties use, so the round never closes. */
const ROUND_DEADLINE = Number.MAX_SAFE_INTEGER;
const CHOICES: readonly Choice[] = ['left', 'right', 'tie'];
const FAST: ExclusionRule = { id: 'too-fast', kind: 'min-seat-duration', minMs: 1000 };

const WORKFLOW_IDS = Array.from({ length: DEFAULT_ROUND_PLAN.workflowsPerArena }, (_, i) => `wf-${i}`);
const TASK_IDS = Array.from({ length: DEFAULT_ROUND_PLAN.tasksPerWorkflow }, (_, i) => `task-${i}`);

function at<T>(items: readonly T[], i: number): T {
  const v = items[i % items.length];
  if (v === undefined) throw new Error(`index ${i} out of range`);
  return v;
}

/**
 * The four seats of every scenario, in schedule order:
 * A is cast in full and closed in time, so it is the only Filled_Seat.
 * B is cast in part and stays open.
 * C is cast in full too fast, so it is excluded.
 * D is cast in part and passes its short deadline, so it is released.
 */
const A = 0;
const B = 1;
const C = 2;
const D = 3;

interface Practice {
  kind: 'judge' | 'guest';
  stage: number;
  /** 0..3 pick a real seat, 4 an unknown seat. */
  seat: number;
  entry: number;
  choice: number;
}

interface Base {
  seed: string;
  choiceKeys: number[];
  flips: boolean[];
  dCasts: number;
}

const baseArb: fc.Arbitrary<Base> = fc.record({
  seed: fc.string({ minLength: 1, maxLength: 12 }),
  choiceKeys: fc.array(fc.nat(2), { minLength: 1, maxLength: 48 }),
  flips: fc.array(fc.boolean(), { minLength: 1, maxLength: 48 }),
  dCasts: fc.integer({ min: 0, max: 11 }),
});

/** Practice ballots are added after stages 0 to 5. Later stages cross the deadline of seat B. */
const STAGES = 6;

const practiceArb: fc.Arbitrary<Practice[]> = fc.array(
  fc.record({
    kind: fc.constantFrom('judge' as const, 'guest' as const),
    stage: fc.integer({ min: 0, max: STAGES - 1 }),
    seat: fc.integer({ min: 0, max: 4 }),
    entry: fc.nat(11),
    choice: fc.nat(2),
  }),
  { maxLength: 24 },
);

interface Options {
  /** Counted ballots cast in seat B, which stays open or is released. At most 11. */
  bCasts: number;
  /** Close seat B at its deadline, which releases it. */
  closeB: boolean;
  /** After every seat is closed, try to record the rest of the scheduled ballots of B, C and D. */
  lateAttempts: boolean;
}

interface Built {
  state: RoundState;
  history: TallyHistoryEntry[];
  seats: SeatState[];
}

function initial(seed: string): RoundState {
  const g = createGenerator(seed);
  if (!g.ok) throw new Error('expected a generator');
  const s = buildSchedule({ ...DEFAULT_ROUND_PLAN }, g.value);
  if (!s.ok) throw new Error('expected a schedule');
  const r = createRoundState({ ...DEFAULT_ROUND_PLAN }, s.value, WORKFLOW_IDS, TASK_IDS, ROUND_DEADLINE, [{ ...FAST }]);
  if (!r.ok) throw new Error('expected a round state');
  return r.value;
}

function build(base: Base, practice: readonly Practice[], opts: Options): Built {
  let state = initial(base.seed);
  const seats: SeatState[] = [];
  const history: TallyHistoryEntry[] = [];

  const ballotFor = (s: number, i: number): Ballot => {
    const seat = at(seats, s);
    const entry = at(seat.ballots, i);
    const k = s * 12 + i;
    const pairId = `pair-${s}-${i}`;
    const left: Arm = at(base.flips, k) ? 'workflow' : 'baseline';
    const right: Arm = left === 'workflow' ? 'baseline' : 'workflow';
    history.push({
      ballotToken: `tok-${s}-${i}`,
      mapping: { pairId, left, right, workflowId: entry.workflowId, taskId: entry.taskId },
    });
    return {
      ballotToken: `tok-${s}-${i}`,
      pairId,
      choice: at(CHOICES, at(base.choiceKeys, k)),
      seatId: seat.seatId,
      evidenceClass: 'counted',
      taskId: entry.taskId,
      workflowId: entry.workflowId,
    };
  };

  const cast = (s: number, from: number, to: number, now: number, mustWork: boolean): void => {
    for (let i = from; i < to; i++) {
      const r = recordSeatBallot(state, ballotFor(s, i), now);
      if (r.ok) state = r.value;
      else if (mustWork) throw new Error(`setup failed: ${r.error.code} ${JSON.stringify(r.error.details)}`);
    }
  };

  const close = (s: number, deadline: number, now: number): void => {
    const r = closeSeat(state, at(seats, s).seatId, deadline, now);
    if (!r.ok) throw new Error(`close failed: ${r.error.code} ${JSON.stringify(r.error.details)}`);
    state = r.value.state;
  };

  const addPractice = (stage: number, now: number): void => {
    practice.forEach((p, n) => {
      if (p.stage !== stage) return;
      const seat = at(seats, p.seat < 4 ? p.seat : 0);
      const entry = at(seat.ballots, p.entry);
      const ballot: Ballot = {
        ballotToken: `practice-${n}`,
        pairId: `practice-pair-${n}`,
        choice: at(CHOICES, p.choice),
        seatId: p.seat < 4 ? seat.seatId : 'nobody',
        evidenceClass: p.kind,
        taskId: entry.taskId,
        workflowId: entry.workflowId,
      };
      const r = recordSeatBallot(state, ballot, now);
      if (!r.ok) throw new Error(`practice failed: ${r.error.code} ${JSON.stringify(r.error.details)}`);
      state = r.value;
    });
  };

  // Stage 0: four seats.
  for (let i = 0; i < 4; i++) {
    const r = requestSeat(state, `voter-${i}`, 0, i === D ? SHORT_DEADLINE : DEADLINE);
    if (!r.ok) throw new Error('expected a seat');
    state = r.value.state;
    seats.push(r.value.seat);
  }
  addPractice(0, 0);
  // Stage 1: D is cast in part before its short deadline.
  cast(D, 0, base.dCasts, 50, true);
  addPractice(1, 50);
  // Stage 2: C is cast in full and too fast, then closed. It is excluded.
  cast(C, 0, 12, 500, true);
  close(C, DEADLINE, 500);
  addPractice(2, 500);
  // Stage 3: B is cast in part.
  cast(B, 0, opts.bCasts, 600, true);
  addPractice(3, 600);
  // Stage 4: A is cast in full.
  cast(A, 0, 12, 5_000, true);
  addPractice(4, 5_000);
  // Stage 5: A closes in time. It is the only Filled_Seat.
  close(A, DEADLINE, 6_000);
  addPractice(5, 6_000);
  // Stage 6: B closes at its deadline and is released. Late counted ballots are all refused.
  if (opts.closeB) close(B, DEADLINE, DEADLINE);
  if (opts.lateAttempts) {
    for (const s of [B, C, D]) cast(s, 0, 12, DEADLINE, false);
  }

  // Mappings for every scheduled ballot, so an extra ballot never lacks one.
  for (let s = 0; s < 4; s++) for (let i = 0; i < 12; i++) ballotFor(s, i);
  return { state, history, seats };
}

function verdictInput(state: RoundState): VerdictBallots {
  const r = selectVerdictBallots(state);
  if (!r.ok) throw new Error('expected a verdict input');
  return r.value;
}

function mustTally(history: readonly TallyHistoryEntry[], state: RoundState): Tally {
  const r = tally(history, state);
  if (!r.ok) throw new Error(`tally failed: ${r.error.code} ${JSON.stringify(r.error.details)}`);
  return r.value;
}

/**
 * The engine has no listing function yet. What a listing is built from is the Verdict input and
 * the counted tally, so these two are compared, together with the seat statuses and exclusion
 * records they depend on.
 */
function listingInputs(b: Built) {
  return {
    verdict: verdictInput(b.state),
    tally: mustTally(b.history, b.state),
    seats: b.state.seats.map((s) => ({ seatId: s.seatId, status: s.status })),
    exclusions: b.state.exclusions ?? [],
  };
}

describe('practice isolation', () => {
  // Feature: arena-core, Property 5
  it('Feature: arena-core, Property 5: adding or removing judge and guest ballots leaves the tally, the Verdict input and the listing inputs unchanged', () => {
    fc.assert(
      fc.property(baseArb, practiceArb, fc.nat(24), fc.integer({ min: 0, max: 11 }), (base, practice, cut, bCasts) => {
        const opts: Options = { bCasts, closeB: false, lateAttempts: false };
        const none = build(base, [], opts);
        const all = build(base, practice, opts);
        const some = build(base, practice.slice(0, cut % (practice.length + 1)), opts);

        // The practice ballots really are in the history of the states that have them.
        expect(all.state.ballots.length).toBe(none.state.ballots.length + practice.length);

        const expected = listingInputs(none);
        expect(listingInputs(all)).toEqual(expected);
        expect(listingInputs(some)).toEqual(expected);

        // Only seat A is a Filled_Seat, so the input is exactly its 12 counted ballots.
        const ballots = expected.verdict.ballots;
        expect(ballots).toHaveLength(12);
        const seatA = at(none.seats, A).seatId;
        for (const r of ballots) {
          expect(r.ballot.evidenceClass).toBe('counted');
          expect(r.ballot.seatId).toBe(seatA);
        }
        expect(expected.tally.perWorkflow.reduce((n, w) => n + w.counts.total, 0)).toBe(12);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: arena-core, Property 5
  it('Feature: arena-core, Property 5: counted ballots from a seat that is not a Filled_Seat leave the Verdict input unchanged', () => {
    fc.assert(
      fc.property(
        baseArb,
        practiceArb,
        fc.integer({ min: 0, max: 11 }),
        fc.integer({ min: 0, max: 11 }),
        fc.boolean(),
        fc.boolean(),
        (base, practice, b0, b1, closeB, lateAttempts) => {
          const lo = Math.min(b0, b1);
          const hi = Math.max(b0, b1);
          const before = build(base, practice, { bCasts: lo, closeB, lateAttempts: false });
          const after = build(base, practice, { bCasts: hi, closeB, lateAttempts });

          // The extra counted ballots are in the history (seat B, or the late attempts that were
          // refused) or at least the states differ only by ballots of seats that are not filled.
          expect(after.state.ballots.length).toBeGreaterThanOrEqual(before.state.ballots.length);
          const seatA = at(after.seats, A).seatId;
          const filled = after.state.seats.filter((s) => s.status === 'filled').map((s) => s.seatId);
          expect(filled).toEqual([seatA]);
          const extra = after.state.ballots.filter(
            (r) => r.ballot.evidenceClass === 'counted' && r.ballot.seatId !== seatA,
          );
          expect(extra.length).toBeGreaterThanOrEqual(12 + lo);

          const expected = listingInputs(before);
          const got = listingInputs(after);
          expect(got.verdict).toEqual(expected.verdict);
          expect(got.tally).toEqual(expected.tally);
          expect(got.verdict.ballots).toHaveLength(12);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });
});
