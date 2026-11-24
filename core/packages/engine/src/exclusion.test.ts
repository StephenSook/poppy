import { describe, expect, it } from 'vitest';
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
  restoreRoundState,
  validateExclusionRules,
} from './index.js';
import type { Choice, ExclusionRule, RoundPlan, RoundState } from './index.js';

const PLAN: RoundPlan = { ...DEFAULT_ROUND_PLAN };
const WORKFLOW_IDS = Array.from({ length: PLAN.workflowsPerArena }, (_, i) => `wf-${i}`);
const TASK_IDS = Array.from({ length: PLAN.tasksPerWorkflow }, (_, i) => `task-${i}`);
const FAST: ExclusionRule = { id: 'too-fast', kind: 'min-seat-duration', minMs: 1000 };
/** A Round_Deadline far beyond every time these tests use, so the round never closes here. */
const ROUND_DEADLINE = Number.MAX_SAFE_INTEGER;

function round(rules?: readonly ExclusionRule[]): RoundState {
  const g = createGenerator('exclusion-test-seed');
  if (!g.ok) throw new Error('setup failed');
  const s = buildSchedule(PLAN, g.value);
  if (!s.ok) throw new Error('setup failed');
  const r = createRoundState(PLAN, s.value, WORKFLOW_IDS, TASK_IDS, ROUND_DEADLINE, rules);
  if (!r.ok) throw new Error('setup failed');
  return r.value;
}

/** A seat assigned at time 0 with one counted ballot recorded at `at`. */
function withBallot(state: RoundState, at: number, choice: Choice = 'left'): RoundState {
  const taken = requestSeat(state, 'voter-1', 0, 1_000_000);
  if (!taken.ok) throw new Error('setup failed');
  const entry = taken.value.seat.ballots[0];
  if (entry === undefined) throw new Error('setup failed');
  const rec = recordSeatBallot(
    taken.value.state,
    {
      ballotToken: 'tok-1',
      pairId: 'pair-1',
      choice,
      seatId: taken.value.seat.seatId,
      evidenceClass: 'counted',
      taskId: entry.taskId,
      workflowId: entry.workflowId,
    },
    at,
  );
  if (!rec.ok) throw new Error('setup failed');
  return rec.value;
}

/** A seat assigned at time 0 with every scheduled counted ballot recorded at `at`. */
function withFullSeat(state: RoundState, at: number): RoundState {
  const taken = requestSeat(state, 'voter-1', 0, 1_000_000);
  if (!taken.ok) throw new Error('setup failed');
  let current = taken.value.state;
  taken.value.seat.ballots.forEach((entry, i) => {
    const rec = recordSeatBallot(
      current,
      {
        ballotToken: `tok-${i}`,
        pairId: `pair-${i}`,
        choice: 'left',
        seatId: taken.value.seat.seatId,
        evidenceClass: 'counted',
        taskId: entry.taskId,
        workflowId: entry.workflowId,
      },
      at,
    );
    if (!rec.ok) throw new Error('setup failed');
    current = rec.value;
  });
  return current;
}

describe('Exclusion_Rules freezing', () => {
  it('accepts the list at creation and freezes it with the state', () => {
    const list: ExclusionRule[] = [{ ...FAST }];
    const state = round(list);
    expect(state.exclusionRules).toEqual([FAST]);
    expect(Object.isFrozen(state.exclusionRules)).toBe(true);
    expect(Object.isFrozen(state.exclusionRules?.[0])).toBe(true);
  });

  it('is not changed by later edits to the caller list', () => {
    const list: ExclusionRule[] = [{ ...FAST }];
    const state = round(list);
    list[0] = { id: 'other', kind: 'min-seat-duration', minMs: 1 };
    list.push({ id: 'extra', kind: 'min-seat-duration', minMs: 2 });
    expect(state.exclusionRules).toEqual([FAST]);
  });

  it('keeps the frozen list through seat and ballot transitions and a restore', () => {
    const state = withBallot(round([FAST]), 10);
    expect(state.exclusionRules).toEqual([FAST]);
    const restored = restoreRoundState(JSON.parse(JSON.stringify(state)));
    expect(restored.ok && restored.value.exclusionRules).toEqual([FAST]);
  });

  it.each([
    ['a non-array', 'x', 'exclusionRules', 'not-an-array'],
    ['an empty id', [{ ...FAST, id: '' }], 'exclusionRules.id', 'not-a-non-empty-string'],
    ['an unknown kind', [{ ...FAST, kind: 'nope' }], 'exclusionRules.kind', 'unknown'],
    ['a negative limit', [{ ...FAST, minMs: -1 }], 'exclusionRules.minMs', 'not-a-non-negative-number'],
    ['a duplicate id', [FAST, FAST], 'exclusionRules.id', 'duplicate-id'],
  ])('rejects %s', (_name, list, field, reason) => {
    const r = validateExclusionRules(list);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.details).toEqual({ field, reason });
  });
});

