import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import * as engine from './index.js';

/**
 * Feature: arena-core, Property 15: Determinism and purity.
 *
 * **Validates: Requirements 2.1, 2.3, 4.11, 9.2, 9.3, 11.1, 11.2, 11.3, 11.4, 11.5**
 *
 * Every function exported by index.ts is run on deeply frozen inputs, twice, on equal inputs.
 * The inputs are unchanged afterwards, the two outputs are equal as JSON (and have the same
 * Result shape), and no operation touches Date.now, Math.random, fetch or performance.now.
 * The static half of purity (imports and unresolved globals) is the purity lint rule.
 */

const NUM_RUNS = 100;

// A small valid plan, so a whole round is cheap to build: 2 workflows x 4 tasks x 1 ballot each.
const PLAN = {
  workflowsPerArena: 2,
  tasksPerWorkflow: 4,
  countedBallotsPerTaskPerWorkflow: 1,
  seats: 2,
  ballotsPerSeat: 4,
  tasksPerWorkflowPerSeat: 2,
};
const WF = ['wf-0', 'wf-1'];
const TK = ['task-0', 'task-1', 'task-2', 'task-3'];
const SEAT_DEADLINE = 50_000;
const ROUND_DEADLINE = 100_000;
const RULES = [{ id: 'fast', kind: 'min-seat-duration', minMs: 1_000_000_000 }];

type AnyFn = (...args: any[]) => any;
type Any = any;

// ---------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------

function ok<T>(r: { ok: true; value: T } | { ok: false; error: { code: string } }): T {
  if (!r.ok) throw new Error(`fixture setup failed: ${r.error.code}`);
  return r.value;
}

function deepFreeze(value: unknown, seen = new Set<object>()): void {
  if (typeof value !== 'object' || value === null || seen.has(value)) return;
  seen.add(value);
  if (value instanceof Set || value instanceof Map) {
    for (const item of value instanceof Map ? [...value.keys(), ...value.values()] : value) deepFreeze(item, seen);
  }
  for (const key of Reflect.ownKeys(value)) {
    const d = Object.getOwnPropertyDescriptor(value, key);
    if (d !== undefined && 'value' in d) deepFreeze(d.value, seen);
  }
  Object.freeze(value);
}

/** JSON text of an output. Sets become arrays, generators become their first draws. */
function summarize(output: unknown): string {
  return JSON.stringify(output, (_key, v: unknown) => {
    if (v instanceof Set) return [...v];
    if (typeof v === 'number' && !Number.isFinite(v)) return `number:${String(v)}`;
    if (v === undefined) return 'undefined';
    if (typeof v === 'object' && v !== null && typeof (v as Any).nextUint32 === 'function') {
      const g = v as Any;
      return { draws: [g.nextUint32(), g.nextUint32(), g.nextFloat(), g.nextInt(10), g.nextInt(1000)] };
    }
    return v;
  });
}

/** The Result shape of an output: ok flags and error codes, walked through arrays. */
function shape(output: unknown): unknown {
  if (Array.isArray(output)) return output.map(shape);
  if (typeof output === 'object' && output !== null && typeof (output as Any).ok === 'boolean') {
    const r = output as Any;
    return r.ok ? 'ok' : `error:${String(r.error?.code)}`;
  }
  return 'other';
}

const FORBIDDEN: Array<[object, string, string]> = [
  [Date, 'now', 'Date.now'],
  [Math, 'random', 'Math.random'],
  [globalThis, 'fetch', 'fetch'],
  [performance, 'now', 'performance.now'],
];
const ambientHits: string[] = [];

/** Replaces the clock, ambient randomness and the network with throwing functions while `fn` runs. */
function withForbiddenAmbient<T>(fn: () => T): T {
  const saved = FORBIDDEN.map(([target, key]) => Object.getOwnPropertyDescriptor(target, key));
  FORBIDDEN.forEach(([target, key, label], i) => {
    Object.defineProperty(target, key, {
      configurable: true,
      writable: true,
      enumerable: saved[i]?.enumerable ?? false,
      value: () => {
        ambientHits.push(label);
        throw new Error(`ambient call: ${label}`);
      },
    });
  });
  try {
    return fn();
  } finally {
    FORBIDDEN.forEach(([target, key], i) => {
      const d = saved[i];
      if (d === undefined) Reflect.deleteProperty(target, key);
      else Object.defineProperty(target, key, d);
    });
  }
}

