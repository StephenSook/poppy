import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  advance,
  buildSchedule,
  closeSeat,
  createGenerator,
  createReplacementSeat,
  createRoundState,
  recordSeatBallot,
  requestSeat,
  requestVerdictInput,
  restoreRoundState,
  roundStatus,
  selectVerdictBallots,
} from './index.js';
import type { Ballot, ExclusionRule, RoundPlan, RoundState, SeatState } from './index.js';

const NUM_RUNS = 100;

/** Valid small plans. Each satisfies seats x ballotsPerSeat = W x T x counted per task. */
const PLANS: readonly RoundPlan[] = [
  { workflowsPerArena: 1, tasksPerWorkflow: 4, countedBallotsPerTaskPerWorkflow: 2, seats: 2, ballotsPerSeat: 4, tasksPerWorkflowPerSeat: 4 },
  { workflowsPerArena: 2, tasksPerWorkflow: 8, countedBallotsPerTaskPerWorkflow: 1, seats: 2, ballotsPerSeat: 8, tasksPerWorkflowPerSeat: 4 },
  { workflowsPerArena: 2, tasksPerWorkflow: 8, countedBallotsPerTaskPerWorkflow: 2, seats: 4, ballotsPerSeat: 8, tasksPerWorkflowPerSeat: 4 },
  { workflowsPerArena: 3, tasksPerWorkflow: 12, countedBallotsPerTaskPerWorkflow: 1, seats: 3, ballotsPerSeat: 12, tasksPerWorkflowPerSeat: 4 },
];

type OpKind = 'request' | 'cast' | 'close' | 'fill' | 'tick' | 'lapse' | 'replace';

const KINDS: readonly OpKind[] = [
  'request', 'request', 'request', 'request',
  'cast', 'cast', 'cast',
  'close',
  'fill', 'fill', 'fill', 'fill', 'fill',
  'tick',
  'lapse', 'lapse',
  'replace', 'replace', 'replace', 'replace', 'replace',
];

interface Op {
  readonly kind: OpKind;
  readonly a: number;
  readonly b: number;
  readonly dt: number;
}

interface Scenario {
  readonly plan: RoundPlan;
  readonly seed: string;
  readonly minMs: number;
  readonly roundDeadline: number;
  readonly ops: readonly Op[];
}

const opArb: fc.Arbitrary<Op> = fc.record({
  kind: fc.constantFrom(...KINDS),
  a: fc.nat(1000),
  b: fc.nat(1000),
  dt: fc.integer({ min: 0, max: 60 }),
});

const scenarioArb: fc.Arbitrary<Scenario> = fc.record({
  plan: fc.constantFrom(...PLANS),
  seed: fc.string({ minLength: 1, maxLength: 12 }),
  minMs: fc.constantFrom(1, 30, 1_000_000_000),
  roundDeadline: fc.integer({ min: 1000, max: 9000 }),
  ops: fc.array(opArb, { minLength: 5, maxLength: 60 }),
});

function ok<T>(r: { ok: true; value: T } | { ok: false; error: { code: string } }): T {
  if (!r.ok) throw new Error(`unexpected error: ${r.error.code}`);
  return r.value;
}

function at<T>(items: readonly T[], i: number): T {
  const v = items[i];
  if (v === undefined) throw new Error(`index ${i} out of range`);
  return v;
}

function plannedTotal(p: RoundPlan): number {
  return p.workflowsPerArena * p.tasksPerWorkflow * p.countedBallotsPerTaskPerWorkflow;
}

function sum(seats: readonly SeatState[]): number {
  return seats.reduce((n, s) => n + s.ballots.length, 0);
}

function initial(s: Scenario): RoundState {
  const g = ok(createGenerator(s.seed));
  const schedule = ok(buildSchedule(s.plan, g));
  const workflowIds = Array.from({ length: s.plan.workflowsPerArena }, (_, i) => `wf-${i}`);
  const taskIds = Array.from({ length: s.plan.tasksPerWorkflow }, (_, i) => `task-${i}`);
  const rules: ExclusionRule[] = [{ id: 'too-fast', kind: 'min-seat-duration', minMs: s.minMs }];
  return ok(createRoundState(s.plan, schedule, workflowIds, taskIds, s.roundDeadline, rules));
}

