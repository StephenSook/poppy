/**
 * Test support. Fixture rows here exist only in tests: the runs and outputs below stand in for
 * the runner's stored outputs so the voter loop can be exercised end to end. They never reach a
 * judged path.
 */
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { createApp } from '../src/app.ts';
import { defaultIds, sha256Hex, type Deps } from '../src/deps.ts';
import { MemoryOutputStore } from '../src/outputs.ts';
import { seedRound, type RoundSeedInput, type RoundSeedResult } from '../src/seed.ts';

/**
 * The API tests write rows (seeded rounds, fixture runs, ballots), so they run only against a
 * database named for tests, never against DATABASE_URL, which may be the dev database.
 */
export const DATABASE_URL = process.env['TEST_DATABASE_URL'];
export const HAS_DB = DATABASE_URL !== undefined && DATABASE_URL.length > 0;

export interface TestWorld {
  readonly deps: Deps;
  readonly app: ReturnType<typeof createApp>;
  readonly outputs: MemoryOutputStore;
  readonly clock: { now: number };
  close(): Promise<void>;
}

export function makeWorld(start = Date.parse('2026-12-01T12:00:00.000Z')): TestWorld {
  const pool = new pg.Pool({ connectionString: DATABASE_URL, max: 4 });
  const outputs = new MemoryOutputStore();
  const clock = { now: start };
  const deps: Deps = {
    pool,
    clock: () => clock.now,
    ...defaultIds(),
    outputs,
    sessionTtlMs: 7 * 24 * 3600 * 1000,
    seatTtlMs: 24 * 3600 * 1000,
  };
  return { deps, app: createApp(deps), outputs, clock, close: () => pool.end() };
}

/** A small valid plan: 1 workflow, 2 tasks, 2 counted ballots per task, 2 seats of 2 ballots. */
export const SMALL_PLAN = {
  workflowsPerArena: 1,
  tasksPerWorkflow: 2,
  countedBallotsPerTaskPerWorkflow: 2,
  seats: 2,
  ballotsPerSeat: 2,
  tasksPerWorkflowPerSeat: 2,
};

export function seedInput(now: number, overrides: Partial<RoundSeedInput> = {}): RoundSeedInput {
  const tag = randomUUID();
  return {
    arena: { kind: `test-${tag}`, name: 'Test arena', summary: 'Created by the API test suite.' },
    envelope: { test: tag, model: 'fixture' },
    taskCommitments: [sha256Hex(`task-a-${tag}`), sha256Hex(`task-b-${tag}`)],
    workflows: [{ name: 'Fixture workflow', harnessRef: 'test' }],
    baseline: { name: 'Fixture baseline', harnessRef: 'test' },
    plan: SMALL_PLAN,
    roundDeadline: now + 3 * 24 * 3600 * 1000,
    ...overrides,
  };
}

/** Test-only runs: one stored output per (version, task), held in the memory store. */
export async function addFixtureRuns(world: TestWorld, seeded: RoundSeedResult): Promise<void> {
  const at = new Date(world.clock.now).toISOString();
  for (const versionId of [...seeded.workflowVersionIds, seeded.baselineVersionId]) {
    for (const taskId of seeded.taskIds) {
      const id = randomUUID();
      const text = `fixture output ${versionId === seeded.baselineVersionId ? 'baseline' : 'workflow'} ${id}`;
      const key = `test/${id}`;
      world.outputs.put(key, text);
      await world.deps.pool.query(
        `INSERT INTO runs (id, workflow_version_id, task_id, envelope_hash, model, effort, harness_ref, input_tokens,
                           output_tokens, cost_usd_cents, wall_seconds, output_hash, output_s3_key, status, created_at)
         VALUES ($1, $2, $3, 'fixture', 'fixture', 'fixture', 'test', 0, 0, 0, 0, $4, $5, 'ok', $6)`,
        [id, versionId, taskId, sha256Hex(text), key, at],
      );
    }
  }
}

export async function seeded(world: TestWorld, overrides: Partial<RoundSeedInput> = {}): Promise<RoundSeedResult> {
  return seedRound(world.deps, seedInput(world.clock.now, overrides));
}

export async function call(
  world: TestWorld,
  method: string,
  path: string,
  options: { token?: string; body?: unknown; headers?: Record<string, string> } = {},
): Promise<{ status: number; body: Record<string, unknown>; headers: Headers }> {
  const headers: Record<string, string> = { ...options.headers };
  if (options.token !== undefined) {
    headers['authorization'] = `Bearer ${options.token}`;
  }
  if (options.body !== undefined) {
    headers['content-type'] = 'application/json';
  }
  const response = await world.app.request(path, {
    method,
    headers,
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
  const text = await response.text();
  return { status: response.status, body: text.length > 0 ? (JSON.parse(text) as Record<string, unknown>) : {}, headers: response.headers };
}

export async function countRows(world: TestWorld, table: string, roundId: string): Promise<number> {
  const result = await world.deps.pool.query<{ n: string }>(`SELECT COUNT(*)::text AS n FROM ${table} WHERE round_id = $1`, [
    roundId,
  ]);
  return Number(result.rows[0]?.n ?? '0');
}

/** Redeems one invitation, claims the seat and records one ballot per pair with the given choices. */
export async function voteWholeSeat(
  world: TestWorld,
  roundId: string,
  invitationCode: string,
  choices: readonly ('left' | 'right' | 'tie')[],
): Promise<string> {
  const redeemed = await call(world, 'POST', '/v1/invitations/redeem', { body: { invitationCode } });
  const token = String(redeemed.body['sessionToken']);
  const roundPath = `/v1/rounds/${roundId}`;
  const claimed = await call(world, 'POST', `${roundPath}/seat`, { token, headers: { 'idempotency-key': `claim-${token.slice(0, 8)}` } });
  if (claimed.status !== 200) {
    throw new Error(`claim failed with ${claimed.status}`);
  }
  for (const choice of choices) {
    const next = await call(world, 'GET', `${roundPath}/seat/next-pair`, { token });
    const pair = next.body['pair'] as { pairId: string } | undefined;
    if (pair === undefined) {
      throw new Error('expected a pair');
    }
    const ballot = await call(world, 'POST', `${roundPath}/ballots`, {
      token,
      body: { pairId: pair.pairId, ballotToken: next.body['ballotToken'], choice },
    });
    if (ballot.status !== 200) {
      throw new Error(`ballot failed with ${ballot.status}`);
    }
  }
  return token;
}