function hash(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = (Math.imul(h, 33) ^ text.charCodeAt(i)) >>> 0;
  return `h-${h}`;
}

function idSource(prefix = 'id'): () => string {
  let n = 0;
  return () => `${prefix}-${n++}`;
}

function mkBallot(seat: engine.SeatState, i: number, choice: engine.Choice, evidenceClass: engine.EvidenceClass = 'counted', token?: string): engine.Ballot {
  const entry = seat.ballots[i];
  if (entry === undefined) throw new Error('fixture setup failed: no entry');
  return {
    ballotToken: token ?? `${seat.seatId}-tok-${i}`,
    pairId: `${seat.seatId}-pair-${i}`,
    choice,
    seatId: seat.seatId,
    evidenceClass,
    taskId: entry.taskId,
    workflowId: entry.workflowId,
  };
}

// ---------------------------------------------------------------------------------------------
// Scenario and fixtures
// ---------------------------------------------------------------------------------------------

interface Scenario {
  seed: string;
  choices: engine.Choice[];
  armBits: boolean[];
  now: number;
  planPartial: Record<string, unknown>;
  pairWf: number[];
  textL: string;
  textR: string;
  junk: string;
  flip: boolean;
  preissued: boolean;
  deadline: number;
  seedVal: unknown;
  seedVal2: unknown;
  rules: Array<{ id: string; kind: string; minMs: number }>;
  bodies: string[];
  badHistory: boolean;
}

const bodyArb = fc.string({ minLength: 3, maxLength: 12 }).filter((s) => s.trim().length >= 3);
const planArb = fc.oneof(
  fc.constant<Record<string, unknown>>(PLAN),
  fc.constant<Record<string, unknown>>({}),
  fc.constant<Record<string, unknown>>({ ...PLAN, seats: 3 }),
  fc.record(
    {
      workflowsPerArena: fc.integer({ min: 0, max: 5 }),
      seats: fc.integer({ min: 0, max: 5 }),
      ballotsPerSeat: fc.integer({ min: 0, max: 5 }),
    },
    { requiredKeys: [] },
  ),
);
const seedValArb = fc.oneof(
  fc.string({ maxLength: 6 }),
  fc.integer(),
  fc.constantFrom<unknown>(Number.NaN, undefined, null),
);

const scenarioArb: fc.Arbitrary<Scenario> = fc.record({
  seed: fc.string({ minLength: 1, maxLength: 8 }),
  choices: fc.array(fc.constantFrom<engine.Choice>('left', 'right', 'tie'), { minLength: 8, maxLength: 8 }),
  armBits: fc.array(fc.boolean(), { minLength: 8, maxLength: 8 }),
  now: fc.integer({ min: 0, max: 200_000 }),
  planPartial: planArb,
  pairWf: fc.array(fc.integer({ min: 0, max: 2 }), { maxLength: 6 }),
  textL: fc.string({ maxLength: 10 }),
  textR: fc.string({ maxLength: 10 }),
  junk: fc.string({ maxLength: 20 }),
  flip: fc.boolean(),
  preissued: fc.boolean(),
  deadline: fc.oneof(fc.integer({ min: -1000, max: 1_000_000 }), fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY)),
  seedVal: seedValArb,
  seedVal2: seedValArb,
  rules: fc.array(
    fc.record({
      id: fc.constantFrom('a', 'b', 'c', ''),
      kind: fc.constantFrom('min-seat-duration', 'other'),
      minMs: fc.integer({ min: -5, max: 100 }),
    }),
    { maxLength: 3 },
  ),
  bodies: fc.uniqueArray(bodyArb, { minLength: 2, maxLength: 2 }),
  badHistory: fc.boolean(),
});

interface Fixtures {
  schedule: engine.SeatSchedule;
  open: engine.RoundState;
  ruled: engine.RoundState;
  seated: engine.RoundState;
  partial: engine.RoundState;
  done: engine.RoundState;
  doneVerdict: engine.RoundState;
  ruledAllCast: engine.RoundState;
  excluded: engine.RoundState;
  released: engine.RoundState;
  closed: engine.RoundState;
  seatA: engine.SeatState;
  history: engine.TallyHistoryEntry[];
}

