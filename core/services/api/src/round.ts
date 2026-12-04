/**
 * Round state from rows, and the round operation that persists `advance` before any operation.
 * Follows "Round-state rebuild and advance persistence" in .kiro/specs/data-model/design.md.
 *
 * The engine owns every rule. This module only reads rows, hands them to restoreRoundState,
 * runs engine transitions, and writes back the rows that changed.
 */
import { advance, restoreRoundState, type RoundState, type SeatState } from '@poppy/engine';
import type pg from 'pg';
import { epochMs, epochMsOrNull, inTransaction, iso, type Queryable } from './db.ts';
import type { Deps } from './deps.ts';
import { EngineProblem, ProblemError, notFound } from './problem.ts';

/** Most rows one write transaction changes (DSQL limit). */
export const MAX_ROWS_PER_WRITE = 3000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
  return UUID.test(value);
}

export interface RoundRow {
  readonly id: string;
  readonly arena_id: string;
  readonly task_set_hash: string;
  readonly envelope_hash: string;
  readonly baseline_version_id: string;
  readonly workflow_version_ids: unknown;
  readonly task_ids: unknown;
  readonly plan: unknown;
  readonly exclusion_rules: unknown;
  readonly round_deadline: Date;
  readonly seed_commitment: string;
  readonly closed: boolean;
  readonly seeded: boolean;
  readonly ready_at: Date | null;
  readonly created_at: Date;
}

export interface SeatRow {
  readonly id: string;
  readonly engine_seat_id: string;
  readonly seq: number;
  readonly participant_id: string | null;
  readonly schedule: unknown;
  readonly status: string;
  readonly assigned_at: Date | null;
  readonly seat_deadline: Date | null;
  readonly replaces_seat_id: string | null;
}

interface BallotRow {
  readonly ballot_token: string;
  readonly pair_id: string;
  readonly choice: string;
  readonly evidence_class: string;
  readonly seat_id: string;
  readonly task_id: string;
  readonly workflow_id: string;
  readonly seq: string;
  readonly recorded_at: Date;
}

interface ExclusionRow {
  readonly seat_id: string;
  readonly rule_id: string;
  readonly seq: string;
}

export interface LoadedRound {
  readonly round: RoundRow;
  /** The round deadline, moved by a recorded extension decided before the original deadline. */
  readonly effectiveDeadline: number;
  /** Seat rows in seq order. */
  readonly seats: readonly SeatRow[];
  readonly state: RoundState;
  /** engine_seat_id to seats.id. */
  readonly uuidOf: ReadonlyMap<string, string>;
}

/** Reads the round row. Not-found when the id is not a uuid, the row is missing, or the round is not ready. */
export async function readRound(q: Queryable, roundId: string): Promise<RoundRow> {
  if (!isUuid(roundId)) {
    throw notFound();
  }
  const result = await q.query<RoundRow>(
    `SELECT id, arena_id, task_set_hash, envelope_hash, baseline_version_id, workflow_version_ids,
            task_ids, plan, exclusion_rules, round_deadline, seed_commitment, closed, seeded,
            ready_at, created_at
       FROM rounds WHERE id = $1`,
    [roundId],
  );
  const round = result.rows[0];
  if (round === undefined || round.ready_at === null) {
    throw notFound();
  }
  return round;
}

async function effectiveDeadlineOf(q: Queryable, round: RoundRow): Promise<number> {
  const original = epochMs(round.round_deadline);
  const ext = await q.query<{ new_deadline: Date; decided_at: Date }>(
    'SELECT new_deadline, decided_at FROM round_deadline_extensions WHERE round_id = $1',
    [round.id],
  );
  const row = ext.rows[0];
  if (row !== undefined && epochMs(row.decided_at) < original) {
    return epochMs(row.new_deadline);
  }
  return original;
}

const bySeq = <T extends { seq: string | number }>(rows: readonly T[]): T[] =>
  [...rows].sort((a, b) => {
    const x = BigInt(a.seq);
    const y = BigInt(b.seq);
    return x < y ? -1 : x > y ? 1 : 0;
  });

