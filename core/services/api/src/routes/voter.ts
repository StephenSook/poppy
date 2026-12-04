/**
 * The voter group, V1 to V5. Every rule lives in the engine: a handler loads rows, calls the
 * engine, and stores what changed. A voter response never holds an arm, a workflow, a task, a
 * side or another voter's data, and each one passes the contract's forbidden-key guard.
 */
import type { OpenAPIHono } from '@hono/zod-openapi';
import {
  VOTER_PATHS,
  claimSeat,
  findForbiddenKeys,
  getNextPair,
  getReveal,
  getSeatProgress,
  redeemInvitation,
  submitBallot,
} from '@poppy/contract';
import {
  advance,
  assignSides,
  buildPairView,
  closeSeat,
  createGenerator,
  createReplacementSeat,
  recordSeatBallot,
  requestSeat,
  roundStatus,
  type Arm,
  type Ballot,
  type PairView,
  type RoundState,
  type SeatState,
} from '@poppy/engine';
import type { MiddlewareHandler } from 'hono';
import { inTransaction, iso, type Queryable } from '../db.ts';
import { sha256Hex, type Deps } from '../deps.ts';
import type { AppEnv } from '../env.ts';
import { EngineProblem, ProblemError, conflict, notFound } from '../problem.ts';
import { loadRound, runRoundOperation, type LoadedRound } from '../round.ts';

const ROUTE = {
  seat: `post ${VOTER_PATHS.seat}`,
  nextPair: `get ${VOTER_PATHS.nextPair}`,
  ballots: `post ${VOTER_PATHS.ballots}`,
  progress: `get ${VOTER_PATHS.progress}`,
} as const;

/** Throws internal-error when a blinded body holds a key its schema does not allow. */
export function guarded<T extends object>(schemaId: string, body: T): T {
  if (findForbiddenKeys(body, { schemaId }).length > 0) {
    throw new ProblemError('internal-error');
  }
  return body;
}

function unauthorized(): ProblemError {
  return new ProblemError('unauthorized', { headers: { 'WWW-Authenticate': 'Bearer' } });
}

const BEARER = /^Bearer ([A-Za-z0-9_-]{16,256})$/;

/** Authenticates V2 to V5: the bearer token's SHA-256 names a live voter_sessions row. */
export function voterAuth(deps: Deps): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const match = BEARER.exec(c.req.header('authorization') ?? '');
    const token = match?.[1];
    if (token === undefined) {
      throw unauthorized();
    }
    const hash = sha256Hex(token);
    const result = await deps.pool.query<{ participant_id: string; expires_at: Date }>(
      'SELECT participant_id, expires_at FROM voter_sessions WHERE token_hash = $1',
      [hash],
    );
    const row = result.rows[0];
    if (row === undefined || row.expires_at.getTime() <= c.get('now')) {
      // A live judge token is a known caller of the wrong class: 403, not 401.
      const judge = await deps.pool.query<{ expires_at: Date }>(
        'SELECT expires_at FROM judge_sessions WHERE token_hash = $1',
        [hash],
      );
      const judgeRow = judge.rows[0];
      if (judgeRow !== undefined && judgeRow.expires_at.getTime() > c.get('now')) {
        throw new ProblemError('forbidden');
      }
      throw unauthorized();
    }
    c.set('participantId', row.participant_id);
    await next();
  };
}

interface SeatProgressBody {
  status: 'open' | 'finished' | 'expired';
  castCount: number;
  ballotCount: number;
  deadlineAt: string;
}

function countedBallotsOf(state: RoundState, seatId: string): number {
  return state.ballots.filter((b) => b.ballot.seatId === seatId && b.ballot.evidenceClass === 'counted').length;
}

/** One seat's own progress. Counts of this seat only, never a tally. */
function progressOf(state: RoundState, seat: SeatState, fallbackDeadline: number): SeatProgressBody {
  const status = seat.status === 'open' ? 'open' : seat.status === 'released' ? 'expired' : 'finished';
  return {
    status,
    castCount: countedBallotsOf(state, seat.seatId),
    ballotCount: seat.ballots.length,
    deadlineAt: iso(seat.seatDeadline ?? fallbackDeadline),
  };
}