function buildFixtures(sc: Scenario): Fixtures {
  const gen = ok(engine.createGenerator(sc.seed));
  const schedule = ok(engine.buildSchedule(PLAN, gen));
  const open = ok(engine.createRoundState(PLAN, schedule, WF, TK, ROUND_DEADLINE));
  const ruled = ok(engine.createRoundState(PLAN, schedule, WF, TK, ROUND_DEADLINE, RULES as engine.ExclusionRule[]));

  const first = ok(engine.requestSeat(open, 'voter-a', 10, SEAT_DEADLINE));
  const second = ok(engine.requestSeat(first.state, 'voter-b', 11, SEAT_DEADLINE));
  const seated = second.state;
  const seatA = first.seat;

  let partial = ok(engine.recordSeatBallot(seated, mkBallot(seatA, 0, sc.choices[0] as engine.Choice), 20));
  partial = ok(engine.recordSeatBallot(partial, mkBallot(seatA, 0, 'left', 'judge', 'judge-1'), 21));

  let done = open;
  for (let v = 0; v < PLAN.seats; v++) {
    const taken = ok(engine.requestSeat(done, `voter-${v}`, 0, SEAT_DEADLINE));
    done = taken.state;
    for (let i = 0; i < taken.seat.ballots.length; i++) {
      done = ok(engine.recordSeatBallot(done, mkBallot(taken.seat, i, sc.choices[(v * 4 + i) % 8] as engine.Choice), 1000));
    }
    done = ok(engine.closeSeat(done, taken.seat.seatId, 2000)).state;
  }
  const doneVerdict = ok(engine.requestVerdictInput(done, 3000)).state;

  const ruledSeat = ok(engine.requestSeat(ruled, 'voter-a', 10, SEAT_DEADLINE));
  let ruledAllCast = ruledSeat.state;
  for (let i = 0; i < ruledSeat.seat.ballots.length; i++) {
    ruledAllCast = ok(engine.recordSeatBallot(ruledAllCast, mkBallot(ruledSeat.seat, i, 'left'), 20));
  }
  const excluded = ok(engine.closeSeat(ruledAllCast, ruledSeat.seat.seatId, 30)).state;

  const released = ok(engine.advance(seated, 60_000));
  const closed = ok(engine.advance(partial, 200_000));

  const history = done.ballots.map((r, i) => {
    const workflowLeft = sc.armBits[i % 8] === true;
    return {
      ballotToken: r.ballot.ballotToken,
      mapping: {
        pairId: r.ballot.pairId,
        left: workflowLeft ? ('workflow' as const) : ('baseline' as const),
        right: workflowLeft ? ('baseline' as const) : ('workflow' as const),
        workflowId: r.ballot.workflowId,
        taskId: r.ballot.taskId,
      },
    };
  });
  return { schedule, open, ruled, seated, partial, done, doneVerdict, ruledAllCast, excluded, released, closed, seatA, history };
}

// ---------------------------------------------------------------------------------------------
// One entry per exported function. `inputs` are the data arguments that are frozen, cloned and
// compared. Generators, id sources and hash functions are built fresh inside `run`.
// ---------------------------------------------------------------------------------------------

interface Call {
  inputs: unknown[];
  run: () => unknown;
}
type Op = (sc: Scenario, fx: Fixtures) => Call;

function taskSets(sc: Scenario) {
  const [b0, b1] = sc.bodies as [string, string];
  const commitments = [
    { taskId: 't0', commitment: hash(b0) },
    { taskId: 't1', commitment: hash(b1) },
  ];
  const retired = {
    id: 'set-1',
    commitments,
    retirement: {
      taskSetId: 'set-1',
      revealed: [
        { taskId: 't0', body: b0 },
        { taskId: 't1', body: b1 },
      ],
    },
  };
  const sealed = { id: 'set-2', commitments, sealedBodies: [b0, b1] };
  const output = { note: `see ${b0} here`, items: [{ taskId: 't0', body: b0 }, 'x'], n: 3 };
  return { retired, sealed, output, b0 };
}

function sidePairs(sc: Scenario) {
  return sc.pairWf.map((w, i) => ({ workflowIndex: w, workflowOutputId: `w${i}`, baselineOutputId: `b${i}` }));
}

