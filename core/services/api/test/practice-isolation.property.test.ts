/**
 * Practice isolation.
 *
 * Feature: practice, Property 7
 * For any round holding any mix of counted and practice (judge) ballots, the RoundState that
 * `loadRound` restores and the ballots `selectVerdictBallots` selects contain no ballot with
 * evidence_class 'judge', and equal what they are with the judge ballots absent. Recording a
 * practice ballot through X4 changes no seat, verdict or other round row.
 *
 * Part 1 is pure and always runs: it builds engine round states and checks `selectVerdictBallots`.
 * Part 2 runs against a migrated database only when TEST_DATABASE_URL is set, like the other API
 * tests. Every task, body, output, voter and judge there is a TEST FIXTURE created for this file.
 * None is real, and none of it is a real vote.
 *
 * No listing table exists in the schema yet, so the "listing" part of the property is covered by
 * the verdicts table (the only table a listing is derived from) plus seats and the round row.
 *
 * **Validates: Requirements 6.2, 6.3**
 */
import { randomUUID } from 'node:crypto';
import {
  DEFAULT_ROUND_PLAN,
  buildSchedule,
  closeSeat,
  createGenerator,
  createRoundState,
  recordSeatBallot,
  requestSeat,
  selectVerdictBallots,
  type RoundPlan,
  type RoundState,
} from '@poppy/engine';
import fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sha256Hex } from '../src/deps.ts';
import { loadRound } from '../src/round.ts';
import { HAS_DB, addFixtureRuns, call, makeWorld, seeded, voteWholeSeat, type TestWorld } from './helpers.ts';

const NUM_RUNS = 100;
const CHOICES = ['left', 'right', 'tie'] as const;
type Choice = (typeof CHOICES)[number];

// ---------------------------------------------------------------------------------------------
// Part 1: selectVerdictBallots over generated mixes of counted and judge ballots (no database).
// ---------------------------------------------------------------------------------------------

const PLAN: RoundPlan = { ...DEFAULT_ROUND_PLAN };
const WORKFLOW_IDS = Array.from({ length: PLAN.workflowsPerArena }, (_, i) => `wf-${i}`);
const TASK_IDS = Array.from({ length: PLAN.tasksPerWorkflow }, (_, i) => `task-${i}`);
const DEADLINE = 10_000;
const ROUND_DEADLINE = Number.MAX_SAFE_INTEGER;
const VOTERS = 2;
const COUNTED_TOTAL = VOTERS * PLAN.ballotsPerSeat;

interface JudgeBallot {
  /** Recorded just before the counted ballot with this index. COUNTED_TOTAL: after the last, before the seats close. COUNTED_TOTAL + 1: after the seats close. */
  readonly slot: number;
  readonly choice: Choice;
}

function ok<T>(r: { ok: true; value: T } | { ok: false; error: { code: string } }, what: string): T {
  if (!r.ok) throw new Error(`${what} failed: ${r.error.code}`);
  return r.value;
}

