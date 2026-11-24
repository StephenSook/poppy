import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { DEFAULT_ROUND_PLAN, MAX_TASKS_PER_WORKFLOW_PER_SEAT } from './plan.js';
import { createGenerator } from './random.js';
import { buildSchedule } from './schedule.js';
import type { SeatSchedule } from './schedule.js';
import { createRoundState, recordSeatBallot, requestSeat } from './seats.js';
import type { SeatState } from './seats.js';
import type { RoundState } from './ballots.js';
import type { Ballot, EvidenceClass, RoundPlan } from './types.js';

const NUM_RUNS = 100;
const NOW = 1;
/** A Round_Deadline far beyond every time these properties use, so the round never closes. */
const ROUND_DEADLINE = Number.MAX_SAFE_INTEGER;

const W_MAX = 4;
const K_MAX = 4;
const T_MAX = 24;
const M_MAX = 2;

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

function at<T>(items: readonly T[], i: number): T {
  const v = items[i];
  if (v === undefined) throw new Error(`index ${i} out of range`);
  return v;
}

/**
 * Small valid plans, built the way plan.property.test.ts builds them: S*k = T*B,
 * ballotsPerSeat = W*k, W*k <= T, k <= 4. B ranges over the positive multiples of k/gcd(k, T).
 */
const smallPlan: fc.Arbitrary<RoundPlan> = fc
  .tuple(fc.integer({ min: 1, max: W_MAX }), fc.integer({ min: 1, max: K_MAX }))
  .chain(([w, k]) =>
    fc.integer({ min: w * k, max: T_MAX }).chain((t) => {
      const step = k / gcd(k, t);
      return fc.integer({ min: 1, max: M_MAX }).map((m): RoundPlan => {
        const b = step * m;
        return {
          workflowsPerArena: w,
          tasksPerWorkflow: t,
          countedBallotsPerTaskPerWorkflow: b,
          seats: (t * b) / k,
          ballotsPerSeat: w * k,
          tasksPerWorkflowPerSeat: k,
        };
      });
    }),
  );

const seedArb = fc.string({ minLength: 1, maxLength: 20 });

type OpKind =
  | 'request'
  | 'own'
  | 'otherSeat'
  | 'repeat'
  | 'diffWorkflow'
  | 'unknownIds'
  | 'practice'
  | 'retry'
  | 'unknownSeat';

/** Repeated kinds weight the mix: enough requests and on-schedule ballots to reach deep states. */
const KINDS: readonly OpKind[] = [
  'request', 'request', 'request',
  'own', 'own', 'own', 'own', 'own', 'own',
  'otherSeat', 'otherSeat',
  'repeat', 'repeat',
  'diffWorkflow',
  'unknownIds',
  'practice',
  'retry', 'retry',
  'unknownSeat',
];

interface Op {
  kind: OpKind;
  a: number;
  b: number;
  c: number;
}

const opArb: fc.Arbitrary<Op> = fc.record({
  kind: fc.constantFrom(...KINDS),
  a: fc.nat(1000),
  b: fc.nat(1000),
  c: fc.nat(1000),
});

interface Round {
  plan: RoundPlan;
  schedule: SeatSchedule;
  workflowIds: string[];
  taskIds: string[];
  initial: RoundState;
}

interface Scenario {
  round: Round;
  ops: Op[];
}

function buildRound(plan: RoundPlan, seed: string, workflowIds: string[], taskIds: string[]): Round {
  const g = createGenerator(seed);
  if (!g.ok) throw new Error('expected a generator');
  const s = buildSchedule(plan, g.value);
  if (!s.ok) throw new Error('expected a schedule');
  const r = createRoundState(plan, s.value, workflowIds, taskIds, ROUND_DEADLINE);
  if (!r.ok) throw new Error('expected a round state');
  return { plan, schedule: s.value, workflowIds, taskIds, initial: r.value };
}

/** A valid plan, a seed, distinct generated ids and an operation sequence. */
const scenarioArb: fc.Arbitrary<Scenario> = fc
  .tuple(smallPlan, seedArb)
  .chain(([plan, seed]) =>
    fc.tuple(
      fc.uniqueArray(fc.string({ minLength: 1, maxLength: 6 }), {
        minLength: plan.workflowsPerArena,
        maxLength: plan.workflowsPerArena,
      }),
      fc.uniqueArray(fc.string({ minLength: 1, maxLength: 6 }), {
        minLength: plan.tasksPerWorkflow,
        maxLength: plan.tasksPerWorkflow,
      }),
      fc.array(opArb, { minLength: 0, maxLength: 60 }),
    ).map(([w, t, ops]): Scenario => ({
      round: buildRound(plan, seed, w.map((x) => `w:${x}`), t.map((x) => `t:${x}`)),
      ops,
    })),
  );

