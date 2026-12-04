import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runCommand, type RunDeps, type RunInput, type RunResult } from '../../src/commands/run';
import type { LoopClock } from '../../src/commands/run-loop';
import type { EnvelopeDb } from '../../src/envelope/load';
import {
  BatchCreateFailedError,
  BatchStillInProgressError,
  BudgetExceededError,
  CliUsageError,
  DirectModeOverflowError,
  MissingEnvironmentError,
  StateFileInvalidError,
} from '../../src/errors';
import { sha256Hex } from '../../src/hash';
import { computeHarnessRef, type WorkflowDefinition } from '../../src/manifest/harness-ref';
import type { Manifest } from '../../src/manifest/load';
import type { RunPlanDb } from '../../src/manifest/validate';
import { FakeModelClient, type FakeScript } from '../../src/model-client/fake-client';
import type { RunOutcome, StepBatchRequest, TokenUsage } from '../../src/model-client/types';
import { ProviderRejectedError } from '../../src/model-client/types';
import type { OutputStore } from '../../src/output-store/types';
import { computeCost } from '../../src/pricing/cost';
import { lookupRate } from '../../src/pricing/rate-table';
import { InMemoryBudgetDb } from '../helpers/in-memory-budget-db';

const CAP_ID = '00000000-0000-4000-8000-0000000000c0';
const ENVELOPE_HASH = 'e'.repeat(64);
const envelope = {
  model: 'claude-sonnet-5-5',
  effort: 'medium',
  max_tokens: 1000,
  output_instruction: 'Answer briefly.',
};
const RUN_IDS = [1, 2, 3].map((n) => `00000000-0000-4000-8000-00000000000${n}`);
const RUN_A = RUN_IDS[0] as string;
const RUN_B = RUN_IDS[1] as string;

/**
 * Per Step worst case at the Standard_Rate, 1000 max_tokens, 100 counted input tokens.
 * The first step has no {{previous}}: 100 input and 1000 output. Step 1 holds one {{previous}}:
 * (100 counted + 1000 for the previous reply) input and 1000 output.
 */
const FIRST_STEP_WORST_CASE = 200n + 10_000n;
const PREVIOUS_STEP_WORST_CASE = 2_200n + 10_000n;
/** The two-step workflow: step 0 plus one step with one {{previous}}. */
const TWO_STEP_RUN_WORST_CASE = FIRST_STEP_WORST_CASE + PREVIOUS_STEP_WORST_CASE;

const twoStep: WorkflowDefinition = {
  steps: [
    { system: 'draft', user: 'Draft for {{task}}' },
    { system: 'polish', user: 'Polish {{previous}}' },
  ],
};
const oneStep: WorkflowDefinition = { steps: [{ system: '', user: '{{task}}' }] };

const usage = (inputTokens: number, outputTokens: number): TokenUsage => ({
  inputTokens,
  outputTokens,
  cacheWriteTokens: 0,
  cacheReadTokens: 0,
});
const ok = (text: string, u: TokenUsage): RunOutcome => ({ kind: 'ok', text, usage: u });
const batchCost = (u: TokenUsage): bigint => computeCost(u, lookupRate('claude-sonnet-5-5'), 'batch');
const standardCost = (u: TokenUsage): bigint => computeCost(u, lookupRate('claude-sonnet-5-5'), 'standard');

function manifestOf(defs: readonly WorkflowDefinition[], tasks: readonly string[]): Manifest {
  return {
    manifestHash: sha256Hex('manifest'),
    definitions: defs.map((definition, i) => ({
      file: `wf${i}.json`,
      definition,
      harnessRef: computeHarnessRef(definition),
    })),
    tasks: tasks.map((text, i) => ({ file: `task${i}.txt`, text, commitment: sha256Hex(text) })),
  };
}

const planDb: RunPlanDb = {
  findWorkflowVersionIdsByHarnessRef: async (ref) => [`wv-${ref.slice(0, 8)}`],
  findTaskIdsByCommitment: async (commitment) => [`task-${commitment.slice(0, 8)}`],
};
const envelopeDb: EnvelopeDb = {
  findEnvelopeByHash: async (hash) => (hash === ENVELOPE_HASH ? { envelope, arenaKind: 'arena-a' } : undefined),
};

