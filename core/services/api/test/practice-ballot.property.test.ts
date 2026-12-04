/**
 * X4 practice ballot. The handler part runs against a migrated database only when
 * TEST_DATABASE_URL is set, like the other API tests.
 *
 * Feature: practice, Property 5
 * For a fresh judge session and an X3 pair, X4 with any choice returns recorded:true and a reveal
 * whose workflowOutputId is the stored pair's workflow arm output id, whatever the choice. The
 * same token and choice replays an identical body (except requestId) and adds no ballot row. The
 * same token with a different choice is 409 conflict-round-state and adds no row. The stored row
 * has evidence_class 'judge', seat_id and entry_index null, and judge_session_id set.
 *
 * Every task, body and output below is a test fixture created for this file. None is a real task.
 *
 * **Validates: Requirements 4.1, 4.2, 4.3, 4.4, 4.5, 6.1**
 */
import { randomUUID } from 'node:crypto';
import fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sha256Hex } from '../src/deps.ts';
import { HAS_DB, makeWorld, seeded, type TestWorld } from './helpers.ts';

const NUM_RUNS = 100;
const TASKS_IN_SET = 6;
const CHOICES = ['left', 'right', 'tie'] as const;
type Choice = (typeof CHOICES)[number];

describe.skipIf(!HAS_DB)('Feature: practice, Property 5 X4 handler (database)', () => {
  let world: TestWorld;
  let roundId: string;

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

  async function nextPair(token: string): Promise<{ pairId: string; ballotToken: string }> {
    const response = await world.app.request(`/v1/rounds/${roundId}/practice/next-pair`, {
      method: 'GET',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(response.status).toBe(200);
    const body = JSON.parse(await response.text()) as { pair: { pairId: string }; ballotToken: string };
    return { pairId: body.pair.pairId, ballotToken: body.ballotToken };
  }

  async function submit(
    token: string,
    pairId: string,
    ballotToken: string,
    choice: Choice,
  ): Promise<{ status: number; body: Record<string, unknown> }> {
    const response = await world.app.request(`/v1/rounds/${roundId}/practice/ballots`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ pairId, ballotToken, choice }),
    });
    return { status: response.status, body: JSON.parse(await response.text()) as Record<string, unknown> };
  }

  async function ballotRows(sessionId: string): Promise<
    {
      ballot_token: string;
      choice: string;
      evidence_class: string;
      seat_id: string | null;
      entry_index: number | null;
      judge_session_id: string | null;
    }[]
  > {
    const found = await world.deps.pool.query<{
      ballot_token: string;
      choice: string;
      evidence_class: string;
      seat_id: string | null;
      entry_index: number | null;
      judge_session_id: string | null;
    }>(
      `SELECT ballot_token, choice, evidence_class, seat_id, entry_index, judge_session_id
         FROM ballots WHERE judge_session_id = $1`,
      [sessionId],
    );
    return found.rows;
  }

  async function storedWorkflowOutputId(pairId: string): Promise<string> {
    const found = await world.deps.pool.query<{
      left_arm: string;
      right_arm: string;
      left_output_id: string;
      right_output_id: string;
    }>('SELECT left_arm, right_arm, left_output_id, right_output_id FROM sealed.pairs WHERE id = $1', [pairId]);
    const row = found.rows[0];
    if (row === undefined) {
      throw new Error('stored pair missing');
    }
    return row.left_arm === 'workflow' ? row.left_output_id : row.right_output_id;
  }

  const withoutRequestId = (body: Record<string, unknown>): Record<string, unknown> => {
    const { requestId: _requestId, ...rest } = body;
    return rest;
  };

  beforeAll(async () => {
    world = makeWorld();
    const kind = `test-practice-${randomUUID()}`;
    const round = await seeded(world, { arena: { kind, name: 'Test arena', summary: 'Created by the API test suite.' } });
    roundId = round.roundId;
    const at = new Date(world.clock.now).toISOString();
    const pool = world.deps.pool;

    // A retired practice set of test-fixture tasks. The commitment of each is sha256 of its body.
    const setId = randomUUID();
    await pool.query(
      `INSERT INTO task_sets (id, arena_kind, class, retired_at, retirement_salt, created_at)
       VALUES ($1, $2, 'practice', $3, 'test-fixture', $3)`,
      [setId, kind, at],
    );
    for (let i = 0; i < TASKS_IN_SET; i++) {
      const taskId = randomUUID();
      const body = `TEST FIXTURE practice task ${i} ${taskId}`;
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
  });

  afterAll(async () => {
    await world.close();
  });

  it('Feature: practice, Property 5: X4 records one judge ballot, reveals the workflow output, replays and refuses a changed choice', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...CHOICES),
        fc.constantFrom(1, 2),
        async (choice, shift) => {
          const other = CHOICES[(CHOICES.indexOf(choice) + shift) % CHOICES.length] as Choice;
          expect(other).not.toBe(choice);

          const { sessionId, token } = await newJudgeSession();
          const pair = await nextPair(token);
          const expectedOutputId = await storedWorkflowOutputId(pair.pairId);
          expect(await ballotRows(sessionId)).toHaveLength(0);

          // First submission: recorded, with the reveal taken from the stored arms.
          const first = await submit(token, pair.pairId, pair.ballotToken, choice);
          expect(first.status).toBe(200);
          expect(first.body['recorded']).toBe(true);
          expect((first.body['reveal'] as { workflowOutputId: string }).workflowOutputId).toBe(expectedOutputId);

          // The stored row has the practice shape.
          const rows = await ballotRows(sessionId);
          expect(rows).toHaveLength(1);
          expect(rows[0]).toEqual({
            ballot_token: pair.ballotToken,
            choice,
            evidence_class: 'judge',
            seat_id: null,
            entry_index: null,
            judge_session_id: sessionId,
          });

          // Same token, same choice: identical body except requestId, and no new row.
          const replay = await submit(token, pair.pairId, pair.ballotToken, choice);
          expect(replay.status).toBe(200);
          expect(withoutRequestId(replay.body)).toEqual(withoutRequestId(first.body));
          expect(await ballotRows(sessionId)).toHaveLength(1);

          // Same token, different choice: 409 conflict-round-state, and no new row.
          const changed = await submit(token, pair.pairId, pair.ballotToken, other);
          expect(changed.status).toBe(409);
          expect(String(changed.body['type'])).toContain('conflict-round-state');
          expect(changed.body['status']).toBe(409);
          const after = await ballotRows(sessionId);
          expect(after).toHaveLength(1);
          expect(after[0]?.choice).toBe(choice);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  }, 300_000);
});
