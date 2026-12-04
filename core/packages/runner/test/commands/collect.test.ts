import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { collectCommand, type CollectDeps, type CollectInput } from '../../src/commands/collect';
import { runCommand, type RunDeps } from '../../src/commands/run';
import type { LoopClock } from '../../src/commands/run-loop';
import { reserveWithRetry } from '../../src/db/transactions';
import type { EnvelopeDb } from '../../src/envelope/load';
import {
  BatchStillInProgressError,
  CliUsageError,
  StateFileInvalidError,
  StateMismatchError,
} from '../../src/errors';
import { sha256Hex } from '../../src/hash';
import { computeHarnessRef, type WorkflowDefinition } from '../../src/manifest/harness-ref';
import type { Manifest } from '../../src/manifest/load';
import type { RunPlanDb } from '../../src/manifest/validate';
import { FakeModelClient } from '../../src/model-client/fake-client';
import type { RunOutcome, TokenUsage } from '../../src/model-client/types';
import type { OutputStore } from '../../src/output-store/types';
import { computeCost } from '../../src/pricing/cost';
import { lookupRate } from '../../src/pricing/rate-table';
import type { StateFile, StepResult } from '../../src/state/schema';
import { writeStateFile } from '../../src/state/store';
import { InMemoryBudgetDb } from '../helpers/in-memory-budget-db';

const CAP_ID = '00000000-0000-4000-8000-0000000000c0';
const ENVELOPE_HASH = 'e'.repeat(64);
const envelope = {
  model: 'claude-sonnet-5-5',
  effort: 'medium',
  max_tokens: 1000,
  output_instruction: 'Answer briefly.',
};
const RUN_A = '00000000-0000-4000-8000-000000000001';
const RUN_B = '00000000-0000-4000-8000-000000000002';

const twoStep: WorkflowDefinition = {
  steps: [
    { system: 'draft', user: 'Draft for {{task}}' },
    { system: 'polish', user: 'Polish {{previous}}' },
  ],
};

const usage = (inputTokens: number, outputTokens: number): TokenUsage => ({
  inputTokens,
  outputTokens,
  cacheWriteTokens: 0,
  cacheReadTokens: 0,
});
const ok = (text: string, u: TokenUsage): RunOutcome => ({ kind: 'ok', text, usage: u });
const batchCost = (u: TokenUsage): bigint => computeCost(u, lookupRate('claude-sonnet-5-5'), 'batch');
const stepOk = (stepIndex: number, reply: string, u: TokenUsage): StepResult => ({
  stepIndex,
  mode: 'batch',
  outcome: 'ok',
  reply,
  usage: u,
  elapsedSeconds: 1.5,
});

const manifest: Manifest = {
  manifestHash: sha256Hex('manifest'),
  definitions: [{ file: 'wf0.json', definition: twoStep, harnessRef: computeHarnessRef(twoStep) }],
  tasks: [{ file: 'task0.txt', text: 'task one', commitment: sha256Hex('task one') }],
};

const planDb: RunPlanDb = {
  findWorkflowVersionIdsByHarnessRef: async (ref) => [`wv-${ref.slice(0, 8)}`],
  findTaskIdsByCommitment: async (commitment) => [`task-${commitment.slice(0, 8)}`],
};
const envelopeDb: EnvelopeDb = {
  findEnvelopeByHash: async (hash) => (hash === ENVELOPE_HASH ? { envelope, arenaKind: 'arena-a' } : undefined),
};

class MemoryStore implements OutputStore {
  readonly objects = new Map<string, string>();
  writeCalls = 0;
  async write(text: string, hash: string): Promise<{ key: string }> {
    this.writeCalls += 1;
    const key = `outputs/${hash}.txt`;
    if (!this.objects.has(key)) this.objects.set(key, text);
    return { key };
  }
  async read(): Promise<string> {
    throw new Error('not used');
  }
}

function fakeClock(): LoopClock {
  let t = 0;
  return {
    now: () => t,
    sleep: async (ms) => {
      t += ms;
    },
  };
}

