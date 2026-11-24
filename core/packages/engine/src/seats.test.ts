import { describe, expect, it } from 'vitest';
import { recordBallot } from './ballots.js';
import { DEFAULT_ROUND_PLAN, buildSchedule, createGenerator, createRoundState, emptyRoundState, requestSeat } from './index.js';
import type { RoundPlan, RoundState, SeatSchedule } from './index.js';

/** A Round_Deadline far beyond every time these tests use, so no round closes. */
const FAR_DEADLINE = Number.MAX_SAFE_INTEGER;

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

const PLAN: RoundPlan = { ...DEFAULT_ROUND_PLAN };
const WORKFLOW_IDS = Array.from({ length: PLAN.workflowsPerArena }, (_, i) => `wf-${i}`);
const TASK_IDS = Array.from({ length: PLAN.tasksPerWorkflow }, (_, i) => `task-${i}`);

function schedule(): SeatSchedule {
  const g = createGenerator('seat-test-seed');
  if (!g.ok) throw new Error('setup failed');
  const s = buildSchedule(PLAN, g.value);
  if (!s.ok) throw new Error('setup failed');
  return s.value;
}

function seeded(): RoundState {
  const state = createRoundState(PLAN, schedule(), WORKFLOW_IDS, TASK_IDS, FAR_DEADLINE);
  if (!state.ok) throw new Error('setup failed');
  return state.value;
}

function request(state: RoundState, id: string, now = 1) {
  const r = requestSeat(state, id, now, 1_000_000);
  if (!r.ok) throw new Error('request failed');
  return r.value;
}

