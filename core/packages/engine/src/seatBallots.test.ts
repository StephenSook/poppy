import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DEFAULT_ROUND_PLAN, buildSchedule, createGenerator, createRoundState, emptyRoundState, recordSeatBallot, requestSeat, restoreRoundState } from './index.js';
import type { Ballot, EngineError, RoundPlan, RoundState, SeatScheduleEntry, SeatState } from './index.js';

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

/** A hand-made schedule wide enough for the unit tests: five entries on wf-a, so the cap check can fire. */
const HAND_TASKS = [
  'task-1', 'task-2', 'task-3', 'task-4', 'task-5', 'task-j1', 'task-c1', 'task-x', 'shared', 'same', 'task-SECRET',
];
const HAND_SCHEDULE: SeatScheduleEntry[] = ['wf-a', 'wf-b'].flatMap((workflowId, workflowIndex) =>
  HAND_TASKS.map((taskId, taskIndex) => ({ workflowIndex, taskIndex, workflowId, taskId })),
);

function seat(id: string, over: Partial<SeatState> = {}): SeatState {
  return {
    seatId: id,
    studyIdentity: `who-${id}`,
    ballots: HAND_SCHEDULE,
    status: 'open',
    assignedAt: 1,
    seatDeadline: 1_000_000,
    ...over,
  };
}

/** A Round_Deadline far beyond every time these tests use, so no round closes. */
const FAR_DEADLINE = Number.MAX_SAFE_INTEGER;

function stateWith(...seats: SeatState[]): RoundState {
  // Transitions accept only engine-built or restored states.
  const r = restoreRoundState({ ballots: [], seats, roundDeadline: FAR_DEADLINE });
  if (!r.ok) throw new Error('setup failed');
  return r.value;
}

/** One counted ballot per scheduled entry of the hand-made schedule, as a filled seat holds. */
function coveringBallots(seatId: string): { ballot: Ballot; recordedAt: number }[] {
  return HAND_SCHEDULE.map((e, i) => ({
    ballot: ballot(`cover-${seatId}-${i}`, { seatId, workflowId: e.workflowId, taskId: e.taskId }),
    recordedAt: 2,
  }));
}

function ballot(token: string, over: Partial<Ballot> = {}): Ballot {
  return {
    ballotToken: token,
    pairId: `pair-${token}`,
    choice: 'left',
    seatId: 'seat-0',
    evidenceClass: 'counted',
    taskId: `task-${token}`,
    workflowId: 'wf-a',
    ...over,
  };
}

function ok(state: RoundState, b: Ballot): RoundState {
  const r = recordSeatBallot(state, b, 1);
  if (!r.ok) throw new Error('expected ok');
  return r.value;
}

function fail(state: RoundState, b: Ballot): EngineError {
  const r = recordSeatBallot(state, b, 1);
  if (r.ok) throw new Error('expected error');
  return r.error;
}

function full(): RoundState {
  let s = stateWith(seat('seat-0'), seat('seat-1'));
  for (const t of ['1', '2', '3', '4']) s = ok(s, ballot(t));
  return s;
}

