import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ROUND_PLAN,
  advance,
  buildSchedule,
  closeSeat,
  createGenerator,
  createReplacementSeat,
  createRoundState,
  emptyRoundState,
  recordSeatBallot,
  requestSeat,
  restoreRoundState,
} from './index.js';
import type { ExclusionRule, RoundPlan, RoundState, SeatState } from './index.js';

const PLAN: RoundPlan = { ...DEFAULT_ROUND_PLAN };
const WORKFLOW_IDS = Array.from({ length: PLAN.workflowsPerArena }, (_, i) => `wf-${i}`);
const TASK_IDS = Array.from({ length: PLAN.tasksPerWorkflow }, (_, i) => `task-${i}`);
const DEADLINE = 10_000;
const ROUND_DEADLINE = Number.MAX_SAFE_INTEGER;
const FAST: ExclusionRule = { id: 'too-fast', kind: 'min-seat-duration', minMs: 1000 };

function ok<T>(r: { ok: true; value: T } | { ok: false; error: { code: string } }): T {
  if (!r.ok) throw new Error(`unexpected error: ${r.error.code}`);
  return r.value;
}

function round(rules?: readonly ExclusionRule[], roundDeadline: number = ROUND_DEADLINE): RoundState {
  const g = ok(createGenerator('restore-consistency-seed'));
  const s = ok(buildSchedule(PLAN, g));
  return ok(createRoundState(PLAN, s, WORKFLOW_IDS, TASK_IDS, roundDeadline, rules));
}

function castAll(state: RoundState, seat: SeatState, count: number, at = 5000): RoundState {
  let next = state;
  for (let i = 0; i < count; i++) {
    const e = seat.ballots[i];
    if (e === undefined) throw new Error('setup failed');
    next = ok(
      recordSeatBallot(
        next,
        {
          ballotToken: `${seat.seatId}-tok-${i}`,
          pairId: `${seat.seatId}-pair-${i}`,
          choice: 'left',
          seatId: seat.seatId,
          evidenceClass: 'counted',
          taskId: e.taskId,
          workflowId: e.workflowId,
        },
        at,
      ),
    );
  }
  return next;
}

/** An engine state: one seat held, all its ballots cast, and the seat closed as filled. */
function filledState(roundDeadline: number = ROUND_DEADLINE): RoundState {
  const taken = ok(requestSeat(round(undefined, roundDeadline), 'voter-1', 0, DEADLINE));
  const cast = castAll(taken.state, taken.seat, PLAN.ballotsPerSeat);
  const closed = ok(closeSeat(cast, taken.seat.seatId, 6000));
  if (closed.outcome !== 'filled') throw new Error('setup failed');
  return closed.state;
}

/** An engine state: a seat released for lateness, with one open replacement seat. */
function replacedState(): RoundState {
  const taken = ok(requestSeat(round(), 'voter-1', 0, DEADLINE));
  const partial = castAll(taken.state, taken.seat, 2);
  const released = ok(advance(partial, DEADLINE));
  return ok(createReplacementSeat(released, taken.seat.seatId, 'voter-2', 20_000, DEADLINE)).state;
}

/** An engine state: a seat, its replacement and the replacement's replacement, the first two released. */
function chainState(): RoundState {
  const taken = ok(requestSeat(round(), 'voter-1', 0, DEADLINE));
  const first = ok(advance(taken.state, DEADLINE));
  const second = ok(createReplacementSeat(first, taken.seat.seatId, 'voter-2', 20_000, DEADLINE));
  const released = ok(advance(second.state, 20_000));
  return ok(createReplacementSeat(released, second.seat.seatId, 'voter-3', 30_000, 20_000)).state;
}

/** An engine state: two seats held and both released for lateness with no ballots. */
function twoReleasedState(): RoundState {
  const a = ok(requestSeat(round(), 'voter-1', 0, DEADLINE));
  const b = ok(requestSeat(a.state, 'voter-2', 0, DEADLINE));
  return ok(advance(b.state, DEADLINE));
}

/** A valid plan in which both seats get the same one-entry schedule. */
const TWIN_PLAN: RoundPlan = {
  workflowsPerArena: 1,
  tasksPerWorkflow: 1,
  countedBallotsPerTaskPerWorkflow: 2,
  seats: 2,
  ballotsPerSeat: 1,
  tasksPerWorkflowPerSeat: 1,
};