/** loadRoundState from the design: rows sorted in code, then restoreRoundState. */
export async function loadRound(q: Queryable, roundId: string): Promise<LoadedRound> {
  const round = await readRound(q, roundId);
  const effectiveDeadline = await effectiveDeadlineOf(q, round);

  const seatRows = bySeq(
    (
      await q.query<SeatRow>(
        `SELECT id, engine_seat_id, seq, participant_id, schedule, status, assigned_at, seat_deadline,
                replaces_seat_id
           FROM seats WHERE round_id = $1`,
        [round.id],
      )
    ).rows,
  );
  const ballotRows = bySeq(
    (
      await q.query<BallotRow>(
        `SELECT ballot_token, pair_id, choice, evidence_class, seat_id, task_id, workflow_id, seq::text AS seq,
                recorded_at
           FROM ballots WHERE round_id = $1 AND evidence_class = 'counted'`,
        [round.id],
      )
    ).rows,
  );
  const exclusionRows = bySeq(
    (
      await q.query<ExclusionRow>(
        'SELECT seat_id, rule_id, seq::text AS seq FROM exclusions WHERE round_id = $1',
        [round.id],
      )
    ).rows,
  );

  const engineIdOf = new Map(seatRows.map((row) => [row.id, row.engine_seat_id]));
  const uuidOf = new Map(seatRows.map((row) => [row.engine_seat_id, row.id]));

  const plain: Record<string, unknown> = {
    ballots: ballotRows.map((row) => ({
      ballot: {
        ballotToken: row.ballot_token,
        pairId: row.pair_id,
        choice: row.choice,
        seatId: engineIdOf.get(row.seat_id),
        evidenceClass: row.evidence_class,
        taskId: row.task_id,
        workflowId: row.workflow_id,
      },
      recordedAt: epochMs(row.recorded_at),
    })),
    seats: seatRows.map((row) => {
      const seat: Record<string, unknown> = {
        seatId: row.engine_seat_id,
        studyIdentity: row.participant_id,
        ballots: row.schedule,
        status: row.status,
        assignedAt: epochMsOrNull(row.assigned_at),
      };
      if (row.seat_deadline !== null) {
        seat['seatDeadline'] = epochMs(row.seat_deadline);
      }
      if (row.replaces_seat_id !== null) {
        seat['replacesSeatId'] = engineIdOf.get(row.replaces_seat_id);
      }
      return seat;
    }),
    plan: round.plan,
    roundDeadline: effectiveDeadline,
    exclusions: exclusionRows.map((row) => ({ seatId: engineIdOf.get(row.seat_id), ruleId: row.rule_id })),
  };
  if (round.exclusion_rules !== null) {
    plain['exclusionRules'] = round.exclusion_rules;
  }
  if (round.closed) {
    plain['closed'] = true;
  }

  const restored = restoreRoundState(plain);
  if (!restored.ok) {
    // Stored rows the engine refuses are a server fault, never the caller's.
    throw new EngineProblem({ code: 'stored-state-refused' });
  }
  return { round, effectiveDeadline, seats: seatRows, state: restored.value, uuidOf };
}

/** Seats whose status advance changed (open or excluded to released). */
function sweptSeats(before: RoundState, after: RoundState): string[] {
  const old = new Map(before.seats.map((seat) => [seat.seatId, seat.status]));
  return after.seats.filter((seat) => old.get(seat.seatId) !== seat.status).map((seat) => seat.seatId);
}

function sweepChanged(before: RoundState, after: RoundState): boolean {
  return sweptSeats(before, after).length > 0 || (after.closed === true && before.closed !== true);
}

/** Step 1 of runRoundOperation: persist the sweep in batches, guarded so a re-run changes nothing. */
async function persistSweep(pool: pg.Pool, loaded: LoadedRound, advanced: RoundState): Promise<void> {
  const ids = sweptSeats(loaded.state, advanced)
    .map((seatId) => loaded.uuidOf.get(seatId))
    .filter((id): id is string => id !== undefined);
  for (let i = 0; i < ids.length; i += MAX_ROWS_PER_WRITE) {
    const batch = ids.slice(i, i + MAX_ROWS_PER_WRITE);
    await inTransaction(pool, (tx) =>
      tx.query(
        `UPDATE seats SET status = 'released' WHERE id = ANY($1::uuid[]) AND status IN ('open', 'excluded')`,
        [batch],
      ),
    );
  }
  if (advanced.closed === true && loaded.state.closed !== true) {
    await inTransaction(pool, (tx) =>
      tx.query('UPDATE rounds SET closed = true WHERE id = $1 AND closed = false', [loaded.round.id]),
    );
  }
}

export interface OperationContext {
  readonly tx: Queryable;
  readonly loaded: LoadedRound;
  /** The state after advance(state, now). */
  readonly state: RoundState;
  readonly now: number;
}

export type OperationResult<T> =
  | { readonly ok: true; readonly value: T; readonly state?: RoundState }
  | { readonly ok: false; readonly error: Error };

/** Restarts allowed when a concurrent call moved the sweep between step 1 and step 2. */
const MAX_RESTARTS = 3;

/**
 * runRoundOperation from the data-model design. The sweep advance makes is committed before the
 * operation runs, so a refused operation never drops a release or a close. The operation's own
 * rows are written in one transaction with the reloaded state.
 */