describe('recordSeatBallot', () => {
  it('accepts four counted ballots on one workflow and rejects the fifth, leaving state unchanged', () => {
    const s = full();
    expect(s.ballots).toHaveLength(4);
    const err = fail(s, ballot('5'));
    expect(err.code).toBe('SeatError');
    expect(err.details).toEqual({ field: 'workflowId', reason: 'workflow-cap-reached' });
    expect(s.ballots).toHaveLength(4);
  });

  it('accepts a fifth ballot on a different workflow', () => {
    expect(ok(full(), ballot('5', { workflowId: 'wf-b' })).ballots).toHaveLength(5);
  });

  it('rejects a repeated taskId in the same seat', () => {
    const s = ok(stateWith(seat('seat-0')), ballot('1', { taskId: 'shared' }));
    const err = fail(s, ballot('2', { taskId: 'shared' }));
    expect(err.code).toBe('SeatError');
    expect(err.details).toEqual({ field: 'taskId', reason: 'task-already-shown' });
  });

  it('accepts the same taskId in a different seat', () => {
    let s = stateWith(seat('seat-0'), seat('seat-1'));
    s = ok(s, ballot('1', { taskId: 'shared' }));
    expect(ok(s, ballot('2', { taskId: 'shared', seatId: 'seat-1' })).ballots).toHaveLength(2);
  });

  it('returns ok for a same-token retry, even on a full seat and a shown task', () => {
    const s = full();
    const snapshot = structuredClone(s);
    const r = recordSeatBallot(s, ballot('4'), 9);
    expect(r).toEqual({ ok: true, value: snapshot });
    expect(s).toEqual(snapshot);
  });

  it('still reports a token conflict as a ConflictError', () => {
    expect(fail(full(), ballot('4', { choice: 'right' })).code).toBe('ConflictError');
  });

  it('does not apply the seat rules to judge and guest ballots', () => {
    let s = full();
    s = ok(s, ballot('j1', { evidenceClass: 'judge', taskId: 'task-1' }));
    s = ok(s, ballot('g1', { evidenceClass: 'guest', seatId: 'nobody', taskId: 'task-1' }));
    expect(s.ballots).toHaveLength(6);
  });

  it('does not count judge ballots toward the cap or the shown tasks', () => {
    let s = stateWith(seat('seat-0'));
    s = ok(s, ballot('j1', { evidenceClass: 'judge', taskId: 'same' }));
    expect(ok(s, ballot('c1', { taskId: 'same' })).ballots).toHaveLength(2);
  });

  it('rejects an unknown seat', () => {
    const err = fail(stateWith(seat('seat-0')), ballot('1', { seatId: 'seat-9' }));
    expect(err.code).toBe('SeatError');
    expect(err.details).toEqual({ field: 'seat', reason: 'seat-not-found' });
  });

  it('rejects an unassigned seat', () => {
    const err = fail(stateWith(seat('seat-0', { studyIdentity: null })), ballot('1'));
    expect(err.details).toEqual({ field: 'seat', reason: 'seat-not-assigned' });
  });

  it.each(['filled', 'excluded', 'released'] as const)('rejects a %s seat', (status) => {
    // A filled seat the engine could produce has a counted ballot for every scheduled entry.
    const full = status === 'filled' ? coveringBallots('seat-0') : [];
    const r = restoreRoundState({ ballots: full, seats: [seat('seat-0', { status })], roundDeadline: FAR_DEADLINE });
    if (!r.ok) throw new Error('setup failed');
    const err = fail(r.value, ballot('1'));
    expect(err.details).toEqual({ field: 'seat', reason: 'seat-not-open' });
  });

  it('keeps ValidationError for a malformed ballot', () => {
    expect(fail(stateWith(seat('seat-0')), ballot('1', { taskId: '' })).code).toBe('ValidationError');
  });

  it('error details and messages hold none of the values', () => {
    const marks = { seatId: 'seat-SECRET', taskId: 'task-SECRET', workflowId: 'wf-SECRET', ballotToken: 'tok-SECRET' };
    const s = stateWith(seat('seat-SECRET', { studyIdentity: null }));
    const errs = [
      fail(s, ballot('x', marks)),
      fail(stateWith(seat('seat-0')), ballot('x', marks)),
      fail(full(), ballot('5')),
      fail(ok(stateWith(seat('seat-0')), ballot('1', { taskId: 'task-SECRET' })), ballot('2', { taskId: 'task-SECRET' })),
    ];
    for (const e of errs) {
      const text = JSON.stringify(e);
      expect(text).not.toMatch(/SECRET|seat-0|wf-a|task-1|left/);
    }
  });

  it('does not mutate the input state or ballot', () => {
    const s = deepFreeze(stateWith(seat('seat-0')));
    const b = deepFreeze(ballot('1'));
    const stateBefore = structuredClone(s);
    const ballotBefore = structuredClone(b);
    const r = recordSeatBallot(s, b, 1);
    expect(r.ok).toBe(true);
    expect(s).toEqual(stateBefore);
    expect(b).toEqual(ballotBefore);
    if (r.ok) expect(r.value).not.toBe(s);
  });
});

