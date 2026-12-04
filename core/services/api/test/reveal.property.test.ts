/**
 * The reveal route (V6). Runs against a migrated database only when TEST_DATABASE_URL is set, like
 * the other API tests.
 *
 * Feature: practice, Property 6
 * With generated voters, their counted ballots and some practice (judge) ballots in the same round,
 * the reveal for a caller is available:false while the round is open or the caller holds an open
 * seat. Once available it lists exactly the caller's own counted ballots (pairId, choice and
 * workflowOutputId equal to the stored workflow arm), none of another voter's and none of any judge
 * ballot, sorted by pairId.
 *
 * Time is controlled through the clock the app reads (deps.clock), as the other API tests do.
 * A seat's deadline never passes the round's effective deadline, so after the round ends no seat
 * is still open and the reveal turns available for every voter of that round.
 *
 * Every task, body, output and voter below is a TEST FIXTURE created for this file. None is real,
 * and none of it is a real vote.
 *
 * **Validates: Requirements 5.2, 5.3, 5.4, 5.5**
 */
import { randomUUID } from 'node:crypto';
import fc from 'fast-check';
import { afterAll, describe, expect, it } from 'vitest';
import { sha256Hex } from '../src/deps.ts';
import { HAS_DB, addFixtureRuns, call, makeWorld, seeded, type TestWorld } from './helpers.ts';

const NUM_RUNS = 100;
const CHOICES = ['left', 'right', 'tie'] as const;
type Choice = (typeof CHOICES)[number];

const START = Date.parse('2026-12-01T12:00:00.000Z');
const HOUR = 3600 * 1000;
const DEADLINE = START + 3 * 24 * HOUR;
/** The two seats of SMALL_PLAN hold two ballots each. */
const BALLOTS_PER_SEAT = 2;

interface VoterPlan {
  /** Counted ballots this voter casts, 0 to 2. */
  readonly cast: number;
  /** Claims a seat even with no ballots. A voter who casts any ballot always claims. */
  readonly extraClaim: boolean;
  /** Claims one hour before the round deadline, so the seat deadline falls after it. */
  readonly late: boolean;
}

interface Scenario {
  readonly voters: readonly [VoterPlan, VoterPlan];
  readonly judges: number;
  readonly pastDeadline: boolean;
  readonly choices: readonly Choice[];
  readonly judgeChoices: readonly Choice[];
}

interface Cast {
  readonly pairId: string;
  readonly choice: Choice;
}

const voterPlan: fc.Arbitrary<VoterPlan> = fc.record({
  // Weighted toward a finished seat, so some runs complete the round.
  cast: fc.constantFrom(0, 1, 2, 2),
  extraClaim: fc.boolean(),
  late: fc.boolean(),
});

const scenario: fc.Arbitrary<Scenario> = fc.record({
  voters: fc.tuple(voterPlan, voterPlan),
  judges: fc.integer({ min: 0, max: 3 }),
  pastDeadline: fc.boolean(),
  choices: fc.array(fc.constantFrom(...CHOICES), { minLength: 4, maxLength: 4 }),
  judgeChoices: fc.array(fc.constantFrom(...CHOICES), { minLength: 3, maxLength: 3 }),
});

const byCodeUnits = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

