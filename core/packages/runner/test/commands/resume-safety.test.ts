import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { assertReservationsOpen } from '../../src/budget/reservation-check';
import { collectCommand, type CollectDeps, type CollectInput } from '../../src/commands/collect';
import { runCommand, type RunDeps, type RunInput } from '../../src/commands/run';
import type { LoopClock } from '../../src/commands/run-loop';
import { release, reserve } from '../../src/budget/ledger';
import type { EnvelopeDb } from '../../src/envelope/load';
import {
  ReconciliationRequiredError,
  StateFileInvalidError,
  StateMismatchError,
} from '../../src/errors';
import { sha256Hex } from '../../src/hash';
import { computeHarnessRef, type WorkflowDefinition } from '../../src/manifest/harness-ref';
import type { Manifest } from '../../src/manifest/load';
import type { RunPlanDb } from '../../src/manifest/validate';
import { FakeModelClient, type FakeScript } from '../../src/model-client/fake-client';
import { ProviderRejectedError } from '../../src/model-client/types';
import type { RunOutcome, TokenUsage } from '../../src/model-client/types';
import type { OutputStore } from '../../src/output-store/types';
import { computeCost } from '../../src/pricing/cost';
import { lookupRate } from '../../src/pricing/rate-table';
import type { StateFile, StepResult } from '../../src/state/schema';
import { readStateFile, writeStateFile } from '../../src/state/store';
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
const TEST_ENV = { RUNNER_ENVIRONMENT: 'test' };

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
const rate = lookupRate('claude-sonnet-5-5');

