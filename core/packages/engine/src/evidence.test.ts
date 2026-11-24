import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ROUND_PLAN,
  advance,
  buildSchedule,
  closeSeat,
  createGenerator,
  createRoundState,
  recordSeatBallot,
  requestSeat,
  selectVerdictBallots,
} from './index.js';
import type { EvidenceClass, ExclusionRule, RoundPlan, RoundState } from './index.js';

const PLAN: RoundPlan = { ...DEFAULT_ROUND_PLAN };
const WORKFLOW_IDS = Array.from({ length: PLAN.workflowsPerArena }, (_, i) => `wf-${i}`);
const TASK_IDS = Array.from({ length: PLAN.tasksPerWorkflow }, (_, i) => `task-${i}`);
const FAST: ExclusionRule = { id: 'too-fast', kind: 'min-seat-duration', minMs: 1000 };
const DEADLINE = 10_000;
/** A Round_Deadline far beyond every time these tests use, so the round never closes here. */
const ROUND_DEADLINE = Number.MAX_SAFE_INTEGER;

function round(rules?: readonly ExclusionRule[]): RoundState {
  const g = createGenerator('evidence-test-seed');
  if (!g.ok) throw new Error('setup failed');
  const s = buildSchedule(PLAN, g.value);
  if (!s.ok) throw new Error('setup failed');
  const r = createRoundState(PLAN, s.value, WORKFLOW_IDS, TASK_IDS, ROUND_DEADLINE, rules);
  if (!r.ok) throw new Error('setup failed');
  return r.value;
}

/** Seats `identity` at time 0 with a deadline, then casts `count` scheduled ballots at `at`. */
function cast(state: RoundState, identity: string, count: number, at: number): { state: RoundState; seatId: string } {
  const taken = requestSeat(state, identity, 0, DEADLINE);
  if (!taken.ok) throw new Error('setup failed');
  let next = taken.value.state;
  const seat = taken.value.seat;
  for (let i = 0; i < count; i++) {
    const entry = seat.ballots[i];
    if (entry === undefined) throw new Error('setup failed');
    const rec = recordSeatBallot(
      next,
      {
        ballotToken: `${identity}-tok-${i}`,
        pairId: `${identity}-pair-${i}`,
        choice: 'left',
        seatId: seat.seatId,
        evidenceClass: 'counted',
        taskId: entry.taskId,
        workflowId: entry.workflowId,
      },
      at,
    );
    if (!rec.ok) throw new Error('setup failed');
    next = rec.value;
  }
  return { state: next, seatId: seat.seatId };
}

function practice(state: RoundState, evidenceClass: EvidenceClass, token: string, seatId: string): RoundState {
  const rec = recordSeatBallot(
    state,
    { ballotToken: token, pairId: `p-${token}`, choice: 'right', seatId, evidenceClass, taskId: 'task-0', workflowId: 'wf-0' },
    1,
  );
  if (!rec.ok) throw new Error('setup failed');
  return rec.value;
}

function close(state: RoundState, seatId: string, now: number): RoundState {
  const r = closeSeat(state, seatId, DEADLINE, now);
  if (!r.ok) throw new Error(`close failed: ${r.error.code}`);
  return r.value.state;
}

function select(state: RoundState) {
  const r = selectVerdictBallots(state);
  if (!r.ok) throw new Error(`select failed: ${r.error.code}`);
  return r.value.ballots;
}

describe('selectVerdictBallots', () => {
  it('keeps the counted ballots of a filled seat, in history order', () => {
    const a = cast(round(), 'voter-1', PLAN.ballotsPerSeat, 5000);
    const closed = close(a.state, a.seatId, 6000);
    const got = select(closed);
    expect(got).toHaveLength(PLAN.ballotsPerSeat);
    expect(got.map((r) => r.ballot.ballotToken)).toEqual(closed.ballots.map((r) => r.ballot.ballotToken));
  });

  it('leaves out judge and guest ballots, and they change nothing', () => {
    const a = cast(round(), 'voter-1', PLAN.ballotsPerSeat, 5000);
    const closed = close(a.state, a.seatId, 6000);
    const before = select(closed);
    const withPractice = practice(practice(closed, 'judge', 'j-1', a.seatId), 'guest', 'g-1', 'guest-seat');
    expect(withPractice.ballots).toHaveLength(closed.ballots.length + 2);
    expect(select(withPractice)).toEqual(before);
  });

  it('leaves out the counted ballots of an open seat', () => {
    const a = cast(round(), 'voter-1', 3, 5000);
    expect(select(a.state)).toHaveLength(0);
  });

  it('leaves out the ballots of an excluded seat', () => {
    const a = cast(round([FAST]), 'voter-1', PLAN.ballotsPerSeat, 500);
    const closed = close(a.state, a.seatId, 600);
    expect(closed.seats.find((s) => s.seatId === a.seatId)?.status).toBe('excluded');
    expect(closed.ballots).toHaveLength(PLAN.ballotsPerSeat);
    expect(select(closed)).toHaveLength(0);
  });

  it('leaves out the ballots of a released seat after an excluded seat is released', () => {
    const a = cast(round([FAST]), 'voter-1', PLAN.ballotsPerSeat, 500);
    const adv = advance(close(a.state, a.seatId, 600), 700);
    if (!adv.ok) throw new Error('advance failed');
    expect(adv.value.seats.find((s) => s.seatId === a.seatId)?.status).toBe('released');
    expect(select(adv.value)).toHaveLength(0);
  });

  it('leaves out the ballots of a seat released for lateness', () => {
    const a = cast(round(), 'voter-1', 3, 5000);
    const adv = advance(a.state, DEADLINE + 1);
    if (!adv.ok) throw new Error('advance failed');
    expect(adv.value.seats.find((s) => s.seatId === a.seatId)?.status).toBe('released');
    expect(adv.value.ballots).toHaveLength(3);
    expect(select(adv.value)).toHaveLength(0);
  });

  it('keeps only the filled seat when other seats are open, excluded or released', () => {
    const filled = cast(round([FAST]), 'voter-1', PLAN.ballotsPerSeat, 5000);
    const excl = cast(filled.state, 'voter-2', PLAN.ballotsPerSeat, 500);
    const open = cast(excl.state, 'voter-3', 2, 5000);
    const closed = close(close(open.state, filled.seatId, 6000), excl.seatId, 600);
    const got = select(closed);
    expect(got).toHaveLength(PLAN.ballotsPerSeat);
    expect(got.every((r) => r.ballot.seatId === filled.seatId && r.ballot.evidenceClass === 'counted')).toBe(true);
  });

  it('rejects a state the engine did not build', () => {
    const r = selectVerdictBallots({ ballots: [], seats: [], roundDeadline: ROUND_DEADLINE });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.details).toEqual({ field: 'state', reason: 'state-not-frozen' });
  });
});