/**
 * An engine state under TWIN_PLAN: seat-0 released with no ballots, and seat-1 either still open
 * or held, voted and closed as filled.
 */
function twinState(fillSecond: boolean): RoundState {
  const g = ok(createGenerator('restore-twin-seed'));
  const s = ok(buildSchedule(TWIN_PLAN, g));
  const start = ok(createRoundState(TWIN_PLAN, s, ['wf-0'], ['task-0'], ROUND_DEADLINE));
  const a = ok(requestSeat(start, 'voter-1', 0, DEADLINE));
  const released = ok(advance(a.state, DEADLINE));
  if (!fillSecond) return released;
  const b = ok(requestSeat(released, 'voter-2', DEADLINE, 2 * DEADLINE));
  const cast = castAll(b.state, b.seat, TWIN_PLAN.ballotsPerSeat, DEADLINE + 1);
  const closed = ok(closeSeat(cast, b.seat.seatId, DEADLINE + 2));
  if (closed.outcome !== 'filled') throw new Error('setup failed');
  return closed.state;
}

type Plain = {
  ballots: { ballot: Record<string, unknown>; recordedAt: number }[];
  seats: Record<string, unknown>[] & { ballots?: unknown }[];
  [k: string]: unknown;
};

/** Stores the state as JSON, lets the test edit the plain copy, then restores it. */
function restoreEdited(state: RoundState, edit: (plain: Plain) => void) {
  const plain = JSON.parse(JSON.stringify(state)) as Plain;
  edit(plain);
  return restoreRoundState(plain);
}

function refused(r: ReturnType<typeof restoreRoundState>, field: string, reason: string): void {
  expect(r.ok).toBe(false);
  if (r.ok) return;
  expect(r.error.code).toBe('ValidationError');
  expect(r.error.details).toEqual({ field, reason });
}

function seatAt(plain: Plain, i: number): Record<string, unknown> {
  return plain.seats[i] as Record<string, unknown>;
}

function entries(seat: Record<string, unknown>): Record<string, unknown>[] {
  return seat.ballots as Record<string, unknown>[];
}

describe('restoreRoundState keeps the states the engine produces', () => {
  it('restores a filled state and a state with a replacement seat', () => {
    expect(restoreEdited(filledState(), () => undefined).ok).toBe(true);
    expect(restoreEdited(replacedState(), () => undefined).ok).toBe(true);
    expect(restoreEdited(round(), () => undefined).ok).toBe(true);
  });
});