describe.skipIf(!HAS_DB)('Feature: practice, Property 6 reveal route (database)', () => {
  const world: TestWorld = makeWorld();

  afterAll(async () => {
    await world.close();
  });

  /** One retired practice task of fixtures, with a stored baseline run and a stored workflow run. */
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

  /** A judge session for the round, one practice pair and one judge ballot. Returns the pair id. */
  async function judgeBallot(roundId: string, choice: Choice): Promise<string> {
    const pool = world.deps.pool;
    const at = new Date(world.clock.now).toISOString();
    const accountLinkId = randomUUID();
    await pool.query('INSERT INTO account_links (id, cognito_sub, created_at) VALUES ($1, $2, $3)', [
      accountLinkId,
      `test-judge-${accountLinkId}`,
      at,
    ]);
    const token = world.deps.newToken();
    await pool.query(
      `INSERT INTO judge_sessions (id, round_id, account_link_id, token_hash, created_at, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [randomUUID(), roundId, accountLinkId, sha256Hex(token), at, new Date(world.clock.now + world.deps.sessionTtlMs).toISOString()],
    );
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

  /** Redeems a voter's invitation at the current clock, claims a seat if asked, and casts ballots. */
  async function runVoter(
    roundId: string,
    code: string,
    claim: boolean,
    choices: readonly Choice[],
  ): Promise<{ token: string; casts: Cast[] }> {
    const redeemed = await call(world, 'POST', '/v1/invitations/redeem', { body: { invitationCode: code } });
    expect(redeemed.status).toBe(200);
    const token = String(redeemed.body['sessionToken']);
    const casts: Cast[] = [];
    if (!claim) {
      return { token, casts };
    }
    const path = `/v1/rounds/${roundId}`;
    const claimed = await call(world, 'POST', `${path}/seat`, { token, headers: { 'idempotency-key': `claim-${randomUUID()}` } });
    expect(claimed.status).toBe(200);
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
    return { token, casts };
  }

  it('Feature: practice, Property 6: the reveal lists exactly the caller\'s own counted ballots, once the round and seats allow it', async () => {
    await fc.assert(
      fc.asyncProperty(scenario, async (plan) => {
        world.clock.now = START;
        const kind = `test-reveal-${randomUUID()}`;
        const round = await seeded(world, {
          arena: { kind, name: 'Test arena', summary: 'Created by the API test suite.' },
          roundDeadline: DEADLINE,
        });
        await addFixtureRuns(world, round);
        const roundPath = `/v1/rounds/${round.roundId}`;

        // Practice (judge) ballots in the same round, recorded through the real practice routes.
        const judgePairIds: string[] = [];
        if (plan.judges > 0) {
          await addPracticeSet(kind, round.workflowVersionIds[0] as string, round.baselineVersionId);
          for (let j = 0; j < plan.judges; j++) {
            judgePairIds.push(await judgeBallot(round.roundId, plan.judgeChoices[j] as Choice));
          }
        }

        // Counted ballots. Early claimants vote first so the clock never goes backwards.
        const order = [0, 1].sort((a, b) => Number((plan.voters[a] as VoterPlan).late) - Number((plan.voters[b] as VoterPlan).late));
        const ran = new Map<number, { token: string; casts: Cast[] }>();
        let used = 0;
        for (const index of order) {
          const voter = plan.voters[index] as VoterPlan;
          world.clock.now = voter.late ? DEADLINE - HOUR : START;
          const claim = voter.cast > 0 || voter.extraClaim;
          const choices = plan.choices.slice(used, used + voter.cast);
          used += voter.cast;
          ran.set(index, await runVoter(round.roundId, round.invitationCodes[index] as string, claim, choices));
        }
        world.clock.now = plan.pastDeadline ? DEADLINE + 1000 : world.clock.now;

        // The stored workflow output of every pair in the round.
        const stored = await world.deps.pool.query<{
          id: string;
          left_arm: string;
          left_output_id: string;
          right_output_id: string;
        }>('SELECT id, left_arm, left_output_id, right_output_id FROM sealed.pairs WHERE round_id = $1', [round.roundId]);
        const workflowOutputOf = new Map(
          stored.rows.map((row) => [row.id, row.left_arm === 'workflow' ? row.left_output_id : row.right_output_id]),
        );

        const filled = (v: VoterPlan): boolean => v.cast === BALLOTS_PER_SEAT;
        const complete = plan.voters.every(filled);
        const ended = complete || plan.pastDeadline;

        for (const index of [0, 1]) {
          const voter = plan.voters[index] as VoterPlan;
          const own = ran.get(index) as { token: string; casts: Cast[] };
          const claimed = voter.cast > 0 || voter.extraClaim;
          // Every seat deadline is capped at the round's effective deadline (routes/voter.ts claims a
          // seat with Math.min(now + seatTtlMs, effectiveDeadline)), so once the round has ended no
          // unfilled seat is still open. Before it ends, an unfilled seat that was claimed is open.
          const holdsOpenSeat = claimed && !filled(voter) && !ended;

          const reveal = await call(world, 'GET', `${roundPath}/seat/reveal`, { token: own.token });
          expect(reveal.status).toBe(200);

          const available = ended && !holdsOpenSeat;
          if (!available) {
            expect(reveal.body['available']).toBe(false);
            expect(Object.keys(reveal.body)).not.toContain('ballots');
            continue;
          }
          expect(reveal.body['available']).toBe(true);
          const listed = reveal.body['ballots'] as { pairId: string; choice: string; workflowOutputId: string }[];
          const expected = own.casts
            .map((cast) => ({
              pairId: cast.pairId,
              choice: cast.choice,
              workflowOutputId: workflowOutputOf.get(cast.pairId) as string,
            }))
            .sort((a, b) => byCodeUnits(a.pairId, b.pairId));
          // Exactly the caller's own counted ballots, sorted by pairId.
          expect(listed).toEqual(expected);
          // No other voter's ballot and no judge ballot.
          const others = ran.get(1 - index)?.casts.map((cast) => cast.pairId) ?? [];
          for (const entry of listed) {
            expect(others).not.toContain(entry.pairId);
            expect(judgePairIds).not.toContain(entry.pairId);
          }
        }
      }),
      { numRuns: NUM_RUNS },
    );
  }, 1_800_000);
});
