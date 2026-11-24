import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ROUND_PLAN,
  buildSchedule,
  closeSeat,
  createGenerator,
  createRoundState,
  recordSeatBallot,
  requestSeat,
  restoreRoundState,
  tally,
} from './index.js';
import type { Arm, Choice, RoundPlan, RoundState, TallyCounts, TallyHistoryEntry } from './index.js';

const PLAN: RoundPlan = { ...DEFAULT_ROUND_PLAN };
const WORKFLOW_IDS = Array.from({ length: PLAN.workflowsPerArena }, (_, i) => `wf-${i}`);
const TASK_IDS = Array.from({ length: PLAN.tasksPerWorkflow }, (_, i) => `task-${i}`);
const DEADLINE = 10_000;
/** A Round_Deadline far beyond every time these tests use, so the round never closes here. */
const ROUND_DEADLINE = Number.MAX_SAFE_INTEGER;
const CHOICES: readonly Choice[] = ['left', 'right', 'tie'];

function round(): RoundState {
  const g = createGenerator('tally-test-seed');
  if (!g.ok) throw new Error('setup failed');
  const s = buildSchedule(PLAN, g.value);
  if (!s.ok) throw new Error('setup failed');
  const r = createRoundState(PLAN, s.value, WORKFLOW_IDS, TASK_IDS, ROUND_DEADLINE);
  if (!r.ok) throw new Error('setup failed');
  return r.value;
}

/** Seats `identity`, casts every scheduled ballot (choices cycle) and closes the seat. */
function fill(state: RoundState, identity: string, close: boolean) {
  const taken = requestSeat(state, identity, 0, DEADLINE);
  if (!taken.ok) throw new Error('setup failed');
  let next = taken.value.state;
  const seat = taken.value.seat;
  const history: TallyHistoryEntry[] = [];
  seat.ballots.forEach((entry, i) => {
    const choice = CHOICES[i % 3] as Choice;
    const left: Arm = i % 2 === 0 ? 'workflow' : 'baseline';
    const right: Arm = left === 'workflow' ? 'baseline' : 'workflow';
    const pairId = `${identity}-pair-${i}`;
    const rec = recordSeatBallot(
      next,
      {
        ballotToken: `${identity}-tok-${i}`,
        pairId,
        choice,
        seatId: seat.seatId,
        evidenceClass: 'counted',
        taskId: entry.taskId,
        workflowId: entry.workflowId,
      },
      5000,
    );
    if (!rec.ok) throw new Error('setup failed');
    next = rec.value;
    history.push({
      ballotToken: `${identity}-tok-${i}`,
      mapping: { pairId, left, right, workflowId: entry.workflowId, taskId: entry.taskId },
    });
  });
  if (close) {
    const c = closeSeat(next, seat.seatId, 6000);
    if (!c.ok) throw new Error('close failed');
    next = c.value.state;
  }
  return { state: next, history };
}

function run(history: readonly TallyHistoryEntry[], state: RoundState) {
  const r = tally(history, state);
  if (!r.ok) throw new Error(`tally failed: ${r.error.code} ${JSON.stringify(r.error.details)}`);
  return r.value;
}