class MemoryStore implements OutputStore {
  readonly writes: string[] = [];
  async write(text: string, hash: string): Promise<{ key: string }> {
    this.writes.push(text);
    return { key: `outputs/${hash}.txt` };
  }
  async read(): Promise<string> {
    throw new Error('not used');
  }
}

/** A clock whose sleep only moves time forward. No test waits for real. */
function fakeClock(): LoopClock & { sleeps: number[] } {
  let t = 0;
  const sleeps: number[] = [];
  return {
    sleeps,
    now: () => t,
    sleep: async (ms) => {
      sleeps.push(ms);
      t += ms;
    },
  };
}

/** Lets a test look at the State_File at the moment a Step batch is created. */
class InspectingClient extends FakeModelClient {
  stateAtCreate: Record<number, unknown> = {};
  pollsBeforeCreate: Record<number, number> = {};
  readonly #statePath: string;
  constructor(script: FakeScript, statePath: string) {
    super(script);
    this.#statePath = statePath;
  }
  override async createStepBatch(req: StepBatchRequest): ReturnType<FakeModelClient['createStepBatch']> {
    this.stateAtCreate[req.stepIndex] = JSON.parse(readFileSync(this.#statePath, 'utf8'));
    this.pollsBeforeCreate[req.stepIndex] = this.calls.filter((c) => c.kind === 'pollBatch').length;
    return super.createStepBatch(req);
  }
}

let dir: string;
let repoRoot: string;
let statePath: string;
let db: InMemoryBudgetDb;
let store: MemoryStore;
let clock: ReturnType<typeof fakeClock>;
let printed: string[];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'runner-run-'));
  repoRoot = join(dir, 'repo');
  statePath = join(dir, 'state', 'run.json');
  db = new InMemoryBudgetDb();
  db.seedCap(CAP_ID, 50_000_000n);
  store = new MemoryStore();
  clock = fakeClock();
  printed = [];
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function deps(client: FakeModelClient, env: Record<string, string> = { RUNNER_ENVIRONMENT: 'test' }): RunDeps {
  let n = 0;
  return {
    client,
    planDb,
    envelopeDb,
    budgetDb: db,
    outputStore: store,
    clock,
    tx: { env },
    print: (line) => printed.push(line),
    newRunId: () => RUN_IDS[n++] as string,
  };
}

function input(manifest: Manifest, overrides: Partial<RunInput> = {}): RunInput {
  return {
    manifest,
    envelopeHash: ENVELOPE_HASH,
    capRowId: CAP_ID,
    live: true,
    direct: false,
    statePath,
    repoRoot,
    includeBaseline: false,
    ...overrides,
  };
}

const COUNT = (): number => 100;