const UNKNOWN_WORKFLOW = 'x:unknown-workflow';
const UNKNOWN_TASK = 'x:unknown-task';

interface Attempt {
  before: RoundState;
  snapshot: RoundState;
  ballot: Ballot;
  ok: boolean;
  after: RoundState;
}

const CHOICES = ['left', 'right', 'tie'] as const;

function counted(state: RoundState, seatId: string) {
  return state.ballots.filter((r) => r.ballot.evidenceClass === 'counted' && r.ballot.seatId === seatId);
}

function pickSeat(state: RoundState, n: number): SeatState {
  const assigned = state.seats.filter((s) => s.studyIdentity !== null);
  const pool = assigned.length > 0 ? assigned : state.seats;
  return at(pool, n % pool.length);
}

/** Builds the ballot an operation intends, or null when the operation is a seat request. */
function makeBallot(round: Round, state: RoundState, op: Op, n: number): Ballot | null {
  if (state.seats.length === 0) return null;
  const seat = pickSeat(state, op.a);
  const entry = at(seat.ballots, op.b % seat.ballots.length);
  const token = `tok-${n}`;
  const base = {
    ballotToken: token,
    pairId: `pair-${n}`,
    choice: at(CHOICES, op.c % 3),
    seatId: seat.seatId,
    evidenceClass: 'counted' as EvidenceClass,
    taskId: entry.taskId,
    workflowId: entry.workflowId,
  };
  switch (op.kind) {
    case 'own':
      return base;
    case 'otherSeat': {
      if (state.seats.length < 2) return base;
      const others = state.seats.filter((s) => s.seatId !== seat.seatId);
      const other = at(others, op.c % others.length);
      const e = at(other.ballots, op.b % other.ballots.length);
      return { ...base, taskId: e.taskId, workflowId: e.workflowId };
    }
    case 'repeat': {
      const held = counted(state, seat.seatId);
      if (held.length === 0) return base;
      const r = at(held, op.b % held.length).ballot;
      return { ...base, taskId: r.taskId, workflowId: r.workflowId };
    }
    case 'diffWorkflow': {
      const held = counted(state, seat.seatId);
      const r = held.length === 0 ? null : at(held, op.b % held.length).ballot;
      const taskId = r === null ? entry.taskId : r.taskId;
      const from = r === null ? entry.workflowId : r.workflowId;
      const others = round.workflowIds.filter((w) => w !== from);
      return { ...base, taskId, workflowId: others.length === 0 ? UNKNOWN_WORKFLOW : at(others, op.c % others.length) };
    }
    case 'unknownIds': {
      const which = op.c % 3;
      return {
        ...base,
        workflowId: which !== 1 ? UNKNOWN_WORKFLOW : base.workflowId,
        taskId: which !== 0 ? UNKNOWN_TASK : base.taskId,
      };
    }
    case 'practice':
      return { ...base, evidenceClass: op.c % 2 === 0 ? 'judge' : 'guest', seatId: op.a % 3 === 0 ? 'nobody' : base.seatId };
    case 'retry': {
      if (state.ballots.length === 0) return base;
      return { ...at(state.ballots, op.a % state.ballots.length).ballot };
    }
    case 'unknownSeat':
      return { ...base, seatId: 'seat-nope' };
    default:
      return null;
  }
}

interface Applied {
  state: RoundState;
  attempts: Attempt[];
}

/** Applies the operations in order and keeps the state only when a call returns ok. */
function applyOps(round: Round, ops: readonly Op[]): Applied {
  let state = round.initial;
  const attempts: Attempt[] = [];
  let n = 0;
  for (const op of ops) {
    n++;
    if (op.kind === 'request') {
      const r = requestSeat(state, `who-${op.a % 6}`, NOW, NOW + 1_000_000);
      if (r.ok) state = r.value.state;
      continue;
    }
    const ballot = makeBallot(round, state, op, n);
    if (ballot === null) continue;
    const before = state;
    const snapshot = structuredClone(state);
    const r = recordSeatBallot(state, ballot, NOW);
    if (r.ok) state = r.value;
    attempts.push({ before, snapshot, ballot, ok: r.ok, after: state });
  }
  return { state, attempts };
}