function countedOf(state: RoundState, seatId: string): number {
  return state.ballots.filter((r) => r.ballot.evidenceClass === 'counted' && r.ballot.seatId === seatId).length;
}

const CHOICES = ['left', 'right', 'tie'] as const;

function ballotFor(seat: SeatState, index: number, token: string, pick: number): Ballot {
  const entry = at(seat.ballots, index);
  return {
    ballotToken: token,
    pairId: `pair-${token}`,
    choice: at(CHOICES, pick % 3),
    seatId: seat.seatId,
    evidenceClass: 'counted',
    taskId: entry.taskId,
    workflowId: entry.workflowId,
  };
}

/** The invariants that must hold after every operation. `view` is the state advanced to `now`. */
function checkInvariants(
  state: RoundState,
  view: RoundState,
  plan: RoundPlan,
  previous: ReadonlyMap<string, string>,
): void {
  // The plan is stored in the state at creation, and the state restores through it (12.12).
  expect(state.plan).toEqual(plan);
  expect(restoreRoundState(JSON.parse(JSON.stringify(state))).ok).toBe(true);

  const seats = view.seats;
  const replacedIds = new Set(seats.flatMap((s) => (s.replacesSeatId === undefined ? [] : [s.replacesSeatId])));
  const active = seats.filter((s) => s.status !== 'released');
  const waiting = seats.filter((s) => s.status === 'released' && !replacedIds.has(s.seatId));

  // 12.12: the seats that count, the Active_Seats and the Released_Seats not yet replaced, are
  // exactly the planned seats and hold exactly the planned total.
  expect(active.length + waiting.length).toBe(plan.seats);
  expect(sum(active) + sum(waiting)).toBe(plannedTotal(plan));
  // With no Released_Seat waiting for a replacement, the Active_Seats alone equal the plan.
  if (waiting.length === 0) {
    expect(active).toHaveLength(plan.seats);
    expect(sum(active)).toBe(plannedTotal(plan));
  }

  // 12.3, 12.4, 12.5: one replacement per released seat, the same ballots, a new identity.
  const identities = seats.flatMap((s) => (s.studyIdentity === null ? [] : [s.studyIdentity]));
  expect(new Set(identities).size).toBe(identities.length);
  for (const origin of seats.filter((s) => replacedIds.has(s.seatId))) {
    expect(origin.status).toBe('released');
    const replacements = seats.filter((s) => s.replacesSeatId === origin.seatId);
    expect(replacements).toHaveLength(1);
    const replacement = at(replacements, 0);
    expect(replacement.ballots).toEqual(origin.ballots);
    expect(replacement.studyIdentity).not.toBeNull();
    expect(replacement.studyIdentity).not.toBe(origin.studyIdentity);
  }

  // 12.8: a Released_Seat never becomes filled and never comes back, and a Filled_Seat is kept.
  for (const s of seats) {
    const before = previous.get(s.seatId);
    if (before === 'released') expect(s.status).toBe('released');
    if (before === 'filled') expect(s.status).toBe('filled');
  }

  // 12.9, 12.13: no ballot of a Released_Seat is in the Verdict input.
  const released = new Set(seats.filter((s) => s.status === 'released').map((s) => s.seatId));
  const filled = new Set(seats.filter((s) => s.status === 'filled').map((s) => s.seatId));
  for (const input of [ok(selectVerdictBallots(state)), ok(selectVerdictBallots(view))]) {
    for (const r of input.ballots) {
      expect(released.has(r.ballot.seatId)).toBe(false);
      expect(r.ballot.evidenceClass).toBe('counted');
    }
  }
  const expectedInput = view.ballots.filter((r) => r.ballot.evidenceClass === 'counted' && filled.has(r.ballot.seatId));
  expect(ok(selectVerdictBallots(view)).ballots).toEqual(expectedInput);
}

interface Coverage {
  complete: number;
  completeReplaced: number;
  closed: number;
  released: number;
  replaced: number;
  refused: number;
}