function pairOutputs(sc: Scenario) {
  return {
    left: sc.flip ? ('workflow' as const) : ('baseline' as const),
    right: sc.flip ? ('baseline' as const) : ('workflow' as const),
    leftOutput: sc.textL,
    rightOutput: sc.textR,
    workflowId: 'wf-0',
    taskId: 'task-0',
  };
}

const OPS: Record<string, Op> = {
  engineError: (sc) => {
    const details = { a: 1, list: [sc.junk] };
    return {
      inputs: [details],
      run: () => engine.ENGINE_ERROR_CODES.map((code) => engine.engineError(code, sc.junk, details)),
    };
  },
  validatePlan: (sc) => {
    const plan = { ...sc.planPartial };
    return { inputs: [plan], run: () => [engine.validatePlan(plan), engine.validatePlan()] };
  },
  createGenerator: (sc) => ({
    inputs: [],
    run: () => [engine.createGenerator(sc.seed), engine.createGenerator(sc.seedVal)],
  }),
  resolveGenerator: (sc) => {
    const arg = { seed: sc.seedVal };
    return {
      inputs: [arg],
      run: () => [
        engine.resolveGenerator(arg),
        engine.resolveGenerator({ generator: ok(engine.createGenerator(sc.seed)) }),
        engine.resolveGenerator({}),
      ],
    };
  },
  buildSchedule: (sc) => {
    const plan = { ...sc.planPartial };
    return {
      inputs: [plan],
      run: () => [
        engine.buildSchedule(plan, ok(engine.createGenerator(sc.seed))),
        engine.buildSchedule(plan, undefined),
      ],
    };
  },
  assignSides: (sc) => {
    const pairs = sidePairs(sc);
    return {
      inputs: [pairs],
      run: () => [
        engine.assignSides(pairs, ok(engine.createGenerator(sc.seed))),
        engine.assignSides(pairs, undefined),
      ],
    };
  },
  buildPairView: (sc) => {
    const outputs = pairOutputs(sc);
    const issued = new Set<string>(sc.preissued ? ['id-0'] : []);
    return {
      inputs: [outputs, issued],
      run: () => [
        engine.buildPairView(outputs, idSource(), issued),
        engine.buildPairView(outputs, idSource('other')),
        engine.buildPairView({ ...outputs, right: outputs.left }, idSource()),
      ],
    };
  },
  parsePairView: (sc) => {
    const view = { pairId: 'p', leftOutputId: 'l', rightOutputId: 'r', leftOutput: sc.textL, rightOutput: sc.textR };
    return {
      inputs: [view],
      run: () => [engine.parsePairView(engine.serializePairView(view)), engine.parsePairView(sc.junk), engine.parsePairView('{}')],
    };
  },
  serializePairView: (sc) => {
    const view = { pairId: 'p', leftOutputId: 'l', rightOutputId: 'r', leftOutput: sc.textL, rightOutput: sc.textR };
    return { inputs: [view], run: () => engine.serializePairView(view) };
  },
  emptyRoundState: (sc) => ({ inputs: [], run: () => [engine.emptyRoundState(sc.deadline), engine.emptyRoundState(1000)] }),
  requestVerdictInput: (sc, fx) => ({
    inputs: [fx.done, fx.partial, fx.doneVerdict],
    run: () => [
      engine.requestVerdictInput(fx.done, sc.now + 3000),
      engine.requestVerdictInput(fx.partial, sc.now),
      engine.requestVerdictInput(fx.doneVerdict, sc.now + 3000),
    ],
  }),
  closeSeat: (sc, fx) => ({
    inputs: [fx.partial, fx.ruledAllCast, fx.done],
    run: () => [
      engine.closeSeat(fx.partial, fx.seatA.seatId, sc.now),
      engine.closeSeat(fx.ruledAllCast, fx.seatA.seatId, sc.now),
      engine.closeSeat(fx.done, 'seat-0', sc.now),
      engine.closeSeat(fx.partial, 'nope', sc.now),
    ],
  }),
  createRoundState: (sc, fx) => {
    const plan = { ...PLAN };
    const schedule = structuredClone(fx.schedule);
    const wf = [...WF];
    const tk = [...TK];
    const rules = sc.rules.map((r) => ({ ...r }));
    return {
      inputs: [plan, schedule, wf, tk, rules],
      run: () => [
        engine.createRoundState(plan, schedule, wf, tk, ROUND_DEADLINE),
        engine.createRoundState(plan, schedule, wf, tk, sc.deadline, rules as engine.ExclusionRule[]),
        engine.createRoundState(plan, schedule, wf, tk.slice(1), ROUND_DEADLINE),
      ],
    };
  },
  recordSeatBallot: (sc, fx) => {
    const next = mkBallot(fx.seatA, 1, sc.choices[1] as engine.Choice);
    const again = mkBallot(fx.seatA, 0, 'right', 'counted', 'other-token');
    const retry = mkBallot(fx.seatA, 0, sc.choices[0] as engine.Choice);
    return {
      inputs: [fx.partial, next, again, retry],
      run: () => [
        engine.recordSeatBallot(fx.partial, next, sc.now),
        engine.recordSeatBallot(fx.partial, again, sc.now),
        engine.recordSeatBallot(fx.partial, retry, sc.now),
      ],
    };
  },
  requestSeat: (sc, fx) => ({
    inputs: [fx.open, fx.seated],
    run: () => [
      engine.requestSeat(fx.open, 'voter-z', sc.now, SEAT_DEADLINE),
      engine.requestSeat(fx.seated, 'voter-a', sc.now, SEAT_DEADLINE),
      engine.requestSeat(fx.seated, 'voter-z', sc.now, SEAT_DEADLINE),
      engine.requestSeat(fx.open, '', sc.now, sc.deadline),
    ],
  }),
  decideSeatExclusion: (_sc, fx) => ({
    inputs: [fx.ruledAllCast, fx.excluded, fx.open],
    run: () => [
      engine.decideSeatExclusion(fx.ruledAllCast, fx.seatA.seatId),
      engine.decideSeatExclusion(fx.excluded, fx.seatA.seatId),
      engine.decideSeatExclusion(fx.open, 'nope'),
    ],
  }),
  excludeSeat: (_sc, fx) => ({
    inputs: [fx.ruledAllCast, fx.excluded],
    run: () => [
      engine.excludeSeat(fx.ruledAllCast, fx.seatA.seatId, 'fast', 30),
      engine.excludeSeat(fx.ruledAllCast, fx.seatA.seatId, 'bogus', 30),
      engine.excludeSeat(fx.excluded, fx.seatA.seatId, 'fast', 30),
    ],
  }),
  validateExclusionRules: (sc) => {
    const rules = sc.rules.map((r) => ({ ...r }));
    return { inputs: [rules], run: () => [engine.validateExclusionRules(rules), engine.validateExclusionRules(null)] };
  },
  advance: (sc, fx) => ({
    inputs: [fx.open, fx.seated, fx.partial, fx.done, fx.excluded, fx.released],
    run: () =>
      [fx.open, fx.seated, fx.partial, fx.done, fx.excluded, fx.released].map((s) => engine.advance(s, sc.now)),
  }),
  createReplacementSeat: (sc, fx) => ({
    inputs: [fx.released, fx.seated],
    run: () => [
      engine.createReplacementSeat(fx.released, fx.seatA.seatId, 'voter-c', 70_000, 60_001),
      engine.createReplacementSeat(fx.released, 'nope', 'voter-c', 70_000, sc.now),
      engine.createReplacementSeat(fx.seated, fx.seatA.seatId, 'voter-c', 70_000, 20),
    ],
  }),
  roundStatus: (sc, fx) => ({
    inputs: [fx.open, fx.partial, fx.done, fx.closed],
    run: () => [fx.open, fx.partial, fx.done, fx.closed].map((s) => engine.roundStatus(s, sc.now)),
  }),
  selectVerdictBallots: (_sc, fx) => ({
    inputs: [fx.open, fx.partial, fx.done, fx.excluded],
    run: () => [fx.open, fx.partial, fx.done, fx.excluded].map((s) => engine.selectVerdictBallots(s)),
  }),
  tally: (sc, fx) => {
    const history = structuredClone(fx.history);
    const shortHistory = history.slice(0, history.length - 1);
    const used = sc.badHistory ? shortHistory : history;
    return {
      inputs: [used, fx.done, fx.partial],
      run: () => [engine.tally(used, fx.done), engine.tally(history, fx.partial), engine.tally(shortHistory, fx.done)],
    };
  },
  restoreRoundState: (sc, fx) => {
    const plain = (s: engine.RoundState): Record<string, unknown> => JSON.parse(JSON.stringify(s)) as Record<string, unknown>;
    const inputs = [fx.open, fx.partial, fx.done, fx.doneVerdict, fx.excluded, fx.released, fx.closed].map(plain);
    const broken = { ...plain(fx.done), roundDeadline: sc.junk };
    return {
      inputs: [...inputs, broken],
      run: () => [...inputs, broken].map((v) => engine.restoreRoundState(v)),
    };
  },
  translateRecordedBallot: (sc, fx) => {
    const first = fx.history[0]!;
    const wrong = { ...first.mapping, pairId: 'other-pair' };
    return {
      inputs: [fx.done, first, wrong],
      run: () => [
        engine.translateRecordedBallot(fx.done, first.ballotToken, first.mapping),
        engine.translateRecordedBallot(fx.done, 'nope', first.mapping),
        engine.translateRecordedBallot(fx.done, first.ballotToken, wrong),
        engine.translateRecordedBallot(fx.partial, first.ballotToken, first.mapping),
      ],
    };
  },
  buildPracticePair: (sc) => {
    const { retired, sealed } = taskSets(sc);
    const request = { taskId: 't0', workflowId: 'wf-0', workflowOutput: 'out-w', baselineOutput: 'out-b' };
    const issued = new Set<string>(sc.preissued ? ['id-0'] : []);
    return {
      inputs: [request, retired, sealed, issued],
      run: () => [
        engine.buildPracticePair(request, retired, ok(engine.createGenerator(sc.seed)), idSource(), hash, issued),
        engine.buildPracticePair(request, sealed, ok(engine.createGenerator(sc.seed)), idSource(), hash),
        engine.buildPracticePair({ ...request, taskId: 'missing' }, retired, ok(engine.createGenerator(sc.seed)), idSource(), hash),
      ],
    };
  },
  isRetired: (sc) => {
    const { retired, sealed } = taskSets(sc);
    return { inputs: [retired, sealed], run: () => [engine.isRetired(retired, hash), engine.isRetired(sealed, hash)] };
  },
  redactForCreator: (sc) => {
    const { retired, sealed, output } = taskSets(sc);
    const list = [retired, sealed];
    return {
      inputs: [retired, sealed, output, list],
      run: () => [
        engine.redactForCreator(sealed, output, hash),
        engine.redactForCreator(retired, output, hash),
        engine.redactForCreator(list, output, hash),
        engine.redactForCreator({ ...sealed, sealedBodies: undefined } as Any, output, hash),
      ],
    };
  },
  normalizeTaskBody: (sc) => ({
    inputs: [],
    run: () => [engine.normalizeTaskBody(sc.junk), engine.normalizeTaskBody(`  Mixed CASE  body\n${sc.junk}  `)],
  }),
  countedRoundSeed: (sc) => ({
    inputs: [],
    run: () => [engine.countedRoundSeed(sc.seedVal), engine.countedRoundSeed(sc.seed)],
  }),
  practiceSeed: (sc) => ({
    inputs: [],
    run: () => [engine.practiceSeed(sc.seedVal), engine.practiceSeed(sc.seed)],
  }),
  createPracticeGenerator: (sc) => ({
    inputs: [],
    run: () => {
      const p = engine.practiceSeed(sc.seed);
      const same = engine.countedRoundSeed(sc.seed);
      const other = engine.countedRoundSeed(sc.seedVal2);
      if (!p.ok || !same.ok) throw new Error('fixture setup failed: seeds');
      return [
        engine.createPracticeGenerator(p.value),
        engine.createPracticeGenerator(p.value, [same.value]),
        engine.createPracticeGenerator(p.value, other.ok ? [other.value] : []),
      ];
    },
  }),
};