describe('createRoundState', () => {
  it('gives 40 open, unassigned seats for the default plan', () => {
    const state = seeded();
    expect(state.seats).toHaveLength(40);
    expect(state.ballots).toEqual([]);
    expect(state.seats.every((s) => s.status === 'open' && s.studyIdentity === null && s.ballots.length === 12)).toBe(true);
    expect(new Set(state.seats.map((s) => s.seatId)).size).toBe(40);
  });

  it('keeps emptyRoundState valid with no seats', () => {
    expect(emptyRoundState(FAR_DEADLINE)).toEqual({ ok: true, value: { ballots: [], seats: [], roundDeadline: FAR_DEADLINE } });
  });

  function rejects(plan: RoundPlan, s: SeatSchedule, reason: string): void {
    const r = createRoundState(plan, s, WORKFLOW_IDS, TASK_IDS, FAR_DEADLINE);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe('ValidationError');
    expect(r.error.details).toEqual({ field: 'schedule', reason });
  }

  it('rejects a duplicate seatIndex', () => {
    const s = schedule();
    const seats = s.seats.map((p, i) => (i === 1 ? { ...p, seatIndex: 0 } : p));
    rejects(PLAN, { seats }, 'duplicate-seat-index');
  });

  it('rejects a seatIndex outside 0..S-1', () => {
    const s = schedule();
    const seats = s.seats.map((p, i) => (i === 0 ? { ...p, seatIndex: PLAN.seats } : p));
    rejects(PLAN, { seats }, 'seat-index-out-of-range');
  });

  it('rejects a schedule with a different number of seats than the plan', () => {
    rejects(PLAN, { seats: schedule().seats.slice(1) }, 'seat-count-mismatch');
  });

  it('rejects a schedule built for another plan', () => {
    const g = createGenerator('seat-test-seed');
    if (!g.ok) throw new Error('setup failed');
    const other = buildSchedule({ countedBallotsPerTaskPerWorkflow: 5, seats: 25 }, g.value);
    if (!other.ok) throw new Error('setup failed');
    rejects(PLAN, other.value, 'seat-count-mismatch');
  });

  it('rejects a seat that breaks the per-workflow count of the plan', () => {
    const s = schedule();
    const seats = s.seats.map((p, i) => {
      if (i !== 0) return p;
      const first = p.ballots[0];
      if (first === undefined) throw new Error('setup failed');
      const moved = { ...first, workflowIndex: (first.workflowIndex + 1) % PLAN.workflowsPerArena };
      return { ...p, ballots: [moved, ...p.ballots.slice(1)] };
    });
    rejects(PLAN, { seats }, 'tasks-per-workflow-per-seat-mismatch');
  });

  it('rejects a seat with fewer ballots than the plan', () => {
    const s = schedule();
    const seats = s.seats.map((p, i) => (i === 0 ? { ...p, ballots: p.ballots.slice(1) } : p));
    rejects(PLAN, { seats }, 'ballots-per-seat-mismatch');
  });

  it('rejects a task index outside the plan', () => {
    const s = schedule();
    const seats = s.seats.map((p, i) => {
      if (i !== 0) return p;
      const first = p.ballots[0];
      if (first === undefined) throw new Error('setup failed');
      return { ...p, ballots: [{ ...first, taskIndex: PLAN.tasksPerWorkflow }, ...p.ballots.slice(1)] };
    });
    rejects(PLAN, { seats }, 'index-out-of-range');
  });

  it('returns the PlanError of an invalid plan', () => {
    const r = createRoundState({ ...PLAN, seats: 39 }, schedule(), WORKFLOW_IDS, TASK_IDS, FAR_DEADLINE);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('PlanError');
  });

  it('rejects a schedule that misses a (workflow, task) quota even when every total matches', () => {
    const plan: RoundPlan = {
      workflowsPerArena: 1,
      tasksPerWorkflow: 2,
      countedBallotsPerTaskPerWorkflow: 1,
      seats: 2,
      ballotsPerSeat: 1,
      tasksPerWorkflowPerSeat: 1,
    };
    const bad = {
      seats: [
        { seatIndex: 0, ballots: [{ workflowIndex: 0, taskIndex: 0 }] },
        { seatIndex: 1, ballots: [{ workflowIndex: 0, taskIndex: 0 }] },
      ],
    };
    const r = createRoundState(plan, bad, ['wf-0'], ['task-0', 'task-1'], FAR_DEADLINE);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe('ValidationError');
    expect(r.error.details).toEqual({ field: 'schedule', reason: 'task-quota-mismatch' });

    const good = {
      seats: [
        { seatIndex: 0, ballots: [{ workflowIndex: 0, taskIndex: 0 }] },
        { seatIndex: 1, ballots: [{ workflowIndex: 0, taskIndex: 1 }] },
      ],
    };
    expect(createRoundState(plan, good, ['wf-0'], ['task-0', 'task-1'], FAR_DEADLINE).ok).toBe(true);
  });

  it('rejects a seat that holds the same task for two workflows', () => {
    const plan: RoundPlan = {
      workflowsPerArena: 2,
      tasksPerWorkflow: 2,
      countedBallotsPerTaskPerWorkflow: 1,
      seats: 2,
      ballotsPerSeat: 2,
      tasksPerWorkflowPerSeat: 1,
    };
    const bad = {
      seats: [
        { seatIndex: 0, ballots: [{ workflowIndex: 0, taskIndex: 0 }, { workflowIndex: 1, taskIndex: 0 }] },
        { seatIndex: 1, ballots: [{ workflowIndex: 0, taskIndex: 1 }, { workflowIndex: 1, taskIndex: 1 }] },
      ],
    };
    const r = createRoundState(plan, bad, ['wf-0', 'wf-1'], ['task-0', 'task-1'], FAR_DEADLINE);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe('ValidationError');
    expect(r.error.details).toEqual({ field: 'schedule', reason: 'duplicate-task-in-seat' });

    const good = {
      seats: [
        { seatIndex: 0, ballots: [{ workflowIndex: 0, taskIndex: 0 }, { workflowIndex: 1, taskIndex: 1 }] },
        { seatIndex: 1, ballots: [{ workflowIndex: 0, taskIndex: 1 }, { workflowIndex: 1, taskIndex: 0 }] },
      ],
    };
    expect(createRoundState(plan, good, ['wf-0', 'wf-1'], ['task-0', 'task-1'], FAR_DEADLINE).ok).toBe(true);
  });

  it('accepts the schedule that buildSchedule makes for the default plan', () => {
    expect(createRoundState(PLAN, schedule(), WORKFLOW_IDS, TASK_IDS, FAR_DEADLINE).ok).toBe(true);
  });
});

