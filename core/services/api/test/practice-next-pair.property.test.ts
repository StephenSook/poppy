/**
 * X3 next-practice-pair determinism and per-session order. The pure part runs everywhere. The
 * handler part runs against a migrated database only when TEST_DATABASE_URL is set, like the
 * other API tests.
 *
 * Feature: practice, Property 1 (repeat and two-session-order parts)
 * (a) Repeated X3 calls before voting return a byte-identical pair and ballot token.
 * (b) Two different judge sessions over the same practice set get different orders.
 *
 * Advance-after-vote and exhaustion are covered by task 6.3, not here.
 *
 * Every task, body and output below is a test fixture created for this file. None is a real task.
 *
 * Why (b) is not flaky: the order is a sort by sha256 of [seed, sessionId, taskId]. For one pair
 * of distinct sessions over n tasks, equal orders need every key to rank alike, which for
 * independent hash outputs has probability 1/n!. The pure property uses n = 24 tasks, so the
 * chance per run is about 1.6e-24. The handler property compares the first pair ids of two
 * sessions: a pair id is the 64-hex sha256 key, so two sessions collide with probability 2^-256.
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
const TASKS_IN_SET = 6;

/** Test-only: the practice seed the handler derives for a set. */
const practiceSeedOf = (setId: string): string => sha256Hex(`practice-seed:${setId}`);

describe('Feature: practice, Property 1 practice order (pure)', () => {
  const distinctIds = (n: number) => fc.uniqueArray(fc.uuid(), { minLength: n, maxLength: n });

  it('Feature: practice, Property 1: two different sessions get different orders, each a permutation', () => {
    fc.assert(
      fc.property(
        fc.uuid(),
        fc.tuple(fc.uuid(), fc.uuid()).filter(([a, b]) => a !== b),
        distinctIds(24),
        (setId, [sessionA, sessionB], ids) => {
          const tasks = ids.map((id) => ({ id }));
          const seed = practiceSeedOf(setId);
          const a = orderPracticeTasks(seed, sessionA, tasks).map((t) => t.id);
          const b = orderPracticeTasks(seed, sessionB, tasks).map((t) => t.id);
          expect([...a].sort()).toEqual([...ids].sort());
          expect([...b].sort()).toEqual([...ids].sort());
          expect(a).not.toEqual(b);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it('Feature: practice, Property 1: one session gets the same order whatever the input order', () => {
    fc.assert(
      fc.property(fc.uuid(), fc.uuid(), distinctIds(8), fc.integer({ min: 0, max: 7 }), (setId, session, ids, cut) => {
        const seed = practiceSeedOf(setId);
        const forward = orderPracticeTasks(seed, session, ids.map((id) => ({ id }))).map((t) => t.key);
        const rotated = [...ids.slice(cut), ...ids.slice(0, cut)];
        const again = orderPracticeTasks(seed, session, rotated.map((id) => ({ id }))).map((t) => t.key);
        expect(again).toEqual(forward);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});

describe.skipIf(!HAS_DB)('Feature: practice, Property 1 X3 handler (database)', () => {
  let world: TestWorld;
  let roundId: string;
  let setId: string;
  let taskIds: string[];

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

  /** The pair part of an X3 answer and its ballot token, as the handler serialised them. */
  async function nextPair(token: string): Promise<{ status: number; pair: string; ballotToken: string }> {
    const response = await world.app.request(`/v1/rounds/${roundId}/practice/next-pair`, {
      method: 'GET',
      headers: { authorization: `Bearer ${token}` },
    });
    const body = JSON.parse(await response.text()) as { pair?: unknown; ballotToken?: unknown };
    return { status: response.status, pair: JSON.stringify(body.pair), ballotToken: String(body.ballotToken) };
  }

  beforeAll(async () => {
    world = makeWorld();
    const kind = `test-practice-${randomUUID()}`;
    const round = await seeded(world, { arena: { kind, name: 'Test arena', summary: 'Created by the API test suite.' } });
    roundId = round.roundId;
    const at = new Date(world.clock.now).toISOString();
    const pool = world.deps.pool;

    // A retired practice set of test-fixture tasks. The commitment of each is sha256 of its body.
    setId = randomUUID();
    await pool.query(
      `INSERT INTO task_sets (id, arena_kind, class, retired_at, retirement_salt, created_at)
       VALUES ($1, $2, 'practice', $3, 'test-fixture', $3)`,
      [setId, kind, at],
    );
    taskIds = [];
    for (let i = 0; i < TASKS_IN_SET; i++) {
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
  });

  afterAll(async () => {
    await world.close();
  });

  it('Feature: practice, Property 1: repeated X3 calls before voting return a byte-identical pair', async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 2, max: 4 }), async (calls) => {
        const { sessionId, token } = await newJudgeSession();
        const first = await nextPair(token);
        expect(first.status).toBe(200);
        const expectedKey = orderPracticeTasks(practiceSeedOf(setId), sessionId, taskIds.map((id) => ({ id })))[0]?.key;
        expect(JSON.parse(first.pair).pairId).toBe(expectedKey);
        for (let i = 1; i < calls; i++) {
          const again = await nextPair(token);
          expect(again).toEqual(first);
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('Feature: practice, Property 1: two sessions over the same set get different first pairs, each the first of its own order', async () => {
    await fc.assert(
      fc.asyncProperty(fc.constant(null), async () => {
        const a = await newJudgeSession();
        const b = await newJudgeSession();
        const [pairA, pairB] = [await nextPair(a.token), await nextPair(b.token)];
        expect(pairA.status).toBe(200);
        expect(pairB.status).toBe(200);
        const idA = (JSON.parse(pairA.pair) as { pairId: string }).pairId;
        const idB = (JSON.parse(pairB.pair) as { pairId: string }).pairId;
        expect(idA).not.toBe(idB);
        const tasks = taskIds.map((id) => ({ id }));
        expect(idA).toBe(orderPracticeTasks(practiceSeedOf(setId), a.sessionId, tasks)[0]?.key);
        expect(idB).toBe(orderPracticeTasks(practiceSeedOf(setId), b.sessionId, tasks)[0]?.key);
        expect(pairA.ballotToken).not.toBe(pairB.ballotToken);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
