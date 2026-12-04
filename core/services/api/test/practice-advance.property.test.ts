/**
 * X3 and X4 together: the practice walk advances after a vote and ends after the last one. Runs
 * against a migrated database only when TEST_DATABASE_URL is set, like the other API tests.
 *
 * Feature: practice, Property 1 (advance and exhaustion parts)
 * For a fresh judge session over a practice set of N tasks, walking X3 then X4 repeatedly:
 * (a) each X3 before a vote returns the same pair as the previous X3 call;
 * (b) after X4 records a ballot, the next X3 returns a different pair, the next task in
 *     orderPracticeTasks(seed, sessionId, tasks) order;
 * (c) the sequence of pair ids equals that order exactly;
 * (d) after N votes, X3 is 404 with detail exactly 'You have seen every practice pair.'.
 *
 * Every task, body and output below is a test fixture created for this file. None is a real task.
 *
 * **Validates: Requirements 3.6, 3.7, 3.8, 3.9**
 */
import { randomUUID } from 'node:crypto';
import fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sha256Hex } from '../src/deps.ts';
import { orderPracticeTasks } from '../src/routes/practice.ts';
import { HAS_DB, makeWorld, seeded, type TestWorld } from './helpers.ts';

const NUM_RUNS = 100;
const MAX_TASKS = 5;
const CHOICES = ['left', 'right', 'tie'] as const;

/** Test-only: the practice seed the handler derives for a set. */
const practiceSeedOf = (setId: string): string => sha256Hex(`practice-seed:${setId}`);

interface Fixture {
  readonly roundId: string;
  readonly setId: string;
  readonly taskIds: string[];
}

describe.skipIf(!HAS_DB)('Feature: practice, Property 1 advance and exhaustion (database)', () => {
  let world: TestWorld;
  const fixtures = new Map<number, Fixture>();

  /** One arena, round and retired practice set of n test-fixture tasks. */
  async function buildFixture(n: number): Promise<Fixture> {
    const kind = `test-practice-${randomUUID()}`;
    const round = await seeded(world, { arena: { kind, name: 'Test arena', summary: 'Created by the API test suite.' } });
    const at = new Date(world.clock.now).toISOString();
    const pool = world.deps.pool;
    const setId = randomUUID();
    await pool.query(
      `INSERT INTO task_sets (id, arena_kind, class, retired_at, retirement_salt, created_at)
       VALUES ($1, $2, 'practice', $3, 'test-fixture', $3)`,
      [setId, kind, at],
    );
    const taskIds: string[] = [];
    for (let i = 0; i < n; i++) {
      const taskId = randomUUID();
      taskIds.push(taskId);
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
    return { roundId: round.roundId, setId, taskIds };
  }

  async function newJudgeSession(roundId: string): Promise<{ sessionId: string; token: string }> {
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

  async function getNext(
    roundId: string,
    token: string,
  ): Promise<{
    status: number;
    pairId: string | undefined;
    ballotToken: string | undefined;
    pair: string | undefined;
    detail: string | undefined;
  }> {
    const response = await world.app.request(`/v1/rounds/${roundId}/practice/next-pair`, {
      method: 'GET',
      headers: { authorization: `Bearer ${token}` },
    });
    const body = JSON.parse(await response.text()) as {
      pair?: { pairId: string };
      ballotToken?: string;
      detail?: string;
    };
    return {
      status: response.status,
      pairId: body.pair?.pairId,
      ballotToken: body.ballotToken,
      pair: JSON.stringify(body.pair),
      detail: body.detail,
    };
  }

  async function vote(roundId: string, token: string, pairId: string, ballotToken: string, choice: string) {
    const response = await world.app.request(`/v1/rounds/${roundId}/practice/ballots`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ pairId, ballotToken, choice }),
    });
    return { status: response.status, body: JSON.parse(await response.text()) as { recorded?: boolean } };
  }

  beforeAll(async () => {
    world = makeWorld();
    for (let n = 1; n <= MAX_TASKS; n++) {
      fixtures.set(n, await buildFixture(n));
    }
  });

  afterAll(async () => {
    await world.close();
  });

  it('Feature: practice, Property 1: the walk follows the session order, advances after each vote and then ends', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: MAX_TASKS }),
        fc.array(fc.constantFrom(...CHOICES), { minLength: MAX_TASKS, maxLength: MAX_TASKS }),
        fc.integer({ min: 1, max: 3 }),
        async (n, choices, repeats) => {
          const fixture = fixtures.get(n) as Fixture;
          const { sessionId, token } = await newJudgeSession(fixture.roundId);
          const expected = orderPracticeTasks(
            practiceSeedOf(fixture.setId),
            sessionId,
            fixture.taskIds.map((id) => ({ id })),
          ).map((t) => t.key);
          expect(expected).toHaveLength(n);

          const seen: string[] = [];
          for (let i = 0; i < n; i++) {
            const first = await getNext(fixture.roundId, token);
            expect(first.status).toBe(200);
            const pairId = first.pairId as string;
            const ballotToken = first.ballotToken as string;
            // (b) differs from the previous pair, which has been voted on.
            expect(seen).not.toContain(pairId);
            // (a) repeated X3 before the vote is identical.
            for (let r = 0; r < repeats; r++) {
              const again = await getNext(fixture.roundId, token);
              expect(again.status).toBe(200);
              expect(again.pair).toBe(first.pair);
              expect(again.ballotToken).toBe(ballotToken);
            }
            // (b) and (c) the pair is the next one in the session order.
            expect(pairId).toBe(expected[i]);
            const voted = await vote(fixture.roundId, token, pairId, ballotToken, choices[i] as string);
            expect(voted.status).toBe(200);
            expect(voted.body.recorded).toBe(true);
            seen.push(pairId);
          }
          // (c) the whole sequence equals the order.
          expect(seen).toEqual(expected);
          // (d) exhaustion.
          const end = await getNext(fixture.roundId, token);
          expect(end.status).toBe(404);
          expect(end.detail).toBe('You have seen every practice pair.');
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it('Feature: practice, Property 1: exhaustion is stable on repeated X3 calls', async () => {
    const fixture = fixtures.get(1) as Fixture;
    const { token } = await newJudgeSession(fixture.roundId);
    const first = await getNext(fixture.roundId, token);
    expect(first.status).toBe(200);
    await vote(fixture.roundId, token, first.pairId as string, first.ballotToken as string, 'tie');
    for (let i = 0; i < 2; i++) {
      const end = await getNext(fixture.roundId, token);
      expect(end.status).toBe(404);
      expect(end.detail).toBe('You have seen every practice pair.');
    }
  });
});