function seatOf(state: RoundState, participantId: string): SeatState | undefined {
  return state.seats.find((seat) => seat.studyIdentity === participantId);
}

function isSeatError(error: unknown, reason: string): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const e = error as { code?: unknown; details?: { reason?: unknown } };
  return e.code === 'SeatError' && e.details?.reason === reason;
}

/** V2's seat request: the engine's requestSeat, then a replacement seat when none is free. */
function claim(state: RoundState, loaded: LoadedRound, participantId: string, now: number, seatTtlMs: number) {
  const seatDeadline = Math.min(now + seatTtlMs, loaded.effectiveDeadline);
  const requested = requestSeat(state, participantId, now, seatDeadline);
  if (requested.ok || !isSeatError(requested.error, 'no-seat-available')) {
    return requested;
  }
  const replaced = new Set(state.seats.map((seat) => seat.replacesSeatId).filter((id) => id !== undefined));
  // Seat rows are in seq order, so the first match is the lowest-seq released seat with no replacement.
  const released = loaded.seats
    .map((row) => state.seats.find((seat) => seat.seatId === row.engine_seat_id))
    .find((seat) => seat !== undefined && seat.status === 'released' && !replaced.has(seat.seatId));
  if (released === undefined) {
    return requested;
  }
  return createReplacementSeat(state, released.seatId, participantId, seatDeadline, now);
}

type NextPair = { status: 'seat-done' } | { status: 'pair'; pair: PairView; ballotToken: string };

export interface PairRow {
  readonly id: string;
  readonly entry_index: number;
  readonly ballot_token: string;
  readonly left_output_id: string;
  readonly right_output_id: string;
  readonly left_run_id: string;
  readonly right_run_id: string;
}

export interface RunRow {
  readonly id: string;
  readonly workflow_version_id: string;
  readonly task_id: string;
  readonly output_s3_key: string;
  readonly output_hash: string;
  readonly created_at: Date;
}

/** The stored output run for each (version, task): the earliest ok run, ties broken by id. */
export async function runsFor(tx: Queryable, versionIds: readonly string[], taskIds: readonly string[]) {
  const result = await tx.query<RunRow>(
    `SELECT id, workflow_version_id, task_id, output_s3_key, output_hash, created_at
       FROM runs
      WHERE status = 'ok' AND workflow_version_id = ANY($1::uuid[]) AND task_id = ANY($2::uuid[])`,
    [versionIds, taskIds],
  );
  const chosen = new Map<string, RunRow>();
  for (const run of result.rows) {
    const key = `${run.workflow_version_id}/${run.task_id}`;
    const held = chosen.get(key);
    const earlier =
      held === undefined ||
      run.created_at.getTime() < held.created_at.getTime() ||
      (run.created_at.getTime() === held.created_at.getTime() && run.id < held.id);
    if (earlier) {
      chosen.set(key, run);
    }
  }
  return chosen;
}

export async function viewOf(
  deps: Deps,
  tx: Queryable,
  pair: Omit<PairRow, 'entry_index' | 'ballot_token'>,
): Promise<PairView> {
  const runs = await tx.query<{ id: string; output_s3_key: string; output_hash: string }>(
    'SELECT id, output_s3_key, output_hash FROM runs WHERE id = ANY($1::uuid[])',
    [[pair.left_run_id, pair.right_run_id]],
  );
  const read = (runId: string) => {
    const run = runs.rows.find((row) => row.id === runId);
    if (run === undefined) {
      throw new ProblemError('internal-error');
    }
    return deps.outputs.read({ runId: run.id, key: run.output_s3_key, hash: run.output_hash });
  };
  const [leftOutput, rightOutput] = await Promise.all([read(pair.left_run_id), read(pair.right_run_id)]);
  return {
    pairId: pair.id,
    leftOutputId: pair.left_output_id,
    rightOutputId: pair.right_output_id,
    leftOutput,
    rightOutput,
  };
}