function manifestOf(definition: WorkflowDefinition, tasks: readonly string[]): Manifest {
  return {
    manifestHash: sha256Hex('manifest'),
    definitions: [{ file: 'wf0.json', definition, harnessRef: computeHarnessRef(definition) }],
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
  readonly objects = new Map<string, string>();
  async write(text: string, hash: string): Promise<{ key: string }> {
    const key = `outputs/${hash}.txt`;
    this.objects.set(key, text);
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

const COUNT = (): number => 100;

let dir: string;
let repoRoot: string;
let statePath: string;
let db: InMemoryBudgetDb;
let store: MemoryStore;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'runner-resume-safety-'));
  repoRoot = join(dir, 'repo');
  statePath = join(dir, 'state', 'run.json');
  db = new InMemoryBudgetDb();
  db.seedCap(CAP_ID, 50_000_000n);
  store = new MemoryStore();
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function runDeps(client: FakeModelClient, ids: readonly string[] = [RUN_A, RUN_B]): RunDeps {
  let n = 0;
  return {
    client,
    planDb,
    envelopeDb,
    budgetDb: db,
    outputStore: store,
    clock: fakeClock(),
    tx: { env: TEST_ENV },
    print: () => undefined,
    newRunId: () => ids[n++] as string,
  };
}

function runInput(manifest: Manifest, overrides: Partial<RunInput> = {}): RunInput {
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

function collectDeps(client: FakeModelClient): CollectDeps {
  return {
    client,
    planDb,
    envelopeDb,
    budgetDb: db,
    outputStore: store,
    clock: fakeClock(),
    tx: { env: TEST_ENV },
    print: () => undefined,
  };
}

function collectInput(manifest: Manifest, overrides: Partial<CollectInput> = {}): CollectInput {
  return { statePath, repoRoot, manifest, includeBaseline: false, ...overrides };
}

const stepOk = (stepIndex: number, mode: 'batch' | 'direct', reply: string, u: TokenUsage): StepResult => ({
  stepIndex,
  mode,
  outcome: 'ok',
  reply,
  usage: u,
  elapsedSeconds: 1,
});

interface SeedRun {
  readonly runId: string;
  readonly task: string;
  readonly steps?: readonly StepResult[];
  readonly stepCount?: number;
  readonly definition?: WorkflowDefinition;
}

/** Reserves as `run --live` would, then writes a State_File for the given runs. */
async function seedState(runs: readonly SeedRun[], patch: Partial<StateFile> = {}): Promise<StateFile> {
  const runRequests = [];
  for (const run of runs) {
    const { reservationId } = await reserve(db, CAP_ID, 24_400n);
    runRequests.push({
      runId: run.runId,
      reservationId,
      taskCommitment: sha256Hex(run.task),
      harnessRef: computeHarnessRef(run.definition ?? twoStep),
      stepCount: run.stepCount ?? 2,
      steps: [...(run.steps ?? [])],
    });
  }
  const state: StateFile = {
    version: 1,
    manifestHash: sha256Hex('manifest'),
    envelopeHash: ENVELOPE_HASH,
    runRequests,
    batches: [],
    ...patch,
  };
  await writeStateFile(statePath, state, repoRoot);
  return state;
}

function newClient(script: Partial<FakeScript> = {}): FakeModelClient {
  return new FakeModelClient({ countTokens: COUNT, outcomes: {}, ...script });
}

describe('an ambiguous batch create', () => {
  it('keeps every reservation open, writes "needs reconciliation" and stops', async () => {
    const client = newClient({ createStepBatchError: () => new Error('connection reset') });
    await expect(runCommand(runDeps(client), runInput(manifestOf(twoStep, ['a', 'b'])))).rejects.toBeInstanceOf(
      ReconciliationRequiredError,
    );
    expect(client.calls.filter((c) => c.kind === 'createStepBatch')).toHaveLength(1);
    expect(db.reservations).toHaveLength(2);
    expect(db.settlements).toHaveLength(0);
    expect(db.runs).toHaveLength(0);
    const state = JSON.parse(readFileSync(statePath, 'utf8')) as StateFile;
    expect(state.batches).toEqual([{ stepIndex: 0, createStarted: true, needsReconciliation: true }]);
    expect(state.runRequests.every((r) => r.steps.length === 0)).toBe(true);
  });

  it('is refused on resume, with no new call and no release', async () => {
    const first = newClient({ createStepBatchError: () => new Error('timeout') });
    const manifest = manifestOf(twoStep, ['a']);
    await expect(runCommand(runDeps(first), runInput(manifest))).rejects.toBeInstanceOf(ReconciliationRequiredError);
    const stateText = readFileSync(statePath, 'utf8');

    const second = newClient();
    await expect(collectCommand(collectDeps(second), collectInput(manifest))).rejects.toBeInstanceOf(
      ReconciliationRequiredError,
    );
    await expect(
      collectCommand(collectDeps(second), collectInput(manifest, { direct: true })),
    ).rejects.toBeInstanceOf(ReconciliationRequiredError);
    expect(second.calls).toHaveLength(0);
    expect(db.settlements).toHaveLength(0);
    expect(readFileSync(statePath, 'utf8')).toBe(stateText);
  });

  it('releases only when the provider confirms a rejection', async () => {
    const client = newClient({ createStepBatchError: () => new ProviderRejectedError() });
    await expect(runCommand(runDeps(client), runInput(manifestOf(twoStep, ['a'])))).rejects.toThrow(
      /rejected/,
    );
    expect(db.settlements.map((s) => s.state)).toEqual(['released']);
    expect(db.runs).toHaveLength(0);
  });
});

describe('a direct send', () => {
  it('is on disk before the call is made', async () => {
    let seen: StateFile | undefined;
    const client = newClient({
      outcomes: { [RUN_A]: [ok('only', usage(10, 5))] },
      sendDirectError: () => {
        seen = JSON.parse(readFileSync(statePath, 'utf8')) as StateFile;
        return undefined;
      },
    });
    await runCommand(runDeps(client), runInput(manifestOf(oneStep, ['a']), { direct: true }));
    expect(seen?.runRequests[0]?.pendingDirectStep).toBe(0);
    const after = await readStateFile(statePath, repoRoot);
    expect(after.runRequests[0]?.pendingDirectStep).toBeUndefined();
    expect(after.runRequests[0]?.steps[0]).toMatchObject({ mode: 'direct', stepIndex: 0 });
  });

  it('with no answer keeps the reservation open and is refused on resume without a second send', async () => {
    const manifest = manifestOf(oneStep, ['a']);
    const first = newClient({ sendDirectError: () => new Error('socket hang up') });
    await expect(runCommand(runDeps(first), runInput(manifest, { direct: true }))).rejects.toBeInstanceOf(
      ReconciliationRequiredError,
    );
    expect(db.settlements).toHaveLength(0);
    const state = await readStateFile(statePath, repoRoot);
    expect(state.runRequests[0]?.pendingDirectStep).toBe(0);

    const second = newClient({ outcomes: { [RUN_A]: [ok('x', usage(1, 1))] } });
    await expect(
      collectCommand(collectDeps(second), collectInput(manifest, { direct: true })),
    ).rejects.toBeInstanceOf(ReconciliationRequiredError);
    expect(second.calls).toHaveLength(0);
    expect(db.settlements).toHaveLength(0);
  });

  it('releases the reservation when the provider confirms a rejection', async () => {
    const client = newClient({ sendDirectError: () => new ProviderRejectedError() });
    const result = await runCommand(
      runDeps(client),
      runInput(manifestOf(oneStep, ['a']), { direct: true }),
    );
    expect(result.mode === 'live' ? result.result.released : []).toEqual([RUN_A]);
    expect(db.settlements.map((s) => s.state)).toEqual(['released']);
    expect(db.runs).toHaveLength(0);
  });
});

describe('resume identity', () => {
  it('matches runs by task commitment and harness_ref, not by position', async () => {
    const s0a = usage(100, 50);
    const s0b = usage(110, 60);
    await seedState([
      { runId: RUN_A, task: 'task A', steps: [stepOk(0, 'batch', 'first A', s0a)] },
      { runId: RUN_B, task: 'task B', steps: [stepOk(0, 'batch', 'first B', s0b)] },
    ], { batches: [{ stepIndex: 0, createStarted: true, batchId: 'old' }] });
    const client = newClient({
      outcomes: { [RUN_A]: [ok('FINAL A', usage(5, 5))], [RUN_B]: [ok('FINAL B', usage(6, 6))] },
    });
    // The manifest lists the tasks in the opposite order to the state file.
    await collectCommand(collectDeps(client), collectInput(manifestOf(twoStep, ['task B', 'task A'])));

    const create = client.calls.find((c) => c.kind === 'createStepBatch');
    const contents = new Map(
      (create?.kind === 'createStepBatch' ? create.request.requests : []).map((r) => [r.requestId, r.rendered.messages[0]?.content]),
    );
    expect(contents.get(RUN_A)).toBe('Polish first A');
    expect(contents.get(RUN_B)).toBe('Polish first B');
    const rows = new Map(db.runs.map((r) => [r.id, r]));
    expect(rows.get(RUN_A)?.task_id).toBe(`task-${sha256Hex('task A').slice(0, 8)}`);
    expect(rows.get(RUN_B)?.task_id).toBe(`task-${sha256Hex('task B').slice(0, 8)}`);
    expect(rows.get(RUN_A)?.output_hash).toBe(sha256Hex('FINAL A'));
  });

  it('refuses a task commitment the manifest does not hold, before any call', async () => {
    await seedState([{ runId: RUN_A, task: 'task A' }]);
    const client = newClient();
    await expect(
      collectCommand(collectDeps(client), collectInput(manifestOf(twoStep, ['another task']))),
    ).rejects.toBeInstanceOf(StateMismatchError);
    expect(client.calls).toHaveLength(0);
    expect(db.settlements).toHaveLength(0);
  });

  it('refuses a harness_ref the manifest does not hold, before any call', async () => {
    await seedState([{ runId: RUN_A, task: 'task A', definition: oneStep, stepCount: 1 }]);
    const client = newClient();
    await expect(
      collectCommand(collectDeps(client), collectInput(manifestOf(twoStep, ['task A']))),
    ).rejects.toBeInstanceOf(StateMismatchError);
    expect(client.calls).toHaveLength(0);
  });

  it('refuses a manifest with an extra task', async () => {
    await seedState([{ runId: RUN_A, task: 'task A' }]);
    const client = newClient();
    await expect(
      collectCommand(collectDeps(client), collectInput(manifestOf(twoStep, ['task A', 'task B']))),
    ).rejects.toBeInstanceOf(StateMismatchError);
    expect(client.calls).toHaveLength(0);
  });

  it('refuses a state file that lacks either identity', async () => {
    const state = await seedState([{ runId: RUN_A, task: 'task A' }]);
    for (const field of ['taskCommitment', 'harnessRef'] as const) {
      const copy = JSON.parse(JSON.stringify(state)) as { runRequests: Record<string, unknown>[] };
      delete copy.runRequests[0]?.[field];
      writeFileSync(statePath, JSON.stringify(copy));
      const client = newClient();
      await expect(
        collectCommand(collectDeps(client), collectInput(manifestOf(twoStep, ['task A']))),
      ).rejects.toBeInstanceOf(StateFileInvalidError);
      expect(client.calls).toHaveLength(0);
    }
  });

  it('refuses a plan where two runs share one identity, before any reservation', async () => {
    const dup: Manifest = {
      manifestHash: sha256Hex('manifest'),
      definitions: [{ file: 'wf0.json', definition: twoStep, harnessRef: computeHarnessRef(twoStep) }],
      tasks: [
        { file: 't0.txt', text: 'same', commitment: sha256Hex('same') },
        { file: 't1.txt', text: 'same', commitment: sha256Hex('same') },
      ],
    };
    const client = newClient();
    await expect(runCommand(runDeps(client), runInput(dup))).rejects.toThrow(/share one task commitment/);
    expect(db.reservations).toHaveLength(0);
    expect(client.billableCallCount()).toBe(0);
  });
});

describe('billing mode on resume', () => {
  it('prices direct steps at the Standard_Rate from the recorded mode', async () => {
    const s0 = usage(100, 50);
    const s1 = usage(200, 80);
    await seedState([
      { runId: RUN_A, task: 'task A', steps: [stepOk(0, 'direct', 'first', s0), stepOk(1, 'direct', 'FINAL', s1)] },
    ]);
    const client = newClient();
    await collectCommand(collectDeps(client), collectInput(manifestOf(twoStep, ['task A']), { direct: true }));
    expect(client.calls).toHaveLength(0);
    expect(db.ledger.map((l) => l.amount_micro_usd)).toEqual([
      computeCost(s0, rate, 'standard') + computeCost(s1, rate, 'standard'),
    ]);
  });

  it('prices batch steps at the Batch_Rate from the recorded mode', async () => {
    const s0 = usage(100, 50);
    const s1 = usage(200, 80);
    await seedState([
      { runId: RUN_A, task: 'task A', steps: [stepOk(0, 'batch', 'first', s0), stepOk(1, 'batch', 'FINAL', s1)] },
    ]);
    await collectCommand(collectDeps(newClient()), collectInput(manifestOf(twoStep, ['task A'])));
    expect(db.ledger.map((l) => l.amount_micro_usd)).toEqual([
      computeCost(s0, rate, 'batch') + computeCost(s1, rate, 'batch'),
    ]);
  });

  it('refuses --direct over a state with batch attempts, and no --direct over direct attempts', async () => {
    const manifest = manifestOf(twoStep, ['task A']);
    await seedState([{ runId: RUN_A, task: 'task A', steps: [stepOk(0, 'batch', 'first', usage(1, 1))] }], {
      batches: [{ stepIndex: 0, createStarted: true, batchId: 'saved_batch' }],
    });
    const client = newClient({ outcomes: { [RUN_A]: [ok('x', usage(1, 1))] } });
    await expect(
      collectCommand(collectDeps(client), collectInput(manifest, { direct: true })),
    ).rejects.toBeInstanceOf(StateMismatchError);
    expect(client.calls).toHaveLength(0);

    rmSync(statePath, { force: true });
    await seedState([{ runId: RUN_A, task: 'task A', steps: [stepOk(0, 'direct', 'first', usage(1, 1))] }]);
    await expect(collectCommand(collectDeps(client), collectInput(manifest))).rejects.toBeInstanceOf(
      StateMismatchError,
    );
    expect(client.calls).toHaveLength(0);
  });

  it('refuses a state that mixes batch and direct attempts', async () => {
    await seedState([
      { runId: RUN_A, task: 'task A', steps: [stepOk(0, 'batch', 'first', usage(1, 1))] },
      { runId: RUN_B, task: 'task B', steps: [stepOk(0, 'direct', 'first', usage(1, 1))] },
    ]);
    const client = newClient();
    await expect(
      collectCommand(collectDeps(client), collectInput(manifestOf(twoStep, ['task A', 'task B']))),
    ).rejects.toBeInstanceOf(StateMismatchError);
    expect(client.calls).toHaveLength(0);
  });

  it('polls a saved batch id and never creates or sends again', async () => {
    const manifest = manifestOf(oneStep, ['task A']);
    const client = newClient({ pollsBeforeEnd: 3, outcomes: { [RUN_A]: [ok('FINAL', usage(10, 5))] } });
    await expect(
      runCommand(runDeps(client), runInput(manifest, { maxWaitMinutes: 0.01 })),
    ).rejects.toThrow(/has not ended/);
    const creates = client.calls.filter((c) => c.kind === 'createStepBatch').length;

    await collectCommand(collectDeps(client), collectInput(manifest));

    expect(client.calls.filter((c) => c.kind === 'createStepBatch')).toHaveLength(creates);
    expect(client.calls.some((c) => c.kind === 'sendDirect')).toBe(false);
    expect(client.calls.filter((c) => c.kind === 'pollBatch').every((c) => c.batchId === 'fake_batch_1')).toBe(true);
    expect(db.runs).toHaveLength(1);
  });
});

describe('the reservation is checked before any paid call', () => {
  it('refuses a reservation that does not exist in this database', async () => {
    const state = await seedState([{ runId: RUN_A, task: 'task A', steps: [stepOk(0, 'batch', 'first', usage(1, 1))] }]);
    const foreign: StateFile = {
      ...state,
      runRequests: state.runRequests.map((r) => ({ ...r, reservationId: randomUUID() })),
    };
    await writeStateFile(statePath, foreign, repoRoot);
    const client = newClient({ outcomes: { [RUN_A]: [ok('x', usage(1, 1))] } });
    await expect(
      collectCommand(collectDeps(client), collectInput(manifestOf(twoStep, ['task A']))),
    ).rejects.toThrow(/no reservation row in this database/);
    expect(client.calls).toHaveLength(0);
    expect(db.settlements).toHaveLength(0);
  });

  it('refuses a reservation that already has a settlement', async () => {
    // collect skips a settled run itself, so this guards the check on its own.
    const state = await seedState([{ runId: RUN_A, task: 'task A' }]);
    await release(db, state.runRequests[0]?.reservationId as string);
    await expect(assertReservationsOpen(db, state.runRequests)).rejects.toThrow(/is not open/);
  });

  it('refuses two run requests that name one reservation', async () => {
    const { reservationId } = await reserve(db, CAP_ID, 100n);
    const base = { stepCount: 1, steps: [], taskCommitment: 'c'.repeat(64), harnessRef: 'd'.repeat(64) };
    await expect(
      assertReservationsOpen(db, [
        { ...base, runId: RUN_A, reservationId },
        { ...base, runId: RUN_B, reservationId },
      ]),
    ).rejects.toBeInstanceOf(StateMismatchError);
  });

  it('accepts open reservations and writes nothing', async () => {
    const state = await seedState([{ runId: RUN_A, task: 'task A' }]);
    const before = db.snapshot();
    await assertReservationsOpen(db, state.runRequests);
    expect(db.snapshot()).toBe(before);
  });
});
