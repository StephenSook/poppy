import { randomUUID } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { ManifestPathError, StateFileInvalidError } from '../../src/errors';
import type { StateFile, StepResult } from '../../src/state/schema';
import {
  markBatchCreateStarted,
  markBatchNeedsReconciliation,
  markDirectPending,
  readStateFile,
  recordBatchId,
  recordStepResult,
  writeStateFile,
  type StateFsOps,
} from '../../src/state/store';

const repoRoot = resolve(fileURLToPath(new URL('.', import.meta.url)), '..', '..', '..', '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'runner-state-'));

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

const usage = { inputTokens: 10, outputTokens: 5, cacheWriteTokens: 0, cacheReadTokens: 0 };

export function sampleState(): StateFile {
  return {
    version: 1,
    manifestHash: 'a'.repeat(64),
    envelopeHash: 'b'.repeat(64),
    runRequests: [
      {
        runId: randomUUID(),
        reservationId: randomUUID(),
        taskCommitment: 'c'.repeat(64),
        harnessRef: 'd'.repeat(64),
        stepCount: 2,
        steps: [],
      },
    ],
    batches: [],
  };
}

function okStep(stepIndex: number): StepResult {
  return { stepIndex, mode: 'batch', outcome: 'ok', reply: `reply ${stepIndex}`, usage, elapsedSeconds: 1.5 };
}

describe('state file store', () => {
  it('round-trips a state file', async () => {
    const path = join(dir, 'round-trip.json');
    const state = sampleState();
    await writeStateFile(path, state, repoRoot);
    expect(await readStateFile(path, repoRoot)).toEqual(state);
  });

  it('keeps the previous complete content when a crash happens before the rename', async () => {
    const path = join(dir, 'atomic.json');
    const first = sampleState();
    await writeStateFile(path, first, repoRoot);
    const before = readFileSync(path, 'utf8');
    const crashing: StateFsOps = {
      writeFile: async (temp, data) => writeFileSync(temp, data),
      rename: async () => {
        throw new Error('simulated crash');
      },
      rm: async (temp) => rmSync(temp, { force: true }),
    };
    const second = markBatchCreateStarted(first, 0);
    await expect(writeStateFile(path, second, repoRoot, crashing)).rejects.toThrow('simulated crash');
    expect(readFileSync(path, 'utf8')).toBe(before);
    expect(readdirSync(dir).filter((name) => name.startsWith('atomic.json.'))).toEqual([]);
  });

  it('refuses a path inside the repo for read and write', async () => {
    const inside = join(repoRoot, 'state-should-not-exist.json');
    await expect(writeStateFile(inside, sampleState(), repoRoot)).rejects.toThrow(ManifestPathError);
    await expect(readStateFile(inside, repoRoot)).rejects.toThrow(ManifestPathError);
  });

  it('throws StateFileInvalidError for a missing, unreadable and schema-invalid file', async () => {
    await expect(readStateFile(join(dir, 'missing.json'), repoRoot)).rejects.toThrow(StateFileInvalidError);
    await expect(readStateFile(dir, repoRoot)).rejects.toThrow(StateFileInvalidError);
    const bad = join(dir, 'bad.json');
    writeFileSync(bad, '{ not json');
    await expect(readStateFile(bad, repoRoot)).rejects.toThrow(StateFileInvalidError);
    writeFileSync(bad, JSON.stringify({ version: 1 }));
    await expect(readStateFile(bad, repoRoot)).rejects.toThrow(StateFileInvalidError);
  });

  it('refuses extra fields so no task, key or database url can be stored', async () => {
    const sentinel = 'SENTINEL-TASK-BODY sk-ant-SENTINEL postgres://SENTINEL';
    const tainted = { ...sampleState(), taskText: sentinel } as unknown as StateFile;
    const path = join(dir, 'tainted.json');
    await expect(writeStateFile(path, tainted, repoRoot)).rejects.toThrow(StateFileInvalidError);
    writeFileSync(path, JSON.stringify(tainted));
    await expect(readStateFile(path, repoRoot)).rejects.toThrow(StateFileInvalidError);
    const written = join(dir, 'clean.json');
    await writeStateFile(written, sampleState(), repoRoot);
    const text = readFileSync(written, 'utf8');
    for (const marker of ['SENTINEL', 'sk-ant', 'postgres://']) {
      expect(text).not.toContain(marker);
    }
  });

  it('records the create marker, the batch id and step results without mutating the input', () => {
    const state = sampleState();
    const runId = state.runRequests[0]!.runId;
    const started = markBatchCreateStarted(state, 0);
    expect(started.batches).toEqual([{ stepIndex: 0, createStarted: true }]);
    expect(state.batches).toEqual([]);
    expect(() => markBatchCreateStarted(started, 0)).toThrow(StateFileInvalidError);
    const withId = recordBatchId(started, 0, 'msgbatch_1');
    expect(withId.batches[0]?.batchId).toBe('msgbatch_1');
    expect(() => recordBatchId(state, 0, 'x')).toThrow(StateFileInvalidError);
    const one = recordStepResult(withId, runId, okStep(0));
    expect(one.runRequests[0]?.steps).toHaveLength(1);
    expect(() => recordStepResult(one, runId, okStep(0))).toThrow(StateFileInvalidError);
    expect(() => recordStepResult(one, randomUUID(), okStep(1))).toThrow(StateFileInvalidError);
  });

  it('marks a direct attempt before the send, clears it with the result, and marks an unknown batch', () => {
    const state = sampleState();
    const runId = state.runRequests[0]!.runId;
    const pending = markDirectPending(state, runId, 0);
    expect(pending.runRequests[0]?.pendingDirectStep).toBe(0);
    expect(state.runRequests[0]?.pendingDirectStep).toBeUndefined();
    expect(() => markDirectPending(pending, runId, 0)).toThrow(StateFileInvalidError);
    expect(() => markDirectPending(state, runId, 1)).toThrow(StateFileInvalidError);
    expect(() => markDirectPending(state, randomUUID(), 0)).toThrow(StateFileInvalidError);
    const done = recordStepResult(pending, runId, { ...okStep(0), mode: 'direct' });
    expect(done.runRequests[0]).not.toHaveProperty('pendingDirectStep');

    const started = markBatchCreateStarted(state, 0);
    const unknown = markBatchNeedsReconciliation(started, 0);
    expect(unknown.batches).toEqual([{ stepIndex: 0, createStarted: true, needsReconciliation: true }]);
    expect(() => markBatchNeedsReconciliation(state, 0)).toThrow(StateFileInvalidError);
  });

  it('round-trips a pending direct attempt and an unknown batch', async () => {
    const path = join(dir, 'unknown.json');
    const base = sampleState();
    const state = markBatchNeedsReconciliation(
      markBatchCreateStarted(markDirectPending(base, base.runRequests[0]!.runId, 0), 0),
      0,
    );
    await writeStateFile(path, state, repoRoot);
    expect(await readStateFile(path, repoRoot)).toEqual(state);
  });

  it('refuses a state with a shared reservation or a shared run identity', async () => {
    const base = sampleState();
    const first = base.runRequests[0]!;
    const sharedReservation = { ...first, runId: randomUUID() };
    await expect(
      writeStateFile(join(dir, 'dup-res.json'), { ...base, runRequests: [first, sharedReservation] }, repoRoot),
    ).rejects.toThrow(StateFileInvalidError);
    const sharedIdentity = { ...first, runId: randomUUID(), reservationId: randomUUID() };
    await expect(
      writeStateFile(join(dir, 'dup-id.json'), { ...base, runRequests: [first, sharedIdentity] }, repoRoot),
    ).rejects.toThrow(StateFileInvalidError);
  });
});
