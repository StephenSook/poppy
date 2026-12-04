/**
 * X3 pair provenance. Runs against a migrated database only when TEST_DATABASE_URL is set, like
 * the other API tests.
 *
 * Feature: practice, Property 2
 * Every pair X3 returns is well-formed: two distinct outputs, one the baseline run and one a
 * workflow run, both for the same practice task. The task belongs to this arena's retired
 * practice set. The stored sealed.pairs row has seat_id and entry_index null and the session's
 * round_id. No task or run of a counted (non-practice) set of the arena is ever used, although
 * the arena also holds a counted set with runs for both the baseline and the workflow.
 *
 * Every task, body, run and output below is a test fixture created for this file. None is a real
 * task, run or output.
 *
 * **Validates: Requirements 3.1, 3.2, 3.3, 3.4**
 */
import { randomUUID } from 'node:crypto';
import fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sha256Hex } from '../src/deps.ts';
import { HAS_DB, makeWorld, seeded, type TestWorld } from './helpers.ts';

const NUM_RUNS = 100;
const PRACTICE_TASKS = 6;

interface PairRowShape {
  id: string;
  round_id: string;
  seat_id: string | null;
  entry_index: number | null;
  task_id: string;
  left_arm: string;
  right_arm: string;
  left_output_id: string;
  right_output_id: string;
  left_run_id: string;
  right_run_id: string;
}

interface RunRowShape {
  id: string;
  workflow_version_id: string;
  task_id: string;
}

