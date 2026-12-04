/**
 * The public group: no token, read only. Every number comes from a table and names its source.
 */
import type { OpenAPIHono } from '@hono/zod-openapi';
import {
  getArenas,
  getExportFile,
  getExportManifest,
  getHealth,
  getHealthDb,
  getOpenApiDocument,
  getRound,
  getStatus,
  getVerdict,
  getVerdicts,
} from '@poppy/contract';
import openapiDocument from '@poppy/contract/openapi.json' with { type: 'json' };
import {
  advance,
  roundStatus,
  selectVerdictBallots,
  translateRecordedBallot,
  type Arm,
  type RoundPlan,
} from '@poppy/engine';
import { epochMs, iso } from '../db.ts';
import type { Deps } from '../deps.ts';
import type { AppEnv } from '../env.ts';
import { EngineProblem, ProblemError, notFound } from '../problem.ts';
import { isUuid, loadRound, readRound } from '../round.ts';

const MICRO_PER_USD = 1_000_000;
/** The one lifetime model-spend cap (PLAN.md money rules), used only when no cap row is stored yet. */
const POLICY_CAP_USD = 50;
const DB_CHECK_TIMEOUT_MS = 5000;
const DEFAULT_PAGE = 20;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error('database check failed'));
      },
    );
  });
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

function encodeCursor(roundId: string): string {
  return Buffer.from(roundId, 'utf8').toString('base64url');
}

function decodeCursor(cursor: string): string {
  const roundId = Buffer.from(cursor, 'base64url').toString('utf8');
  if (!isUuid(roundId)) {
    throw new ProblemError('validation-error', {
      extensions: { errors: [{ detail: 'The cursor is not valid.', pointer: '#/query/cursor' }] },
    });
  }
  return roundId;
}