export async function runRoundOperation<T>(
  deps: Deps,
  roundId: string,
  now: number,
  operation: (ctx: OperationContext) => Promise<OperationResult<T>>,
): Promise<T> {
  for (let restart = 0; restart <= MAX_RESTARTS; restart++) {
    const loaded = await loadRound(deps.pool, roundId);
    const advanced = advance(loaded.state, now);
    if (!advanced.ok) {
      throw new EngineProblem(advanced.error);
    }
    await persistSweep(deps.pool, loaded, advanced.value);

    const outcome = await inTransaction(deps.pool, async (tx) => {
      const reloaded = await loadRound(tx, roundId);
      const again = advance(reloaded.state, now);
      if (!again.ok) {
        return { kind: 'error' as const, error: new EngineProblem(again.error) };
      }
      if (sweepChanged(reloaded.state, again.value)) {
        return { kind: 'restart' as const };
      }
      const result = await operation({ tx, loaded: reloaded, state: again.value, now });
      if (!result.ok) {
        return { kind: 'error' as const, error: result.error };
      }
      if (result.state !== undefined) {
        await persistChanges(deps, tx, reloaded, again.value, result.state, now);
      }
      return { kind: 'ok' as const, value: result.value };
    });
    if (outcome.kind === 'ok') {
      return outcome.value;
    }
    if (outcome.kind === 'error') {
      throw outcome.error;
    }
  }
  throw new ProblemError('internal-error');
}

function seatChanged(a: SeatState, b: SeatState): boolean {
  return (
    a.status !== b.status ||
    a.studyIdentity !== b.studyIdentity ||
    a.assignedAt !== b.assignedAt ||
    a.seatDeadline !== b.seatDeadline
  );
}

/** Writes the seats, ballots and exclusions that an operation added or changed. */
async function persistChanges(
  deps: Deps,
  tx: Queryable,
  loaded: LoadedRound,
  before: RoundState,
  after: RoundState,
  now: number,
): Promise<void> {
  const roundId = loaded.round.id;
  const uuidOf = new Map(loaded.uuidOf);
  const previous = new Map(before.seats.map((seat) => [seat.seatId, seat]));
  let nextSeatSeq = loaded.seats.reduce((max, row) => Math.max(max, row.seq), -1) + 1;

  for (const seat of after.seats) {
    const old = previous.get(seat.seatId);
    if (old === undefined) {
      const id = deps.newId();
      const replaces = seat.replacesSeatId === undefined ? null : (uuidOf.get(seat.replacesSeatId) ?? null);
      await tx.query(
        `INSERT INTO seats (id, round_id, engine_seat_id, seq, participant_id, schedule, status, assigned_at,
                            seat_deadline, replaces_seat_id, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [
          id,
          roundId,
          seat.seatId,
          nextSeatSeq,
          seat.studyIdentity,
          JSON.stringify(seat.ballots),
          seat.status,
          seat.assignedAt === null ? null : iso(seat.assignedAt),
          seat.seatDeadline === undefined ? null : iso(seat.seatDeadline),
          replaces,
          iso(now),
        ],
      );
      uuidOf.set(seat.seatId, id);
      nextSeatSeq += 1;
    } else if (seatChanged(old, seat)) {
      await tx.query(
        `UPDATE seats SET participant_id = $2, status = $3, assigned_at = $4, seat_deadline = $5 WHERE id = $1`,
        [
          uuidOf.get(seat.seatId),
          seat.studyIdentity,
          seat.status,
          seat.assignedAt === null ? null : iso(seat.assignedAt),
          seat.seatDeadline === undefined ? null : iso(seat.seatDeadline),
        ],
      );
    }
  }

  const added = after.ballots.slice(before.ballots.length);
  if (added.length > 0) {
    const max = await tx.query<{ max: string | null }>(
      'SELECT MAX(seq)::text AS max FROM ballots WHERE round_id = $1',
      [roundId],
    );
    let seq = max.rows[0]?.max === null || max.rows[0] === undefined ? 0n : BigInt(max.rows[0].max) + 1n;
    for (const recorded of added) {
      const { ballot } = recorded;
      const pair = await tx.query<{ entry_index: number | null }>(
        'SELECT entry_index FROM sealed.pairs WHERE id = $1',
        [ballot.pairId],
      );
      await tx.query(
        `INSERT INTO ballots (ballot_token, export_id, round_id, pair_id, choice, evidence_class, seat_id,
                              entry_index, task_id, workflow_id, seq, recorded_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [
          ballot.ballotToken,
          deps.newId(),
          roundId,
          ballot.pairId,
          ballot.choice,
          ballot.evidenceClass,
          uuidOf.get(ballot.seatId),
          pair.rows[0]?.entry_index ?? null,
          ballot.taskId,
          ballot.workflowId,
          seq.toString(),
          iso(recorded.recordedAt),
        ],
      );
      seq += 1n;
    }
  }

  const beforeExclusions = before.exclusions ?? [];
  const afterExclusions = after.exclusions ?? [];
  for (let index = beforeExclusions.length; index < afterExclusions.length; index++) {
    const exclusion = afterExclusions[index];
    if (exclusion === undefined) {
      continue;
    }
    await tx.query(
      `INSERT INTO exclusions (id, round_id, seat_id, rule_id, seq, excluded_at) VALUES ($1, $2, $3, $4, $5, $6)`,
      [deps.newId(), roundId, uuidOf.get(exclusion.seatId), exclusion.ruleId, index, iso(now)],
    );
  }
}