describe('tally', () => {
  it('counts a filled seat per workflow and per task, and the sums agree', () => {
    const a = fill(round(), 'voter-1', true);
    const t = run(a.history, a.state);
    const sum = (n: 'left' | 'right' | 'tie' | 'workflowWins' | 'baselineWins' | 'total', rows: readonly { counts: TallyCounts }[]) =>
      rows.reduce((acc, r) => acc + r.counts[n], 0);
    expect(sum('total', t.perWorkflow)).toBe(PLAN.ballotsPerSeat);
    expect(sum('total', t.perTask)).toBe(PLAN.ballotsPerSeat);
    for (const row of [...t.perWorkflow, ...t.perTask]) {
      const c = row.counts;
      expect(c.left + c.right + c.tie).toBe(c.total);
      expect(c.workflowWins + c.baselineWins + c.tie).toBe(c.total);
    }
    expect(sum('left', t.perWorkflow)).toBe(sum('left', t.perTask));
  });

  it('separates the plain-model and workflow results using the private mapping', () => {
    const a = fill(round(), 'voter-1', true);
    const flipped = a.history.map((h) => ({
      ballotToken: h.ballotToken,
      mapping: { ...h.mapping, left: h.mapping.right, right: h.mapping.left },
    }));
    const t = run(a.history, a.state);
    const f = run(flipped, a.state);
    const total = (x: typeof t, k: 'workflowWins' | 'baselineWins' | 'tie') =>
      x.perWorkflow.reduce((acc, r) => acc + r.counts[k], 0);
    expect(total(t, 'workflowWins')).toBe(total(f, 'baselineWins'));
    expect(total(t, 'baselineWins')).toBe(total(f, 'workflowWins'));
    expect(total(t, 'tie')).toBe(total(f, 'tie'));
    expect(total(t, 'workflowWins') + total(t, 'baselineWins') + total(t, 'tie')).toBe(PLAN.ballotsPerSeat);
  });

  it('is the same for a repeat call, reordered history and duplicate entries', () => {
    const a = fill(round(), 'voter-1', true);
    const base = run(a.history, a.state);
    expect(run(a.history, a.state)).toEqual(base);
    expect(run([...a.history].reverse(), a.state)).toEqual(base);
    expect(run([...a.history, ...a.history], a.state)).toEqual(base);
  });

  it('counts nothing for an open seat', () => {
    const a = fill(round(), 'voter-1', false);
    const t = run(a.history, a.state);
    expect(t.perWorkflow).toHaveLength(0);
    expect(t.perTask).toHaveLength(0);
  });

  it('rejects a counted ballot with no mapping, and a conflicting mapping', () => {
    const a = fill(round(), 'voter-1', true);
    const missing = tally(a.history.slice(1), a.state);
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.error.details).toEqual({ field: 'history', reason: 'mapping-missing' });
    const first = a.history[0] as TallyHistoryEntry;
    const bad = tally(
      [...a.history, { ballotToken: first.ballotToken, mapping: { ...first.mapping, left: first.mapping.right, right: first.mapping.left } }],
      a.state,
    );
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error.details).toEqual({ field: 'history', reason: 'mapping-conflict' });
  });

  it('returns a ValidationError for a null or non-object mapping, in either order, never a throw', () => {
    const a = fill(round(), 'voter-1', true);
    const first = a.history[0] as TallyHistoryEntry;
    const rest = a.history.slice(1);
    for (const bad of [null, 'x', 7]) {
      const badEntry = { ballotToken: first.ballotToken, mapping: bad } as unknown as TallyHistoryEntry;
      for (const history of [[badEntry, first, ...rest], [first, badEntry, ...rest]]) {
        const r = tally(history, a.state);
        expect(r.ok).toBe(false);
        if (!r.ok) {
          expect(r.error.code).toBe('ValidationError');
          expect(r.error.details).toEqual({ field: 'history', reason: 'mapping-invalid' });
        }
      }
    }
  });

  it('reads each mapping field once and counts the arm from that single read', () => {
    const a = fill(round(), 'voter-1', true);
    const base = run(a.history, a.state);
    const first = a.history[0] as TallyHistoryEntry;
    // Ballot 0 picked 'left', and its left side was the workflow.
    expect(first.mapping.left).toBe('workflow');
    const reads: Record<string, number> = { pairId: 0, left: 0, right: 0, workflowId: 0, taskId: 0 };
    const leftValues: Arm[] = [];
    const mapping = {};
    for (const key of Object.keys(reads)) {
      Object.defineProperty(mapping, key, {
        enumerable: true,
        get() {
          reads[key] = (reads[key] ?? 0) + 1;
          if (key !== 'left') return (first.mapping as unknown as Record<string, unknown>)[key];
          // A different value on each read: the workflow first, then the plain model.
          const value: Arm = reads[key] === 1 ? 'workflow' : 'baseline';
          leftValues.push(value);
          return value;
        },
      });
    }
    const history = [{ ballotToken: first.ballotToken, mapping } as unknown as TallyHistoryEntry, ...a.history.slice(1)];
    const t = run(history, a.state);
    expect(reads).toEqual({ pairId: 1, left: 1, right: 1, workflowId: 1, taskId: 1 });
    expect(leftValues).toEqual(['workflow']);
    // The single value read was 'workflow', so the counts equal those of the plain history.
    expect(t).toEqual(base);
  });

  it('ignores conflicting mappings under a guest token', () => {
    const a = fill(round(), 'voter-1', true);
    const first = a.history[0] as TallyHistoryEntry;
    const base = run(a.history, a.state);
    const guest = [
      { ballotToken: 'guest-tok', mapping: first.mapping },
      { ballotToken: 'guest-tok', mapping: { ...first.mapping, left: first.mapping.right, right: first.mapping.left } },
      { ballotToken: 'guest-tok-2', mapping: null },
    ] as unknown as TallyHistoryEntry[];
    expect(run([...guest, ...a.history], a.state)).toEqual(base);
  });

  it('never sees a guest copy of a counted token, because restore refuses the duplicate', () => {
    const a = fill(round(), 'voter-1', true);
    const plain = JSON.parse(JSON.stringify(a.state)) as { ballots: { ballot: Record<string, unknown> }[] };
    const counted = plain.ballots[0] as { ballot: Record<string, unknown> };
    const otherChoice = counted.ballot.choice === 'left' ? 'right' : 'left';
    const copy = { ...counted, ballot: { ...counted.ballot, evidenceClass: 'guest', choice: otherChoice } };
    plain.ballots.unshift(copy);
    const restored = restoreRoundState(plain);
    expect(restored.ok).toBe(false);
    if (!restored.ok) {
      expect(restored.error.details).toEqual({ field: 'ballots.ballotToken', reason: 'duplicate-ballot-token' });
    }
  });

  it('rejects a state the engine did not build', () => {
    const r = tally([], { ballots: [], seats: [], roundDeadline: ROUND_DEADLINE });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.details).toEqual({ field: 'state', reason: 'state-not-frozen' });
  });
});
