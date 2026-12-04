import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import fc from 'fast-check';
import { afterAll, describe, expect, it } from 'vitest';
import { collectCommand } from '../../src/commands/collect';
import { runCommand } from '../../src/commands/run';
import { reserveWithRetry } from '../../src/db/transactions';
import type { EnvelopeDb } from '../../src/envelope/load';
import { sha256Hex } from '../../src/hash';
import { computeHarnessRef, type WorkflowDefinition } from '../../src/manifest/harness-ref';
import type { Manifest } from '../../src/manifest/load';
import type { RunPlanDb } from '../../src/manifest/validate';
import { FakeModelClient } from '../../src/model-client/fake-client';
import type { RunOutcome, TokenUsage } from '../../src/model-client/types';
import type { OutputStore } from '../../src/output-store/types';
import type { StateFile } from '../../src/state/schema';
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
const runId = (i: number): string => `00000000-0000-4000-8000-00000000000${i + 1}`;

const root = mkdtempSync(join(tmpdir(), 'runner-collect-prop-'));
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

const planDb: RunPlanDb = {
  findWorkflowVersionIdsByHarnessRef: async (ref) => [`wv-${ref.slice(0, 8)}`],
  findTaskIdsByCommitment: async (commitment) => [`task-${commitment.slice(0, 8)}`],
};
const envelopeDb: EnvelopeDb = {
  findEnvelopeByHash: async (hash) => (hash === ENVELOPE_HASH ? { envelope, arenaKind: 'arena-a' } : undefined),
};

/** Content-addressed store that records every write and any attempt to change an existing key. */
class RecordingStore implements OutputStore {
  readonly objects = new Map<string, string>();
  writeCalls = 0;
  overwrites = 0;
  async write(text: string, hash: string): Promise<{ key: string }> {
    this.writeCalls += 1;
    const key = `outputs/${hash}.txt`;
    const existing = this.objects.get(key);
    if (existing === undefined) this.objects.set(key, text);
    else if (existing !== text) this.overwrites += 1;
    return { key };
  }
  async read(): Promise<string> {
    throw new Error('not used');
  }
}

interface Scenario {
  readonly stepCount: number;
  /** replies[run][step] and usages[run][step]. */
  readonly replies: readonly (readonly string[])[];
  readonly usages: readonly (readonly TokenUsage[])[];
  /** Steps 0..interruptAt-1 are recorded in the State_File of the interrupted run. */
  readonly interruptAt: number;
  readonly collectTimes: number;
}

const textArb = fc
  .tuple(fc.constantFrom('', ' ', '\n', '\t '), fc.string({ maxLength: 12 }), fc.constantFrom('', '\n', ' é😀'))
  .map(([lead, body, tail]) => `${lead}${body}x${tail}`);
const usageArb: fc.Arbitrary<TokenUsage> = fc.record({
  inputTokens: fc.integer({ min: 1, max: 5000 }),
  outputTokens: fc.integer({ min: 1, max: 5000 }),
  cacheWriteTokens: fc.integer({ min: 0, max: 50 }),
  cacheReadTokens: fc.integer({ min: 0, max: 50 }),
});

const scenarioArb: fc.Arbitrary<Scenario> = fc
  .record({ stepCount: fc.integer({ min: 1, max: 3 }), runCount: fc.integer({ min: 1, max: 3 }) })
  .chain(({ stepCount, runCount }) =>
    fc.record({
      stepCount: fc.constant(stepCount),
      replies: fc.array(fc.array(textArb, { minLength: stepCount, maxLength: stepCount }), {
        minLength: runCount,
        maxLength: runCount,
      }),
      usages: fc.array(fc.array(usageArb, { minLength: stepCount, maxLength: stepCount }), {
        minLength: runCount,
        maxLength: runCount,
      }),
      interruptAt: fc.integer({ min: 0, max: stepCount }),
      collectTimes: fc.integer({ min: 1, max: 3 }),
    }),
  );

function definitionOf(stepCount: number): WorkflowDefinition {
  return {
    steps: Array.from({ length: stepCount }, (_, i) => ({
      system: `step ${i}`,
      user: i === 0 ? 'Do {{task}}' : 'Refine {{previous}}',
    })),
  };
}

function manifestOf(definition: WorkflowDefinition, runCount: number): Manifest {
  const tasks = Array.from({ length: runCount }, (_, i) => `task text ${i}`);
  return {
    manifestHash: sha256Hex(`manifest-${definition.steps.length}-${runCount}`),
    definitions: [{ file: 'wf0.json', definition, harnessRef: computeHarnessRef(definition) }],
    tasks: tasks.map((text, i) => ({ file: `task${i}.txt`, text, commitment: sha256Hex(text) })),
  };
}

function outcomesFrom(scenario: Scenario, from: number): Record<string, readonly RunOutcome[]> {
  const out: Record<string, readonly RunOutcome[]> = {};
  scenario.replies.forEach((replies, r) => {
    out[runId(r)] = replies.slice(from).map((text, s): RunOutcome => ({
      kind: 'ok',
      text,
      usage: scenario.usages[r]?.[from + s] as TokenUsage,
    }));
  });
  return out;
}

const clock = { now: () => 0, sleep: async (): Promise<void> => undefined };

function normalize(db: InMemoryBudgetDb): unknown {
  return {
    runs: db.runs.map(({ created_at: _created, ...rest }) => rest),
    ledger: db.ledger.map((l) => ({ run_id: l.run_id, amount: String(l.amount_micro_usd), env: l.environment })),
    settlements: db.settlements.map((s) => s.state),
    reservations: db.reservations.map((r) => String(r.amount_micro_usd)),
  };
}