describe('requestSeat', () => {
  it('assigns the first open seat to a new identity', () => {
    const state = deepFreeze(seeded());
    const { state: next, seat } = request(state, 'person-a', 7);
    expect(seat.studyIdentity).toBe('person-a');
    expect(seat.assignedAt).toBe(7);
    expect(seat.status).toBe('open');
    expect(seat.seatId).toBe(state.seats[0]?.seatId);
    expect(next.seats[0]).toEqual(seat);
    expect(next.seats.filter((s) => s.studyIdentity !== null)).toHaveLength(1);
  });

  it('returns the same seat and an unchanged state for a second request', () => {
    const first = request(seeded(), 'person-a', 7);
    const snapshot = structuredClone(first.state);
    const second = request(first.state, 'person-a', 99);
    expect(second.seat).toEqual(first.seat);
    expect(second.state).toEqual(snapshot);
    expect(first.state).toEqual(snapshot);
    expect(second.state.seats.filter((s) => s.studyIdentity !== null)).toHaveLength(1);
  });

  it('gives different identities different seats', () => {
    const a = request(seeded(), 'person-a');
    const b = request(a.state, 'person-b');
    expect(b.seat.seatId).not.toBe(a.seat.seatId);
    expect(b.state.seats.filter((s) => s.studyIdentity !== null)).toHaveLength(2);
  });

  it('returns a SeatError without the identity once every seat is held', () => {
    let state = seeded();
    for (let i = 0; i < 40; i++) state = request(state, `person-${i}`).state;
    const r = requestSeat(state, 'secret-newcomer', 1, 1_000_000);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe('SeatError');
    expect(r.error.details).toEqual({ field: 'seat', reason: 'no-seat-available' });
    expect(JSON.stringify(r.error)).not.toContain('secret-newcomer');
    // A holder can still get their seat back when the round is full.
    expect(requestSeat(state, 'person-3', 1, 1_000_000).ok).toBe(true);
  });

  it.each([
    ['empty identity', '', 1, 'studyIdentity'],
    ['non-string identity', 5 as unknown as string, 1, 'studyIdentity'],
    ['NaN now', 'person-a', Number.NaN, 'now'],
    ['infinite now', 'person-a', Number.POSITIVE_INFINITY, 'now'],
    ['string now', 'person-a', '1' as unknown as number, 'now'],
  ])('rejects %s and names the field', (_name, id, now, field) => {
    const r = requestSeat(seeded(), id, now, 1_000_000);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe('ValidationError');
    expect(r.error.details.field).toBe(field);
  });

  it('does not mutate frozen inputs', () => {
    const state = deepFreeze(seeded());
    const before = JSON.stringify(state);
    request(state, 'person-a');
    request(state, 'person-a');
    expect(JSON.stringify(state)).toBe(before);
  });

  it('keeps seats when a ballot is recorded', () => {
    const { state } = request(seeded(), 'person-a');
    const seatsBefore = structuredClone(state.seats);
    const r = recordBallot(
      state,
      {
        ballotToken: 't',
        pairId: 'p',
        choice: 'left',
        seatId: 'seat-0',
        evidenceClass: 'counted',
        taskId: 'k',
        workflowId: 'w',
      },
      2,
    );
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.seats).toEqual(seatsBefore);
    expect(state.seats).toEqual(seatsBefore);
  });
});