let dir: string;
let repoRoot: string;
let statePath: string;
let db: InMemoryBudgetDb;
let store: MemoryStore;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'runner-collect-'));
  repoRoot = join(dir, 'repo');
  statePath = join(dir, 'state', 'run.json');
  db = new InMemoryBudgetDb();
  db.seedCap(CAP_ID, 50_000_000n);
  store = new MemoryStore();
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const COUNT = (): number => 100;

function collectDeps(client: FakeModelClient, env: Record<string, string> = { RUNNER_ENVIRONMENT: 'test' }): CollectDeps {
  return {
    client,
    planDb,
    envelopeDb,
    budgetDb: db,
    outputStore: store,
    clock: fakeClock(),
    tx: { env },
    print: () => undefined,
  };
}

function collectInput(overrides: Partial<CollectInput> = {}): CollectInput {
  return { statePath, repoRoot, manifest, includeBaseline: false, ...overrides };
}

/** Reserves like `run --live` would and writes a State_File holding the given recorded Steps. */
async function seedState(
  runs: readonly { runId: string; steps: readonly StepResult[] }[],
  patch: Partial<StateFile> = {},
): Promise<StateFile> {
  const runRequests = [];
  for (const run of runs) {
    const { reservationId } = await reserveWithRetry(db, CAP_ID, 24_400n, { env: { RUNNER_ENVIRONMENT: 'test' } });
    runRequests.push({
      runId: run.runId,
      reservationId,
      taskCommitment: sha256Hex('task one'),
      harnessRef: computeHarnessRef(twoStep),
      stepCount: 2,
      steps: [...run.steps],
    });
  }
  const state: StateFile = {
    version: 1,
    manifestHash: manifest.manifestHash,
    envelopeHash: ENVELOPE_HASH,
    runRequests,
    batches: [],
    ...patch,
  };
  await writeStateFile(statePath, state, repoRoot);
  return state;
}