describe('collect --state', () => {
  // Feature: model-runner, Property 4
  it('Feature: model-runner, Property 4: resume is idempotent, never resubmits a recorded step, and stores the exact text hash', async () => {
    let iteration = 0;
    await fc.assert(
      fc.asyncProperty(scenarioArb, async (scenario) => {
        iteration += 1;
        const runCount = scenario.replies.length;
        const definition = definitionOf(scenario.stepCount);
        const manifest = manifestOf(definition, runCount);
        const repoRoot = join(root, 'repo');
        const tx = { env: { RUNNER_ENVIRONMENT: 'test' } };
        let n = 0;

        // Reference: one uninterrupted run.
        const baseDb = new InMemoryBudgetDb();
        baseDb.seedCap(CAP_ID, 50_000_000n);
        const baseStore = new RecordingStore();
        await runCommand(
          {
            client: new FakeModelClient({ countTokens: () => 100, outcomes: outcomesFrom(scenario, 0) }),
            planDb,
            envelopeDb,
            budgetDb: baseDb,
            outputStore: baseStore,
            clock,
            tx,
            print: () => undefined,
            newRunId: () => runId(n++),
          },
          {
            manifest,
            envelopeHash: ENVELOPE_HASH,
            capRowId: CAP_ID,
            live: true,
            direct: false,
            statePath: join(root, `base-${iteration}`, 'run.json'),
            repoRoot,
            includeBaseline: false,
          },
        );

        // Interrupted run: the same reservations, and the Steps before the interruption recorded.
        const db = new InMemoryBudgetDb();
        db.seedCap(CAP_ID, 50_000_000n);
        const store = new RecordingStore();
        const statePath = join(root, `resume-${iteration}`, 'run.json');
        const runRequests = [];
        for (let r = 0; r < runCount; r += 1) {
          const amount = baseDb.reservations[r]?.amount_micro_usd as bigint;
          const { reservationId } = await reserveWithRetry(db, CAP_ID, amount, tx);
          runRequests.push({
            runId: runId(r),
            reservationId,
            taskCommitment: sha256Hex(`task text ${r}`),
            harnessRef: computeHarnessRef(definition),
            stepCount: scenario.stepCount,
            steps: Array.from({ length: scenario.interruptAt }, (_, s) => ({
              stepIndex: s,
              mode: 'batch' as const,
              outcome: 'ok' as const,
              reply: scenario.replies[r]?.[s] as string,
              usage: scenario.usages[r]?.[s] as TokenUsage,
              elapsedSeconds: 0,
            })),
          });
        }
        const state: StateFile = {
          version: 1,
          manifestHash: manifest.manifestHash,
          envelopeHash: ENVELOPE_HASH,
          runRequests,
          batches: Array.from({ length: scenario.interruptAt }, (_, s) => ({
            stepIndex: s,
            createStarted: true as const,
            batchId: `old_batch_${s}`,
          })),
        };
        await writeStateFile(statePath, state, repoRoot);

        const resumeClient = new FakeModelClient({
          countTokens: () => 100,
          outcomes: outcomesFrom(scenario, scenario.interruptAt),
        });
        const collect = (client: FakeModelClient) =>
          collectCommand(
            {
              client,
              planDb,
              envelopeDb,
              budgetDb: db,
              outputStore: store,
              clock,
              tx,
              print: () => undefined,
            },
            { statePath, repoRoot, manifest, includeBaseline: false },
          );

        await collect(resumeClient);

        // No batch create for a Step that already has results, and no poll of an old batch.
        const creates = resumeClient.calls.filter((c) => c.kind === 'createStepBatch');
        expect(creates.map((c) => c.request.stepIndex)).toEqual(
          Array.from({ length: scenario.stepCount - scenario.interruptAt }, (_, i) => scenario.interruptAt + i),
        );
        expect(resumeClient.calls.some((c) => c.kind === 'pollBatch' && c.batchId.startsWith('old_batch'))).toBe(
          false,
        );

        // Collect again, any number of times: nothing changes and no model call is made.
        const afterFirst = db.snapshot();
        const writesAfterFirst = store.writeCalls;
        for (let i = 1; i < scenario.collectTimes; i += 1) {
          const idle = new FakeModelClient({ outcomes: {} });
          const again = await collect(idle);
          expect(again.nothingToDo).toBe(true);
          expect(idle.calls).toHaveLength(0);
        }
        expect(db.snapshot()).toBe(afterFirst);
        expect(store.writeCalls).toBe(writesAfterFirst);
        expect(store.overwrites).toBe(0);

        // Same rows and objects as the uninterrupted run.
        expect(normalize(db)).toEqual(normalize(baseDb));
        expect(store.objects).toEqual(baseStore.objects);
        expect(db.runs).toHaveLength(runCount);
        expect(db.settlements).toHaveLength(runCount);

        // Only the Final_Step reply is stored, the ledger holds the summed cost once per run,
        // and the stored hash is sha256Hex of the exact text.
        db.runs.forEach((row, r) => {
          const finalText = scenario.replies[r]?.[scenario.stepCount - 1] as string;
          expect(row.output_hash).toBe(sha256Hex(finalText));
          expect(row.output_s3_key).toBe(`outputs/${sha256Hex(finalText)}.txt`);
          expect(store.objects.get(row.output_s3_key)).toBe(finalText);
          expect(sha256Hex(store.objects.get(row.output_s3_key) as string)).toBe(row.output_hash);
        });
        expect(db.ledger.filter((l) => l.run_id === runId(0))).toHaveLength(1);
      }),
      { numRuns: 100 },
    );
  });
});
