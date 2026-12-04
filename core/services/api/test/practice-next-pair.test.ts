/**
 * X3 (next practice pair) unit tests. The pure part runs everywhere. The handler part runs against
 * a migrated database only when TEST_DATABASE_URL is set, like the other API tests.
 *
 * Covers: 404 when the arena has no retired practice set; refusal (404, no pair stored) of a set
 * that is not retired and of a retired set that is not of class 'practice'; 404 when the practice
 * set has no stored runs; the forbidden-key scanner passing on the X3 schema and on a real response;
 * and the engine's buildPracticePair refusing a set that is not retired.
 *
 * The engine's TaskSet carries no class, so the class refusal belongs to the handler's query and is
 * tested through the handler. The engine refusal tested here is the retirement check.
 *
 * Every task, body and output below is a TEST FIXTURE created for this file. None is a real task.
 *
 * **Validates: Requirements 3.2, 3.5, 3.7, 11.4, 11.6**
 */
import { randomUUID } from 'node:crypto';
import { NextPracticePairResponse, checkSchemaKeys, findForbiddenKeys } from '@poppy/contract';
import { buildPracticePair, createGenerator, type TaskSet } from '@poppy/engine';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sha256Hex } from '../src/deps.ts';
import { HAS_DB, makeWorld, seeded, type TestWorld } from './helpers.ts';

describe('X3 pure checks', () => {
  const BODY_A = 'TEST FIXTURE task body alpha';
  const BODY_B = 'TEST FIXTURE task body beta';
  const taskSet = (retirement?: TaskSet['retirement']): TaskSet => ({
    id: 'fixture-set',
    commitments: [
      { taskId: 'fixture-a', commitment: sha256Hex(BODY_A) },
      { taskId: 'fixture-b', commitment: sha256Hex(BODY_B) },
    ],
    sealedBodies: [BODY_A, BODY_B],
    ...(retirement === undefined ? {} : { retirement }),
  });
  const request = {
    taskId: 'fixture-a',
    workflowId: 'fixture-workflow',
    workflowOutput: 'TEST FIXTURE workflow output',
    baselineOutput: 'TEST FIXTURE baseline output',
  };
  const generator = () => {
    const made = createGenerator(11);
    if (!made.ok) throw new Error('generator');
    return made.value;
  };
  let n = 0;
  const idSource = (): string => `fixture-id-${n++}`;

  it('buildPracticePair refuses a set with no retirement marker', () => {
    const built = buildPracticePair(request, taskSet(), generator(), idSource, sha256Hex);
    expect(built.ok).toBe(false);
    if (built.ok) return;
    expect(built.error.code).toBe('HeldOutError');
  });

  it('buildPracticePair refuses a set whose marker names another set', () => {
    const built = buildPracticePair(
      request,
      taskSet({ taskSetId: 'another-set', revealed: [] }),
      generator(),
      idSource,
      sha256Hex,
    );
    expect(built.ok).toBe(false);
    if (built.ok) return;
    expect(built.error.code).toBe('HeldOutError');
  });

  it('buildPracticePair accepts the same fixture once it carries a valid marker (control)', () => {
    const built = buildPracticePair(
      request,
      taskSet({
        taskSetId: 'fixture-set',
        revealed: [
          { taskId: 'fixture-a', body: BODY_A },
          { taskId: 'fixture-b', body: BODY_B },
        ],
      }),
      generator(),
      idSource,
      sha256Hex,
    );
    expect(built.ok).toBe(true);
  });

  it('the forbidden-key scanner passes the NextPracticePairResponse schema', () => {
    const report = checkSchemaKeys(NextPracticePairResponse, 'NextPracticePairResponse');
    expect(report.missingAllowlist).toBe(false);
    expect(report.offending).toEqual([]);
    expect(report.ok).toBe(true);
  });

  it('the live-value scanner reports a forbidden key in an X3-shaped value (control)', () => {
    const bad = { requestId: 'r', ballotToken: 't', pair: { pairId: 'p', leftOutputId: 'l', rightOutputId: 'r', leftOutput: 'a', rightOutput: 'b', arm: 'workflow' } };
    expect(findForbiddenKeys(bad, { schemaId: 'NextPracticePairResponse' })).toEqual(['pair.arm']);
  });
});

