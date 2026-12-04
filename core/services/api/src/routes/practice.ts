/**
 * The judge-practice group. This file holds judge authentication and the X3 handler; the X4
 * handler is added by a later task. A judge reaches only the practice routes, bound to one round.
 */
import type { OpenAPIHono } from '@hono/zod-openapi';
import { getNextPracticePair, submitPracticeBallot } from '@poppy/contract';
import {
  buildPracticePair,
  countedRoundSeed,
  createPracticeGenerator,
  practiceSeed,
  type Arm,
  type CountedRoundSeed,
  type PairView,
  type TaskSet,
} from '@poppy/engine';
import type { MiddlewareHandler } from 'hono';
import { inTransaction, iso, type Queryable } from '../db.ts';
import { sha256Hex, type Deps } from '../deps.ts';
import type { AppEnv } from '../env.ts';
import { EngineProblem, ProblemError, conflict, notFound } from '../problem.ts';
import { guarded, runsFor, viewOf, type PairRow, type RunRow } from './voter.ts';

const BEARER = /^Bearer ([A-Za-z0-9_-]{16,256})$/;

function unauthorized(): ProblemError {
  return new ProblemError('unauthorized', { headers: { 'WWW-Authenticate': 'Bearer' } });
}

/**
 * Authenticates the practice routes: the bearer token's SHA-256 names a live judge_sessions row
 * for the round in the path. An unknown or expired token is 401. A token that names a live
 * voter session is 403, as is a judge token used on another round.
 */
export function judgeAuth(deps: Deps): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const token = BEARER.exec(c.req.header('authorization') ?? '')?.[1];
    if (token === undefined) {
      throw unauthorized();
    }
    const hash = sha256Hex(token);
    const found = await deps.pool.query<{ id: string; round_id: string; expires_at: Date }>(
      'SELECT id, round_id, expires_at FROM judge_sessions WHERE token_hash = $1',
      [hash],
    );
    const row = found.rows[0];
    if (row === undefined || row.expires_at.getTime() <= c.get('now')) {
      const voter = await deps.pool.query<{ expires_at: Date }>(
        'SELECT expires_at FROM voter_sessions WHERE token_hash = $1',
        [hash],
      );
      const voterRow = voter.rows[0];
      if (voterRow !== undefined && voterRow.expires_at.getTime() > c.get('now')) {
        throw new ProblemError('forbidden');
      }
      throw unauthorized();
    }
    if (c.req.param('roundId') !== row.round_id) {
      throw new ProblemError('forbidden');
    }
    c.set('judgeSessionId', row.id);
    await next();
  };
}

const SEEN_EVERY_PAIR = 'You have seen every practice pair.';

type NextPractice =
  | { readonly status: 'none' }
  | { readonly status: 'seen-all' }
  | { readonly status: 'pair'; readonly pair: PairView; readonly ballotToken: string };

/** UTF-16 code-unit order, the order the engine compares strings in. Never the database's order. */
function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** hash(practiceSeed, judgeSessionId, taskId): one session's sort key and pair id for one task. */
export function practiceKey(seed: string, sessionId: string, taskId: string): string {
  return sha256Hex(JSON.stringify([seed, sessionId, taskId]));
}

/**
 * One session's practice order over a set's tasks: ascending key, ties broken by task id, both in
 * UTF-16 code-unit order. Pure. Input order does not matter.
 */
export function orderPracticeTasks<T extends { readonly id: string }>(
  seed: string,
  sessionId: string,
  tasks: readonly T[],
): (T & { readonly key: string })[] {
  return tasks
    .map((task) => ({ ...task, key: practiceKey(seed, sessionId, task.id) }))
    .sort((a, b) => compareCodeUnits(a.key, b.key) || compareCodeUnits(a.id, b.id));
}

/**
 * Finds or builds the judge session's next practice pair. Every write is idempotent, so the
 * caller runs it inside the retry helper. Tasks come only from the arena's retired practice set.
 */