const PLAN: RoundPlan = { ...DEFAULT_ROUND_PLAN };
const WORKFLOW_IDS = ['wf-0', 'wf-1', 'wf-2'];
const TASK_IDS = Array.from({ length: 20 }, (_, i) => `task-${i}`);

function scheduled(): RoundState {
  const g = createGenerator('seat-ballots-seed');
  if (!g.ok) throw new Error('setup failed');
  const schedule = buildSchedule(PLAN, g.value);
  if (!schedule.ok) throw new Error('setup failed');
  const state = createRoundState(PLAN, schedule.value, WORKFLOW_IDS, TASK_IDS, FAR_DEADLINE);
  if (!state.ok) throw new Error('setup failed');
  let s = state.value;
  for (const who of ['p0', 'p1']) {
    const r = requestSeat(s, who, 1, 1_000_000);
    if (!r.ok) throw new Error('setup failed');
    s = r.value.state;
  }
  return s;
}

function entriesOf(state: RoundState, seatId: string): readonly SeatScheduleEntry[] {
  const found = state.seats.find((s) => s.seatId === seatId);
  if (found === undefined) throw new Error('setup failed');
  return found.ballots;
}

function scheduleError(err: EngineError): void {
  expect(err.code).toBe('SeatError');
  expect(err.details).toEqual({ field: 'schedule', reason: 'not-in-seat-schedule' });
  expect(JSON.stringify(err)).not.toMatch(/wf-\d|task-\d|seat-\d|tok-/);
}

describe('recordSeatBallot against the seat schedule', () => {
  it('rejects a counted ballot on a task that is not in the seat schedule', () => {
    const s = scheduled();
    const err = fail(s, ballot('tok-1', { seatId: 'seat-0', workflowId: 'wf-0', taskId: 'task-unknown' }));
    scheduleError(err);
  });

  it('rejects a task scheduled in this seat but for a different workflow', () => {
    const s = scheduled();
    const mine = entriesOf(s, 'seat-0');
    const first = mine[0] as SeatScheduleEntry;
    const other = WORKFLOW_IDS.find((w) => !mine.some((e) => e.workflowId === w && e.taskId === first.taskId));
    expect(other).toBeDefined();
    scheduleError(fail(s, ballot('tok-2', { seatId: 'seat-0', workflowId: other as string, taskId: first.taskId })));
  });

  it("rejects an entry that is scheduled in another seat but not in this one", () => {
    const s = scheduled();
    const mine = entriesOf(s, 'seat-0');
    const foreign = entriesOf(s, 'seat-1').find(
      (e) => !mine.some((m) => m.workflowId === e.workflowId && m.taskId === e.taskId),
    );
    expect(foreign).toBeDefined();
    const f = foreign as SeatScheduleEntry;
    scheduleError(fail(s, ballot('tok-3', { seatId: 'seat-0', workflowId: f.workflowId, taskId: f.taskId })));
  });

  it('accepts a full seat in schedule order, each entry once', () => {
    let s = scheduled();
    const planned = entriesOf(s, 'seat-0');
    expect(planned).toHaveLength(12);
    planned.forEach((e, i) => {
      s = ok(s, ballot(`tok-${i}`, { seatId: 'seat-0', workflowId: e.workflowId, taskId: e.taskId }));
    });
    const counted = s.ballots.filter((r) => r.ballot.seatId === 'seat-0' && r.ballot.evidenceClass === 'counted');
    expect(counted).toHaveLength(planned.length);
    const e = planned[0] as SeatScheduleEntry;
    const again = fail(s, ballot('tok-again', { seatId: 'seat-0', workflowId: e.workflowId, taskId: e.taskId }));
    expect(again.code).toBe('SeatError');
  });

  it('reports a repeated scheduled task as task-already-shown, not as off schedule', () => {
    let s = scheduled();
    const e = entriesOf(s, 'seat-0')[0] as SeatScheduleEntry;
    s = ok(s, ballot('tok-a', { seatId: 'seat-0', workflowId: e.workflowId, taskId: e.taskId }));
    const err = fail(s, ballot('tok-b', { seatId: 'seat-0', workflowId: e.workflowId, taskId: e.taskId }));
    expect(err.details).toEqual({ field: 'taskId', reason: 'task-already-shown' });
  });

  it('does not apply the schedule to judge and guest ballots', () => {
    const s = scheduled();
    const j = ok(s, ballot('tok-j', { evidenceClass: 'judge', seatId: 'seat-0', taskId: 'task-unknown' }));
    expect(j.ballots).toHaveLength(1);
  });
});

