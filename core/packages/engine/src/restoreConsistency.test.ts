import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ROUND_PLAN,
  advance,
  buildSchedule,
  closeSeat,
  createGenerator,
  createReplacementSeat,
  createRoundState,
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

function round(rules?: readonly ExclusionRule[]): RoundState {
  const g = ok(createGenerator('restore-consistency-seed'));
  const s = ok(buildSchedule(PLAN, g));
  return ok(createRoundState(PLAN, s, WORKFLOW_IDS, TASK_IDS, ROUND_DEADLINE, rules));
}

function castAll(state: RoundState, seat: SeatState, count: number): RoundState {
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
        5000,
      ),
    );
  }
  return next;
}

/** An engine state: one seat held, all its ballots cast, and the seat closed as filled. */
function filledState(): RoundState {
  const taken = ok(requestSeat(round(), 'voter-1', 0, DEADLINE));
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
