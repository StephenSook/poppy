import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ReconciliationRequiredError, StateMismatchError, UnknownBatchStateError } from '../../src/errors';
import {
  assertModeMatches,
  assertNoUnreconciled,
  nextAction,
  nextStepIndex,
  recordedModes,
  resumePoints,
} from '../../src/state/resume';
import type { RunRequestState, StateFile, StepResult } from '../../src/state/schema';

const usage = { inputTokens: 1, outputTokens: 1, cacheWriteTokens: 0, cacheReadTokens: 0 };

function step(stepIndex: number, outcome: StepResult['outcome'] = 'ok'): StepResult {
  return outcome === 'failed'
    ? { stepIndex, mode: 'batch', outcome, failReason: 'errored', usage, elapsedSeconds: 0 }
    : { stepIndex, mode: 'batch', outcome, reply: 'r', usage, elapsedSeconds: 0 };
}

function request(stepCount: number, steps: StepResult[]): RunRequestState {
  return {
    runId: randomUUID(),
    reservationId: randomUUID(),
    taskCommitment: 'c'.repeat(64),
    harnessRef: randomUUID().replaceAll('-', '').repeat(2),
    stepCount,
    steps,
  };
}

function state(runRequests: RunRequestState[], batches: StateFile['batches'] = []): StateFile {
  return { version: 1, manifestHash: 'a'.repeat(64), envelopeHash: 'b'.repeat(64), runRequests, batches };
}

describe('resume point', () => {
  it('is the first step with no result, and none for a finished request', () => {
    expect(nextStepIndex(request(3, []))).toBe(0);
    expect(nextStepIndex(request(3, [step(0), step(1)]))).toBe(2);
    expect(nextStepIndex(request(2, [step(0), step(1)]))).toBeNull();
    expect(nextStepIndex(request(3, [step(0, 'failed')]))).toBeNull();
    expect(nextStepIndex(request(3, [step(0), step(1, 'refused')]))).toBeNull();
    const a = request(2, [step(0)]);
    const b = request(2, [step(0), step(1)]);
    expect(resumePoints(state([a, b])).map((point) => point.stepIndex)).toEqual([1, null]);
  });

  it('submits step 0 when nothing is recorded', () => {
    const a = request(2, []);
    expect(nextAction(state([a]))).toEqual({ kind: 'submit', stepIndex: 0, runIds: [a.runId] });
  });

  it('polls a recorded batch and never resubmits a finished step', () => {
    const a = request(2, [step(0)]);
    const batches = [
      { stepIndex: 0, createStarted: true as const, batchId: 'b0' },
      { stepIndex: 1, createStarted: true as const, batchId: 'b1' },
    ];
    expect(nextAction(state([a], batches))).toEqual({ kind: 'poll', stepIndex: 1, batchId: 'b1', runIds: [a.runId] });
    expect(nextAction(state([a], batches.slice(0, 1)))).toEqual({ kind: 'submit', stepIndex: 1, runIds: [a.runId] });
  });

  it('refuses a step whose batch create started and has no batch id', () => {
    const a = request(1, []);
    expect(() => nextAction(state([a], [{ stepIndex: 0, createStarted: true }]))).toThrow(UnknownBatchStateError);
  });

  it('is done when every request has ended', () => {
    expect(nextAction(state([request(1, [step(0)]), request(2, [step(0, 'failed')])]))).toEqual({ kind: 'done' });
    expect(nextAction(state([]))).toEqual({ kind: 'done' });
  });

  it('works on the lowest step among requests at different steps', () => {
    const a = request(3, [step(0), step(1)]);
    const b = request(3, [step(0)]);
    expect(nextAction(state([a, b]))).toEqual({ kind: 'submit', stepIndex: 1, runIds: [b.runId] });
  });
});

describe('unknown attempts and recorded mode', () => {
  const directStep = (stepIndex: number): StepResult => ({ ...step(stepIndex), mode: 'direct' });

  it('refuses an unknown batch create and an unrecorded direct send', () => {
    const a = request(1, []);
    expect(() =>
      assertNoUnreconciled(state([a], [{ stepIndex: 0, createStarted: true, needsReconciliation: true }])),
    ).toThrow(ReconciliationRequiredError);
    expect(() => assertNoUnreconciled(state([{ ...a, pendingDirectStep: 0 }]))).toThrow(
      ReconciliationRequiredError,
    );
    expect(() => assertNoUnreconciled(state([a], [{ stepIndex: 0, createStarted: true, batchId: 'b0' }]))).not.toThrow();
    expect(() => assertNoUnreconciled(state([a]))).not.toThrow();
  });

  it('reads the recorded modes from steps, batches and a pending direct send', () => {
    expect([...recordedModes(state([request(2, [])]))]).toEqual([]);
    expect([...recordedModes(state([request(2, [directStep(0)])]))]).toEqual(['direct']);
    expect([...recordedModes(state([request(2, [step(0)])]))]).toEqual(['batch']);
    expect([...recordedModes(state([request(2, [])], [{ stepIndex: 0, createStarted: true }]))]).toEqual(['batch']);
    expect([...recordedModes(state([{ ...request(2, []), pendingDirectStep: 0 }]))]).toEqual(['direct']);
  });

  it('refuses a requested mode that conflicts with the recorded one, and a mixed state', () => {
    const batch = state([request(2, [step(0)])]);
    expect(() => assertModeMatches(batch, 'batch')).not.toThrow();
    expect(() => assertModeMatches(batch, 'direct')).toThrow(StateMismatchError);
    const direct = state([request(2, [directStep(0)])]);
    expect(() => assertModeMatches(direct, 'direct')).not.toThrow();
    expect(() => assertModeMatches(direct, 'batch')).toThrow(StateMismatchError);
    expect(() => assertModeMatches(state([request(2, [])]), 'direct')).not.toThrow();
    const mixed = state([request(2, [step(0)]), request(2, [directStep(0)])]);
    expect(() => assertModeMatches(mixed, 'batch')).toThrow(StateMismatchError);
    expect(() => assertModeMatches(mixed, 'direct')).toThrow(StateMismatchError);
  });
});