/** Builds and stores the pair for one schedule entry. Sides come only from the engine's assignSides. */
async function createPair(
  deps: Deps,
  tx: Queryable,
  loaded: LoadedRound,
  seat: SeatState,
  seatUuid: string,
  entryIndex: number,
  existing: readonly PairRow[],
  now: number,
): Promise<{ view: PairView; ballotToken: string }> {
  const baseline = loaded.round.baseline_version_id;
  const versionIds = [...new Set([...seat.ballots.map((entry) => entry.workflowId), baseline])];
  const taskIds = [...new Set(seat.ballots.map((entry) => entry.taskId))];
  const runs = await runsFor(tx, versionIds, taskIds);
  const runOf = (versionId: string, taskId: string): RunRow => {
    const run = runs.get(`${versionId}/${taskId}`);
    if (run === undefined) {
      console.error(JSON.stringify({ level: 'error', event: 'stored-output-missing' }));
      throw new ProblemError('internal-error');
    }
    return run;
  };

  const sideSeed = await tx.query<{ seed: string }>('SELECT seed FROM sealed.side_seeds WHERE round_id = $1', [
    loaded.round.id,
  ]);
  const seed = sideSeed.rows[0]?.seed;
  if (seed === undefined) {
    throw new ProblemError('internal-error');
  }
  // One generator per seat, derived from the round's side seed, so a seat's placements are
  // fixed and every V3 call for the seat computes the same sides.
  const generator = createGenerator(`${seed}:${seat.seatId}`);
  if (!generator.ok) {
    throw new EngineProblem(generator.error);
  }
  const placements = assignSides(
    seat.ballots.map((entry) => ({
      workflowIndex: entry.workflowIndex,
      workflowOutputId: runOf(entry.workflowId, entry.taskId).id,
      baselineOutputId: runOf(baseline, entry.taskId).id,
    })),
    generator.value,
  );
  if (!placements.ok) {
    throw new EngineProblem(placements.error);
  }
  const placement = placements.value.placements[entryIndex];
  const entry = seat.ballots[entryIndex];
  if (placement === undefined || entry === undefined) {
    throw new ProblemError('internal-error');
  }

  const workflowRun = runOf(entry.workflowId, entry.taskId);
  const baselineRun = runOf(baseline, entry.taskId);
  const runFor = (arm: Arm) => (arm === 'workflow' ? workflowRun : baselineRun);
  const leftRun = runFor(placement.left);
  const rightRun = runFor(placement.right);
  const [leftOutput, rightOutput] = await Promise.all([
    deps.outputs.read({ runId: leftRun.id, key: leftRun.output_s3_key, hash: leftRun.output_hash }),
    deps.outputs.read({ runId: rightRun.id, key: rightRun.output_s3_key, hash: rightRun.output_hash }),
  ]);

  const issued = new Set(existing.flatMap((pair) => [pair.id, pair.left_output_id, pair.right_output_id]));
  const built = buildPairView(
    {
      left: placement.left,
      right: placement.right,
      leftOutput,
      rightOutput,
      workflowId: entry.workflowId,
      taskId: entry.taskId,
    },
    deps.newOpaqueId,
    issued,
  );
  if (!built.ok) {
    throw new EngineProblem(built.error);
  }
  const { view, mapping } = built.value;
  const ballotToken = deps.newToken();
  await tx.query(
    `INSERT INTO sealed.pairs (id, round_id, seat_id, entry_index, ballot_token, left_arm, right_arm, workflow_id,
                               task_id, left_output_id, right_output_id, left_run_id, right_run_id, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
    [
      view.pairId,
      loaded.round.id,
      seatUuid,
      entryIndex,
      ballotToken,
      mapping.left,
      mapping.right,
      mapping.workflowId,
      mapping.taskId,
      view.leftOutputId,
      view.rightOutputId,
      leftRun.id,
      rightRun.id,
      iso(now),
    ],
  );
  return { view, ballotToken };
}

export function registerVoterRoutes(app: OpenAPIHono<AppEnv>, deps: Deps): void {
  const auth = voterAuth(deps);
  app.use('/v1/rounds/:roundId/seat', auth);
  app.use('/v1/rounds/:roundId/seat/*', auth);
  app.use('/v1/rounds/:roundId/ballots', auth);

  /** V1: redeem a single-use invitation for a voter session. */
  app.openapi(redeemInvitation, async (c) => {
    const { invitationCode } = c.req.valid('json');
    const now = c.get('now');
    const token = deps.newToken();
    const expiresAt = now + deps.sessionTtlMs;
    const redeemed = await inTransaction(deps.pool, async (tx) => {
      const found = await tx.query<{ id: string; participant_id: string; redeemed_at: Date | null }>(
        'SELECT id, participant_id, redeemed_at FROM invitations WHERE code_hash = $1 FOR UPDATE',
        [sha256Hex(invitationCode)],
      );
      const invitation = found.rows[0];
      if (invitation === undefined) {
        // No voter invitation matches: try a judge invitation with the same code hash.
        const judgeFound = await tx.query<{
          id: string;
          round_id: string;
          account_link_id: string;
          redeemed_at: Date | null;
          expires_at: Date;
        }>(
          `SELECT id, round_id, account_link_id, redeemed_at, expires_at
             FROM judge_invitations WHERE code_hash = $1 FOR UPDATE`,
          [sha256Hex(invitationCode)],
        );
        const judge = judgeFound.rows[0];
        if (judge === undefined || judge.redeemed_at !== null || judge.expires_at.getTime() <= now) {
          return false;
        }
        await tx.query('UPDATE judge_invitations SET redeemed_at = $2 WHERE id = $1 AND redeemed_at IS NULL', [
          judge.id,
          iso(now),
        ]);
        await tx.query(
          `INSERT INTO judge_sessions (id, round_id, account_link_id, token_hash, created_at, expires_at)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [deps.newId(), judge.round_id, judge.account_link_id, sha256Hex(token), iso(now), iso(expiresAt)],
        );
        return 'judge' as const;
      }
      if (invitation.redeemed_at !== null) {
        return false;
      }
      await tx.query('UPDATE invitations SET redeemed_at = $2 WHERE id = $1 AND redeemed_at IS NULL', [
        invitation.id,
        iso(now),
      ]);
      await tx.query(
        `INSERT INTO voter_sessions (id, token_hash, participant_id, created_at, expires_at)
         VALUES ($1, $2, $3, $4, $5)`,
        [deps.newId(), sha256Hex(token), invitation.participant_id, iso(now), iso(expiresAt)],
      );
      return 'voter' as const;
    });
    if (redeemed === false) {
      throw notFound();
    }
    return c.json(
      guarded('RedeemResponse', {
        requestId: c.get('requestId'),
        sessionToken: token,
        expiresAt: iso(expiresAt),
        role: redeemed,
      }),
      200,
    );
  });

  /** V2: claim (or get back) this voter's seat. Takes an Idempotency-Key. */
  app.openapi(claimSeat, async (c) => {
    const { roundId } = c.req.valid('param');
    const key = c.req.valid('header')['idempotency-key'];
    const participantId = c.get('participantId');
    // The body is a strict empty object, so its canonical form is always "{}".
    const requestHash = sha256Hex(`{}${roundId}`);

    const prior = await deps.pool.query<{ request_hash: string; state: string; response: unknown }>(
      'SELECT request_hash, state, response FROM idempotency_keys WHERE actor_id = $1 AND key = $2',
      [participantId, key],
    );
    const record = prior.rows[0];
    if (record !== undefined) {
      if (record.request_hash !== requestHash) {
        throw new ProblemError('idempotency-key-reused', {
          reason: 'different-body',
          extensions: { reason: 'different-body' },
        });
      }
      if (record.state !== 'done') {
        throw new ProblemError('idempotency-key-reused', { reason: 'in-flight', extensions: { reason: 'in-flight' } });
      }
      c.header('Idempotent-Replay', 'true');
      const stored = record.response as { seat: SeatProgressBody };
      return c.json(guarded('SeatResponse', { requestId: c.get('requestId'), seat: stored.seat }), 200);
    }

    const seat = await runRoundOperation(deps, roundId, c.get('now'), async ({ tx, loaded, state, now }) => {
      const claimed = claim(state, loaded, participantId, now, deps.seatTtlMs);
      if (!claimed.ok) {
        return { ok: false, error: new EngineProblem(claimed.error, ROUTE.seat) };
      }
      const body = { seat: progressOf(claimed.value.state, claimed.value.seat, loaded.effectiveDeadline) };
      await tx.query(
        `INSERT INTO idempotency_keys (id, actor_id, key, route_id, request_hash, state, response, created_at)
         VALUES ($1, $2, $3, $4, $5, 'done', $6, $7)`,
        [deps.newId(), participantId, key, ROUTE.seat, requestHash, JSON.stringify(body), iso(now)],
      );
      return { ok: true, value: body.seat, state: claimed.value.state };
    });
    return c.json(guarded('SeatResponse', { requestId: c.get('requestId'), seat }), 200);
  });

  /** V3: the next pair of this voter's seat, with its ballot token, or seat-done. */
  app.openapi(getNextPair, async (c) => {
    const { roundId } = c.req.valid('param');
    const participantId = c.get('participantId');
    const next = await runRoundOperation<NextPair>(deps, roundId, c.get('now'), async ({ tx, loaded, state, now }) => {
      const seat = seatOf(state, participantId);
      const seatUuid = seat === undefined ? undefined : loaded.uuidOf.get(seat.seatId);
      if (seat === undefined || seatUuid === undefined) {
        return { ok: false, error: conflict('seat-not-assigned') };
      }
      const pairs = await tx.query<PairRow>(
        `SELECT id, entry_index, ballot_token, left_output_id, right_output_id, left_run_id, right_run_id
           FROM sealed.pairs WHERE seat_id = $1`,
        [seatUuid],
      );
      const recorded = new Set(
        state.ballots.filter((b) => b.ballot.seatId === seat.seatId).map((b) => b.ballot.pairId),
      );
      const byEntry = new Map(pairs.rows.map((pair) => [pair.entry_index, pair]));
      const entryIndex = seat.ballots.findIndex((_, index) => {
        const pair = byEntry.get(index);
        return pair === undefined || !recorded.has(pair.id);
      });
      if (entryIndex === -1) {
        return { ok: true, value: { status: 'seat-done' as const } };
      }
      if (seat.status !== 'open') {
        return { ok: false, error: conflict('seat-not-open') };
      }
      const stored = byEntry.get(entryIndex);
      if (stored !== undefined) {
        const view = await viewOf(deps, tx, stored);
        return { ok: true, value: { status: 'pair' as const, pair: view, ballotToken: stored.ballot_token } };
      }
      const created = await createPair(deps, tx, loaded, seat, seatUuid, entryIndex, pairs.rows, now);
      return { ok: true, value: { status: 'pair' as const, pair: created.view, ballotToken: created.ballotToken } };
    });
    return c.json(guarded('NextPairResponse', { requestId: c.get('requestId'), ...next }), 200);
  });

  /** V4: record a ballot. The response never depends on the choice and reveals nothing. */
  app.openapi(submitBallot, async (c) => {
    const { roundId } = c.req.valid('param');
    const submission = c.req.valid('json');
    const participantId = c.get('participantId');
    await runRoundOperation(deps, roundId, c.get('now'), async ({ tx, loaded, state, now }) => {
      const seat = seatOf(state, participantId);
      const seatUuid = seat === undefined ? undefined : loaded.uuidOf.get(seat.seatId);
      if (seat === undefined || seatUuid === undefined) {
        return { ok: false, error: notFound() };
      }
      // FOR UPDATE: two ballots for one seat must conflict, or both could commit.
      await tx.query('SELECT id FROM seats WHERE id = $1 FOR UPDATE', [seatUuid]);
      const found = await tx.query<{ seat_id: string | null; ballot_token: string; task_id: string; workflow_id: string }>(
        'SELECT seat_id, ballot_token, task_id, workflow_id FROM sealed.pairs WHERE id = $1 AND round_id = $2',
        [submission.pairId, loaded.round.id],
      );
      const pair = found.rows[0];
      if (pair === undefined || pair.seat_id !== seatUuid || pair.ballot_token !== submission.ballotToken) {
        return { ok: false, error: notFound() };
      }
      const ballot: Ballot = {
        ballotToken: submission.ballotToken,
        pairId: submission.pairId,
        choice: submission.choice,
        seatId: seat.seatId,
        evidenceClass: 'counted',
        taskId: pair.task_id,
        workflowId: pair.workflow_id,
      };
      const recorded = recordSeatBallot(state, ballot, now);
      if (!recorded.ok) {
        return { ok: false, error: new EngineProblem(recorded.error, ROUTE.ballots) };
      }
      let after = recorded.value;
      if (countedBallotsOf(after, seat.seatId) === seat.ballots.length) {
        // The seat's last scheduled ballot closes it in the same transaction.
        const closed = closeSeat(after, seat.seatId, now);
        if (!closed.ok) {
          return { ok: false, error: new EngineProblem(closed.error, ROUTE.ballots) };
        }
        after = closed.value.state;
      }
      return { ok: true, value: true, state: after };
    });
    return c.json(guarded('BallotRecordedResponse', { requestId: c.get('requestId'), recorded: true as const }), 200);
  });

  /** V5: this voter's own seat progress. */
  app.openapi(getSeatProgress, async (c) => {
    const { roundId } = c.req.valid('param');
    const participantId = c.get('participantId');
    const seat = await runRoundOperation(deps, roundId, c.get('now'), async ({ loaded, state }) => {
      const held = seatOf(state, participantId);
      if (held === undefined) {
        return { ok: false, error: notFound() };
      }
      return { ok: true, value: progressOf(state, held, loaded.effectiveDeadline) };
    });
    return c.json(guarded('SeatProgressResponse', { requestId: c.get('requestId'), seat }), 200);
  });

  /**
   * V6: the caller's own counted ballots with the workflow output of each pair. Not available while
   * the round is open, or while the caller holds an open seat in any round of the same arena.
   */
  app.openapi(getReveal, async (c) => {
    const { roundId } = c.req.valid('param');
    const participantId = c.get('participantId');
    const result = await runRoundOperation<RevealBody>(deps, roundId, c.get('now'), async ({ tx, loaded, state, now }) => {
      const status = roundStatus(state, now);
      if (!status.ok) {
        return { ok: false, error: new EngineProblem(status.error) };
      }
      if (status.value === 'open') {
        return { ok: true, value: { available: false as const } };
      }

      // Any unfinished seat of this caller in a round of the same arena, this round included.
      const others = await tx.query<{ round_id: string }>(
        `SELECT s.round_id
           FROM seats s JOIN rounds r ON r.id = s.round_id
          WHERE r.arena_id = $1 AND s.participant_id = $2 AND s.status = 'open'`,
        [loaded.round.arena_id, participantId],
      );
      if (seatOf(state, participantId)?.status === 'open') {
        return { ok: true, value: { available: false as const } };
      }
      for (const otherId of new Set(others.rows.map((row) => row.round_id))) {
        if (otherId === loaded.round.id) {
          continue;
        }
        const other = await loadRound(tx, otherId);
        const advanced = advance(other.state, now);
        if (!advanced.ok) {
          return { ok: false, error: new EngineProblem(advanced.error) };
        }
        if (advanced.value.seats.some((seat) => seat.studyIdentity === participantId && seat.status === 'open')) {
          return { ok: true, value: { available: false as const } };
        }
      }

      const ownSeatIds = state.seats
        .filter((seat) => seat.studyIdentity === participantId)
        .map((seat) => loaded.uuidOf.get(seat.seatId))
        .filter((id): id is string => id !== undefined);
      const rows = await tx.query<{
        pair_id: string;
        choice: 'left' | 'right';
        left_arm: Arm;
        left_output_id: string;
        right_output_id: string;
      }>(
        `SELECT b.pair_id, b.choice, p.left_arm, p.left_output_id, p.right_output_id
           FROM ballots b JOIN sealed.pairs p ON p.id = b.pair_id AND p.round_id = b.round_id
          WHERE b.round_id = $1 AND b.seat_id = ANY($2::uuid[]) AND b.evidence_class = 'counted'`,
        [loaded.round.id, ownSeatIds],
      );
      const ballots = rows.rows
        .map((row) => ({
          pairId: row.pair_id,
          choice: row.choice,
          workflowOutputId: row.left_arm === 'workflow' ? row.left_output_id : row.right_output_id,
        }))
        .sort((a, b) => (a.pairId < b.pairId ? -1 : a.pairId > b.pairId ? 1 : 0));
      return { ok: true, value: { available: true as const, ballots } };
    });
    return c.json(guarded('RevealResponse', { requestId: c.get('requestId'), ...result }), 200);
  });
}

type RevealBody =
  | { available: false }
  | { available: true; ballots: { pairId: string; choice: 'left' | 'right'; workflowOutputId: string }[] };