function scheduledCount(seat: SeatState, workflowId: string, taskId: string): number {
  return seat.ballots.filter((e) => e.workflowId === workflowId && e.taskId === taskId).length;
}

describe('seat rules', () => {
  // Feature: arena-core, Property 7
  it('Feature: arena-core, Property 7: no seat repeats a task', () => {
    fc.assert(
      fc.property(scenarioArb, ({ round, ops }) => {
        const { state } = applyOps(round, ops);
        for (const seat of state.seats) {
          const tasks = counted(state, seat.seatId).map((r) => r.ballot.taskId);
          expect(new Set(tasks).size).toBe(tasks.length);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: arena-core, Property 7
  it('Feature: arena-core, Property 7: no seat has more than the cap of counted ballots on one workflow', () => {
    fc.assert(
      fc.property(scenarioArb, ({ round, ops }) => {
        const { state } = applyOps(round, ops);
        for (const seat of state.seats) {
          const perWorkflow = new Map<string, number>();
          for (const r of counted(state, seat.seatId)) {
            perWorkflow.set(r.ballot.workflowId, (perWorkflow.get(r.ballot.workflowId) ?? 0) + 1);
          }
          for (const n of perWorkflow.values()) expect(n).toBeLessThanOrEqual(MAX_TASKS_PER_WORKFLOW_PER_SEAT);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: arena-core, Property 7
  it('Feature: arena-core, Property 7: only scheduled entries are recorded, none beyond its scheduled count', () => {
    fc.assert(
      fc.property(scenarioArb, ({ round, ops }) => {
        const { state } = applyOps(round, ops);
        const knownSeats = new Set(state.seats.map((s) => s.seatId));
        for (const r of state.ballots) {
          if (r.ballot.evidenceClass === 'counted') expect(knownSeats.has(r.ballot.seatId)).toBe(true);
        }
        for (const seat of state.seats) {
          const used = new Map<string, number>();
          for (const r of counted(state, seat.seatId)) {
            const key = JSON.stringify([r.ballot.workflowId, r.ballot.taskId]);
            used.set(key, (used.get(key) ?? 0) + 1);
          }
          for (const [key, n] of used) {
            const [workflowId, taskId] = JSON.parse(key) as [string, string];
            expect(n).toBeLessThanOrEqual(scheduledCount(seat, workflowId, taskId));
          }
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: arena-core, Property 7
  it('Feature: arena-core, Property 7: a rejected ballot leaves the state unchanged', () => {
    fc.assert(
      fc.property(scenarioArb, ({ round, ops }) => {
        const { attempts } = applyOps(round, ops);
        for (const a of attempts) {
          if (a.ok) continue;
          expect(a.after).toBe(a.before);
          expect(a.before).toEqual(a.snapshot);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: arena-core, Property 7
  it('Feature: arena-core, Property 7: one seat per identity, and a repeat request changes nothing', () => {
    const requests = fc.tuple(
      scenarioArb,
      fc.array(fc.integer({ min: 0, max: 7 }), { minLength: 0, maxLength: 40 }),
    );
    fc.assert(
      fc.property(requests, ([{ round }, who]) => {
        let state = round.initial;
        const held = new Map<string, string>();
        for (const w of who) {
          const identity = `who-${w}`;
          const snapshot = structuredClone(state);
          const r = requestSeat(state, identity, NOW, NOW + 1_000_000);
          if (!r.ok) {
            expect(r.error.code).toBe('SeatError');
            continue;
          }
          const prior = held.get(identity);
          if (prior !== undefined) {
            expect(r.value.seat.seatId).toBe(prior);
            expect(r.value.state).toEqual(snapshot);
            expect(state).toEqual(snapshot);
          } else {
            held.set(identity, r.value.seat.seatId);
          }
          state = r.value.state;
          for (const id of held.keys()) {
            expect(state.seats.filter((s) => s.studyIdentity === id)).toHaveLength(1);
          }
        }
        const holders = state.seats.map((s) => s.studyIdentity).filter((x) => x !== null);
        expect(new Set(holders).size).toBe(holders.length);
        expect(new Set(held.values()).size).toBe(held.size);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: arena-core, Property 7
  it('Feature: arena-core, Property 7: a default-plan seat has 12 different tasks, 4 per workflow, and records in full', () => {
    const DEFAULT_WORKFLOWS = DEFAULT_ROUND_PLAN.workflowsPerArena;
    const defaultRound = fc.tuple(seedArb, fc.integer({ min: 0, max: 0xffffffff }));
    fc.assert(
      fc.property(defaultRound, ([seed, shuffleSeed]) => {
        const workflowIds = Array.from({ length: DEFAULT_WORKFLOWS }, (_, i) => `w:${i}`);
        const taskIds = Array.from({ length: DEFAULT_ROUND_PLAN.tasksPerWorkflow }, (_, i) => `t:${i}`);
        const round = buildRound({ ...DEFAULT_ROUND_PLAN }, seed, workflowIds, taskIds);
        for (const seat of round.initial.seats) {
          expect(seat.ballots).toHaveLength(12);
          expect(new Set(seat.ballots.map((e) => e.taskId)).size).toBe(12);
          for (const w of workflowIds) expect(seat.ballots.filter((e) => e.workflowId === w)).toHaveLength(4);
          expect(new Set(seat.ballots.map((e) => e.workflowId)).size).toBe(3);
        }

        let state = round.initial;
        round.initial.seats.forEach((_, i) => {
          const r = requestSeat(state, `who-${i}`, NOW, NOW + 1_000_000);
          if (!r.ok) throw new Error('expected a seat');
          state = r.value.state;
        });

        const todo = state.seats.flatMap((s) => s.ballots.map((e) => ({ seatId: s.seatId, e })));
        const g = createGenerator(shuffleSeed);
        if (!g.ok) throw new Error('expected a generator');
        for (let i = todo.length - 1; i > 0; i--) {
          const j = g.value.nextUint32() % (i + 1);
          const tmp = at(todo, i);
          todo[i] = at(todo, j);
          todo[j] = tmp;
        }
        todo.forEach(({ seatId, e }, i) => {
          const r = recordSeatBallot(
            state,
            {
              ballotToken: `tok-${i}`,
              pairId: `pair-${i}`,
              choice: 'left',
              seatId,
              evidenceClass: 'counted',
              taskId: e.taskId,
              workflowId: e.workflowId,
            },
            NOW,
          );
          expect(r.ok).toBe(true);
          if (r.ok) state = r.value;
        });
        for (const seat of state.seats) expect(counted(state, seat.seatId)).toHaveLength(12);
      }),
      { numRuns: NUM_RUNS },
    );
  }, 20000);

  describe('adversarial attempts', () => {
    function reason(state: RoundState, ballot: Ballot): { code: string; details: Record<string, unknown> } {
      const before = structuredClone(state);
      const r = recordSeatBallot(state, ballot, NOW);
      expect(r.ok).toBe(false);
      expect(state).toEqual(before);
      if (r.ok) throw new Error('expected a rejection');
      return { code: r.error.code, details: r.error.details };
    }

    /** The reason the committed order gives for a counted, new-token ballot in an assigned open seat. */
    function expected(state: RoundState, seat: SeatState, b: Ballot): string {
      const held = counted(state, seat.seatId);
      if (held.filter((r) => r.ballot.workflowId === b.workflowId).length >= MAX_TASKS_PER_WORKFLOW_PER_SEAT) {
        return 'workflow-cap-reached';
      }
      if (held.some((r) => r.ballot.taskId === b.taskId)) return 'task-already-shown';
      return 'not-in-seat-schedule';
    }

    // Feature: arena-core, Property 7
    it('Feature: arena-core, Property 7: an entry from another seat is rejected with the order-given reason', () => {
      fc.assert(
        fc.property(scenarioArb, fc.nat(1000), fc.nat(1000), ({ round, ops }, a, b) => {
          const state = applyOps(round, ops).state;
          const assigned = state.seats.filter((s) => s.studyIdentity !== null);
          if (assigned.length === 0) return;
          const seat = at(assigned, a % assigned.length);
          const foreign = state.seats
            .filter((s) => s.seatId !== seat.seatId)
            .flatMap((s) => s.ballots)
            .filter((e) => scheduledCount(seat, e.workflowId, e.taskId) === 0);
          if (foreign.length === 0) return;
          const e = at(foreign, b % foreign.length);
          const ballot: Ballot = {
            ballotToken: 'tok-adv',
            pairId: 'pair-adv',
            choice: 'left',
            seatId: seat.seatId,
            evidenceClass: 'counted',
            taskId: e.taskId,
            workflowId: e.workflowId,
          };
          const got = reason(state, ballot);
          expect(got.code).toBe('SeatError');
          expect(got.details['reason']).toBe(expected(state, seat, ballot));
        }),
        { numRuns: NUM_RUNS },
      );
    });

    // Feature: arena-core, Property 7
    it('Feature: arena-core, Property 7: a repeated task gives task-already-shown, or the cap when it hits first', () => {
      fc.assert(
        fc.property(scenarioArb, fc.nat(1000), ({ round, ops }, a) => {
          const state = applyOps(round, ops).state;
          const all = state.ballots.filter((r) => r.ballot.evidenceClass === 'counted');
          if (all.length === 0) return;
          const prior = at(all, a % all.length).ballot;
          const seat = state.seats.find((s) => s.seatId === prior.seatId);
          if (seat === undefined) throw new Error('expected the seat');
          const ballot: Ballot = { ...prior, ballotToken: 'tok-adv', pairId: 'pair-adv' };
          const capHit =
            counted(state, seat.seatId).filter((r) => r.ballot.workflowId === prior.workflowId).length >=
            MAX_TASKS_PER_WORKFLOW_PER_SEAT;
          const got = reason(state, ballot);
          expect(got.code).toBe('SeatError');
          expect(got.details['reason']).toBe(capHit ? 'workflow-cap-reached' : 'task-already-shown');
        }),
        { numRuns: NUM_RUNS },
      );
    });

    // Feature: arena-core, Property 7
    it('Feature: arena-core, Property 7: a fifth counted ballot on one workflow gives workflow-cap-reached', () => {
      // The state is one the engine produces: the default plan gives a seat exactly four entries
      // on each workflow, so four counted ballots on one workflow fill its cap. A valid schedule
      // has no fifth entry on a workflow, so the fifth ballot names a task of the seat that is
      // scheduled on another workflow ('next'), a task already shown ('repeat') or an unknown one.
      const WF = Array.from({ length: DEFAULT_ROUND_PLAN.workflowsPerArena }, (_, i) => `w:${i}`);
      const TK = Array.from({ length: DEFAULT_ROUND_PLAN.tasksPerWorkflow }, (_, i) => `t:${i}`);
      const hand = fc.tuple(
        seedArb,
        fc.shuffledSubarray([0, 1, 2, 3], { minLength: 4, maxLength: 4 }),
        fc.constantFrom('next', 'repeat', 'unscheduled'),
      );
      fc.assert(
        fc.property(hand, ([seed, order, fifthKind]) => {
          const taken = requestSeat(buildRound({ ...DEFAULT_ROUND_PLAN }, seed, WF, TK).initial, 'who-0', NOW, NOW + 1_000_000);
          if (!taken.ok) throw new Error('expected a seat');
          let state: RoundState = taken.value.state;
          const seat = taken.value.seat;
          const wf = at(seat.ballots, 0).workflowId;
          const onWf = seat.ballots.filter((e) => e.workflowId === wf);
          const elsewhere = seat.ballots.filter((e) => e.workflowId !== wf);
          const taskIds = onWf.map((e) => e.taskId);
          expect(taskIds).toHaveLength(4);
          const make = (token: string, taskId: string): Ballot => ({
            ballotToken: token,
            pairId: `pair-${token}`,
            choice: 'left',
            seatId: seat.seatId,
            evidenceClass: 'counted',
            taskId,
            workflowId: wf,
          });
          for (const i of order) {
            const r = recordSeatBallot(state, make(`tok-${i}`, at(taskIds, i)), NOW);
            expect(r.ok).toBe(true);
            if (r.ok) state = r.value;
          }
          expect(counted(state, seat.seatId)).toHaveLength(4);
          const taskId =
            fifthKind === 'next'
              ? at(elsewhere, 0).taskId
              : fifthKind === 'repeat'
                ? at(taskIds, at(order, 0))
                : 'x:unscheduled';
          const got = reason(state, make('tok-fifth', taskId));
          expect(got.code).toBe('SeatError');
          expect(got.details).toEqual({ field: 'workflowId', reason: 'workflow-cap-reached' });
        }),
        { numRuns: NUM_RUNS },
      );
    });
  });
});
