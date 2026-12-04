import { describe, expect, it } from 'vitest';
import {
  classifyRun,
  hasUsableText,
  isBilled,
  lastReplyOf,
  runHasEnded,
} from '../../src/commands/classify';
import type { RunRequestState, StepResult } from '../../src/state/schema';

const ZERO = { inputTokens: 0, outputTokens: 0, cacheWriteTokens: 0, cacheReadTokens: 0 };
const BILLED = { inputTokens: 10, outputTokens: 5, cacheWriteTokens: 0, cacheReadTokens: 0 };

function step(stepIndex: number, overrides: Partial<StepResult> = {}): StepResult {
  return {
    stepIndex,
    mode: 'batch',
    outcome: 'ok',
    reply: `reply ${stepIndex}`,
    usage: BILLED,
    elapsedSeconds: 1,
    ...overrides,
  };
}

function run(stepCount: number, steps: StepResult[]): RunRequestState {
  return {
    runId: '00000000-0000-4000-8000-000000000001',
    reservationId: '00000000-0000-4000-8000-000000000002',
    taskCommitment: 'c'.repeat(64),
    harnessRef: 'd'.repeat(64),
    stepCount,
    steps,
  };
}

describe('classifyRun', () => {
  it('records ok from the Final_Step reply only', () => {
    expect(classifyRun(run(2, [step(0), step(1, { reply: 'final' })]))).toEqual({
      action: 'record',
      status: 'ok',
      text: 'final',
    });
  });

  it('records model-refused with the text exactly as returned', () => {
    const text = '  I cannot help with that.\n ';
    expect(classifyRun(run(2, [step(0), step(1, { outcome: 'refused', reply: text })]))).toEqual({
      action: 'record',
      status: 'model-refused',
      text,
    });
  });

  it('records upstream-error with the last reply when a later Step fails after billing', () => {
    const request = run(2, [step(0, { reply: 'first' }), step(1, { outcome: 'failed', failReason: 'errored', reply: undefined, usage: ZERO })]);
    expect(classifyRun(request)).toEqual({ action: 'record', status: 'upstream-error', text: 'first' });
  });

  it('records upstream-error for a refusal before the Final_Step after billing', () => {
    const request = run(3, [step(0), step(1, { outcome: 'refused', reply: 'no' })]);
    expect(classifyRun(request)).toEqual({ action: 'record', status: 'upstream-error', text: 'no' });
  });

  it('records upstream-error with an empty text when billed Steps returned no text', () => {
    const request = run(1, [step(0, { outcome: 'failed', failReason: 'expired', reply: undefined })]);
    expect(classifyRun(request)).toEqual({ action: 'record', status: 'upstream-error', text: '' });
  });

  it('never records ok for a Final_Step with no usable text', () => {
    expect(classifyRun(run(1, [step(0, { reply: '' })]))).toEqual({
      action: 'record',
      status: 'upstream-error',
      text: '',
    });
    expect(classifyRun(run(1, [step(0, { reply: ' \n\t ', usage: ZERO })]))).toEqual({ action: 'release' });
  });

  it('records upstream-error when an intermediate Step has no usable text after billing', () => {
    const request = run(2, [step(0, { reply: '   ' })]);
    expect(runHasEnded(request)).toBe(true);
    expect(classifyRun(request)).toEqual({ action: 'record', status: 'upstream-error', text: '   ' });
  });

  it('releases when no Step billed any token', () => {
    expect(classifyRun(run(2, [step(0, { outcome: 'failed', failReason: 'canceled', reply: undefined, usage: ZERO })]))).toEqual({
      action: 'release',
    });
  });

  it('refuses to classify a run that has not ended', () => {
    const request = run(2, [step(0)]);
    expect(runHasEnded(request)).toBe(false);
    expect(() => classifyRun(request)).toThrow(RangeError);
  });
});

describe('helpers', () => {
  it('treats whitespace-only and missing replies as unusable', () => {
    expect(hasUsableText(undefined)).toBe(false);
    expect(hasUsableText(' \n')).toBe(false);
    expect(hasUsableText(' x ')).toBe(true);
  });

  it('sees a billed token in any class', () => {
    expect(isBilled(ZERO)).toBe(false);
    expect(isBilled({ ...ZERO, cacheReadTokens: 1 })).toBe(true);
  });

  it('finds the last reply, or the empty string', () => {
    expect(lastReplyOf(run(3, [step(0, { reply: 'a' }), step(1, { reply: undefined, outcome: 'failed' })]))).toBe('a');
    expect(lastReplyOf(run(1, []))).toBe('');
  });
});