describe('createRoundState id lists', () => {
  function schedule() {
    const g = createGenerator('seat-ballots-seed');
    if (!g.ok) throw new Error('setup failed');
    const r = buildSchedule(PLAN, g.value);
    if (!r.ok) throw new Error('setup failed');
    return r.value;
  }

  const cases: Array<[string, 'workflowIds' | 'taskIds', string[], string[], string]> = [
    ['wrong-length workflowIds', 'workflowIds', ['wf-0', 'wf-1'], TASK_IDS, 'wrong-length'],
    ['wrong-length taskIds', 'taskIds', WORKFLOW_IDS, TASK_IDS.slice(1), 'wrong-length'],
    ['empty workflow id', 'workflowIds', ['wf-0', '', 'wf-2'], TASK_IDS, 'not-a-non-empty-string'],
    ['empty task id', 'taskIds', WORKFLOW_IDS, ['', ...TASK_IDS.slice(1)], 'not-a-non-empty-string'],
    ['duplicate workflow id', 'workflowIds', ['wf-0', 'wf-0', 'wf-2'], TASK_IDS, 'duplicate-id'],
    ['duplicate task id', 'taskIds', WORKFLOW_IDS, ['task-0', 'task-0', ...TASK_IDS.slice(2)], 'duplicate-id'],
  ];

  it.each(cases)('rejects %s and names the field', (_name, field, workflowIds, taskIds, reason) => {
    const r = createRoundState(PLAN, schedule(), workflowIds, taskIds, FAR_DEADLINE);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe('ValidationError');
    expect(r.error.details).toEqual({ field, reason });
    expect(JSON.stringify(r.error)).not.toMatch(/wf-\d|task-\d/);
  });

  it('rejects a schedule entry whose index is out of range', () => {
    const one: RoundPlan = {
      workflowsPerArena: 1,
      tasksPerWorkflow: 1,
      countedBallotsPerTaskPerWorkflow: 1,
      seats: 1,
      ballotsPerSeat: 1,
      tasksPerWorkflowPerSeat: 1,
    };
    const bad = { seats: [{ seatIndex: 0, ballots: [{ workflowIndex: -1, taskIndex: 0 }] }] };
    const r = createRoundState(one, bad, ['wf-0'], ['task-0'], FAR_DEADLINE);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.details).toEqual({ field: 'schedule', reason: 'index-out-of-range' });
  });
});