function run(s: Scenario, coverage: Coverage): void {
  let state = initial(s);
  let now = 0;
  let step = 0;
  let finalSeats: string | null = null;
  let previous = new Map<string, string>();

  /** 12.11: no seat is released and none is created once the round is complete or closed. */
  const checkFinal = (): void => {
    const view = ok(advance(state, now));
    const status = ok(roundStatus(state, now));
    if (status === 'open') {
      expect(finalSeats).toBeNull();
      return;
    }
    const seatsNow = JSON.stringify(view.seats);
    if (finalSeats === null) finalSeats = seatsNow;
    expect(seatsNow).toBe(finalSeats);
    const later = ok(advance(view, now + 1_000_000));
    expect(JSON.stringify(later.seats)).toBe(finalSeats);
    for (const seat of view.seats.filter((x) => x.status === 'released')) {
      const r = createReplacementSeat(state, seat.seatId, `late-${seat.seatId}`, now + 100, now);
      expect(r.ok).toBe(false);
      if (r.ok) continue;
      expect(r.error.code).toBe('SeatError');
      expect(r.error.details['field']).toBe('round');
      expect(['round-complete', 'round-closed']).toContain(r.error.details['reason']);
    }
  };

  for (const op of s.ops) {
    step++;
    now += op.kind === 'tick' ? op.dt * 5 : op.kind === 'lapse' ? 361 + op.dt : op.dt;
    switch (op.kind) {
      case 'lapse': {
        // Time passes beyond every seat deadline of the scenario, so unfinished seats are released.
        const r = advance(state, now);
        if (r.ok) state = r.value;
        break;
      }
      case 'request': {
        const r = requestSeat(state, `who-${op.a % 12}`, now, now + 100 + (op.b % 260));
        if (r.ok) state = r.value.state;
        break;
      }
      case 'cast': {
        const open = state.seats.filter((x) => x.studyIdentity !== null && x.status === 'open');
        if (open.length === 0) break;
        const seat = at(open, op.a % open.length);
        const n = countedOf(state, seat.seatId);
        if (n >= seat.ballots.length) break;
        const r = recordSeatBallot(state, ballotFor(seat, n, `tok-${step}`, op.b), now);
        if (r.ok) state = r.value;
        break;
      }
      case 'close': {
        const assigned = state.seats.filter((x) => x.studyIdentity !== null);
        if (assigned.length === 0) break;
        const r = closeSeat(state, at(assigned, op.a % assigned.length).seatId, now);
        if (r.ok) state = r.value.state;
        break;
      }
      case 'fill': {
        now += 31;
        const open = state.seats.filter((x) => x.studyIdentity !== null && x.status === 'open');
        if (open.length === 0) break;
        const seat = at(open, op.a % open.length);
        let broke = false;
        for (let i = countedOf(state, seat.seatId); i < seat.ballots.length; i++) {
          const r = recordSeatBallot(state, ballotFor(seat, i, `tok-${step}-${i}`, op.b + i), now);
          if (!r.ok) {
            broke = true;
            break;
          }
          state = r.value;
        }
        if (broke) break;
        const closed = closeSeat(state, seat.seatId, now);
        if (closed.ok) state = closed.value.state;
        break;
      }
      case 'tick': {
        const r = advance(state, now);
        if (r.ok) state = r.value;
        break;
      }
      case 'replace': {
        const view = ok(advance(state, now));
        const releasedSeats = view.seats.filter((x) => x.status === 'released');
        if (releasedSeats.length === 0) break;
        const origin = at(releasedSeats, op.a % releasedSeats.length);
        const held = view.seats.flatMap((x) => (x.studyIdentity === null ? [] : [x.studyIdentity]));
        const mode = op.b % 4;
        const identity = mode === 0 ? (origin.studyIdentity as string) : mode === 1 ? at(held, op.a % held.length) : `fresh-${step}`;
        const isFinal = ok(roundStatus(state, now)) !== 'open';
        const alreadyReplaced = view.seats.some((x) => x.replacesSeatId === origin.seatId);
        const r = createReplacementSeat(state, origin.seatId, identity, now + 120 + (op.b % 200), now);
        if (r.ok) {
          // 12.3, 12.4: the new seat takes exactly the planned ballots, for an identity that held no seat.
          expect(isFinal).toBe(false);
          expect(alreadyReplaced).toBe(false);
          expect(mode).toBeGreaterThanOrEqual(2);
          expect(r.value.seat.ballots).toEqual(origin.ballots);
          expect(r.value.seat.replacesSeatId).toBe(origin.seatId);
          expect(held).not.toContain(identity);
          state = r.value.state;
          coverage.replaced++;
        } else {
          coverage.refused++;
          // Refused for a reason in the spec: final round, second replacement, or a used identity.
          if (isFinal) expect(r.error.details['field']).toBe('round');
          else if (alreadyReplaced) expect(r.error.details['reason']).toBe('already-replaced');
          else {
            expect(mode).toBeLessThan(2);
            expect(r.error.details['reason']).toBe('identity-already-seated');
          }
        }
        break;
      }
    }
    const view = ok(advance(state, now));
    checkInvariants(state, view, s.plan, previous);
    checkFinal();
    previous = new Map(view.seats.map((x) => [x.seatId, x.status]));
  }

  const view = ok(advance(state, now));
  if (view.seats.some((x) => x.status === 'released')) coverage.released++;
  const status = ok(roundStatus(state, now));
  if (status === 'closed') coverage.closed++;
  if (status === 'complete') {
    coverage.complete++;
    if (view.seats.some((x) => x.replacesSeatId !== undefined)) coverage.completeReplaced++;
    // The Verdict input of a complete round is exactly the planned total, and holds no released ballot.
    const request = ok(requestVerdictInput(state, now));
    const released = new Set(view.seats.filter((x) => x.status === 'released').map((x) => x.seatId));
    expect(request.record.input.ballots).toHaveLength(plannedTotal(s.plan));
    for (const r of request.record.input.ballots) expect(released.has(r.ballot.seatId)).toBe(false);
  }
}