export function registerPublicRoutes(app: OpenAPIHono<AppEnv>, deps: Deps): void {
  /** P1 */
  app.openapi(getHealth, (c) => c.json({ requestId: c.get('requestId'), status: 'ok' as const }, 200));

  /** P2: one cheap read, bounded by a timeout. */
  app.openapi(getHealthDb, async (c) => {
    try {
      await withTimeout(deps.pool.query('SELECT 1'), DB_CHECK_TIMEOUT_MS);
    } catch {
      throw new ProblemError('dependency-unavailable', { extensions: { dependency: 'database' } });
    }
    return c.json(
      { requestId: c.get('requestId'), status: 'ok' as const, checkedAt: new Date(c.get('now')).toISOString() },
      200,
    );
  });

  /** P3: spend and run facts, each with the table it came from. */
  app.openapi(getStatus, async (c) => {
    const cap = await deps.pool.query<{ cap_micro_usd: string }>(
      'SELECT cap_micro_usd::text AS cap_micro_usd FROM model_budget_cap ORDER BY created_at, id LIMIT 1',
    );
    const spend = await deps.pool.query<{ ledger: string | null; adjustments: string | null }>(
      `SELECT (SELECT SUM(amount_micro_usd)::text FROM model_budget_ledger) AS ledger,
              (SELECT SUM(amount_micro_usd)::text FROM model_budget_adjustments) AS adjustments`,
    );
    const runs = await deps.pool.query<{ count: string }>(`SELECT COUNT(*)::text AS count FROM runs WHERE status = 'ok'`);
    const capRow = cap.rows[0];
    const ledger = BigInt(spend.rows[0]?.ledger ?? '0');
    const adjustments = BigInt(spend.rows[0]?.adjustments ?? '0');
    return c.json(
      {
        requestId: c.get('requestId'),
        modelBudget: {
          usedUsd: Number(ledger + adjustments) / MICRO_PER_USD,
          capUsd: capRow === undefined ? POLICY_CAP_USD : Number(BigInt(capRow.cap_micro_usd)) / MICRO_PER_USD,
          evidence:
            capRow === undefined
              ? 'SUM(model_budget_ledger.amount_micro_usd) + SUM(model_budget_adjustments.amount_micro_usd); cap from PLAN.md (no model_budget_cap row yet)'
              : 'SUM(model_budget_ledger.amount_micro_usd) + SUM(model_budget_adjustments.amount_micro_usd); cap from model_budget_cap',
        },
        runsCompleted: {
          count: Number(runs.rows[0]?.count ?? '0'),
          evidence: "COUNT(runs) WHERE status = 'ok'",
        },
        lastBatchAt: {
          at: null,
          evidence: 'PLANNED: no batch table yet (runner spec)',
        },
      },
      200,
    );
  });

  /** P4: the committed document, verbatim. */
  app.openapi(getOpenApiDocument, (c) => {
    c.header('X-Request-Id', c.get('requestId'));
    return c.json(openapiDocument as { openapi: string }, 200);
  });

  /** P6: arenas, each with its latest ready round. */
  app.openapi(getArenas, async (c) => {
    const arenas = await deps.pool.query<{ id: string; arena_kind: string; name: string; summary: string; seeded: boolean }>(
      'SELECT id, arena_kind, name, summary, seeded FROM arenas',
    );
    const rounds = await deps.pool.query<{ id: string; arena_id: string; created_at: Date }>(
      'SELECT id, arena_id, created_at FROM rounds WHERE ready_at IS NOT NULL',
    );
    const latest = new Map<string, { id: string; at: number }>();
    for (const round of rounds.rows) {
      const at = epochMs(round.created_at);
      const held = latest.get(round.arena_id);
      if (held === undefined || at > held.at || (at === held.at && round.id > held.id)) {
        latest.set(round.arena_id, { id: round.id, at });
      }
    }
    const list = [...arenas.rows]
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map((arena) => ({
        arenaId: arena.id,
        arenaKind: arena.arena_kind,
        name: arena.name,
        summary: arena.summary,
        currentRoundId: latest.get(arena.id)?.id ?? null,
        seeded: arena.seeded,
      }));
    return c.json({ requestId: c.get('requestId'), arenas: list }, 200);
  });

  /** P7: the round card. The state comes from the engine and a read never writes. */
  app.openapi(getRound, async (c) => {
    const { roundId } = c.req.valid('param');
    const round = await readRound(deps.pool, roundId);
    const verdict = await deps.pool.query('SELECT 1 FROM verdicts WHERE round_id = $1', [round.id]);
    let state: 'open' | 'complete' | 'closed';
    let deadline = epochMs(round.round_deadline);
    if (verdict.rows.length > 0) {
      state = 'complete';
    } else if (round.closed) {
      state = 'closed';
    } else {
      const loaded = await loadRound(deps.pool, round.id);
      deadline = loaded.effectiveDeadline;
      const status = roundStatus(loaded.state, c.get('now'));
      if (!status.ok) {
        throw new EngineProblem(status.error);
      }
      state = status.value;
    }
    return c.json(
      {
        requestId: c.get('requestId'),
        roundId: round.id,
        arenaId: round.arena_id,
        plan: round.plan as RoundPlan,
        deadlineAt: iso(deadline),
        envelopeHash: round.envelope_hash,
        taskSetHash: round.task_set_hash,
        seedCommitment: round.seed_commitment,
        state,
        seeded: round.seeded,
      },
      200,
    );
  });

  /** P8: rounds with a verdict, by round id, cursor-paginated. */
  app.openapi(getVerdicts, async (c) => {
    const query = c.req.valid('query');
    const limit = query.limit ?? DEFAULT_PAGE;
    const after = query.cursor === undefined ? null : decodeCursor(query.cursor);
    const rows = await deps.pool.query<{ round_id: string; arena_id: string }>(
      `SELECT v.round_id, r.arena_id FROM verdicts v JOIN rounds r ON r.id = v.round_id
        WHERE ($1::uuid IS NULL OR v.round_id > $1::uuid)
        ORDER BY v.round_id LIMIT $2`,
      [after, limit + 1],
    );
    const page = rows.rows.slice(0, limit);
    const last = page[page.length - 1];
    return c.json(
      {
        requestId: c.get('requestId'),
        items: page.map((row) => ({ roundId: row.round_id, arenaId: row.arena_id })),
        nextCursor: rows.rows.length > limit && last !== undefined ? encodeCursor(last.round_id) : null,
      },
      200,
    );
  });

  /** P9: the stored verdict and everything needed to recompute it. Nothing unless complete. */
  app.openapi(getVerdict, async (c) => {
    const { roundId } = c.req.valid('param');
    if (!isUuid(roundId)) {
      throw notFound();
    }
    const stored = await deps.pool.query<{ verdict_bytes: Buffer; resample_count: number; revealed_seed: string }>(
      'SELECT verdict_bytes, resample_count, revealed_seed FROM verdicts WHERE round_id = $1',
      [roundId],
    );
    const verdict = stored.rows[0];
    if (verdict === undefined) {
      throw notFound();
    }
    const loaded = await loadRound(deps.pool, roundId);
    const advanced = advance(loaded.state, c.get('now'));
    if (!advanced.ok) {
      throw new EngineProblem(advanced.error);
    }
    const selected = selectVerdictBallots(advanced.value);
    if (!selected.ok) {
      throw new EngineProblem(selected.error);
    }
    const reveals = await deps.pool.query<{ ballot_token: string; left_arm: Arm; right_arm: Arm }>(
      'SELECT ballot_token, left_arm, right_arm FROM ballot_reveals WHERE round_id = $1',
      [roundId],
    );
    const armsOf = new Map(reveals.rows.map((row) => [row.ballot_token, row]));
    const records = selected.value.ballots.map(({ ballot }) => {
      const arms = armsOf.get(ballot.ballotToken);
      if (arms === undefined) {
        throw new ProblemError('internal-error');
      }
      const result = translateRecordedBallot(advanced.value, ballot.ballotToken, {
        pairId: ballot.pairId,
        left: arms.left_arm,
        right: arms.right_arm,
        workflowId: ballot.workflowId,
        taskId: ballot.taskId,
      });
      if (!result.ok) {
        throw new EngineProblem(result.error);
      }
      return { taskId: ballot.taskId, workflowId: ballot.workflowId, result: result.value };
    });
    const attempts = await deps.pool.query<{ workflow_version_id: string; attempt_number: number }>(
      'SELECT workflow_version_id, attempt_number FROM evaluations WHERE round_id = $1',
      [roundId],
    );
    return c.json(
      {
        requestId: c.get('requestId'),
        roundId,
        arenaId: loaded.round.arena_id,
        roundStatus: 'complete' as const,
        ratingVerdictText: new TextDecoder().decode(verdict.verdict_bytes),
        recompute: {
          plan: loaded.round.plan as RoundPlan,
          workflowIds: strings(loaded.round.workflow_version_ids),
          taskIds: strings(loaded.round.task_ids),
          records,
          attempts: attempts.rows
            .filter((row) => row.attempt_number === 1 || row.attempt_number === 2)
            .map((row) => ({ workflowId: row.workflow_version_id, attemptNumber: row.attempt_number as 1 | 2 })),
          resampleCount: verdict.resample_count,
          seed: verdict.revealed_seed,
          seedCommitment: loaded.round.seed_commitment,
        },
      },
      200,
    );
  });

  /** P10: the files of one release. */
  app.openapi(getExportManifest, async (c) => {
    const { releaseId } = c.req.valid('param');
    const release = await deps.pool.query('SELECT id FROM export_releases WHERE id = $1', [releaseId]);
    if (release.rows.length === 0) {
      throw notFound();
    }
    const files = await deps.pool.query<{ file_name: string; content_type: string }>(
      'SELECT file_name, content_type FROM export_files WHERE release_id = $1',
      [releaseId],
    );
    const allowed = new Set<string>(['manifest.json', 'rounds.csv', 'evaluations.csv', 'tasks.csv', 'seats.csv', 'ballots.csv', 'voters.csv']);
    const listed = files.rows
      .filter((row) => allowed.has(row.file_name))
      .sort((a, b) => (a.file_name < b.file_name ? -1 : a.file_name > b.file_name ? 1 : 0))
      .map((row) => ({ fileName: row.file_name as 'ballots.csv', contentType: row.content_type }));
    return c.json({ requestId: c.get('requestId'), releaseId, files: listed }, 200);
  });

  /**
   * P11: one allowlisted export file. File bytes live in S3, which the deployed API reads (infra
   * spec, PLANNED). Until then a file that is not stored is not-found.
   */
  app.openapi(getExportFile, async (c) => {
    const { releaseId, fileName } = c.req.valid('param');
    const file = await deps.pool.query('SELECT s3_key FROM export_files WHERE release_id = $1 AND file_name = $2', [
      releaseId,
      fileName,
    ]);
    if (file.rows.length === 0) {
      throw notFound();
    }
    throw notFound();
  });

}