describe('the package entry point', () => {
  it('exports recordSeatBallot as the only ballot writer', async () => {
    const entry: Record<string, unknown> = await import('./index.js');
    expect(Object.hasOwn(entry, 'recordBallot')).toBe(false);
    expect(entry['recordSeatBallot']).toBe(recordSeatBallot);
  });

  it('exports restoreRoundState', async () => {
    const entry: Record<string, unknown> = await import('./index.js');
    expect(entry['restoreRoundState']).toBe(restoreRoundState);
  });

  it('has an exports map with the root entry only', () => {
    const require = createRequire(import.meta.url);
    const pkg = require('../package.json') as { exports?: Record<string, unknown> };
    expect(Object.keys(pkg.exports ?? {})).toEqual(['.']);
  });

  it('lets Node resolve the package root and refuses a subpath such as src/ballots.ts', () => {
    // Self-reference by package name goes through the same exports map a workspace consumer uses.
    const require = createRequire(import.meta.url);
    expect(require.resolve('@poppy/engine')).toBe(fileURLToPath(new URL('./index.ts', import.meta.url)));
    for (const subpath of ['@poppy/engine/src/ballots.ts', '@poppy/engine/src/seats.ts', '@poppy/engine/package.json']) {
      expect(() => require.resolve(subpath)).toThrow(expect.objectContaining({ code: 'ERR_PACKAGE_PATH_NOT_EXPORTED' }));
    }
  });

  it('rejects an off-schedule counted ballot and rejects its identical retry', () => {
    const s = scheduled();
    const snapshot = structuredClone(s);
    const off = ballot('tok-off', { seatId: 'seat-0', workflowId: 'wf-0', taskId: 'task-unknown' });
    const first = recordSeatBallot(s, off, 1);
    expect(first.ok).toBe(false);
    if (!first.ok) scheduleError(first.error);
    const retry = recordSeatBallot(s, { ...off }, 2);
    expect(retry.ok).toBe(false);
    if (!retry.ok) scheduleError(retry.error);
    expect(s).toEqual(snapshot);
  });
});

describe('earlier states', () => {
  it('cannot be changed through a later state', () => {
    const s0 = scheduled();
    const e = entriesOf(s0, 'seat-0')[0] as SeatScheduleEntry;
    const s1 = ok(s0, ballot('tok-1', { seatId: 'seat-0', workflowId: e.workflowId, taskId: e.taskId }));
    const before = structuredClone(s1);
    const seated = requestSeat(s1, 'p2', 3, 1_000_000);
    if (!seated.ok) throw new Error('setup failed');
    const later = seated.value.state;
    expect(later.ballots[0]).toBe(s1.ballots[0]);

    type Writable = { ballots: { ballot: { choice: string }; recordedAt: number }[]; seats: { status: string }[] };
    const w = later as unknown as Writable;
    const stored = w.ballots[0];
    if (stored === undefined) throw new Error('setup failed');
    expect(() => {
      stored.ballot.choice = 'right';
    }).toThrow(TypeError);
    expect(() => {
      stored.recordedAt = 99;
    }).toThrow(TypeError);
    expect(() => {
      w.ballots.push(stored);
    }).toThrow(TypeError);
    expect(() => {
      (w.seats[0] as { status: string }).status = 'released';
    }).toThrow(TypeError);
    expect(s1).toEqual(before);
  });
});

describe('a ballot read through getters', () => {
  it('is read once per field, and the stored ballot is the snapshot that was checked', () => {
    const s = scheduled();
    const e = entriesOf(s, 'seat-0')[0] as SeatScheduleEntry;
    const first: Ballot = ballot('tok-g', { seatId: 'seat-0', workflowId: e.workflowId, taskId: e.taskId });
    const later: Record<string, string> = {
      ballotToken: 'tok-other',
      pairId: 'pair-other',
      choice: 'right',
      seatId: 'seat-9',
      evidenceClass: 'judge',
      taskId: 'task-unknown',
      workflowId: 'wf-unknown',
    };
    const reads: Record<string, number> = {};
    const tricky = {} as Ballot;
    for (const key of Object.keys(first) as (keyof Ballot)[]) {
      reads[key] = 0;
      Object.defineProperty(tricky, key, {
        enumerable: true,
        get: () => {
          reads[key] = (reads[key] as number) + 1;
          return reads[key] === 1 ? first[key] : later[key];
        },
      });
    }
    const r = recordSeatBallot(s, tricky, 5);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(Object.values(reads).every((n) => n === 1)).toBe(true);
    expect(r.value.ballots).toHaveLength(1);
    expect(r.value.ballots[0]?.ballot).toEqual(first);
  });
});