describe('restoreRoundState refuses a state the engine could never produce', () => {
  it('refuses two recorded ballots with one ballotToken', () => {
    const r = restoreEdited(filledState(), (p) => {
      p.ballots.push(structuredClone(p.ballots[0]) as Plain['ballots'][number]);
    });
    refused(r, 'ballots.ballotToken', 'duplicate-ballot-token');
  });

  it('refuses a studyIdentity that appears on two seats and names no identity', () => {
    const r = restoreEdited(filledState(), (p) => {
      const first = seatAt(p, 0);
      const second = seatAt(p, 1);
      second.studyIdentity = first.studyIdentity;
      second.assignedAt = first.assignedAt;
      second.seatDeadline = first.seatDeadline;
    });
    refused(r, 'seats.studyIdentity', 'duplicate-study-identity');
    expect(JSON.stringify(r)).not.toContain('voter-');
  });

  it('refuses a studyIdentity shared by a released seat and its replacement', () => {
    const r = restoreEdited(replacedState(), (p) => {
      const last = seatAt(p, p.seats.length - 1);
      const origin = p.seats.find((s) => s.status === 'released') as Record<string, unknown>;
      last.studyIdentity = origin.studyIdentity;
    });
    refused(r, 'seats.studyIdentity', 'duplicate-study-identity');
  });

  it('refuses a seat with an empty schedule', () => {
    refused(
      restoreEdited(filledState(), (p) => {
        (seatAt(p, 1) as { ballots: unknown[] }).ballots = [];
      }),
      'seats.ballots',
      'empty-schedule',
    );
  });

  it('refuses seats whose schedules differ in length', () => {
    refused(
      restoreEdited(filledState(), (p) => {
        entries(seatAt(p, 1)).pop();
      }),
      'seats.ballots',
      'schedule-length-mismatch',
    );
  });

  it('refuses an unassigned seat that is not open', () => {
    refused(
      restoreEdited(filledState(), (p) => {
        seatAt(p, 1).status = 'released';
      }),
      'seats.status',
      'unassigned-seat-not-open',
    );
  });

  it('refuses a counted ballot that names no seat', () => {
    refused(
      restoreEdited(filledState(), (p) => {
        (p.ballots[0] as Plain['ballots'][number]).ballot.seatId = 'no-such-seat';
      }),
      'ballots.seatId',
      'seat-not-found',
    );
  });

  it('refuses a counted ballot that names an unassigned seat', () => {
    refused(
      restoreEdited(filledState(), (p) => {
        (p.ballots[0] as Plain['ballots'][number]).ballot.seatId = seatAt(p, 1).seatId;
      }),
      'ballots.seatId',
      'seat-not-assigned',
    );
  });

  it('refuses a counted ballot that is not in its seat schedule', () => {
    refused(
      restoreEdited(filledState(), (p) => {
        (p.ballots[0] as Plain['ballots'][number]).ballot.taskId = 'task-not-scheduled';
      }),
      'ballots',
      'not-in-seat-schedule',
    );
  });

  it('refuses a counted ballot that reuses a scheduled entry', () => {
    refused(
      restoreEdited(filledState(), (p) => {
        const again = structuredClone(p.ballots[0]) as Plain['ballots'][number];
        again.ballot.ballotToken = 'another-token';
        p.ballots.push(again);
      }),
      'ballots',
      'not-in-seat-schedule',
    );
  });

  it('refuses a filled seat whose counted ballots do not cover its schedule', () => {
    refused(
      restoreEdited(filledState(), (p) => {
        p.ballots.pop();
      }),
      'seats.status',
      'filled-seat-incomplete',
    );
  });

  it('refuses a stored state with a filled seat and an empty ballot history', () => {
    refused(
      restoreEdited(filledState(), (p) => {
        p.ballots = [];
      }),
      'seats.status',
      'filled-seat-incomplete',
    );
    const all = restoreEdited(filledState(), (p) => {
      p.ballots = [];
      for (const s of p.seats) s.status = 'filled';
    });
    expect(all.ok).toBe(false);
  });

  it('refuses a replacement that names no seat', () => {
    refused(
      restoreEdited(replacedState(), (p) => {
        (p.seats[p.seats.length - 1] as Record<string, unknown>).replacesSeatId = 'no-such-seat';
      }),
      'seats.replacesSeatId',
      'seat-not-found',
    );
  });

  it('refuses a replacement of a seat that is not released', () => {
    refused(
      restoreEdited(replacedState(), (p) => {
        const origin = p.seats.find((s) => s.status === 'released') as Record<string, unknown>;
        origin.status = 'open';
      }),
      'seats.replacesSeatId',
      'seat-not-released',
    );
  });

  it('refuses a second replacement of one released seat', () => {
    refused(
      restoreEdited(replacedState(), (p) => {
        const copy = structuredClone(p.seats[p.seats.length - 1]) as Record<string, unknown>;
        copy.seatId = 'second-replacement';
        copy.studyIdentity = 'voter-3';
        p.seats.push(copy);
      }),
      'seats.replacesSeatId',
      'duplicate-replacement',
    );
  });

  it('refuses a replacement whose schedule differs from the released seat', () => {
    refused(
      restoreEdited(replacedState(), (p) => {
        const last = p.seats[p.seats.length - 1] as Record<string, unknown>;
        (entries(last)[0] as Record<string, unknown>).taskId = 'another-task';
      }),
      'seats.ballots',
      'replacement-schedule-mismatch',
    );
  });

  it('refuses an open replacement whose schedule was cleared', () => {
    refused(
      restoreEdited(replacedState(), (p) => {
        (p.seats[p.seats.length - 1] as { ballots: unknown[] }).ballots = [];
      }),
      'seats.ballots',
      'empty-schedule',
    );
  });

  it('restores a chain: a seat, its replacement and the replacement of the replacement', () => {
    const state = chainState();
    const linked = state.seats.filter((s) => s.replacesSeatId !== undefined);
    expect(linked).toHaveLength(2);
    expect(restoreEdited(state, () => undefined).ok).toBe(true);
  });

  it('refuses a replacement that names itself', () => {
    refused(
      restoreEdited(replacedState(), (p) => {
        const last = seatAt(p, p.seats.length - 1);
        last.replacesSeatId = last.seatId;
      }),
      'seats.replacesSeatId',
      'not-an-earlier-seat',
    );
  });

  it('refuses two released seats that name each other as replacements', () => {
    refused(
      restoreEdited(twoReleasedState(), (p) => {
        const released = p.seats.filter((s) => s.status === 'released');
        expect(released).toHaveLength(2);
        const [a, b] = released as [Record<string, unknown>, Record<string, unknown>];
        b.ballots = structuredClone(a.ballots);
        a.replacesSeatId = b.seatId;
        b.replacesSeatId = a.seatId;
      }),
      'seats.replacesSeatId',
      'not-an-earlier-seat',
    );
  });

  it('refuses a counted ballot recorded exactly at its seat deadline', () => {
    refused(
      restoreEdited(filledState(), (p) => {
        (p.ballots[0] as Plain['ballots'][number]).recordedAt = DEADLINE;
      }),
      'ballots.recordedAt',
      'after-deadline',
    );
  });

  it('accepts a counted ballot recorded one tick before its seat deadline', () => {
    const r = restoreEdited(filledState(), (p) => {
      (p.ballots[0] as Plain['ballots'][number]).recordedAt = DEADLINE - 1;
    });
    expect(r.ok).toBe(true);
  });

  it('refuses a counted ballot recorded exactly at the round deadline', () => {
    const roundDeadline = 8000;
    refused(
      restoreEdited(filledState(roundDeadline), (p) => {
        expect(p.roundDeadline).toBe(roundDeadline);
        (p.ballots[0] as Plain['ballots'][number]).recordedAt = roundDeadline;
      }),
      'ballots.recordedAt',
      'after-deadline',
    );
  });

  it('accepts a counted ballot recorded one tick before the round deadline', () => {
    const roundDeadline = 8000;
    const r = restoreEdited(filledState(roundDeadline), (p) => {
      (p.ballots[0] as Plain['ballots'][number]).recordedAt = roundDeadline - 1;
    });
    expect(r.ok).toBe(true);
  });

  it('refuses an original seat that poses as the replacement of a released seat', () => {
    const state = twinState(true);
    const [s0, s1] = state.seats as [SeatState, SeatState];
    expect([s0.seatId, s0.status, s1.seatId, s1.status]).toEqual(['seat-0', 'released', 'seat-1', 'filled']);
    expect(s1.ballots).toEqual(s0.ballots);
    expect(restoreEdited(state, () => undefined).ok).toBe(true);
    refused(
      restoreEdited(state, (p) => {
        seatAt(p, 1).replacesSeatId = 'seat-0';
      }),
      'seats.replacesSeatId',
      'not-a-replacement-id',
    );
  });

  it('refuses the replacement link added to an original seat alone', () => {
    const state = twinState(false);
    expect(state.seats.map((s) => s.status)).toEqual(['released', 'open']);
    expect(restoreEdited(state, () => undefined).ok).toBe(true);
    refused(
      restoreEdited(state, (p) => {
        seatAt(p, 1).replacesSeatId = 'seat-0';
      }),
      'seats.replacesSeatId',
      'not-a-replacement-id',
    );
  });

  it('refuses a seat named as a replacement that has no replacement link', () => {
    refused(
      restoreEdited(replacedState(), (p) => {
        const last = seatAt(p, p.seats.length - 1);
        expect(last.seatId).toBe(`${String(last.replacesSeatId)}-r`);
        delete last.replacesSeatId;
      }),
      'seats.replacesSeatId',
      'not-a-replacement-id',
    );
  });

  it('puts no id, token or value in the error', () => {
    const r = restoreEdited(filledState(), (p) => {
      (p.ballots[0] as Plain['ballots'][number]).ballot.seatId = 'secret-seat-id';
    });
    expect(JSON.stringify(r)).not.toContain('secret-seat-id');
  });
});