describe('excludeSeat', () => {
  it('rejects a reason that is not in the frozen list and changes nothing', () => {
    const state = withBallot(round([FAST]), 10);
    const r = excludeSeat(state, 'seat-0', 'made-up', 20);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe('ExclusionError');
      expect(r.error.details).toEqual({ field: 'reason', reason: 'reason-not-in-frozen-list' });
      expect(JSON.stringify(r.error)).not.toContain('made-up');
    }
  });

  it('rejects every reason when the round was created without a list', () => {
    const state = withBallot(round(), 10);
    const r = excludeSeat(state, 'seat-0', 'too-fast', 20);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.details).toEqual({ field: 'reason', reason: 'reason-not-in-frozen-list' });
  });

  it('refuses a seat that has not cast all its ballots and changes nothing (7.9)', () => {
    const state = withBallot(round([FAST]), 10);
    const seatId = state.ballots[0]?.ballot.seatId as string;
    const before = JSON.stringify(state);
    const r = excludeSeat(state, seatId, 'too-fast', 20);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe('ExclusionError');
      expect(r.error.details).toEqual({ field: 'seat', reason: 'seat-not-complete' });
    }
    expect(JSON.stringify(state)).toBe(before);
    expect(state.exclusions).toBeUndefined();
    expect(state.seats.find((s) => s.seatId === seatId)?.status).toBe('open');
  });

  it('excludes the whole seat and records the seat id and the rule', () => {
    const state = withFullSeat(round([FAST]), 10);
    const seatId = state.ballots[0]?.ballot.seatId as string;
    const r = excludeSeat(state, seatId, 'too-fast', 20);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.exclusions).toEqual([{ seatId, ruleId: 'too-fast' }]);
    expect(r.value.seats.find((s) => s.seatId === seatId)?.status).toBe('excluded');
    expect(r.value.seats.filter((s) => s.status === 'excluded')).toHaveLength(1);
    // Ballots are left as they were. Only the seat changes.
    expect(r.value.ballots).toEqual(state.ballots);
    expect(state.exclusions).toBeUndefined();
    expect(Object.isFrozen(r.value.exclusions)).toBe(true);
  });

  it('does not exclude a fast first ballot early: a slower, valid finish closes the seat filled', () => {
    const first = withBallot(round([FAST]), 10);
    const seat = first.seats.find((s) => s.studyIdentity === 'voter-1');
    if (seat === undefined) throw new Error('setup failed');
    const early = excludeSeat(first, seat.seatId, 'too-fast', 20);
    expect(!early.ok && early.error.details).toEqual({ field: 'seat', reason: 'seat-not-complete' });

    let state = first;
    seat.ballots.forEach((entry, i) => {
      if (i === 0) return;
      const rec = recordSeatBallot(
        state,
        {
          ballotToken: `tok-more-${i}`,
          pairId: `pair-more-${i}`,
          choice: 'left',
          seatId: seat.seatId,
          evidenceClass: 'counted',
          taskId: entry.taskId,
          workflowId: entry.workflowId,
        },
        2000,
      );
      if (!rec.ok) throw new Error('setup failed');
      state = rec.value;
    });
    const closed = closeSeat(state, seat.seatId, 2000);
    expect(closed.ok && closed.value.outcome).toBe('filled');
    expect(closed.ok && closed.value.state.seats.find((s) => s.seatId === seat.seatId)?.status).toBe('filled');
    expect(closed.ok && closed.value.state.exclusions).toBeUndefined();
  });

  it('survives a restore of the excluded state', () => {
    const state = withFullSeat(round([FAST]), 10);
    const seatId = state.ballots[0]?.ballot.seatId as string;
    const r = excludeSeat(state, seatId, 'too-fast', 20);
    if (!r.ok) throw new Error('setup failed');
    const restored = restoreRoundState(JSON.parse(JSON.stringify(r.value)));
    expect(restored.ok && restored.value.exclusions).toEqual([{ seatId, ruleId: 'too-fast' }]);
  });

  it('refuses a rule that does not apply, a missing seat and a repeat', () => {
    const slow = withFullSeat(round([FAST]), 5000);
    const seatId = slow.ballots[0]?.ballot.seatId as string;
    const notApplied = excludeSeat(slow, seatId, 'too-fast', 6000);
    expect(!notApplied.ok && notApplied.error.details).toEqual({ field: 'reason', reason: 'rule-does-not-apply' });

    const fast = withFullSeat(round([FAST]), 10);
    const missing = excludeSeat(fast, 'seat-999', 'too-fast', 20);
    expect(!missing.ok && missing.error.details).toEqual({ field: 'seat', reason: 'seat-not-found' });

    const once = excludeSeat(fast, seatId, 'too-fast', 20);
    if (!once.ok) throw new Error('setup failed');
    const twice = excludeSeat(once.value, seatId, 'too-fast', 30);
    expect(!twice.ok && twice.error.details).toEqual({ field: 'seat', reason: 'already-excluded' });
  });
});

describe('decideSeatExclusion', () => {
  it('names the first applying rule and null when none applies', () => {
    const second: ExclusionRule = { id: 'very-slow-limit', kind: 'min-seat-duration', minMs: 10_000 };
    const state = withBallot(round([FAST, second]), 5000);
    const seatId = state.ballots[0]?.ballot.seatId as string;
    const d = decideSeatExclusion(state, seatId);
    expect(d.ok && d.value?.id).toBe('very-slow-limit');
    const none = decideSeatExclusion(withBallot(round([FAST]), 5000), seatId);
    expect(none.ok && none.value).toBeNull();
  });

  it('gives the same decision whatever the choice was', () => {
    const decide = (choice: Choice): string | null | undefined => {
      const s = withBallot(round([FAST]), 10, choice);
      const d = decideSeatExclusion(s, s.ballots[0]?.ballot.seatId as string);
      return d.ok ? (d.value?.id ?? null) : undefined;
    };
    expect(decide('left')).toBe('too-fast');
    expect(decide('right')).toBe('too-fast');
    expect(decide('tie')).toBe('too-fast');
  });
});