/** The round's registered workflow version ids. Anything that is not a string is dropped. */
function registeredVersions(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

async function nextPracticePair(
  deps: Deps,
  tx: Queryable,
  roundId: string,
  sessionId: string,
  now: number,
): Promise<NextPractice> {
  const round = await tx.query<{
    arena_id: string;
    arena_kind: string;
    baseline_version_id: string;
    workflow_version_ids: unknown;
  }>(
    `SELECT r.arena_id, a.arena_kind, r.baseline_version_id, r.workflow_version_ids
       FROM rounds r JOIN arenas a ON a.id = r.arena_id WHERE r.id = $1`,
    [roundId],
  );
  const roundRow = round.rows[0];
  if (roundRow === undefined) {
    return { status: 'none' };
  }
  const sets = await tx.query<{ id: string }>(
    `SELECT id FROM task_sets WHERE arena_kind = $1 AND class = 'practice' AND retired_at IS NOT NULL`,
    [roundRow.arena_kind],
  );
  const setId = sets.rows.map((row) => row.id).sort(compareCodeUnits)[0];
  if (setId === undefined) {
    return { status: 'none' };
  }
  const tasks = await tx.query<{ id: string; commitment: string }>(
    'SELECT id, commitment FROM tasks WHERE task_set_id = $1',
    [setId],
  );
  if (tasks.rows.length === 0) {
    return { status: 'none' };
  }

  // The practice seed is fixed per practice set and kept apart from every counted-round seed.
  const seed = sha256Hex(`practice-seed:${setId}`);
  // Rows come back in database order; the order that counts is this in-memory sort.
  const ordered = orderPracticeTasks(seed, sessionId, tasks.rows);
  const answered = await tx.query<{ task_id: string }>('SELECT task_id FROM ballots WHERE judge_session_id = $1', [
    sessionId,
  ]);
  const seen = new Set(answered.rows.map((row) => row.task_id));
  const next = ordered.find((task) => !seen.has(task.id));
  if (next === undefined) {
    return { status: 'seen-all' };
  }

  const stored = await tx.query<Omit<PairRow, 'entry_index'>>(
    `SELECT id, ballot_token, left_output_id, right_output_id, left_run_id, right_run_id
       FROM sealed.pairs WHERE id = $1 AND round_id = $2`,
    [next.key, roundId],
  );
  const existing = stored.rows[0];
  if (existing !== undefined) {
    return { status: 'pair', pair: await viewOf(deps, tx, existing), ballotToken: existing.ballot_token };
  }

  // Runs: the round's baseline against one of the workflow versions registered for this round
  // (rounds.workflow_version_ids, the list the counted pairs are planned from). A version that is
  // not registered here, such as another round's baseline, is never a candidate. Both arms need
  // an ok run for this task.
  const baseline = roundRow.baseline_version_id;
  const registered = [...new Set(registeredVersions(roundRow.workflow_version_ids))].filter((id) => id !== baseline);
  if (registered.length === 0) {
    return { status: 'none' };
  }
  const runs = await runsFor(tx, [baseline, ...registered], [next.id]);
  const baselineRun: RunRow | undefined = runs.get(`${baseline}/${next.id}`);
  if (baselineRun === undefined) {
    return { status: 'none' };
  }
  const workflowVersion = registered
    .filter((id) => runs.has(`${id}/${next.id}`))
    .sort((a, b) =>
      compareCodeUnits(sha256Hex(JSON.stringify([next.key, a])), sha256Hex(JSON.stringify([next.key, b]))),
    )[0];
  if (workflowVersion === undefined) {
    return { status: 'none' };
  }
  const workflowRun: RunRow | undefined = runs.get(`${workflowVersion}/${next.id}`);
  if (workflowRun === undefined) {
    return { status: 'none' };
  }

  const bodies = await tx.query<{ task_id: string; body: string }>(
    'SELECT task_id, body FROM sealed.task_bodies WHERE task_set_id = $1',
    [setId],
  );
  const taskSet: TaskSet = {
    id: setId,
    commitments: tasks.rows.map((task) => ({ taskId: task.id, commitment: task.commitment })),
    retirement: {
      taskSetId: setId,
      revealed: bodies.rows.map((row) => ({ taskId: row.task_id, body: row.body })),
    },
  };

  const counted = await tx.query<{ seed: string }>(
    `SELECT s.seed FROM sealed.side_seeds s JOIN rounds r ON r.id = s.round_id WHERE r.arena_id = $1`,
    [roundRow.arena_id],
  );
  const exclusions: CountedRoundSeed[] = [];
  for (const row of counted.rows) {
    const marked = countedRoundSeed(row.seed);
    if (!marked.ok) {
      throw new ProblemError('internal-error');
    }
    exclusions.push(marked.value);
  }
  const sideSeed = practiceSeed(`${seed}:sides:${sessionId}:${next.id}`);
  if (!sideSeed.ok) {
    throw new EngineProblem(sideSeed.error);
  }
  const generator = createPracticeGenerator(sideSeed.value, exclusions);
  if (!generator.ok) {
    throw new EngineProblem(generator.error);
  }

  const [workflowOutput, baselineOutput] = await Promise.all([
    deps.outputs.read({ runId: workflowRun.id, key: workflowRun.output_s3_key, hash: workflowRun.output_hash }),
    deps.outputs.read({ runId: baselineRun.id, key: baselineRun.output_s3_key, hash: baselineRun.output_hash }),
  ]);
  // The pair id is the derived key; the two output ids stay random.
  let drawn = 0;
  const idSource = (): string => (drawn++ === 0 ? next.key : deps.newOpaqueId());
  const built = buildPracticePair(
    { taskId: next.id, workflowId: workflowVersion, workflowOutput, baselineOutput },
    taskSet,
    generator.value,
    idSource,
    sha256Hex,
  );
  if (!built.ok) {
    throw new EngineProblem(built.error);
  }
  const { view, mapping } = built.value;
  const runFor = (arm: Arm): RunRow => (arm === 'workflow' ? workflowRun : baselineRun);
  const ballotToken = deps.newToken();
  const inserted = await tx.query<{ id: string }>(
    `INSERT INTO sealed.pairs (id, round_id, seat_id, entry_index, ballot_token, left_arm, right_arm, workflow_id,
                               task_id, left_output_id, right_output_id, left_run_id, right_run_id, created_at)
     VALUES ($1, $2, NULL, NULL, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
     ON CONFLICT (id) DO NOTHING
     RETURNING id`,
    [
      view.pairId,
      roundId,
      ballotToken,
      mapping.left,
      mapping.right,
      mapping.workflowId,
      mapping.taskId,
      view.leftOutputId,
      view.rightOutputId,
      runFor(mapping.left).id,
      runFor(mapping.right).id,
      iso(now),
    ],
  );
  if (inserted.rows.length === 0) {
    // A concurrent call stored this pair first. Retry so the winner's row is the one returned.
    throw Object.assign(new Error('practice pair already stored'), { code: '40001' });
  }
  return { status: 'pair', pair: view, ballotToken };
}

type PracticeBallot =
  | { readonly status: 'not-found' }
  | { readonly status: 'conflict' }
  | { readonly status: 'recorded'; readonly workflowOutputId: string };

/**
 * Records one practice ballot, or replays the stored one. Runs inside the retry helper: the seq
 * read and the insert share one transaction, and a lost race surfaces as 40001 or a unique-index
 * error and is retried, so the second pass finds the winner's row.
 */
async function recordPracticeBallot(
  deps: Deps,
  tx: Queryable,
  roundId: string,
  sessionId: string,
  submission: { readonly pairId: string; readonly ballotToken: string; readonly choice: string },
  now: number,
): Promise<PracticeBallot> {
  const stored = await tx.query<{
    id: string;
    ballot_token: string;
    left_arm: string;
    right_arm: string;
    left_output_id: string;
    right_output_id: string;
    workflow_id: string;
    task_id: string;
  }>(
    `SELECT id, ballot_token, left_arm, right_arm, left_output_id, right_output_id, workflow_id, task_id
       FROM sealed.pairs WHERE id = $1 AND round_id = $2 AND seat_id IS NULL`,
    [submission.pairId, roundId],
  );
  const pair = stored.rows[0];
  if (pair === undefined || pair.ballot_token !== submission.ballotToken) {
    return { status: 'not-found' };
  }

  // The pair must derive from this session over the arena's retired practice set.
  const round = await tx.query<{ arena_kind: string }>(
    'SELECT a.arena_kind FROM rounds r JOIN arenas a ON a.id = r.arena_id WHERE r.id = $1',
    [roundId],
  );
  const arenaKind = round.rows[0]?.arena_kind;
  if (arenaKind === undefined) {
    return { status: 'not-found' };
  }
  const sets = await tx.query<{ id: string }>(
    `SELECT id FROM task_sets WHERE arena_kind = $1 AND class = 'practice' AND retired_at IS NOT NULL`,
    [arenaKind],
  );
  const setId = sets.rows.map((row) => row.id).sort(compareCodeUnits)[0];
  if (setId === undefined) {
    return { status: 'not-found' };
  }
  const seed = sha256Hex(`practice-seed:${setId}`);
  if (pair.id !== practiceKey(seed, sessionId, pair.task_id)) {
    return { status: 'not-found' };
  }

  // Only the stored arms decide the reveal, never the submitted choice.
  const workflowOutputId =
    pair.left_arm === 'workflow' ? pair.left_output_id : pair.right_arm === 'workflow' ? pair.right_output_id : undefined;
  if (workflowOutputId === undefined) {
    throw new ProblemError('internal-error');
  }

  const existing = await tx.query<{ choice: string; judge_session_id: string | null; evidence_class: string }>(
    'SELECT choice, judge_session_id, evidence_class FROM ballots WHERE ballot_token = $1',
    [submission.ballotToken],
  );
  const prior = existing.rows[0];
  if (prior !== undefined) {
    if (prior.evidence_class !== 'judge' || prior.judge_session_id !== sessionId) {
      return { status: 'not-found' };
    }
    return prior.choice === submission.choice ? { status: 'recorded', workflowOutputId } : { status: 'conflict' };
  }

  const max = await tx.query<{ max: string | null }>('SELECT MAX(seq)::text AS max FROM ballots WHERE round_id = $1', [
    roundId,
  ]);
  const top = max.rows[0]?.max;
  const seq = top === null || top === undefined ? 0n : BigInt(top) + 1n;
  await tx.query(
    `INSERT INTO ballots (ballot_token, export_id, round_id, pair_id, choice, evidence_class, seat_id,
                          entry_index, judge_session_id, task_id, workflow_id, seq, recorded_at)
     VALUES ($1, $2, $3, $4, $5, 'judge', NULL, NULL, $6, $7, $8, $9, $10)`,
    [
      submission.ballotToken,
      deps.newId(),
      roundId,
      pair.id,
      submission.choice,
      sessionId,
      pair.task_id,
      pair.workflow_id,
      seq.toString(),
      iso(now),
    ],
  );
  return { status: 'recorded', workflowOutputId };
}

/** Mounts judge authentication on the practice paths, then the X3 and X4 handlers. */
export function registerPracticeRoutes(app: OpenAPIHono<AppEnv>, deps: Deps): void {
  app.use('/v1/rounds/:roundId/practice/*', judgeAuth(deps));

  /** X4: record a practice ballot. The ballotToken is the idempotency key. */
  app.openapi(submitPracticeBallot, async (c) => {
    const { roundId } = c.req.valid('param');
    const submission = c.req.valid('json');
    const sessionId = c.get('judgeSessionId');
    const result = await inTransaction(deps.pool, (tx) =>
      recordPracticeBallot(deps, tx, roundId, sessionId, submission, c.get('now')),
    );
    if (result.status === 'not-found') {
      throw notFound();
    }
    if (result.status === 'conflict') {
      throw conflict('token-recorded-with-different-choice');
    }
    return c.json(
      guarded('PracticeBallotResponse', {
        requestId: c.get('requestId'),
        recorded: true as const,
        reveal: { workflowOutputId: result.workflowOutputId },
      }),
      200,
    );
  });

  /** X3: the judge session's next practice pair, with its ballot token. */
  app.openapi(getNextPracticePair, async (c) => {
    const { roundId } = c.req.valid('param');
    const sessionId = c.get('judgeSessionId');
    const next = await inTransaction(deps.pool, (tx) => nextPracticePair(deps, tx, roundId, sessionId, c.get('now')));
    if (next.status === 'none') {
      throw notFound();
    }
    if (next.status === 'seen-all') {
      throw new ProblemError('not-found', { detail: SEEN_EVERY_PAIR });
    }
    return c.json(
      guarded('NextPracticePairResponse', {
        requestId: c.get('requestId'),
        pair: next.pair,
        ballotToken: next.ballotToken,
      }),
      200,
    );
  });
}