describe.skipIf(!HAS_DB)('Feature: practice, Property 2 pair provenance (database)', () => {
  let world: TestWorld;
  let roundId: string;
  let baselineVersionId: string;
  let workflowVersionId: string;
  let practiceSetId: string;
  let practiceTaskIds: Set<string>;
  let countedTaskIds: Set<string>;
  let countedRunIds: Set<string>;
  /** Stored text of every fixture run, by run id. */
  const textOfRun = new Map<string, string>();

  /** One stored run with a fixture output, held in the memory output store. */
  async function addRun(versionId: string, taskId: string, label: string): Promise<string> {
    const runId = randomUUID();
    const text = `TEST FIXTURE output ${label} ${runId}`;
    const key = `test/${runId}`;
    world.outputs.put(key, text);
    textOfRun.set(runId, text);
    await world.deps.pool.query(
      `INSERT INTO runs (id, workflow_version_id, task_id, envelope_hash, model, effort, harness_ref, input_tokens,
                         output_tokens, cost_usd_cents, wall_seconds, output_hash, output_s3_key, status, created_at)
       VALUES ($1, $2, $3, 'fixture', 'fixture', 'fixture', 'test', 0, 0, 0, 0, $4, $5, 'ok', $6)`,
      [runId, versionId, taskId, sha256Hex(text), key, new Date(world.clock.now).toISOString()],
    );
    return runId;
  }

  async function newJudgeSession(): Promise<{ sessionId: string; token: string }> {
    const now = world.clock.now;
    const accountLinkId = randomUUID();
    await world.deps.pool.query('INSERT INTO account_links (id, cognito_sub, created_at) VALUES ($1, $2, $3)', [
      accountLinkId,
      `test-judge-${accountLinkId}`,
      new Date(now).toISOString(),
    ]);
    const sessionId = randomUUID();
    const token = world.deps.newToken();
    await world.deps.pool.query(
      `INSERT INTO judge_sessions (id, round_id, account_link_id, token_hash, created_at, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        sessionId,
        roundId,
        accountLinkId,
        sha256Hex(token),
        new Date(now).toISOString(),
        new Date(now + world.deps.sessionTtlMs).toISOString(),
      ],
    );
    return { sessionId, token };
  }

  async function nextPair(token: string): Promise<{
    status: number;
    pair: { pairId: string; leftOutputId: string; rightOutputId: string; leftOutput: string; rightOutput: string };
  }> {
    const response = await world.app.request(`/v1/rounds/${roundId}/practice/next-pair`, {
      method: 'GET',
      headers: { authorization: `Bearer ${token}` },
    });
    const body = JSON.parse(await response.text()) as { pair?: never };
    return { status: response.status, pair: body.pair as never };
  }

  beforeAll(async () => {
    world = makeWorld();
    const kind = `test-provenance-${randomUUID()}`;
    const round = await seeded(world, { arena: { kind, name: 'Test arena', summary: 'Created by the API test suite.' } });
    roundId = round.roundId;
    baselineVersionId = round.baselineVersionId;
    workflowVersionId = round.workflowVersionIds[0] as string;
    const at = new Date(world.clock.now).toISOString();
    const pool = world.deps.pool;

    // The arena's counted set was created by the seed. Give its tasks stored runs for both sides,
    // so a leak from the counted set into a practice pair would have something to use.
    countedTaskIds = new Set(round.taskIds);
    countedRunIds = new Set();
    for (const taskId of round.taskIds) {
      countedRunIds.add(await addRun(baselineVersionId, taskId, 'counted baseline'));
      countedRunIds.add(await addRun(workflowVersionId, taskId, 'counted workflow'));
    }

    // The arena's retired practice set of fixture tasks.
    practiceSetId = randomUUID();
    await pool.query(
      `INSERT INTO task_sets (id, arena_kind, class, retired_at, retirement_salt, created_at)
       VALUES ($1, $2, 'practice', $3, 'test-fixture', $3)`,
      [practiceSetId, kind, at],
    );
    practiceTaskIds = new Set();
    for (let i = 0; i < PRACTICE_TASKS; i++) {
      const taskId = randomUUID();
      practiceTaskIds.add(taskId);
      const body = `TEST FIXTURE practice task ${i} ${taskId}`;
      await pool.query('INSERT INTO tasks (id, task_set_id, commitment, created_at) VALUES ($1, $2, $3, $4)', [
        taskId,
        practiceSetId,
        sha256Hex(body),
        at,
      ]);
      await pool.query(
        `INSERT INTO sealed.task_bodies (task_id, task_set_id, body, commitment_salt, fold_hash, created_at)
         VALUES ($1, $2, $3, 'test-fixture', 'test-fixture-' || gen_random_uuid()::text, $4)`,
        [taskId, practiceSetId, body, at],
      );
      await addRun(baselineVersionId, taskId, 'practice baseline');
      await addRun(workflowVersionId, taskId, 'practice workflow');
    }
  });

  afterAll(async () => {
    await world.close();
  });

  it('Feature: practice, Property 2: every X3 pair is well-formed and comes only from the arena practice set', async () => {
    const pool = world.deps.pool;
    const seenTasks = new Set<string>();
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 1, max: 3 }), async (calls) => {
        const { token } = await newJudgeSession();
        for (let i = 0; i < calls; i++) {
          const { status, pair } = await nextPair(token);
          expect(status).toBe(200);

          // Two distinct outputs.
          expect(pair.leftOutputId).not.toBe(pair.rightOutputId);

          // The stored pair row: no seat, no entry index, this session's round.
          const stored = await pool.query<PairRowShape>(
            `SELECT id, round_id, seat_id, entry_index, task_id, left_arm, right_arm, left_output_id, right_output_id,
                    left_run_id, right_run_id
               FROM sealed.pairs WHERE id = $1`,
            [pair.pairId],
          );
          expect(stored.rows).toHaveLength(1);
          const row = stored.rows[0] as PairRowShape;
          expect(row.seat_id).toBeNull();
          expect(row.entry_index).toBeNull();
          expect(row.round_id).toBe(roundId);
          expect(row.left_output_id).toBe(pair.leftOutputId);
          expect(row.right_output_id).toBe(pair.rightOutputId);
          expect([row.left_arm, row.right_arm].sort()).toEqual(['baseline', 'workflow']);

          // Its two runs: one the baseline, one a workflow run, both for the same practice task.
          expect(row.left_run_id).not.toBe(row.right_run_id);
          const runs = await pool.query<RunRowShape>('SELECT id, workflow_version_id, task_id FROM runs WHERE id = ANY($1)', [
            [row.left_run_id, row.right_run_id],
          ]);
          expect(runs.rows).toHaveLength(2);
          const byId = new Map(runs.rows.map((run) => [run.id, run]));
          const left = byId.get(row.left_run_id) as RunRowShape;
          const right = byId.get(row.right_run_id) as RunRowShape;
          const baselineRun = left.workflow_version_id === baselineVersionId ? left : right;
          const workflowRun = baselineRun === left ? right : left;
          expect(baselineRun.workflow_version_id).toBe(baselineVersionId);
          expect(workflowRun.workflow_version_id).toBe(workflowVersionId);
          expect(baselineRun.task_id).toBe(row.task_id);
          expect(workflowRun.task_id).toBe(row.task_id);

          // Arm labels agree with which run sits on which side.
          expect(row.left_arm).toBe(left === baselineRun ? 'baseline' : 'workflow');

          // The task belongs to this arena's retired practice set, and no counted task or run is used.
          expect(practiceTaskIds.has(row.task_id)).toBe(true);
          expect(countedTaskIds.has(row.task_id)).toBe(false);
          expect(countedRunIds.has(row.left_run_id)).toBe(false);
          expect(countedRunIds.has(row.right_run_id)).toBe(false);
          const set = await pool.query<{ task_set_id: string; class: string; retired_at: Date | null }>(
            'SELECT t.task_set_id, s.class, s.retired_at FROM tasks t JOIN task_sets s ON s.id = t.task_set_id WHERE t.id = $1',
            [row.task_id],
          );
          expect(set.rows[0]?.task_set_id).toBe(practiceSetId);
          expect(set.rows[0]?.class).toBe('practice');
          expect(set.rows[0]?.retired_at).not.toBeNull();

          // The shown text is the stored text of those runs: X3 creates no output of its own.
          expect(pair.leftOutput).toBe(textOfRun.get(row.left_run_id));
          expect(pair.rightOutput).toBe(textOfRun.get(row.right_run_id));

          seenTasks.add(row.task_id);
        }
      }),
      { numRuns: NUM_RUNS },
    );
    // Sessions draw different orders, so the property has seen more than one practice task.
    expect(seenTasks.size).toBeGreaterThan(1);
  });

  it('Feature: practice, Property 2: the arena keeps its counted set and runs untouched by X3', async () => {
    const { token } = await newJudgeSession();
    const { status } = await nextPair(token);
    expect(status).toBe(200);
    const counted = await world.deps.pool.query<{ n: string }>(
      `SELECT COUNT(*)::text AS n FROM sealed.pairs p WHERE p.round_id = $1 AND p.seat_id IS NULL AND p.task_id = ANY($2)`,
      [roundId, [...countedTaskIds]],
    );
    expect(counted.rows[0]?.n).toBe('0');
  });
});

it('Feature: practice, Property 2 database part is gated on TEST_DATABASE_URL', () => {
  expect(typeof HAS_DB).toBe('boolean');
});