/** Two filled seats of counted ballots, with the given judge ballots recorded among them. */
function buildState(judges: readonly JudgeBallot[]): RoundState {
  const generator = ok(createGenerator('practice-isolation-seed'), 'createGenerator');
  const schedule = ok(buildSchedule(PLAN, generator), 'buildSchedule');
  let state = ok(createRoundState(PLAN, schedule, WORKFLOW_IDS, TASK_IDS, ROUND_DEADLINE), 'createRoundState');

  const flush = (slot: number): void => {
    judges.forEach((judge, n) => {
      if (judge.slot !== slot) return;
      state = ok(
        recordSeatBallot(
          state,
          {
            ballotToken: `judge-tok-${n}`,
            pairId: `judge-pair-${n}`,
            choice: judge.choice,
            seatId: `practice:session-${n}`,
            evidenceClass: 'judge',
            taskId: 'task-0',
            workflowId: 'wf-0',
          },
          5000,
        ),
        'record judge ballot',
      );
    });
  };

  const seatIds: string[] = [];
  let counted = 0;
  for (let v = 0; v < VOTERS; v++) {
    const taken = ok(requestSeat(state, `voter-${v}`, 0, DEADLINE), 'requestSeat');
    state = taken.state;
    seatIds.push(taken.seat.seatId);
    for (let i = 0; i < PLAN.ballotsPerSeat; i++) {
      flush(counted);
      const entry = taken.seat.ballots[i];
      if (entry === undefined) throw new Error('schedule entry missing');
      state = ok(
        recordSeatBallot(
          state,
          {
            ballotToken: `voter-${v}-tok-${i}`,
            pairId: `voter-${v}-pair-${i}`,
            choice: 'left',
            seatId: taken.seat.seatId,
            evidenceClass: 'counted',
            taskId: entry.taskId,
            workflowId: entry.workflowId,
          },
          5000,
        ),
        'record counted ballot',
      );
      counted += 1;
    }
  }
  flush(COUNTED_TOTAL);
  for (const seatId of seatIds) {
    state = ok(closeSeat(state, seatId, 6000), 'closeSeat').state;
  }
  flush(COUNTED_TOTAL + 1);
  return state;
}

const judgeBallotsArb = fc.array(
  fc.record({
    slot: fc.integer({ min: 0, max: COUNTED_TOTAL + 1 }),
    choice: fc.constantFrom(...CHOICES),
  }),
  { minLength: 1, maxLength: 12 },
);