describe('restoreRoundState reads exclusion rules as plain data', () => {
  it('restores a state with rules', () => {
    expect(restoreEdited(round([FAST]), () => undefined).ok).toBe(true);
  });

  it('refuses a rule field read through a getter and never calls it', () => {
    let calls = 0;
    const plain = JSON.parse(JSON.stringify(round([FAST]))) as Record<string, unknown>;
    const rule: Record<string, unknown> = { id: 'too-fast', kind: 'min-seat-duration' };
    Object.defineProperty(rule, 'minMs', {
      enumerable: true,
      get() {
        calls += 1;
        return 1000;
      },
    });
    plain.exclusionRules = [rule];
    const r = restoreRoundState(plain);
    refused(r, 'exclusionRules.minMs', 'accessor-property');
    expect(calls).toBe(0);
  });
});

describe('restoreRoundState checks the stored plan (Requirement 12.12)', () => {
  it('keeps the plan that createRoundState stored, through a restore', () => {
    expect(round().plan).toEqual(PLAN);
    expect(ok(restoreRoundState(JSON.parse(JSON.stringify(replacedState())))).plan).toEqual(PLAN);
  });

  it('refuses a state with no plan, a missing plan field or an invalid plan', () => {
    refused(restoreEdited(round(), (p) => void delete p.plan), 'plan', 'missing');
    refused(
      restoreEdited(round(), (p) => void delete (p.plan as Record<string, unknown>).seats),
      'plan.seats',
      'missing',
    );
    refused(
      restoreEdited(round(), (p) => {
        (p.plan as Record<string, unknown>).tasksPerWorkflowPerSeat = 5;
      }),
      'plan',
      'per-seat-cap',
    );
  });

  it('refuses a seat count that is not the planned seat count', () => {
    refused(restoreEdited(round(), (p) => void p.seats.pop()), 'seats', 'seat-count-mismatch');
  });

  it('refuses a schedule whose length is not the planned length', () => {
    refused(
      restoreEdited(round(), (p) => {
        for (const seat of p.seats) (seat.ballots as unknown[]).pop();
      }),
      'seats.ballots',
      'plan-length-mismatch',
    );
  });

  it('counts a replaced seat once, through its replacement', () => {
    const state = replacedState();
    expect(state.seats).toHaveLength(PLAN.seats + 1);
    expect(restoreEdited(state, () => undefined).ok).toBe(true);
  });

  it('restores an emptyRoundState state, which has no seats and no plan, through JSON', () => {
    const empty = ok(emptyRoundState(ROUND_DEADLINE));
    expect(empty.plan).toBeUndefined();
    const restored = ok(restoreRoundState(JSON.parse(JSON.stringify(empty))));
    expect(restored).toEqual(empty);
  });

  it('refuses a schedule that pushes one task over its quota', () => {
    const state = filledState();
    const r = restoreEdited(state, (p) => {
      // Seat 1 is open with no ballots. One entry moves to a task the seat does not hold, in the
      // same workflow, so that pair is one over its quota and the old pair one under.
      const seat = entries(seatAt(p, 1));
      const held = new Set(seat.map((e) => e.taskIndex as number));
      const free = TASK_IDS.findIndex((_, t) => !held.has(t));
      if (free < 0) throw new Error('setup failed');
      const entry = seat[0] as Record<string, unknown>;
      entry.taskIndex = free;
      entry.taskId = TASK_IDS[free];
    });
    refused(r, 'seats.ballots', 'task-quota-mismatch');
    noIds(r);
  });

  it('refuses a plan index that maps to two ids', () => {
    const state = filledState();
    const task = restoreEdited(state, (p) => {
      const entry = entries(seatAt(p, 1))[0] as Record<string, unknown>;
      entry.taskId = TASK_IDS[((entry.taskIndex as number) + 1) % TASK_IDS.length];
    });
    refused(task, 'seats.ballots.taskId', 'index-id-mismatch');
    noIds(task);
    const workflow = restoreEdited(state, (p) => {
      const entry = entries(seatAt(p, 1))[0] as Record<string, unknown>;
      entry.workflowId = WORKFLOW_IDS[((entry.workflowIndex as number) + 1) % WORKFLOW_IDS.length];
    });
    refused(workflow, 'seats.ballots.workflowId', 'index-id-mismatch');
    noIds(workflow);
  });

  it('refuses two plan indices that map to one id', () => {
    const state = round();
    expect(restoreEdited(state, () => undefined).ok).toBe(true);
    const task = restoreEdited(state, (p) => {
      for (const seat of p.seats) {
        for (const e of entries(seat)) {
          if (e.taskIndex === 1) e.taskId = TASK_IDS[0];
        }
      }
    });
    refused(task, 'seats.ballots.taskId', 'index-id-mismatch');
    noIds(task);
    const workflow = restoreEdited(state, (p) => {
      for (const seat of p.seats) {
        for (const e of entries(seat)) {
          if (e.workflowIndex === 1) e.workflowId = WORKFLOW_IDS[0];
        }
      }
    });
    refused(workflow, 'seats.ballots.workflowId', 'index-id-mismatch');
    noIds(workflow);
  });
});

