/**
 * Unit tests for the reveal route (V6) against a migrated database. Runs only when
 * TEST_DATABASE_URL is set, like the other API tests.
 *
 * Every task, body, output, voter and judge below is a TEST FIXTURE created for this file. None is
 * real, and none of it is a real vote.
 *
 * **Validates: Requirements 5.1, 5.2, 5.5, 11.5, 11.6**
 */
import { randomUUID } from 'node:crypto';
import { RevealResponse, findForbiddenKeys, problemSchema } from '@poppy/contract';
import { afterAll, describe, expect, it } from 'vitest';
import { sha256Hex } from '../src/deps.ts';
import { HAS_DB, addFixtureRuns, call, makeWorld, seeded, type TestWorld } from './helpers.ts';

type Choice = 'left' | 'right' | 'tie';

interface Cast {
  readonly pairId: string;
  readonly choice: Choice;
}

interface Listed {
  readonly pairId: string;
  readonly choice: string;
  readonly workflowOutputId: string;
}

const byCodeUnits = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

describe.skipIf(!HAS_DB)('reveal route (database)', () => {
  const world: TestWorld = makeWorld();

  afterAll(async () => {
    await world.close();
  });

  /** A fixture arena round with stored runs, two seats of two ballots each. */
  async function newRound(kind: string = `test-reveal-unit-${randomUUID()}`) {
    const round = await seeded(world, {
      arena: { kind, name: 'Test arena', summary: 'Created by the API test suite.' },
    });
    await addFixtureRuns(world, round);
    return { round, kind };
  }

  /** Redeems one invitation. Returns the session token. */
  async function redeem(code: string): Promise<string> {
    const redeemed = await call(world, 'POST', '/v1/invitations/redeem', { body: { invitationCode: code } });
    expect(redeemed.status).toBe(200);
    return String(redeemed.body['sessionToken']);
  }

  async function claim(roundId: string, token: string): Promise<void> {
    const claimed = await call(world, 'POST', `/v1/rounds/${roundId}/seat`, {
      token,
      headers: { 'idempotency-key': `claim-${randomUUID()}` },
    });
    expect(claimed.status).toBe(200);
  }

  /** Claims a seat and casts one counted ballot per choice. Returns the casts. */
  async function vote(roundId: string, token: string, choices: readonly Choice[]): Promise<Cast[]> {
    await claim(roundId, token);
    const path = `/v1/rounds/${roundId}`;
    const casts: Cast[] = [];
    for (const choice of choices) {
      const next = await call(world, 'GET', `${path}/seat/next-pair`, { token });
      expect(next.status).toBe(200);
      const pairId = (next.body['pair'] as { pairId: string }).pairId;
      const ballot = await call(world, 'POST', `${path}/ballots`, {
        token,
        body: { pairId, ballotToken: next.body['ballotToken'], choice },
      });
      expect(ballot.status).toBe(200);
      casts.push({ pairId, choice });
    }
    return casts;
  }

  /** The stored workflow output id of every pair in the round. */
  async function workflowOutputs(roundId: string): Promise<Map<string, string>> {
    const stored = await world.deps.pool.query<{ id: string; left_arm: string; left_output_id: string; right_output_id: string }>(
      'SELECT id, left_arm, left_output_id, right_output_id FROM sealed.pairs WHERE round_id = $1',
      [roundId],
    );
    return new Map(stored.rows.map((row) => [row.id, row.left_arm === 'workflow' ? row.left_output_id : row.right_output_id]));
  }

  /** A judge session for the round. Returns its token. */
  async function judgeSession(roundId: string): Promise<string> {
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
      [randomUUID(), roundId, accountLinkId, sha256Hex(token), at, new Date(world.clock.now + world.deps.sessionTtlMs).toISOString()],
    );
    return token;
  }

  /** One retired practice task of fixtures, with a stored workflow run and a stored baseline run. */
  async function addPracticeSet(kind: string, workflowVersionId: string, baselineVersionId: string): Promise<void> {
    const pool = world.deps.pool;
    const at = new Date(world.clock.now).toISOString();
    const setId = randomUUID();
    await pool.query(
      `INSERT INTO task_sets (id, arena_kind, class, retired_at, retirement_salt, created_at)
       VALUES ($1, $2, 'practice', $3, 'test-fixture', $3)`,
      [setId, kind, at],
    );
    const taskId = randomUUID();
    const body = `TEST FIXTURE practice task ${taskId}`;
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
    for (const versionId of [workflowVersionId, baselineVersionId]) {
      const runId = randomUUID();
      const text = `TEST FIXTURE practice output ${versionId === baselineVersionId ? 'baseline' : 'workflow'} ${runId}`;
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

  /** Records one practice (judge) ballot through the real practice routes. Returns the pair id. */
  async function judgeBallot(roundId: string, choice: Choice): Promise<string> {
    const token = await judgeSession(roundId);
    const next = await call(world, 'GET', `/v1/rounds/${roundId}/practice/next-pair`, { token });
    expect(next.status).toBe(200);
    const pairId = (next.body['pair'] as { pairId: string }).pairId;
    const ballot = await call(world, 'POST', `/v1/rounds/${roundId}/practice/ballots`, {
      token,
      body: { pairId, ballotToken: next.body['ballotToken'], choice },
    });
    expect(ballot.status).toBe(200);
    return pairId;
  }

  function expectNoForbiddenKeys(body: Record<string, unknown>): void {
    expect(findForbiddenKeys(body, { schemaId: 'RevealResponse' })).toEqual([]);
  }

  it('gives a fresh voter session a well-formed available:false while the round is open', async () => {
    const { round } = await newRound();
    const token = await redeem(round.invitationCodes[0] as string);

    const reveal = await call(world, 'GET', `/v1/rounds/${round.roundId}/seat/reveal`, { token });
    expect(reveal.status).toBe(200);
    const parsed = RevealResponse.parse(reveal.body);
    expect(parsed.available).toBe(false);
    expect(Object.keys(reveal.body)).not.toContain('ballots');
    expect(reveal.body['requestId']).toBe(reveal.headers.get('x-request-id'));
    expectNoForbiddenKeys(reveal.body);
  });

  it("lists only the caller's own counted ballots once every seat has voted, never another voter's or a practice ballot", async () => {
    const { round, kind } = await newRound();
    const roundPath = `/v1/rounds/${round.roundId}`;
    await addPracticeSet(kind, round.workflowVersionIds[0] as string, round.baselineVersionId);
    const judgePairId = await judgeBallot(round.roundId, 'left');

    const tokenA = await redeem(round.invitationCodes[0] as string);
    const tokenB = await redeem(round.invitationCodes[1] as string);
    const castsA = await vote(round.roundId, tokenA, ['left', 'right']);

    // One seat is still open, so the round is not complete.
    const early = await call(world, 'GET', `${roundPath}/seat/reveal`, { token: tokenA });
    expect(early.status).toBe(200);
    expect(RevealResponse.parse(early.body).available).toBe(false);
    expectNoForbiddenKeys(early.body);

    const castsB = await vote(round.roundId, tokenB, ['tie', 'left']);
    const outputOf = await workflowOutputs(round.roundId);

    for (const [token, own, other] of [
      [tokenA, castsA, castsB],
      [tokenB, castsB, castsA],
    ] as const) {
      const reveal = await call(world, 'GET', `${roundPath}/seat/reveal`, { token });
      expect(reveal.status).toBe(200);
      const parsed = RevealResponse.parse(reveal.body);
      expect(parsed.available).toBe(true);
      expectNoForbiddenKeys(reveal.body);

      const listed = reveal.body['ballots'] as Listed[];
      const expected = own
        .map((cast) => ({ pairId: cast.pairId, choice: cast.choice, workflowOutputId: outputOf.get(cast.pairId) as string }))
        .sort((a, b) => byCodeUnits(a.pairId, b.pairId));
      expect(listed).toEqual(expected);
      const listedPairs = listed.map((entry) => entry.pairId);
      for (const cast of other) {
        expect(listedPairs).not.toContain(cast.pairId);
      }
      expect(listedPairs).not.toContain(judgePairId);
    }
  });

  it('gives available:false to a caller who holds an open seat in another round of the same arena', async () => {
    const { round, kind } = await newRound();
    const second = (await newRound(kind)).round;
    expect(second.arenaId).toBe(round.arenaId);
    expect(second.roundId).not.toBe(round.roundId);

    const tokenA = await redeem(round.invitationCodes[0] as string);
    const tokenB = await redeem(round.invitationCodes[1] as string);
    await vote(round.roundId, tokenA, ['left', 'right']);
    await vote(round.roundId, tokenB, ['right', 'tie']);

    // The first round is complete. A holds no open seat anywhere yet, so the reveal is available.
    const before = await call(world, 'GET', `/v1/rounds/${round.roundId}/seat/reveal`, { token: tokenA });
    expect(RevealResponse.parse(before.body).available).toBe(true);

    // A claims a seat in the second round and leaves it open.
    await claim(second.roundId, tokenA);

    const blocked = await call(world, 'GET', `/v1/rounds/${round.roundId}/seat/reveal`, { token: tokenA });
    expect(blocked.status).toBe(200);
    expect(RevealResponse.parse(blocked.body).available).toBe(false);
    expect(Object.keys(blocked.body)).not.toContain('ballots');
    expectNoForbiddenKeys(blocked.body);

    // B has no open seat, so the same round still reveals for B.
    const free = await call(world, 'GET', `/v1/rounds/${round.roundId}/seat/reveal`, { token: tokenB });
    expect(RevealResponse.parse(free.body).available).toBe(true);
    expectNoForbiddenKeys(free.body);
  });

  it('answers a judge token with 403', async () => {
    const { round } = await newRound();
    const token = await judgeSession(round.roundId);

    const reveal = await call(world, 'GET', `/v1/rounds/${round.roundId}/seat/reveal`, { token });
    expect(reveal.status).toBe(403);
    expect(reveal.headers.get('content-type')).toBe('application/problem+json');
    const parsed = problemSchema('forbidden').safeParse(reveal.body);
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
    expect(Object.keys(reveal.body)).not.toContain('ballots');
  });
});