describe('Feature: arena-core, Property 12: release and replacement', () => {
  it('Feature: arena-core, Property 12: the Verdict input holds no released ballot, a replacement keeps the planned ballots and a new identity, the Active_Seats keep the plan total, and a final round changes no seat (12.3, 12.4, 12.5, 12.8, 12.9, 12.11, 12.12, 12.13)', () => {
    const coverage: Coverage = { complete: 0, completeReplaced: 0, closed: 0, released: 0, replaced: 0, refused: 0 };
    fc.assert(
      fc.property(scenarioArb, (scenario) => {
        run(scenario, coverage);
      }),
      { numRuns: NUM_RUNS },
    );
    // The runs reach the cases the property is about, so it does not pass on empty histories.
    expect(coverage.released).toBeGreaterThan(0);
    expect(coverage.replaced).toBeGreaterThan(0);
    expect(coverage.refused).toBeGreaterThan(0);
  });

  it('Feature: arena-core, Property 12: a worked history, the round closes with seats unreplaced and then releases and replaces nothing (12.11)', () => {
    const op = (kind: OpKind, a: number, b: number, dt = 0): Op => ({ kind, a, b, dt });
    const coverage: Coverage = { complete: 0, completeReplaced: 0, closed: 0, released: 0, replaced: 0, refused: 0 };
    run(
      {
        plan: at(PLANS, 1),
        seed: 'worked-close',
        minMs: 30,
        roundDeadline: 1000,
        ops: [
          op('request', 0, 0),
          op('request', 1, 0),
          op('lapse', 0, 0),
          op('lapse', 0, 0),
          op('lapse', 0, 0),
          op('replace', 0, 2),
          op('request', 2, 0),
        ],
      },
      coverage,
    );
    expect(coverage).toEqual({ complete: 0, completeReplaced: 0, closed: 1, released: 1, replaced: 0, refused: 1 });
  });

  it('Feature: arena-core, Property 12: a worked history, two seats lapse, both are replaced and the round completes (12.3, 12.11, 12.12)', () => {
    const op = (kind: OpKind, a: number, b: number, dt = 0): Op => ({ kind, a, b, dt });
    const coverage: Coverage = { complete: 0, completeReplaced: 0, closed: 0, released: 0, replaced: 0, refused: 0 };
    run(
      {
        plan: at(PLANS, 1),
        seed: 'worked-history',
        minMs: 30,
        roundDeadline: 9000,
        ops: [
          op('request', 0, 0),
          op('request', 1, 0),
          op('lapse', 0, 0),
          op('replace', 0, 0),
          op('replace', 0, 2),
          op('replace', 1, 2),
          op('fill', 0, 0),
          op('fill', 0, 0),
        ],
      },
      coverage,
    );
    expect(coverage).toEqual({ complete: 1, completeReplaced: 1, closed: 0, released: 1, replaced: 2, refused: 1 });
  });
});