/**
 * An engine state under TWIN_PLAN with the FAST rule (min 1000 ms): both seats assigned at 0,
 * seat 0 casts its schedule at 100 and is closed (excluded), seat 1 casts at 5000 and is filled.
 */
function excludedTwinState(): RoundState {
  const g = ok(createGenerator('restore-twin-seed'));
  const s = ok(buildSchedule(TWIN_PLAN, g));
  const start = ok(createRoundState(TWIN_PLAN, s, ['wf-0'], ['task-0'], ROUND_DEADLINE, [FAST]));
  const a = ok(requestSeat(start, 'voter-1', 0, DEADLINE));
  const b = ok(requestSeat(a.state, 'voter-2', 0, DEADLINE));
  const castA = castAll(b.state, a.seat, TWIN_PLAN.ballotsPerSeat, 100);
  const closedA = ok(closeSeat(castA, a.seat.seatId, 200));
  if (closedA.outcome !== 'excluded') throw new Error('setup failed');
  const castB = castAll(closedA.state, b.seat, TWIN_PLAN.ballotsPerSeat, 5000);
  const closedB = ok(closeSeat(castB, b.seat.seatId, 6000));
  if (closedB.outcome !== 'filled') throw new Error('setup failed');
  return closedB.state;
}

describe('restoreRoundState checks exclusion records against seat status', () => {
  it('restores the state the engine produces, with a released seat that has a record', () => {
    const state = excludedTwinState();
    expect(state.exclusions?.length).toBe(1);
    expect(restoreEdited(state, () => undefined).ok).toBe(true);
    const excluded = restoreEdited(state, (p) => {
      seatAt(p, 0).status = 'excluded';
    });
    expect(excluded.ok).toBe(true);
  });

  it('refuses an excluded seat whose status was changed to filled', () => {
    const r = restoreEdited(excludedTwinState(), (p) => {
      seatAt(p, 0).status = 'filled';
    });
    refused(r, 'seats.status', 'excluded-record-seat-status');
    noIds(r);
  });

  it('refuses a filled seat that the rule excludes, when the record is also deleted', () => {
    const r = restoreEdited(excludedTwinState(), (p) => {
      seatAt(p, 0).status = 'filled';
      p.exclusions = [];
    });
    refused(r, 'seats.status', 'filled-seat-excluded-by-rule');
    noIds(r);
  });

  it('refuses an excluded seat with no record', () => {
    const r = restoreEdited(excludedTwinState(), (p) => {
      seatAt(p, 0).status = 'excluded';
      p.exclusions = [];
    });
    refused(r, 'seats.status', 'excluded-seat-without-record');
    noIds(r);
  });

  it('refuses a record on an open seat', () => {
    const r = restoreEdited(excludedTwinState(), (p) => {
      seatAt(p, 0).status = 'open';
    });
    refused(r, 'seats.status', 'excluded-record-seat-status');
  });

  it('refuses a record that names no seat or a rule outside the frozen list', () => {
    const noSeat = restoreEdited(excludedTwinState(), (p) => {
      (p.exclusions as Record<string, unknown>[])[0]!.seatId = 'no-such-seat';
    });
    refused(noSeat, 'exclusions.seatId', 'seat-not-found');
    noIds(noSeat);
    const noRule = restoreEdited(excludedTwinState(), (p) => {
      (p.exclusions as Record<string, unknown>[])[0]!.ruleId = 'no-such-rule';
    });
    refused(noRule, 'exclusions.ruleId', 'rule-not-in-frozen-list');
    noIds(noRule);
  });

  it('refuses two records for one seat', () => {
    const r = restoreEdited(excludedTwinState(), (p) => {
      const list = p.exclusions as Record<string, unknown>[];
      list.push({ ...list[0] });
    });
    refused(r, 'exclusions.seatId', 'duplicate-exclusion');
    noIds(r);
  });
});

/** The error holds no workflow, task, seat or identity id. */
function noIds(r: ReturnType<typeof restoreRoundState>): void {
  expect(r.ok).toBe(false);
  if (r.ok) return;
  const text = JSON.stringify(r.error);
  for (const id of [...WORKFLOW_IDS, ...TASK_IDS]) expect(text).not.toContain(`"${id}"`);
  expect(text).not.toMatch(/\b(?:wf|task|seat)-\d+\b/);
  expect(text).not.toContain('voter-');
}
