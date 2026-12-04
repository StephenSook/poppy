import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import fc from 'fast-check';
import { afterAll, describe, expect, it } from 'vitest';
import { runPlan } from '../../src/commands/plan';
import { runCommand, type RunDeps } from '../../src/commands/run';
import type { EnvelopeDb } from '../../src/envelope/load';
import { sha256Hex } from '../../src/hash';
import { computeHarnessRef, type WorkflowDefinition } from '../../src/manifest/harness-ref';
import type { Manifest } from '../../src/manifest/load';
import type { RunPlanDb } from '../../src/manifest/validate';
import { FakeModelClient } from '../../src/model-client/fake-client';
import type { OutputStore } from '../../src/output-store/types';
import { InMemoryBudgetDb } from '../helpers/in-memory-budget-db';

const CAP_ID = '00000000-0000-4000-8000-0000000000c0';
const ENVELOPE_HASH = 'e'.repeat(64);
const envelope = {
  model: 'claude-sonnet-5-5',
  effort: 'medium',
  max_tokens: 500,
  output_instruction: 'Answer briefly.',
};

const root = mkdtempSync(join(tmpdir(), 'runner-plan-prop-'));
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

class CountingStore implements OutputStore {
  touched = 0;
  async write(_text: string, hash: string): Promise<{ key: string }> {
    this.touched += 1;
    return { key: hash };
  }
  async read(): Promise<string> {
    this.touched += 1;
    return '';
  }
}

const words = fc.string({ minLength: 1, maxLength: 12 });

/** Step 0 never holds {{previous}} (it is refused there); later steps may. */
const definitionArb: fc.Arbitrary<WorkflowDefinition> = fc
  .tuple(
    words,
    fc.array(fc.tuple(words, words, fc.boolean()), { minLength: 0, maxLength: 2 }),
    fc.boolean(),
  )
  .map(([first, rest, useTask]) => ({
    steps: [
      { system: first, user: useTask ? `${first} {{task}}` : first },
      ...rest.map(([system, user, usePrevious]) => ({
        system,
        user: usePrevious ? `${user} {{previous}}` : user,
      })),
    ],
  }));

const manifestArb: fc.Arbitrary<{ manifest: Manifest; includeBaseline: boolean; directFlag: boolean }> = fc
  .record({
    definitions: fc.uniqueArray(definitionArb, { minLength: 1, maxLength: 3, selector: (d) => computeHarnessRef(d) }),
    tasks: fc.uniqueArray(words, { minLength: 1, maxLength: 3 }),
    includeBaseline: fc.boolean(),
    directFlag: fc.boolean(),
  })
  .map(({ definitions, tasks, includeBaseline, directFlag }) => ({
    includeBaseline,
    directFlag,
    manifest: {
      manifestHash: sha256Hex(JSON.stringify([definitions, tasks])),
      definitions: definitions.map((definition, i) => ({
        file: `wf${i}.json`,
        definition,
        harnessRef: computeHarnessRef(definition),
      })),
      tasks: tasks.map((text, i) => ({ file: `task${i}.txt`, text, commitment: sha256Hex(text) })),
    },
  }));

describe('plan mode', () => {
  // Feature: model-runner, Property 6
  it('Feature: model-runner, Property 6: plan mode makes no billable call and writes nothing', async () => {
    let iteration = 0;
    await fc.assert(
      fc.asyncProperty(manifestArb, fc.boolean(), async ({ manifest, includeBaseline, directFlag }, useRunCommand) => {
        iteration += 1;
        const statePath = join(root, `state-${iteration}`, 'run.json');
        const requestCount =
          (manifest.definitions.length + (includeBaseline ? 1 : 0)) * manifest.tasks.length;
        // A direct plan above 2 requests is refused by design, so only ask for direct when it fits.
        const direct = directFlag && requestCount <= 2;

        const db = new InMemoryBudgetDb();
        db.seedCap(CAP_ID, 50_000_000n);
        db.seedLedger(123n);
        const before = db.snapshot();
        const store = new CountingStore();
        const client = new FakeModelClient({ outcomes: {}, countTokens: () => 7 });
        const lines: string[] = [];
        const deps: RunDeps = {
          client,
          planDb,
          envelopeDb,
          budgetDb: db,
          outputStore: store,
          clock: { now: () => 0, sleep: async () => undefined },
          tx: { env: { RUNNER_ENVIRONMENT: 'test' } },
          print: (line) => lines.push(line),
        };

        if (useRunCommand) {
          const result = await runCommand(deps, {
            manifest,
            envelopeHash: ENVELOPE_HASH,
            capRowId: CAP_ID,
            live: false,
            direct,
            statePath,
            repoRoot: join(root, 'repo'),
            includeBaseline,
          });
          expect(result.mode).toBe('plan');
        } else {
          await runPlan(deps, { manifest, envelopeHash: ENVELOPE_HASH, capRowId: CAP_ID, direct, includeBaseline });
        }

        // No billable call: every recorded call is a free token count.
        expect(client.billableCallCount()).toBe(0);
        expect(client.calls.every((c) => c.kind === 'countTokens')).toBe(true);
        const expectedSteps =
          manifest.tasks.length *
          (manifest.definitions.reduce((n, d) => n + d.definition.steps.length, 0) + (includeBaseline ? 1 : 0));
        // The baseline may equal a listed definition, in which case it is not counted twice.
        expect(client.countTokensCallCount()).toBeLessThanOrEqual(expectedSteps);
        expect(client.countTokensCallCount()).toBeGreaterThan(0);

        // Nothing written: no row, no object, no state file.
        expect(db.snapshot()).toBe(before);
        expect(db.transactionCount).toBe(0);
        expect(store.touched).toBe(0);
        expect(existsSync(statePath)).toBe(false);
        expect(existsSync(join(root, `state-${iteration}`))).toBe(false);
        expect(lines.length).toBeGreaterThan(0);
      }),
      { numRuns: 100 },
    );
  });
});
