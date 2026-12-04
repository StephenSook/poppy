/**
 * X4 practice ballot, unit tests. They run against a migrated database only when
 * TEST_DATABASE_URL is set, like the other API tests.
 *
 * Every task, body and output below is a TEST FIXTURE created for this file. None is a real task.
 *
 * Covers: unknown body field is 422; an unknown pair id, a wrong ballot token and a pair of
 * another judge session are 404 and add no row; the stored row matches the design table; the
 * response reveals workflowOutputId and nothing else.
 *
 * **Validates: Requirements 4.2, 4.6, 6.1, 11.6**
 */
import { randomUUID } from 'node:crypto';
import { findForbiddenKeys } from '@poppy/contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sha256Hex } from '../src/deps.ts';
import { HAS_DB, makeWorld, seeded, type TestWorld } from './helpers.ts';

const TASKS_IN_SET = 4;

interface StoredBallot {
  ballot_token: string;
  round_id: string;
  pair_id: string;
  choice: string;
  evidence_class: string;
  seat_id: string | null;
  entry_index: number | null;
  judge_session_id: string | null;
  task_id: string;
  seq: string;
}

describe.skipIf(!HAS_DB)('X4 practice ballot unit tests (database)', () => {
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

  async function post(token: string, body: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
    const response = await world.app.request(`/v1/rounds/${roundId}/practice/ballots`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: JSON.parse(await response.text()) as Record<string, unknown> };
  }

  async function ballotsOfRound(): Promise<number> {
    const found = await world.deps.pool.query<{ n: string }>(
      'SELECT COUNT(*)::text AS n FROM ballots WHERE round_id = $1',
      [roundId],
    );
    return Number(found.rows[0]?.n ?? '0');
  }

  async function ballotByToken(ballotToken: string): Promise<StoredBallot[]> {
    const found = await world.deps.pool.query<StoredBallot>(
      `SELECT ballot_token, round_id, pair_id, choice, evidence_class, seat_id, entry_index, judge_session_id,
              task_id, seq::text AS seq
         FROM ballots WHERE ballot_token = $1`,
      [ballotToken],
    );
    return found.rows;
  }

  async function maxSeq(): Promise<number | undefined> {
    const found = await world.deps.pool.query<{ max: string | null }>(
      'SELECT MAX(seq)::text AS max FROM ballots WHERE round_id = $1',
      [roundId],
    );
    const top = found.rows[0]?.max;
    return top === null || top === undefined ? undefined : Number(top);
  }

  beforeAll(async () => {
    world = makeWorld();
    const kind = `test-practice-${randomUUID()}`;
    const round = await seeded(world, { arena: { kind, name: 'Test arena', summary: 'Created by the API test suite.' } });
    roundId = round.roundId;
    const at = new Date(world.clock.now).toISOString();
    const pool = world.deps.pool;

    // A retired practice set of TEST FIXTURE tasks. The commitment of each is sha256 of its body.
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

  it('refuses an unknown body field with 422 and records nothing', async () => {
    const { token } = await newJudgeSession();
    const pair = await nextPair(token);
    const before = await ballotsOfRound();
    const result = await post(token, { pairId: pair.pairId, ballotToken: pair.ballotToken, choice: 'left', extra: 1 });
    expect(result.status).toBe(422);
    expect(await ballotsOfRound()).toBe(before);
    expect(await ballotByToken(pair.ballotToken)).toHaveLength(0);
  });

  it('answers 404 and records nothing for an unknown pair id', async () => {
    const { token } = await newJudgeSession();
    const pair = await nextPair(token);
    const before = await ballotsOfRound();
    const result = await post(token, { pairId: `unknown-${randomUUID()}`, ballotToken: pair.ballotToken, choice: 'left' });
    expect(result.status).toBe(404);
    expect(await ballotsOfRound()).toBe(before);
    expect(await ballotByToken(pair.ballotToken)).toHaveLength(0);
  });

  it('answers 404 and records nothing for a wrong ballot token', async () => {
    const { token } = await newJudgeSession();
    const pair = await nextPair(token);
    const wrongToken = world.deps.newToken();
    const before = await ballotsOfRound();
    const result = await post(token, { pairId: pair.pairId, ballotToken: wrongToken, choice: 'left' });
    expect(result.status).toBe(404);
    expect(await ballotsOfRound()).toBe(before);
    expect(await ballotByToken(wrongToken)).toHaveLength(0);
    expect(await ballotByToken(pair.ballotToken)).toHaveLength(0);
  });

  it('answers 404 and records nothing for a pair that belongs to another judge session', async () => {
    const owner = await newJudgeSession();
    const intruder = await newJudgeSession();
    const pair = await nextPair(owner.token);
    const before = await ballotsOfRound();
    const result = await post(intruder.token, { pairId: pair.pairId, ballotToken: pair.ballotToken, choice: 'right' });
    expect(result.status).toBe(404);
    expect(await ballotsOfRound()).toBe(before);
    expect(await ballotByToken(pair.ballotToken)).toHaveLength(0);
  });

  it('stores the design-table row with seq one greater than the previous round max', async () => {
    // Make sure the round already holds at least one ballot, so there is a previous max.
    const first = await newJudgeSession();
    const firstPair = await nextPair(first.token);
    const firstResult = await post(first.token, {
      pairId: firstPair.pairId,
      ballotToken: firstPair.ballotToken,
      choice: 'tie',
    });
    expect(firstResult.status).toBe(200);
    const previousMax = await maxSeq();
    expect(previousMax).toBeDefined();

    const { sessionId, token } = await newJudgeSession();
    const pair = await nextPair(token);
    const storedPair = await world.deps.pool.query<{ task_id: string }>('SELECT task_id FROM sealed.pairs WHERE id = $1', [
      pair.pairId,
    ]);
    const result = await post(token, { pairId: pair.pairId, ballotToken: pair.ballotToken, choice: 'left' });
    expect(result.status).toBe(200);

    const rows = await ballotByToken(pair.ballotToken);
    expect(rows).toHaveLength(1);
    const row = rows[0] as StoredBallot;
    expect(row.evidence_class).toBe('judge');
    expect(row.seat_id).toBeNull();
    expect(row.entry_index).toBeNull();
    expect(row.judge_session_id).toBe(sessionId);
    expect(row.round_id).toBe(roundId);
    expect(row.pair_id).toBe(pair.pairId);
    expect(row.choice).toBe('left');
    expect(row.task_id).toBe(storedPair.rows[0]?.task_id);
    expect(Number(row.seq)).toBe((previousMax as number) + 1);
  });

  it('responds with reveal.workflowOutputId only and passes the PracticeBallotResponse key guard', async () => {
    const { token } = await newJudgeSession();
    const pair = await nextPair(token);
    const stored = await world.deps.pool.query<{
      left_arm: string;
      left_output_id: string;
      right_output_id: string;
    }>('SELECT left_arm, left_output_id, right_output_id FROM sealed.pairs WHERE id = $1', [pair.pairId]);
    const expected = stored.rows[0]?.left_arm === 'workflow' ? stored.rows[0].left_output_id : stored.rows[0]?.right_output_id;

    const result = await post(token, { pairId: pair.pairId, ballotToken: pair.ballotToken, choice: 'right' });
    expect(result.status).toBe(200);
    expect(result.body['recorded']).toBe(true);
    const reveal = result.body['reveal'] as Record<string, unknown>;
    expect(Object.keys(reveal)).toEqual(['workflowOutputId']);
    expect(reveal['workflowOutputId']).toBe(expected);
    expect(findForbiddenKeys(result.body, { schemaId: 'PracticeBallotResponse' })).toEqual([]);
  });
});