/** Synthetic rating input data (no function members, so it can be frozen and cloned). The hash is added in `run`. */
function ratingData(sc: Scenario, resampleCount = 20) {
  const workflowIds = [...WF];
  const taskIds = [...TK];
  const records: Array<{ taskId: string; workflowId: string; result: 'workflow' | 'tie' | 'baseline' }> = [];
  let i = 0;
  for (const workflowId of workflowIds) {
    for (const taskId of taskIds) {
      const c = sc.choices[i++ % 8];
      records.push({ taskId, workflowId, result: c === 'left' ? 'workflow' : c === 'right' ? 'baseline' : 'tie' });
    }
  }
  return {
    plan: { ...PLAN },
    workflowIds,
    taskIds,
    records,
    attempts: workflowIds.map((workflowId, k) => ({ workflowId, attemptNumber: sc.armBits[k] === true ? 2 : 1 })),
    resampleCount,
    seed: sc.seed,
    seedCommitment: hash(sc.seed),
  };
}

const withHash = (data: object): Any => ({ ...data, hash });

const RATING_OPS: Record<string, Op> = {
  computeRatingVerdict: (sc) => {
    const good = ratingData(sc);
    const refused = ratingData(sc, 0);
    return {
      inputs: [good, refused],
      run: () => [engine.computeRatingVerdict(withHash(good)), engine.computeRatingVerdict(withHash(refused))],
    };
  },
  recomputeRatingVerdict: (sc) => {
    const good = ratingData(sc);
    const refused = ratingData(sc, 0);
    return {
      inputs: [good, refused],
      run: () => [engine.recomputeRatingVerdict(withHash(good)), engine.recomputeRatingVerdict(withHash(refused))],
    };
  },
  serializeRatingVerdict: (sc) => {
    const verdict = ok(engine.computeRatingVerdict(withHash(ratingData(sc))));
    return { inputs: [verdict], run: () => engine.serializeRatingVerdict(verdict) };
  },
  parseRatingVerdict: (sc) => {
    const verdict = ok(engine.computeRatingVerdict(withHash(ratingData(sc))));
    return {
      inputs: [verdict],
      run: () => [
        engine.parseRatingVerdict(engine.serializeRatingVerdict(verdict)),
        engine.parseRatingVerdict(new TextEncoder().encode(sc.junk)),
        engine.parseRatingVerdict(new Uint8Array()),
      ],
    };
  },
};
Object.assign(OPS, RATING_OPS);