describe('Feature: practice, Property 7 selectVerdictBallots (no database)', () => {
  it('Feature: practice, Property 7: judge ballots never reach the verdict input, which equals the counted-only result', () => {
    const base = ok(selectVerdictBallots(buildState([])), 'select base').ballots;
    expect(base).toHaveLength(COUNTED_TOTAL);
    fc.assert(
      fc.property(judgeBallotsArb, (judges) => {
        const mixed = buildState(judges);
        // The mix really holds the judge ballots.
        expect(mixed.ballots.filter((r) => r.ballot.evidenceClass === 'judge')).toHaveLength(judges.length);
        expect(mixed.ballots).toHaveLength(COUNTED_TOTAL + judges.length);

        const selected = ok(selectVerdictBallots(mixed), 'select mixed').ballots;
        expect(selected.some((r) => r.ballot.evidenceClass === 'judge')).toBe(false);
        expect(selected.every((r) => r.ballot.evidenceClass === 'counted')).toBe(true);
        expect(selected).toEqual(base);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});

// ---------------------------------------------------------------------------------------------
// Part 2: loadRound and X4 against the database.
// ---------------------------------------------------------------------------------------------

const PRACTICE_TASKS = 8;

describe.skipIf(!HAS_DB)('Feature: practice, Property 7 loadRound and X4 (database)', () => {
  let world: TestWorld;
  let roundId: string;
  let baseline: RoundState;
  let baselineSelected: unknown;

  async function newJudgeSession(): Promise<string> {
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

  /** Records one practice ballot through X3 then X4, as a fresh judge session. */
  async function practiceBallot(choice: Choice): Promise<void> {
    const token = await newJudgeSession();
    const next = await call(world, 'GET', `/v1/rounds/${roundId}/practice/next-pair`, { token });
    expect(next.status).toBe(200);
    const pairId = (next.body['pair'] as { pairId: string }).pairId;
    const recorded = await call(world, 'POST', `/v1/rounds/${roundId}/practice/ballots`, {
      token,
      body: { pairId, ballotToken: next.body['ballotToken'], choice },
    });
    expect(recorded.status).toBe(200);
  }

  /** Every row of the tables a practice ballot must not change, as sorted JSON strings. */
  async function snapshot(): Promise<Record<string, string[]>> {
    const pool = world.deps.pool;
    const rows = async (sql: string): Promise<string[]> =>
      (await pool.query<{ j: unknown }>(sql, [roundId])).rows.map((r) => JSON.stringify(r.j)).sort();
    return {
      seats: await rows('SELECT to_jsonb(t) AS j FROM seats t WHERE round_id = $1'),
      verdicts: await rows('SELECT to_jsonb(t) AS j FROM verdicts t WHERE round_id = $1'),
      rounds: await rows('SELECT to_jsonb(t) AS j FROM rounds t WHERE id = $1'),
      exclusions: await rows('SELECT to_jsonb(t) AS j FROM exclusions t WHERE round_id = $1'),
      extensions: await rows('SELECT to_jsonb(t) AS j FROM round_deadline_extensions t WHERE round_id = $1'),
      countedBallots: await rows(`SELECT to_jsonb(t) AS j FROM ballots t WHERE round_id = $1 AND evidence_class = 'counted'`),
    };
  }

  async function judgeBallotCount(): Promise<number> {
    const found = await world.deps.pool.query<{ n: string }>(
      `SELECT COUNT(*)::text AS n FROM ballots WHERE round_id = $1 AND evidence_class = 'judge'`,
      [roundId],
    );
    return Number(found.rows[0]?.n ?? '0');
  }

  beforeAll(async () => {
    world = makeWorld();
    const kind = `test-practice-isolation-${randomUUID()}`;
    const round = await seeded(world, { arena: { kind, name: 'Test arena', summary: 'Created by the API test suite.' } });
    roundId = round.roundId;
    await addFixtureRuns(world, round);

    // A retired practice set of TEST FIXTURE tasks, with stored fixture runs.
    const pool = world.deps.pool;
    const at = new Date(world.clock.now).toISOString();
    const setId = randomUUID();
    await pool.query(
      `INSERT INTO task_sets (id, arena_kind, class, retired_at, retirement_salt, created_at)
       VALUES ($1, $2, 'practice', $3, 'test-fixture', $3)`,
      [setId, kind, at],
    );
    for (let i = 0; i < PRACTICE_TASKS; i++) {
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

    // Counted ballots through the real voter routes: one seat fully voted, one partly.
    await voteWholeSeat(world, roundId, round.invitationCodes[0] as string, ['left', 'right']);
    await voteWholeSeat(world, roundId, round.invitationCodes[1] as string, ['tie']);

    // The state with no judge ballot yet.
    expect(await judgeBallotCount()).toBe(0);
    const loaded = await loadRound(pool, roundId);
    baseline = loaded.state;
    expect(baseline.ballots.length).toBeGreaterThan(0);
    const selected = selectVerdictBallots(baseline);
    if (!selected.ok) throw new Error('selectVerdictBallots refused the baseline state');
    baselineSelected = selected.value.ballots;
  });

  afterAll(async () => {
    await world.close();
  });

  it('Feature: practice, Property 7: loadRound holds no judge ballot and equals the state without them; X4 changes no seat, verdict or round row', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(fc.constantFrom(...CHOICES), { minLength: 1, maxLength: 3 }), async (choices) => {
        const before = await snapshot();
        const judgesBefore = await judgeBallotCount();

        for (const choice of choices) {
          await practiceBallot(choice);
        }

        // The ballots really are in the database, so the checks below are not vacuous.
        expect(await judgeBallotCount()).toBe(judgesBefore + choices.length);

        // Nothing but the judge ballot rows changed.
        expect(await snapshot()).toEqual(before);

        const loaded = await loadRound(world.deps.pool, roundId);
        expect(loaded.state.ballots.some((r) => r.ballot.evidenceClass === 'judge')).toBe(false);
        expect(loaded.state).toEqual(baseline);

        const selected = selectVerdictBallots(loaded.state);
        if (!selected.ok) throw new Error('selectVerdictBallots refused the loaded state');
        expect(selected.value.ballots.some((r) => r.ballot.evidenceClass === 'judge')).toBe(false);
        expect(selected.value.ballots).toEqual(baselineSelected);
      }),
      { numRuns: NUM_RUNS },
    );
  }, 900_000);
});