describe.skipIf(!HAS_DB)('X3 handler (database)', () => {
  let world: TestWorld;

  beforeAll(() => {
    world = makeWorld();
  });

  afterAll(async () => {
    await world.close();
  });

  interface Fixture {
    roundId: string;
  }

  /**
   * A seeded round in a fresh arena, plus optionally one task set of the given class with three
   * fixture tasks. `runs` stores a workflow run and a baseline run for each task.
   */
  async function arenaWith(
    set: { cls: string; retired: boolean; runs: boolean } | undefined,
  ): Promise<Fixture & { setId?: string }> {
    const kind = `test-practice-${randomUUID()}`;
    const round = await seeded(world, { arena: { kind, name: 'Test arena', summary: 'Created by the API test suite.' } });
    if (set === undefined) return { roundId: round.roundId };
    const pool = world.deps.pool;
    const at = new Date(world.clock.now).toISOString();
    const setId = randomUUID();
    await pool.query(
      `INSERT INTO task_sets (id, arena_kind, class, retired_at, retirement_salt, created_at)
       VALUES ($1, $2, $3, $4, 'test-fixture', $5)`,
      [setId, kind, set.cls, set.retired ? at : null, at],
    );
    for (let i = 0; i < 3; i++) {
      const taskId = randomUUID();
      const body = `TEST FIXTURE task ${i} ${taskId}`;
      await pool.query('INSERT INTO tasks (id, task_set_id, commitment, created_at) VALUES ($1, $2, $3, $4)', [
        taskId,
        setId,
        sha256Hex(body),
        at,
      ]);
      await pool.query(
        `INSERT INTO sealed.task_bodies (task_id, task_set_id, body, commitment_salt, fold_hash, created_at)
         VALUES ($1, $2, $3, 'test-fixture', 'test-fixture-' || gen_random_uuid()::text, $4)`,
        [taskId, setId, body, at],
      );
      if (!set.runs) continue;
      for (const versionId of [round.workflowVersionIds[0] as string, round.baselineVersionId]) {
        const runId = randomUUID();
        const text = `TEST FIXTURE output ${versionId === round.baselineVersionId ? 'baseline' : 'workflow'} ${runId}`;
        const key = `test/${runId}`;
        world.outputs.put(key, text);
        await pool.query(
          `INSERT INTO runs (id, workflow_version_id, task_id, envelope_hash, model, effort, harness_ref, input_tokens,
                             output_tokens, cost_usd_cents, wall_seconds, output_hash, output_s3_key, status, created_at)
           VALUES ($1, $2, $3, 'fixture', 'fixture', 'fixture', 'test', 0, 0, 0, 0, $4, $5, 'ok', $6)`,
          [runId, versionId, taskId, sha256Hex(text), key, at],
        );
      }
    }
    return { roundId: round.roundId, setId };
  }

  async function newJudgeToken(roundId: string): Promise<string> {
    const at = new Date(world.clock.now).toISOString();
    const accountLinkId = randomUUID();
    await world.deps.pool.query('INSERT INTO account_links (id, cognito_sub, created_at) VALUES ($1, $2, $3)', [
      accountLinkId,
      `test-judge-${accountLinkId}`,
      at,
    ]);
    const token = world.deps.newToken();
    await world.deps.pool.query(
      `INSERT INTO judge_sessions (id, round_id, account_link_id, token_hash, created_at, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        randomUUID(),
        roundId,
        accountLinkId,
        sha256Hex(token),
        at,
        new Date(world.clock.now + world.deps.sessionTtlMs).toISOString(),
      ],
    );
    return token;
  }

  async function pairCount(roundId: string): Promise<number> {
    const result = await world.deps.pool.query<{ n: string }>(
      'SELECT COUNT(*)::text AS n FROM sealed.pairs WHERE round_id = $1',
      [roundId],
    );
    return Number(result.rows[0]?.n ?? '0');
  }

  async function x3(roundId: string): Promise<{ status: number; body: Record<string, unknown>; text: string }> {
    const token = await newJudgeToken(roundId);
    const response = await world.app.request(`/v1/rounds/${roundId}/practice/next-pair`, {
      method: 'GET',
      headers: { authorization: `Bearer ${token}` },
    });
    const text = await response.text();
    return { status: response.status, body: JSON.parse(text) as Record<string, unknown>, text };
  }

  /** The refusal cases: 404 not-found and no pair stored for the round. */
  async function expectRefused(set: { cls: string; retired: boolean; runs: boolean } | undefined): Promise<void> {
    const { roundId } = await arenaWith(set);
    const before = await pairCount(roundId);
    const result = await x3(roundId);
    expect(result.status).toBe(404);
    expect(result.body['status']).toBe(404);
    expect(String(result.body['type'])).toContain('not-found');
    expect(result.body['pair']).toBeUndefined();
    expect(result.body['ballotToken']).toBeUndefined();
    expect(await pairCount(roundId)).toBe(before);
  }

  it('returns 404 when the arena has no practice set at all', async () => {
    await expectRefused(undefined);
  });

  it('refuses a practice set that is not retired: 404 and no pair created', async () => {
    await expectRefused({ cls: 'practice', retired: false, runs: true });
  });

  it('refuses a retired set that is not of class practice: 404 and no pair created', async () => {
    await expectRefused({ cls: 'qualification', retired: true, runs: true });
  });

  it('returns 404 when the retired practice set has no stored runs, and stores no pair', async () => {
    await expectRefused({ cls: 'practice', retired: true, runs: false });
  });

  it('a retired practice set with stored runs gives 200 and a body that passes the forbidden-key scanner', async () => {
    const { roundId } = await arenaWith({ cls: 'practice', retired: true, runs: true });
    const result = await x3(roundId);
    expect(result.status).toBe(200);
    expect(findForbiddenKeys(result.body, { schemaId: 'NextPracticePairResponse' })).toEqual([]);
    expect(NextPracticePairResponse.safeParse(result.body).success).toBe(true);
    expect(await pairCount(roundId)).toBe(1);
  });

  /** Stores one ok run for a version and task and returns its id. Output text is a TEST FIXTURE. */
  async function insertRun(versionId: string, taskId: string, text: string): Promise<string> {
    const at = new Date(world.clock.now).toISOString();
    const runId = randomUUID();
    const key = `test/${runId}`;
    world.outputs.put(key, text);
    await world.deps.pool.query(
      `INSERT INTO runs (id, workflow_version_id, task_id, envelope_hash, model, effort, harness_ref, input_tokens,
                         output_tokens, cost_usd_cents, wall_seconds, output_hash, output_s3_key, status, created_at)
       VALUES ($1, $2, $3, 'fixture', 'fixture', 'fixture', 'test', 0, 0, 0, 0, $4, $5, 'ok', $6)`,
      [runId, versionId, taskId, sha256Hex(text), key, at],
    );
    return runId;
  }

  async function practiceTaskIds(setId: string): Promise<string[]> {
    const result = await world.deps.pool.query<{ id: string }>('SELECT id FROM tasks WHERE task_set_id = $1', [setId]);
    return result.rows.map((row) => row.id);
  }

  /** Another round, in its own arena, whose baseline version gets an ok run on every practice task. */
  async function strangerBaselineRuns(setId: string): Promise<{ marker: string; runIds: string[] }> {
    const other = await seeded(world, {
      arena: { kind: `test-practice-other-${randomUUID()}`, name: 'Other arena', summary: 'Created by the API test suite.' },
    });
    const marker = `TEST FIXTURE stranger baseline ${randomUUID()}`;
    const runIds: string[] = [];
    for (const taskId of await practiceTaskIds(setId)) {
      runIds.push(await insertRun(other.baselineVersionId, taskId, `${marker} ${taskId}`));
    }
    return { marker, runIds };
  }

  it('never picks another round baseline as the workflow, even with an ok run on the practice task', async () => {
    const { roundId, setId } = await arenaWith({ cls: 'practice', retired: true, runs: true });
    const stranger = await strangerBaselineRuns(setId as string);
    // Fresh judge sessions see the practice tasks in different orders, so several cover every task.
    for (let i = 0; i < 6; i++) {
      const result = await x3(roundId);
      expect(result.status).toBe(200);
      expect(result.text).not.toContain(stranger.marker);
      for (const runId of stranger.runIds) expect(result.text).not.toContain(runId);
    }
    const stored = await world.deps.pool.query<{ left_run_id: string; right_run_id: string }>(
      'SELECT left_run_id, right_run_id FROM sealed.pairs WHERE round_id = $1',
      [roundId],
    );
    expect(stored.rows.length).toBeGreaterThan(0);
    for (const row of stored.rows) {
      expect(stranger.runIds).not.toContain(row.left_run_id);
      expect(stranger.runIds).not.toContain(row.right_run_id);
    }
  });

  it('refuses (404, no pair) when only another round baseline has a run beside this round baseline', async () => {
    const { roundId, setId } = await arenaWith({ cls: 'practice', retired: true, runs: false });
    const round = await world.deps.pool.query<{ baseline_version_id: string }>(
      'SELECT baseline_version_id FROM rounds WHERE id = $1',
      [roundId],
    );
    const baseline = round.rows[0]?.baseline_version_id as string;
    for (const taskId of await practiceTaskIds(setId as string)) {
      await insertRun(baseline, taskId, `TEST FIXTURE own baseline ${taskId}`);
    }
    await strangerBaselineRuns(setId as string);
    const before = await pairCount(roundId);
    const result = await x3(roundId);
    expect(result.status).toBe(404);
    expect(result.body['pair']).toBeUndefined();
    expect(await pairCount(roundId)).toBe(before);
  });
});
