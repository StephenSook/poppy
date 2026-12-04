/**
 * The verdict write path from the data-model design ("Verdict write path"). Runs once per round,
 * after the round is complete. Reveals and evaluations are written first, in batches of at most
 * 3,000 rows and idempotent on their unique keys; the verdicts row is written last, so "a verdict
 * exists" means everything it rests on is stored. A crash is repaired by running it again.
 *
 * Every rule is the engine's: the gate is requestVerdictInput, the records are its counted
 * ballots of filled seats translated with translateRecordedBallot, and the bytes come from
 * recomputeRatingVerdict with the round's committed verdict seed.
 */
import {
  DEFAULT_RESAMPLE_COUNT,
  recomputeRatingVerdict,
  requestVerdictInput,
  translateRecordedBallot,
  type Arm,
  type RatingRecord,
  type RoundPlan,
} from '@poppy/engine';
import { inTransaction, iso } from './db.ts';
import { sha256Hex, type Deps } from './deps.ts';
import { EngineProblem } from './problem.ts';
import { MAX_ROWS_PER_WRITE, loadRound } from './round.ts';

export type VerdictOutcome =
  | { readonly status: 'stored' | 'already-stored'; readonly verdictHash: string }
  | { readonly status: 'not-complete'; readonly roundStatus: string };

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

export class SeedCommitmentMismatch extends Error {
  constructor() {
    super('the stored verdict seed does not match the round seed commitment');
    this.name = 'SeedCommitmentMismatch';
  }
}

export async function storeVerdictForRound(deps: Deps, roundId: string, now: number): Promise<VerdictOutcome> {
  const stored = await deps.pool.query<{ verdict_hash: string }>('SELECT verdict_hash FROM verdicts WHERE round_id = $1', [
    roundId,
  ]);
  const existing = stored.rows[0];
  if (existing !== undefined) {
    return { status: 'already-stored', verdictHash: existing.verdict_hash };
  }

  const loaded = await loadRound(deps.pool, roundId);
  const request = requestVerdictInput(loaded.state, now);
  if (!request.ok) {
    const details = (request.error as { code: string; details?: { status?: unknown } });
    if (details.code === 'VerdictGateError') {
      return { status: 'not-complete', roundStatus: String(details.details?.status ?? 'unknown') };
    }
    throw new EngineProblem(request.error);
  }
  const ballots = request.value.record.input.ballots;

  const seedRow = await deps.pool.query<{ seed: string }>('SELECT seed FROM sealed.verdict_seeds WHERE round_id = $1', [
    roundId,
  ]);
  const seed = seedRow.rows[0]?.seed;
  if (seed === undefined || sha256Hex(seed) !== loaded.round.seed_commitment) {
    throw new SeedCommitmentMismatch();
  }

  const pairRows = await deps.pool.query<{ id: string; left_arm: Arm; right_arm: Arm }>(
    'SELECT id, left_arm, right_arm FROM sealed.pairs WHERE round_id = $1',
    [roundId],
  );
  const arms = new Map(pairRows.rows.map((row) => [row.id, row]));
  const reveals: { token: string; left: Arm; right: Arm }[] = [];
  const records: RatingRecord[] = ballots.map(({ ballot }) => {
    const pair = arms.get(ballot.pairId);
    if (pair === undefined) {
      throw new Error('a counted ballot has no stored pair');
    }
    const translated = translateRecordedBallot(request.value.state, ballot.ballotToken, {
      pairId: ballot.pairId,
      left: pair.left_arm,
      right: pair.right_arm,
      workflowId: ballot.workflowId,
      taskId: ballot.taskId,
    });
    if (!translated.ok) {
      throw new EngineProblem(translated.error);
    }
    reveals.push({ token: ballot.ballotToken, left: pair.left_arm, right: pair.right_arm });
    return { taskId: ballot.taskId, workflowId: ballot.workflowId, result: translated.value };
  });

  const workflowIds = strings(loaded.round.workflow_version_ids);
  // Attempt 1 for every workflow. A retry attempt is the rating spec's rule (PLANNED there).
  const attempts = workflowIds.map((workflowId) => ({ workflowId, attemptNumber: 1 }));
  const bytes = recomputeRatingVerdict({
    plan: loaded.round.plan as RoundPlan,
    workflowIds,
    taskIds: strings(loaded.round.task_ids),
    records,
    attempts,
    resampleCount: DEFAULT_RESAMPLE_COUNT,
    seed,
    seedCommitment: loaded.round.seed_commitment,
    hash: sha256Hex,
  });
  if (!bytes.ok) {
    throw new EngineProblem(bytes.error);
  }
  const at = iso(now);

  for (let i = 0; i < reveals.length; i += MAX_ROWS_PER_WRITE) {
    const batch = reveals.slice(i, i + MAX_ROWS_PER_WRITE);
    await inTransaction(deps.pool, (tx) =>
      tx.query(
        `INSERT INTO ballot_reveals (id, ballot_token, round_id, left_arm, right_arm, created_at)
         SELECT id, token, $3::uuid, left_arm, right_arm, $4::timestamptz
           FROM unnest($1::uuid[], $2::text[], $5::text[], $6::text[]) AS r(id, token, left_arm, right_arm)
         ON CONFLICT (ballot_token) DO NOTHING`,
        [
          batch.map(() => deps.newId()),
          batch.map((r) => r.token),
          roundId,
          at,
          batch.map((r) => r.left),
          batch.map((r) => r.right),
        ],
      ),
    );
  }
  await inTransaction(deps.pool, (tx) =>
    tx.query(
      `INSERT INTO evaluations (id, round_id, workflow_version_id, attempt_number, created_at)
       SELECT id, $3::uuid, workflow_version_id, attempt_number, $4::timestamptz
         FROM unnest($1::uuid[], $2::uuid[], $5::smallint[]) AS e(id, workflow_version_id, attempt_number)
       ON CONFLICT (round_id, workflow_version_id) DO NOTHING`,
      [attempts.map(() => deps.newId()), attempts.map((a) => a.workflowId), roundId, at, attempts.map((a) => a.attemptNumber)],
    ),
  );
  const verdictHash = sha256Hex(Buffer.from(bytes.value).toString('utf8'));
  await inTransaction(deps.pool, (tx) =>
    tx.query(
      `INSERT INTO verdicts (id, round_id, verdict_bytes, verdict_hash, resample_count, revealed_seed, computed_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (round_id) DO NOTHING`,
      [deps.newId(), roundId, Buffer.from(bytes.value), verdictHash, DEFAULT_RESAMPLE_COUNT, seed, at],
    ),
  );
  return { status: 'stored', verdictHash };
}