describe('run --live', () => {
  it('runs a two-step workflow as one batch per Step index and records only the final reply', async () => {
    const s0a = usage(100, 50);
    const s1a = usage(200, 80);
    const s0b = usage(110, 60);
    const s1b = usage(210, 90);
    const client = new InspectingClient(
      {
        countTokens: COUNT,
        pollsBeforeEnd: 2,
        outcomes: {
          [RUN_A]: [ok('first A', s0a), ok('FINAL A', s1a)],
          [RUN_B]: [ok('first B', s0b), ok('FINAL B', s1b)],
        },
      },
      statePath,
    );
    const manifest = manifestOf([twoStep], ['task one', 'task two']);

    const result = (await runCommand(deps(client), input(manifest))) as Extract<RunResult, { mode: 'live' }>;

    const creates = client.calls.filter((c) => c.kind === 'createStepBatch');
    expect(creates).toHaveLength(2);
    expect(creates.map((c) => c.request.stepIndex)).toEqual([0, 1]);
    expect(creates.map((c) => c.request.requests.length)).toEqual([2, 2]);

    // Step 1 is built from the Step 0 replies, and only after Step 0 ended and was written down.
    const step1 = creates[1]?.request.requests.map((r) => r.rendered.messages[0]?.content);
    expect(step1).toEqual(['Polish first A', 'Polish first B']);
    expect(client.pollsBeforeCreate[1]).toBeGreaterThanOrEqual(3);
    const stateAtStep1 = client.stateAtCreate[1] as { runRequests: { steps: { reply?: string }[] }[] };
    expect(stateAtStep1.runRequests.map((r) => r.steps[0]?.reply)).toEqual(['first A', 'first B']);

    // Polling used the 20 second interval, injected, with no real wait.
    expect(clock.sleeps.length).toBeGreaterThan(0);
    expect(new Set(clock.sleeps)).toEqual(new Set([20_000]));

    // Only the Final_Step reply is stored and recorded.
    expect(store.writes).toEqual(['FINAL A', 'FINAL B']);
    expect(db.runs.map((r) => r.id)).toEqual([RUN_A, RUN_B]);
    const [runA] = db.runs;
    expect(runA).toMatchObject({
      status: 'ok',
      output_hash: sha256Hex('FINAL A'),
      output_s3_key: `outputs/${sha256Hex('FINAL A')}.txt`,
      envelope_hash: ENVELOPE_HASH,
      model: 'claude-sonnet-5-5',
      effort: 'medium',
      harness_ref: computeHarnessRef(twoStep),
      input_tokens: 300,
      output_tokens: 130,
    });
    expect(runA?.wall_seconds).toMatch(/^\d+\.\d{3}$/);

    // The ledger amount is the sum of the Step costs at the Batch_Rate; one settled settlement each.
    expect(db.ledger.map((l) => l.amount_micro_usd)).toEqual([
      batchCost(s0a) + batchCost(s1a),
      batchCost(s0b) + batchCost(s1b),
    ]);
    expect(db.ledger.every((l) => l.environment === 'test')).toBe(true);
    expect(db.settlements.map((s) => s.state)).toEqual(['settled', 'settled']);
    expect(db.reservations.map((r) => r.amount_micro_usd)).toEqual([TWO_STEP_RUN_WORST_CASE, TWO_STEP_RUN_WORST_CASE]);
    expect(result.result.recorded).toEqual([RUN_A, RUN_B]);

    // No task text reaches the state file.
    expect(readFileSync(statePath, 'utf8')).not.toContain('task one');
  });

  it('records a refusal as model-refused with the exact text and does not retry', async () => {
    const text = '  I cannot help with that.\n ';
    const client = new FakeModelClient({
      countTokens: COUNT,
      outcomes: { [RUN_A]: [{ kind: 'refused', text, usage: usage(10, 5) }] },
    });
    await runCommand(deps(client), input(manifestOf([oneStep], ['t'])));
    expect(store.writes).toEqual([text]);
    expect(db.runs[0]).toMatchObject({ status: 'model-refused', output_hash: sha256Hex(text) });
    expect(client.calls.filter((c) => c.kind === 'createStepBatch')).toHaveLength(1);
    expect(db.ledger[0]?.amount_micro_usd).toBe(batchCost(usage(10, 5)));
  });

  it('records upstream-error with the last reply and the real cost when a later Step fails', async () => {
    const s0 = usage(100, 50);
    const client = new FakeModelClient({
      countTokens: COUNT,
      outcomes: {
        [RUN_A]: [ok('first', s0), { kind: 'failed', reason: 'errored', usage: usage(0, 0) }],
      },
    });
    await runCommand(deps(client), input(manifestOf([twoStep], ['t'])));
    expect(db.runs[0]).toMatchObject({ status: 'upstream-error', output_hash: sha256Hex('first') });
    expect(store.writes).toEqual(['first']);
    expect(db.ledger[0]?.amount_micro_usd).toBe(batchCost(s0));
    expect(db.settlements[0]?.state).toBe('settled');
  });

  it('releases the Reservation and records no run when nothing was billed', async () => {
    const client = new FakeModelClient({
      countTokens: COUNT,
      outcomes: { [RUN_A]: [{ kind: 'failed', reason: 'expired', usage: usage(0, 0) }] },
    });
    await runCommand(deps(client), input(manifestOf([twoStep], ['t'])));
    expect(db.runs).toHaveLength(0);
    expect(db.ledger).toHaveLength(0);
    expect(store.writes).toEqual([]);
    expect(db.settlements.map((s) => s.state)).toEqual(['released']);
    // Step 1 was never submitted for a run that ended at Step 0.
    expect(client.calls.filter((c) => c.kind === 'createStepBatch')).toHaveLength(1);
  });

  it('makes exactly one create call when the provider rejects it, and settles the affected runs', async () => {
    const client = new FakeModelClient({
      countTokens: COUNT,
      outcomes: {},
      createStepBatchError: () => new ProviderRejectedError(),
    });
    await expect(runCommand(deps(client), input(manifestOf([twoStep], ['t'])))).rejects.toBeInstanceOf(
      BatchCreateFailedError,
    );
    expect(client.calls.filter((c) => c.kind === 'createStepBatch')).toHaveLength(1);
    expect(client.calls.filter((c) => c.kind === 'pollBatch')).toHaveLength(0);
    expect(db.runs).toHaveLength(0);
    expect(db.settlements.map((s) => s.state)).toEqual(['released']);
  });

  it('keeps reservations open and the state current when the Wait_Limit is reached', async () => {
    const client = new FakeModelClient({
      countTokens: COUNT,
      pollsBeforeEnd: 10_000,
      outcomes: { [RUN_A]: [ok('x', usage(1, 1))] },
    });
    await expect(
      runCommand(deps(client), input(manifestOf([oneStep], ['t']), { maxWaitMinutes: 1 })),
    ).rejects.toBeInstanceOf(BatchStillInProgressError);
    expect(clock.sleeps).toEqual([20_000, 20_000, 20_000]);
    expect(db.settlements).toHaveLength(0);
    expect(db.reservations).toHaveLength(1);
    expect(db.runs).toHaveLength(0);
    const state = JSON.parse(readFileSync(statePath, 'utf8')) as { batches: { stepIndex: number; batchId?: string }[] };
    expect(state.batches).toEqual([{ stepIndex: 0, createStarted: true, batchId: 'fake_batch_1' }]);
  });

  it('sends nothing and releases earlier reservations when one reservation would pass the cap', async () => {
    db = new InMemoryBudgetDb();
    db.seedCap(CAP_ID, 15_000n); // one run of 10,200 fits, two do not
    const client = new FakeModelClient({ countTokens: COUNT, outcomes: {} });
    await expect(runCommand(deps(client), input(manifestOf([oneStep], ['a', 'b', 'c'])))).rejects.toBeInstanceOf(
      BudgetExceededError,
    );
    expect(client.billableCallCount()).toBe(0);
    expect(db.runs).toHaveLength(0);
    expect(db.settlements.every((s) => s.state === 'released')).toBe(true);
    expect(db.settlements).toHaveLength(db.reservations.length);
    expect(existsSync(statePath)).toBe(false);
  });

  it('refuses to start without RUNNER_ENVIRONMENT, without --state, or over an existing state file', async () => {
    const client = new FakeModelClient({ countTokens: COUNT, outcomes: {} });
    const manifest = manifestOf([oneStep], ['t']);
    await expect(runCommand(deps(client, {}), input(manifest))).rejects.toBeInstanceOf(MissingEnvironmentError);
    const { statePath: _omit, ...withoutState } = input(manifest);
    await expect(runCommand(deps(client), withoutState)).rejects.toBeInstanceOf(CliUsageError);
    expect(client.calls).toHaveLength(0);
    expect(db.reservations).toHaveLength(0);

    const scripted = new FakeModelClient({ countTokens: COUNT, outcomes: { [RUN_A]: [ok('x', usage(1, 1))] } });
    await runCommand(deps(scripted), input(manifest));
    await expect(runCommand(deps(client), input(manifest))).rejects.toBeInstanceOf(StateFileInvalidError);
    expect(client.calls).toHaveLength(0);
  });

  it('refuses a state path inside the repo before any call', async () => {
    const client = new FakeModelClient({ countTokens: COUNT, outcomes: {} });
    await expect(
      runCommand(deps(client), input(manifestOf([oneStep], ['t']), { statePath: join(repoRoot, 'state.json') })),
    ).rejects.toThrow();
    expect(client.calls).toHaveLength(0);
  });
});