describe('restoreRoundState', () => {
  it('refuses a state parsed from JSON until it is restored', () => {
    const parsed = JSON.parse(JSON.stringify(scheduled())) as RoundState;
    const seated = requestSeat(parsed, 'p9', 2, 1_000_000);
    expect(seated.ok).toBe(false);
    if (!seated.ok) expect(seated.error.details).toEqual({ field: 'state', reason: 'state-not-frozen' });
    const written = recordSeatBallot(parsed, ballot('tok-x', { seatId: 'seat-0' }), 2);
    expect(written.ok).toBe(false);
    if (!written.ok) {
      expect(written.error.code).toBe('ValidationError');
      expect(written.error.details).toEqual({ field: 'state', reason: 'state-not-frozen' });
    }
  });

  it('refuses a state with a single record that is not frozen', () => {
    const s = scheduled();
    const loose = Object.freeze({ ...s, seats: Object.freeze(s.seats.map((x, i) => (i === 1 ? { ...x } : x))) });
    const r = requestSeat(loose, 'p9', 2, 1_000_000);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.details).toEqual({ field: 'state', reason: 'state-not-frozen' });
  });

  it('restores a JSON round trip into a frozen copy that later transitions cannot reach', () => {
    const s0 = scheduled();
    const e = entriesOf(s0, 'seat-0')[0] as SeatScheduleEntry;
    const s1 = ok(s0, ballot('tok-1', { seatId: 'seat-0', workflowId: e.workflowId, taskId: e.taskId }));

    const parsed: unknown = JSON.parse(JSON.stringify(s1));
    const restored = restoreRoundState(parsed);
    expect(restored.ok).toBe(true);
    if (!restored.ok) return;
    const r0 = restored.value;
    expect(r0).toEqual(s1);
    expect(r0).not.toBe(parsed);
    const snapshot = structuredClone(r0);

    const seated = requestSeat(r0, 'p2', 3, 1_000_000);
    if (!seated.ok) throw new Error('seat request failed');
    const next = entriesOf(seated.value.state, 'seat-1')[0] as SeatScheduleEntry;
    const written = recordSeatBallot(
      seated.value.state,
      ballot('tok-2', { seatId: 'seat-1', workflowId: next.workflowId, taskId: next.taskId }),
      4,
    );
    if (!written.ok) throw new Error('ballot write failed');
    expect(written.value.ballots).toHaveLength(2);

    expect(r0).toEqual(snapshot);
    const w = written.value as unknown as { ballots: { ballot: { choice: string } }[]; seats: { status: string }[] };
    expect(() => {
      (w.ballots[0] as { ballot: { choice: string } }).ballot.choice = 'right';
    }).toThrow(TypeError);
    expect(() => {
      (w.seats[0] as { status: string }).status = 'released';
    }).toThrow(TypeError);
    expect(r0).toEqual(snapshot);
    // Changing the parsed input after the restore does not reach the restored state.
    (parsed as { seats: { status: string }[] }).seats[0]!.status = 'released';
    expect(r0).toEqual(snapshot);
  });

  it.each([
    ['a non-object', 5, 'state', 'not-an-object'],
    ['missing ballots', { seats: [] }, 'ballots', 'not-an-array'],
    ['an unknown choice', { seats: [], ballots: [{ recordedAt: 1, ballot: { ...ballot('t'), choice: 'up' } }] }, 'ballots.ballot.choice', 'unknown'],
    ['a bad recordedAt', { seats: [], ballots: [{ recordedAt: 'x', ballot: ballot('t') }] }, 'ballots.recordedAt', 'not-a-finite-number'],
    ['an unknown seat status', { ballots: [], seats: [{ ...seat('seat-0'), status: 'gone' }] }, 'seats.status', 'unknown'],
    ['an empty scheduled id', { ballots: [], seats: [{ ...seat('seat-0'), ballots: [{ workflowIndex: 0, taskIndex: 0, workflowId: '', taskId: 't' }] }] }, 'seats.ballots.workflowId', 'not-a-non-empty-string'],
  ])('rejects %s and names the field, never the value', (_name, value, field, reason) => {
    const r = restoreRoundState(value);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe('ValidationError');
    expect(r.error.details).toEqual({ field, reason });
  });

  it('rejects two seats with the same seatId, so a valid ballot cannot later read as off schedule', () => {
    const r = restoreRoundState({ ballots: [], seats: [seat('s'), seat('s')], roundDeadline: FAR_DEADLINE });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe('ValidationError');
    expect(r.error.details).toEqual({ field: 'seats.seatId', reason: 'duplicate-seat-id' });
    expect(restoreRoundState({ ballots: [], seats: [seat('s'), seat('t')], roundDeadline: FAR_DEADLINE }).ok).toBe(true);
  });

  it.each([
    ['a hole in ballots', { ballots: Array(1), seats: [], roundDeadline: FAR_DEADLINE }, 'ballots'],
    ['a hole in seats', { ballots: [], seats: Object.assign(new Array<SeatState>(3), { 0: seat('seat-0'), 2: seat('seat-2') }), roundDeadline: FAR_DEADLINE }, 'seats'],
    ['a hole in scheduled entries', { ballots: [], seats: [{ ...seat('seat-0'), ballots: Object.assign(new Array<SeatScheduleEntry>(2), { 1: HAND_SCHEDULE[1] }) }], roundDeadline: FAR_DEADLINE }, 'seats.ballots'],
  ])('rejects %s as a missing array slot', (_name, value, field) => {
    const r = restoreRoundState(value);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe('ValidationError');
    expect(r.error.details).toEqual({ field, reason: 'missing-array-slot' });
  });

  it('returns fresh dense arrays, so a later write works', () => {
    const r = restoreRoundState({ ballots: [], seats: [seat('seat-0')], roundDeadline: FAR_DEADLINE });
    if (!r.ok) throw new Error('restore failed');
    expect(Object.keys(r.value.seats)).toEqual(['0']);
    const written = recordSeatBallot(r.value, ballot('1'), 2);
    expect(written.ok).toBe(true);
  });

  it('rejects an accessor property and copies plain data values only', () => {
    let reads = 0;
    const tricky = { ...seat('seat-0') } as Record<string, unknown>;
    Object.defineProperty(tricky, 'status', {
      enumerable: true,
      get: () => {
        reads++;
        return 'open';
      },
    });
    const r = restoreRoundState({ ballots: [], seats: [tricky], roundDeadline: FAR_DEADLINE });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.details).toEqual({ field: 'seats.status', reason: 'accessor-property' });
    expect(reads).toBe(0);
  });
});

