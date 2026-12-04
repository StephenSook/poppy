import { describe, expect, it } from 'vitest';
import { FakeModelClient, FakeScriptError } from '../../src/model-client/fake-client';
import type { RunOutcome, StepRequest, TokenUsage } from '../../src/model-client/types';

const usage = (inputTokens: number, outputTokens: number): TokenUsage => ({
  inputTokens,
  outputTokens,
  cacheWriteTokens: 0,
  cacheReadTokens: 0,
});

const request = (requestId: string): StepRequest => ({
  requestId,
  rendered: {
    model: 'claude-sonnet-5-5',
    effort: 'medium',
    maxOutputTokens: 100,
    messages: [{ role: 'user', content: 'Example text.' }],
  },
});

describe('FakeModelClient', () => {
  it('serves scripted outcomes per request id in call order, across steps', async () => {
    const step0: RunOutcome = { kind: 'ok', text: 'first', usage: usage(10, 5) };
    const step1: RunOutcome = { kind: 'refused', text: 'no', usage: usage(12, 1) };
    const failed: RunOutcome = { kind: 'failed', reason: 'expired', usage: usage(0, 0) };
    const fake = new FakeModelClient({ outcomes: { a: [step0, step1], b: [failed] } });

    const first = await fake.createStepBatch({ stepIndex: 0, requests: [request('a'), request('b')] });
    const ended = await fake.pollBatch(first.batchId);
    expect(ended).toEqual({
      kind: 'ended',
      results: new Map<string, RunOutcome>([['a', step0], ['b', failed]]),
    });

    expect(await fake.sendDirect(request('a'))).toBe(step1);
    await expect(fake.sendDirect(request('a'))).rejects.toThrow(FakeScriptError);
  });

  it('reports in-progress for the scripted number of polls', async () => {
    const outcome: RunOutcome = { kind: 'failed', reason: 'canceled', usage: usage(0, 0) };
    const fake = new FakeModelClient({ outcomes: { a: [outcome] }, pollsBeforeEnd: 2 });
    const { batchId } = await fake.createStepBatch({ stepIndex: 0, requests: [request('a')] });
    expect(await fake.pollBatch(batchId)).toEqual({ kind: 'in-progress' });
    expect(await fake.pollBatch(batchId)).toEqual({ kind: 'in-progress' });
    expect((await fake.pollBatch(batchId)).kind).toBe('ended');
  });

  it('throws a scripted create error and creates no batch', async () => {
    const boom = new Error('scripted create failure');
    const fake = new FakeModelClient({ outcomes: {}, createStepBatchError: () => boom });
    await expect(fake.createStepBatch({ stepIndex: 0, requests: [request('a')] })).rejects.toBe(boom);
    await expect(fake.pollBatch('fake_batch_1')).rejects.toThrow(FakeScriptError);
  });

  it('counts billable calls separately from countTokens calls', async () => {
    const ok: RunOutcome = { kind: 'ok', text: 'x', usage: usage(1, 1) };
    const fake = new FakeModelClient({
      outcomes: { a: [ok, ok] },
      countTokens: (req) => req.messages.length * 7,
    });
    expect(await fake.countTokens(request('a').rendered)).toEqual({ inputTokens: 7 });
    await fake.countTokens(request('a').rendered);
    const { batchId } = await fake.createStepBatch({ stepIndex: 0, requests: [request('a')] });
    await fake.pollBatch(batchId);
    await fake.sendDirect(request('a'));

    expect(fake.billableCallCount()).toBe(2);
    expect(fake.countTokensCallCount()).toBe(2);
    expect(fake.calls.map((c) => c.kind)).toEqual([
      'countTokens',
      'countTokens',
      'createStepBatch',
      'pollBatch',
      'sendDirect',
    ]);
  });

  it('refuses a countTokens call that has no scripted response', async () => {
    const fake = new FakeModelClient({ outcomes: {} });
    await expect(fake.countTokens(request('a').rendered)).rejects.toThrow(FakeScriptError);
  });
});