describe('--direct', () => {
  it('refuses more than 2 run requests before any call', async () => {
    const client = new FakeModelClient({ countTokens: COUNT, outcomes: {} });
    const manifest = manifestOf([oneStep], ['a', 'b', 'c']);
    await expect(runCommand(deps(client), input(manifest, { direct: true }))).rejects.toBeInstanceOf(
      DirectModeOverflowError,
    );
    await expect(runCommand(deps(client), input(manifest, { direct: true, live: false }))).rejects.toBeInstanceOf(
      DirectModeOverflowError,
    );
    expect(client.calls).toHaveLength(0);
    expect(db.reservations).toHaveLength(0);
  });

  it('without --live runs Plan_Mode and makes no billable call', async () => {
    const client = new FakeModelClient({ countTokens: COUNT, outcomes: {} });
    const before = db.snapshot();
    const result = await runCommand(deps(client), input(manifestOf([oneStep], ['a', 'b']), { direct: true, live: false }));
    expect(result.mode).toBe('plan');
    expect(client.billableCallCount()).toBe(0);
    expect(client.countTokensCallCount()).toBeGreaterThan(0);
    expect(db.snapshot()).toBe(before);
    expect(existsSync(statePath)).toBe(false);
  });

  it('with --live sends each Step through sendDirect, priced at the Standard_Rate', async () => {
    const u = usage(100, 50);
    const client = new FakeModelClient({
      countTokens: COUNT,
      outcomes: { [RUN_A]: [ok('first', u), ok('FINAL', u)] },
    });
    await runCommand(deps(client), input(manifestOf([twoStep], ['t']), { direct: true }));
    expect(client.calls.filter((c) => c.kind === 'sendDirect')).toHaveLength(2);
    expect(client.calls.filter((c) => c.kind === 'createStepBatch')).toHaveLength(0);
    expect(db.ledger[0]?.amount_micro_usd).toBe(2n * standardCost(u));
    expect(store.writes).toEqual(['FINAL']);
  });
});