describe('trusted states', () => {
  function notTrusted(state: RoundState): void {
    const seated = requestSeat(state, 'p9', 2, 1_000_000);
    expect(seated.ok).toBe(false);
    if (!seated.ok) expect(seated.error.details).toEqual({ field: 'state', reason: 'state-not-frozen' });
    const written = recordSeatBallot(state, ballot('tok-x', { seatId: 'seat-0' }), 2);
    expect(written.ok).toBe(false);
    if (!written.ok) expect(written.error.details).toEqual({ field: 'state', reason: 'state-not-frozen' });
  }

  it('refuses a frozen state whose recorded vote is a getter, so the vote cannot change', () => {
    const s0 = scheduled();
    const e = entriesOf(s0, 'seat-0')[0] as SeatScheduleEntry;
    const s1 = ok(s0, ballot('tok-1', { seatId: 'seat-0', workflowId: e.workflowId, taskId: e.taskId }));
    const stored = s1.ballots[0];
    if (stored === undefined) throw new Error('setup failed');
    let flips = 0;
    const fake = { ...stored.ballot } as Record<string, unknown>;
    Object.defineProperty(fake, 'choice', { enumerable: true, get: () => (flips++ === 0 ? 'left' : 'right') });
    const forged = Object.freeze({
      ballots: Object.freeze([Object.freeze({ ballot: Object.freeze(fake), recordedAt: stored.recordedAt })]),
      seats: s1.seats,
    }) as unknown as RoundState;
    expect(Object.isFrozen(forged.ballots[0]?.ballot)).toBe(true);
    notTrusted(forged);
    const restored = restoreRoundState(forged);
    expect(restored.ok).toBe(false);
    if (!restored.ok) expect(restored.error.details).toEqual({ field: 'ballots.ballot.choice', reason: 'accessor-property' });
  });

  it('refuses a deeply frozen copy of an engine state', () => {
    notTrusted(deepFreeze(structuredClone(scheduled())));
  });

  it('accepts emptyRoundState', () => {
    const empty = (): RoundState => {
      const e = emptyRoundState(FAR_DEADLINE);
      if (!e.ok) throw new Error('setup failed');
      return e.value;
    };
    const r = requestSeat(empty(), 'p0', 1, 1_000_000);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.details).toEqual({ field: 'seat', reason: 'no-seat-available' });
    expect(recordSeatBallot(empty(), ballot('j', { evidenceClass: 'judge' }), 1).ok).toBe(true);
  });
});

