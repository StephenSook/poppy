import * as engine from './index.js';

/**
 * Fixed fixtures for the cross-runtime check. `runFixtures` runs a round start to finish and every
 * other operation once, on fixed inputs, and returns the outputs as one JSON text. The same text
 * must come out in Node and in a browser-like environment, byte for byte.
 *
 * Every input is a literal or built from a literal seed. Nothing here reads a clock, randomness
 * or the network.
 */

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
const CHOICES: engine.Choice[] = ['left', 'right', 'tie', 'left', 'right', 'right', 'tie', 'left'];
const SEED = 'cross-runtime-seed';

function ok<T>(r: { ok: true; value: T } | { ok: false; error: { code: string } }): T {
  if (!r.ok) throw new Error(`fixture setup failed: ${r.error.code}`);
  return r.value;
}

function hash(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = (Math.imul(h, 33) ^ text.charCodeAt(i)) >>> 0;
  return `h-${h}`;
}

function idSource(prefix: string): () => string {
  let n = 0;
  return () => `${prefix}-${n++}`;
}

function ballot(seat: engine.SeatState, i: number, choice: engine.Choice, evidenceClass: engine.EvidenceClass = 'counted', token?: string): engine.Ballot {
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

/** JSON text of an output. Sets become arrays and generators become their first draws. */
function summarize(output: unknown): string {
  return JSON.stringify(output, (_key, v: unknown) => {
    if (v instanceof Set) return [...v];
    if (typeof v === 'number' && !Number.isFinite(v)) return `number:${String(v)}`;
    if (v === undefined) return 'undefined';
    if (typeof v === 'object' && v !== null && typeof (v as { nextUint32?: unknown }).nextUint32 === 'function') {
      const g = v as { nextUint32(): number; nextFloat(): number; nextInt(n: number): number };
      return { draws: [g.nextUint32(), g.nextUint32(), g.nextFloat(), g.nextInt(10), g.nextInt(1000)] };
    }
    return v;
  });
}

/**
 * SYNTHETIC rating fixtures. Every result, id and seed below is made up for this check. They are
 * not votes and not data from any real round. The seed commitment uses the toy `hash` above, not
 * SHA-256.
 */
const RATING_FIXTURES: { name: string; seed: string; resampleCount?: number; attempts: [number, number]; results: engine.RatingResult[] }[] = [
  // Mixed results, two seeds, default resample count (1,000).
  { name: 'synthetic-mixed-a', seed: 'rating-seed-a', attempts: [1, 1], results: ['workflow', 'baseline', 'tie', 'workflow', 'workflow', 'workflow', 'tie', 'workflow'] },
  { name: 'synthetic-mixed-b', seed: 'rating-seed-b', resampleCount: 250, attempts: [1, 2], results: ['baseline', 'workflow', 'tie', 'baseline', 'workflow', 'tie', 'workflow', 'baseline'] },
  // Boundary cases: one workflow wins everything, the other loses everything.
  { name: 'synthetic-boundary', seed: 'rating-seed-c', resampleCount: 100, attempts: [2, 1], results: ['workflow', 'workflow', 'workflow', 'workflow', 'baseline', 'baseline', 'baseline', 'baseline'] },
];

export function ratingOutputs(): { name: string; bytes: string }[] {
  return RATING_FIXTURES.map((f) => {
    // Records are workflows x tasks x 1 counted ballot, in workflow-major order.
    const records: engine.RatingRecord[] = WF.flatMap((workflowId, w) =>
      TK.map((taskId, t) => ({ workflowId, taskId, result: f.results[w * TK.length + t] as engine.RatingResult })),
    );
    const attempts: engine.AttemptEntry[] = WF.map((workflowId, w) => ({ workflowId, attemptNumber: f.attempts[w] as number }));
    const input: engine.RatingInput = {
      plan: PLAN,
      workflowIds: WF,
      taskIds: TK,
      records,
      attempts,
      ...(f.resampleCount === undefined ? {} : { resampleCount: f.resampleCount }),
      seed: f.seed,
      seedCommitment: hash(f.seed),
      hash,
    };
    const result = engine.recomputeRatingVerdict(input);
    if (!result.ok) throw new Error(`fixture setup failed: ${f.name} ${result.error.code}`);
    return { name: f.name, bytes: Array.from(result.value, (b) => b.toString(16).padStart(2, '0')).join('') };
  });
}

export function runFixtures(): string {
  const out: Record<string, unknown> = {};

  const gen = ok(engine.createGenerator(SEED));
  const schedule = ok(engine.buildSchedule(PLAN, gen));
  out.generator = engine.createGenerator(SEED);
  out.schedule = schedule;
  out.plan = [engine.validatePlan(PLAN), engine.validatePlan(), engine.validatePlan({ seats: 0 })];
  out.errors = engine.ENGINE_ERROR_CODES.map((code) => engine.engineError(code, 'message', { a: 1 }));

  const open = ok(engine.createRoundState(PLAN, schedule, WF, TK, 100_000));
  out.open = open;
  out.status = [open, ok(engine.emptyRoundState(1000))].map((s) => engine.roundStatus(s, 0));

  // A full round: two seats, every ballot cast and closed, then a verdict request.
  let done = open;
  const history: engine.TallyHistoryEntry[] = [];
  for (let v = 0; v < PLAN.seats; v++) {
    const taken = ok(engine.requestSeat(done, `voter-${v}`, 0, 50_000));
    done = taken.state;
    for (let i = 0; i < taken.seat.ballots.length; i++) {
      const b = ballot(taken.seat, i, CHOICES[(v * 4 + i) % 8] as engine.Choice);
      done = ok(engine.recordSeatBallot(done, b, 1000));
      const workflowLeft = (v + i) % 2 === 0;
      history.push({
        ballotToken: b.ballotToken,
        mapping: {
          pairId: b.pairId,
          left: workflowLeft ? 'workflow' : 'baseline',
          right: workflowLeft ? 'baseline' : 'workflow',
          workflowId: b.workflowId,
          taskId: b.taskId,
        },
      });
    }
    done = ok(engine.closeSeat(done, taken.seat.seatId, 2000)).state;
  }
  out.done = done;
  out.doneStatus = engine.roundStatus(done, 3000);
  out.verdictBallots = engine.selectVerdictBallots(done);
  out.tally = engine.tally(history, done);
  out.verdictRequest = engine.requestVerdictInput(done, 3000);
  const first = history[0] as engine.TallyHistoryEntry;
  out.translated = engine.translateRecordedBallot(done, first.ballotToken, first.mapping);
  out.restored = engine.restoreRoundState(JSON.parse(JSON.stringify(done)));

  // A partial round with a judge ballot, a retry and a deadline.
  const seated = ok(engine.requestSeat(open, 'voter-a', 10, 50_000));
  let partial = ok(engine.recordSeatBallot(seated.state, ballot(seated.seat, 0, 'left'), 20));
  partial = ok(engine.recordSeatBallot(partial, ballot(seated.seat, 0, 'right', 'judge', 'judge-1'), 21));
  out.partial = partial;
  out.retry = engine.recordSeatBallot(partial, ballot(seated.seat, 0, 'left'), 22);
  out.released = engine.advance(partial, 60_000);
  out.closedByDeadline = engine.advance(partial, 200_000);
  const releasedState = ok(engine.advance(partial, 60_000));
  out.replacement = engine.createReplacementSeat(releasedState, seated.seat.seatId, 'voter-c', 70_000, 60_001);

  // Exclusion rules.
  const rules = [{ id: 'fast', kind: 'min-seat-duration', minMs: 1_000_000_000 }] as engine.ExclusionRule[];
  out.rules = engine.validateExclusionRules(rules);
  const ruled = ok(engine.createRoundState(PLAN, schedule, WF, TK, 100_000, rules));
  const ruledSeat = ok(engine.requestSeat(ruled, 'voter-a', 10, 50_000));
  let ruledAll = ruledSeat.state;
  for (let i = 0; i < ruledSeat.seat.ballots.length; i++) {
    ruledAll = ok(engine.recordSeatBallot(ruledAll, ballot(ruledSeat.seat, i, 'left'), 20));
  }
  out.exclusionDecision = engine.decideSeatExclusion(ruledAll, ruledSeat.seat.seatId);
  out.closedWithExclusion = engine.closeSeat(ruledAll, ruledSeat.seat.seatId, 30);

  // Blinding and the pair view round trip.
  const outputs = { left: 'workflow' as const, right: 'baseline' as const, leftOutput: 'left text', rightOutput: 'right text', workflowId: 'wf-0', taskId: 'task-0' };
  const built = ok(engine.buildPairView(outputs, idSource('id')));
  out.pair = built;
  out.pairText = engine.serializePairView(built.view);
  out.pairParsed = [engine.parsePairView(engine.serializePairView(built.view)), engine.parsePairView('not json')];
  out.sides = engine.assignSides(
    [
      { workflowIndex: 0, workflowOutputId: 'w0', baselineOutputId: 'b0' },
      { workflowIndex: 0, workflowOutputId: 'w1', baselineOutputId: 'b1' },
      { workflowIndex: 1, workflowOutputId: 'w2', baselineOutputId: 'b2' },
    ],
    ok(engine.createGenerator(SEED)),
  );

  // Seeds and practice.
  const counted = engine.countedRoundSeed(SEED);
  const practice = engine.practiceSeed('practice-seed');
  out.seeds = [counted, practice];
  if (practice.ok && counted.ok) {
    out.practiceGenerators = [engine.createPracticeGenerator(practice.value), engine.createPracticeGenerator(practice.value, [counted.value])];
  }
  const commitments = [
    { taskId: 't0', commitment: hash('body zero') },
    { taskId: 't1', commitment: hash('body one') },
  ];
  const sealed = { id: 'set-2', commitments, sealedBodies: ['body zero', 'body one'] };
  const retired = {
    id: 'set-1',
    commitments,
    retirement: {
      taskSetId: 'set-1',
      revealed: [
        { taskId: 't0', body: 'body zero' },
        { taskId: 't1', body: 'body one' },
      ],
    },
  };
  const request = { taskId: 't0', workflowId: 'wf-0', workflowOutput: 'out-w', baselineOutput: 'out-b' };
  out.practicePair = engine.buildPracticePair(request, retired, ok(engine.createGenerator(SEED)), idSource('pp'), hash);
  out.retired = [engine.isRetired(retired, hash), engine.isRetired(sealed, hash)];
  out.redacted = engine.redactForCreator(sealed, { note: 'see body zero here', n: 3 }, hash);

  out.rating = ratingOutputs();

  return summarize(out);
}