/** Names of the operations this test covers. */
const COVERED = Object.keys(OPS).sort();

function functionExports(): string[] {
  return Object.entries(engine)
    .filter(([, v]) => typeof v === 'function')
    .map(([k]) => k)
    .sort();
}

// ---------------------------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------------------------

describe('Feature: arena-core, Property 15: determinism and purity', () => {
  it('Feature: arena-core, Property 15: the covered list equals the function exports of index.ts', () => {
    expect(COVERED).toEqual(functionExports());
  });

  it('Feature: arena-core, Property 15: the ambient guard detects each forbidden call and restores the originals', () => {
    const originals = FORBIDDEN.map(([target, key]) => Reflect.get(target, key) as unknown);
    for (const [target, key, label] of FORBIDDEN) {
      ambientHits.length = 0;
      expect(() => withForbiddenAmbient(() => (Reflect.get(target, key) as AnyFn).call(target))).toThrow(label);
      expect(ambientHits).toEqual([label]);
    }
    ambientHits.length = 0;
    expect(FORBIDDEN.map(([target, key]) => Reflect.get(target, key) as unknown)).toEqual(originals);
    expect(Number.isFinite(Date.now())).toBe(true);
  });

  it('Feature: arena-core, Property 15: every operation is deterministic, leaves frozen inputs unchanged and is ambient-free (2.1, 2.3, 4.11, 9.2, 9.3, 11.1-11.5)', () => {
    const executed = new Set<string>();
    fc.assert(
      fc.property(scenarioArb, (sc) => {
        ambientHits.length = 0;
        const fx = withForbiddenAmbient(() => buildFixtures(sc));
        for (const [name, op] of Object.entries(OPS)) {
          const first = withForbiddenAmbient(() => op(sc, fx));
          const second = withForbiddenAmbient(() => op(sc, fx));
          for (const input of [...first.inputs, ...second.inputs]) deepFreeze(input);
          const before = structuredClone(first.inputs);

          const out1 = withForbiddenAmbient(() => first.run());
          expect(first.inputs, `${name}: input changed by the first call`).toEqual(before);
          const out2 = withForbiddenAmbient(() => second.run());
          expect(second.inputs, `${name}: input changed by the second call`).toEqual(before);

          expect(shape(out2), `${name}: Result shape differs`).toEqual(shape(out1));
          expect(summarize(out2), `${name}: output differs`).toBe(summarize(out1));
          executed.add(name);
        }
        expect(ambientHits).toEqual([]);
      }),
      { numRuns: NUM_RUNS },
    );
    expect([...executed].sort()).toEqual(functionExports());
  });
});