describe('collect --state', () => {
  it('after Step 0 creates no Step 0 batch and builds Step 1 from the recorded replies', async () => {
    const s0 = usage(100, 50);
    const s1 = usage(200, 80);
    await seedState([{ runId: RUN_A, steps: [stepOk(0, 'first A', s0)] }], {
      batches: [{ stepIndex: 0, createStarted: true, batchId: 'old_batch' }],
    });
    const client = new FakeModelClient({ countTokens: COUNT, outcomes: { [RUN_A]: [ok('FINAL A', s1)] } });

    const out = await collectCommand(collectDeps(client), collectInput());

    const creates = client.calls.filter((c) => c.kind === 'createStepBatch');
    expect(creates).toHaveLength(1);
    expect(creates[0]?.request.stepIndex).toBe(1);
    expect(creates[0]?.request.requests.map((r) => r.rendered.messages[0]?.content)).toEqual(['Polish first A']);
    expect(client.calls.some((c) => c.kind === 'pollBatch' && c.batchId === 'old_batch')).toBe(false);
    expect(out.result.recorded).toEqual([RUN_A]);
    expect([...store.objects.values()]).toEqual(['FINAL A']);
    expect(db.runs).toHaveLength(1);
    expect(db.runs[0]).toMatchObject({
      id: RUN_A,
      status: 'ok',
      output_hash: sha256Hex('FINAL A'),
      input_tokens: 300,
      output_tokens: 130,
      harness_ref: computeHarnessRef(twoStep),
    });
    expect(db.ledger.map((l) => l.amount_micro_usd)).toEqual([batchCost(s0) + batchCost(s1)]);
    expect(db.settlements.map((s) => s.state)).toEqual(['settled']);
  });

  it('polls a recorded batch by its id and creates no second batch for that Step', async () => {
    const u = usage(10, 5);
    const client = new FakeModelClient({
      countTokens: COUNT,
      pollsBeforeEnd: 5,
      outcomes: { [RUN_A]: [ok('x', u), ok('FINAL', u)] },
    });
    const deps: RunDeps = {
      client,
      planDb,
      envelopeDb,
      budgetDb: db,
      outputStore: store,
      clock: fakeClock(),
      tx: { env: { RUNNER_ENVIRONMENT: 'test' } },
      print: () => undefined,
      newRunId: () => RUN_A,
    };
    await expect(
      runCommand(deps, {
        manifest,
        envelopeHash: ENVELOPE_HASH,
        capRowId: CAP_ID,
        live: true,
        direct: false,
        statePath,
        repoRoot,
        maxWaitMinutes: 1,
        includeBaseline: false,
      }),
    ).rejects.toBeInstanceOf(BatchStillInProgressError);
    expect(db.runs).toHaveLength(0);

    await collectCommand(collectDeps(client), collectInput());

    const creates = client.calls.filter((c) => c.kind === 'createStepBatch');
    expect(creates.map((c) => c.request.stepIndex)).toEqual([0, 1]);
    expect(db.runs).toHaveLength(1);
    expect([...store.objects.values()]).toEqual(['FINAL']);
  });

  it('refuses a changed Manifest hash or Envelope hash and makes no call', async () => {
    await seedState([{ runId: RUN_A, steps: [] }]);
    const client = new FakeModelClient({ countTokens: COUNT, outcomes: {} });
    await expect(
      collectCommand(collectDeps(client), collectInput({ manifest: { ...manifest, manifestHash: 'f'.repeat(64) } })),
    ).rejects.toBeInstanceOf(StateMismatchError);
    await expect(
      collectCommand(collectDeps(client), collectInput({ envelopeHash: 'd'.repeat(64) })),
    ).rejects.toBeInstanceOf(StateMismatchError);
    expect(client.calls).toHaveLength(0);
    expect(db.settlements).toHaveLength(0);
  });

  it('refuses a missing or invalid State_File and makes no model call', async () => {
    const client = new FakeModelClient({ countTokens: COUNT, outcomes: {} });
    await expect(collectCommand(collectDeps(client), collectInput())).rejects.toBeInstanceOf(StateFileInvalidError);
    await seedState([{ runId: RUN_A, steps: [] }]);
    writeFileSync(statePath, '{"version":2}');
    await expect(collectCommand(collectDeps(client), collectInput())).rejects.toBeInstanceOf(StateFileInvalidError);
    expect(client.calls).toHaveLength(0);
  });

  it('needs the manifest when a run request still has work', async () => {
    await seedState([{ runId: RUN_A, steps: [stepOk(0, 'first', usage(1, 1))] }]);
    const client = new FakeModelClient({ countTokens: COUNT, outcomes: {} });
    const { manifest: _omit, ...withoutManifest } = collectInput();
    await expect(collectCommand(collectDeps(client), withoutManifest)).rejects.toBeInstanceOf(CliUsageError);
    expect(client.calls).toHaveLength(0);
  });

  it('completes the rows from the stored output and State_File usage after a crash, charging once', async () => {
    const s0 = usage(100, 50);
    const s1 = usage(200, 80);
    await seedState([{ runId: RUN_A, steps: [stepOk(0, 'first', s0), stepOk(1, 'FINAL', s1)] }], {
      batches: [
        { stepIndex: 0, createStarted: true, batchId: 'b0' },
        { stepIndex: 1, createStarted: true, batchId: 'b1' },
      ],
    });
    // The crash happened after the object was stored and before the transaction committed.
    await store.write('FINAL', sha256Hex('FINAL'));
    store.writeCalls = 0;
    const client = new FakeModelClient({ countTokens: COUNT, outcomes: {} });

    await collectCommand(collectDeps(client), collectInput());
    await collectCommand(collectDeps(client), collectInput());

    expect(client.calls).toHaveLength(0);
    expect(db.runs).toHaveLength(1);
    expect(db.ledger.map((l) => l.amount_micro_usd)).toEqual([batchCost(s0) + batchCost(s1)]);
    expect(db.settlements).toHaveLength(1);
    expect(store.objects.size).toBe(1);
    expect(store.writeCalls).toBe(1);
  });

  it('records nothing when a batch has not ended past the Wait_Limit, and creates no second batch', async () => {
    const u = usage(10, 5);
    const client = new FakeModelClient({
      countTokens: COUNT,
      pollsBeforeEnd: 10_000,
      outcomes: { [RUN_A]: [ok('x', u), ok('FINAL', u)] },
    });
    const runDeps: RunDeps = {
      client,
      planDb,
      envelopeDb,
      budgetDb: db,
      outputStore: store,
      clock: fakeClock(),
      tx: { env: { RUNNER_ENVIRONMENT: 'test' } },
      print: () => undefined,
      newRunId: () => RUN_A,
    };
    const base = {
      manifest,
      envelopeHash: ENVELOPE_HASH,
      capRowId: CAP_ID,
      live: true,
      direct: false,
      statePath,
      repoRoot,
      maxWaitMinutes: 1,
      includeBaseline: false,
    };
    await expect(runCommand(runDeps, base)).rejects.toBeInstanceOf(BatchStillInProgressError);
    const before = db.snapshot();
    const stateBefore = readFileSync(statePath, 'utf8');

    await expect(
      collectCommand(collectDeps(client), collectInput({ maxWaitMinutes: 1 })),
    ).rejects.toBeInstanceOf(BatchStillInProgressError);

    expect(db.snapshot()).toBe(before);
    expect(readFileSync(statePath, 'utf8')).toBe(stateBefore);
    expect(client.calls.filter((c) => c.kind === 'createStepBatch')).toHaveLength(1);
    expect(store.objects.size).toBe(0);
  });

  it('exits clean with no model call, no manifest and no change when every run is recorded', async () => {
    const u = usage(10, 5);
    const first = new FakeModelClient({
      countTokens: COUNT,
      outcomes: { [RUN_A]: [ok('x', u), ok('FINAL', u)] },
    });
    await runCommand(
      {
        client: first,
        planDb,
        envelopeDb,
        budgetDb: db,
        outputStore: store,
        clock: fakeClock(),
        tx: { env: { RUNNER_ENVIRONMENT: 'test' } },
        print: () => undefined,
        newRunId: () => RUN_A,
      },
      {
        manifest,
        envelopeHash: ENVELOPE_HASH,
        capRowId: CAP_ID,
        live: true,
        direct: false,
        statePath,
        repoRoot,
        includeBaseline: false,
      },
    );
    const snapshot = db.snapshot();
    const writes = store.writeCalls;
    const stateText = readFileSync(statePath, 'utf8');
    const client = new FakeModelClient({ countTokens: COUNT, outcomes: {} });
    const { manifest: _omit, ...withoutManifest } = collectInput();

    const out = await collectCommand(collectDeps(client), withoutManifest);

    expect(out.nothingToDo).toBe(true);
    expect(client.calls).toHaveLength(0);
    expect(db.snapshot()).toBe(snapshot);
    expect(store.writeCalls).toBe(writes);
    expect(readFileSync(statePath, 'utf8')).toBe(stateText);
  });

  it('releases a run that billed nothing and records no run row', async () => {
    await seedState([
      { runId: RUN_A, steps: [{ stepIndex: 0, mode: 'batch', outcome: 'failed', failReason: 'expired', usage: usage(0, 0), elapsedSeconds: 1 }] },
    ]);
    const client = new FakeModelClient({ countTokens: COUNT, outcomes: {} });
    await collectCommand(collectDeps(client), collectInput());
    expect(client.calls).toHaveLength(0);
    expect(db.runs).toHaveLength(0);
    expect(db.settlements.map((s) => s.state)).toEqual(['released']);
  });

  it('never writes ballots, ballot_reveals, evaluations or verdicts', () => {
    const source = readFileSync(join(__dirname, '../../src/commands/collect.ts'), 'utf8');
    for (const table of ['ballots', 'ballot_reveals', 'evaluations', 'verdicts']) {
      expect(source).not.toContain(table);
    }
  });
});