describe('plan mode', () => {
  it('reserves the previous max_tokens once per {{previous}} occurrence', async () => {
    const several: WorkflowDefinition = {
      steps: [
        { system: '', user: '{{task}}' },
        { system: '', user: '{{previous}} and {{previous}} and {{previous}}' },
      ],
    };
    const client = new FakeModelClient({ countTokens: COUNT, outcomes: {} });
    const result = await runCommand(deps(client), input(manifestOf([several], ['t']), { live: false, includeBaseline: false }));
    if (result.mode !== 'plan') throw new Error('expected plan mode');
    // Step 0: 100 input, 1000 output. Step 1: (100 + 3 * 1000) input, 1000 output.
    expect(result.report.totalWorstCaseMicroUsd).toBe(FIRST_STEP_WORST_CASE + (6_200n + 10_000n));
  });

  it('prints counts, the total worst case, spend and the remaining cap, and writes nothing', async () => {
    db.seedLedger(1_000n);
    const client = new FakeModelClient({ countTokens: COUNT, outcomes: {} });
    const before = db.snapshot();
    const result = await runCommand(deps(client), input(manifestOf([twoStep, oneStep], ['a', 'b']), { live: false }));
    if (result.mode !== 'plan') throw new Error('expected plan mode');
    expect(result.report).toMatchObject({ stepBatchCount: 2, runRequestCount: 4 });
    expect(result.report.totalWorstCaseMicroUsd).toBe(
      2n * TWO_STEP_RUN_WORST_CASE + 2n * FIRST_STEP_WORST_CASE,
    );
    expect(printed.join('\n')).toContain('run requests: 4');
    expect(printed.join('\n')).toContain('current spend: 1000 micro-USD');
    expect(client.billableCallCount()).toBe(0);
    expect(db.snapshot()).toBe(before);
    expect(db.transactionCount).toBe(0);
    expect(store.writes).toEqual([]);
  });
});