describe('createRoundState reads its inputs once', () => {
  function freshSchedule() {
    const g = createGenerator('seat-ballots-seed');
    if (!g.ok) throw new Error('setup failed');
    const r = buildSchedule(PLAN, g.value);
    if (!r.ok) throw new Error('setup failed');
    return r.value;
  }

  it('builds the state from the schedule values it checked', () => {
    const s = freshSchedule();
    const first = s.seats[0]?.ballots[0];
    if (first === undefined) throw new Error('setup failed');
    let reads = 0;
    const entry = { workflowIndex: first.workflowIndex } as { workflowIndex: number; taskIndex: number };
    Object.defineProperty(entry, 'taskIndex', {
      enumerable: true,
      get: () => (reads++ === 0 ? first.taskIndex : PLAN.tasksPerWorkflow),
    });
    const seats = s.seats.map((p, i) => (i === 0 ? { ...p, ballots: [entry, ...p.ballots.slice(1)] } : p));
    const r = createRoundState(PLAN, { seats }, WORKFLOW_IDS, TASK_IDS, FAR_DEADLINE);
    expect(reads).toBe(1);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const built = r.value.seats[0]?.ballots[0];
    expect(built).toEqual({
      workflowIndex: first.workflowIndex,
      taskIndex: first.taskIndex,
      workflowId: WORKFLOW_IDS[first.workflowIndex],
      taskId: TASK_IDS[first.taskIndex],
    });
  });

  it('builds the state from the id values it checked', () => {
    let reads = 0;
    const ids = [...WORKFLOW_IDS];
    Object.defineProperty(ids, 0, { enumerable: true, get: () => (reads++ === 0 ? 'wf-0' : '') });
    const r = createRoundState(PLAN, freshSchedule(), ids, TASK_IDS, FAR_DEADLINE);
    expect(reads).toBe(1);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const used = new Set(r.value.seats.flatMap((s) => s.ballots.map((e) => e.workflowId)));
    expect(used).toEqual(new Set(WORKFLOW_IDS));
  });
});
