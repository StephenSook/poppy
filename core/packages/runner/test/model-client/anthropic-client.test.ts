import { describe, expect, it } from 'vitest';
import type { BatchCreateParams } from '@anthropic-ai/sdk/resources/messages/batches';
import type {
  MessageCountTokensParams,
  MessageCreateParamsNonStreaming,
} from '@anthropic-ai/sdk/resources/messages/messages';
import { BatchCreateFailedError, EnvelopeMismatchError } from '../../src/errors';
import {
  AnthropicModelClient,
  type AnthropicSdk,
  type SdkBatchResultLine,
  type SdkMessage,
  type SdkRequestOptions,
} from '../../src/model-client/anthropic-client';
import type { RenderedRequest, StepRequest } from '../../src/model-client/types';

/** Injected stub of the SDK slice. It records every call and makes no network call. */
class StubSdk implements AnthropicSdk {
  readonly createCalls: { params: MessageCreateParamsNonStreaming; options?: SdkRequestOptions }[] = [];
  readonly batchCreateCalls: { params: BatchCreateParams; options?: SdkRequestOptions }[] = [];
  readonly countCalls: MessageCountTokensParams[] = [];
  status: 'in_progress' | 'canceling' | 'ended' = 'ended';
  lines: SdkBatchResultLine[] = [];
  directReply: SdkMessage = message('reply', 'end_turn');
  batchCreateError: Error | undefined;

  readonly messages: AnthropicSdk['messages'] = {
    create: async (params, options) => {
      this.createCalls.push(options === undefined ? { params } : { params, options });
      return this.directReply;
    },
    countTokens: async (params) => {
      this.countCalls.push(params);
      return { input_tokens: 42 };
    },
    batches: {
      create: async (params, options) => {
        this.batchCreateCalls.push(options === undefined ? { params } : { params, options });
        if (this.batchCreateError !== undefined) {
          throw this.batchCreateError;
        }
        return { id: 'msgbatch_stub_1' };
      },
      retrieve: async (batchId) => ({ id: batchId, processing_status: this.status }),
      results: async () => {
        const lines = this.lines;
        return (async function* () {
          yield* lines;
        })();
      },
    },
  };
}

function message(text: string, stopReason: SdkMessage['stop_reason']): SdkMessage {
  return {
    content: [{ type: 'text', text, citations: null }],
    stop_reason: stopReason,
    usage: {
      input_tokens: 11,
      output_tokens: 7,
      cache_creation_input_tokens: null,
      cache_read_input_tokens: 3,
    },
  };
}

const rendered = (system?: string): RenderedRequest => ({
  model: 'claude-sonnet-5-5',
  effort: 'high',
  maxOutputTokens: 512,
  ...(system === undefined ? {} : { system }),
  messages: [{ role: 'user', content: 'Example step text.' }],
});

const step = (requestId: string, system?: string): StepRequest => ({
  requestId,
  rendered: rendered(system),
});

const SAMPLING_KEYS = ['temperature', 'top_p', 'top_k'];

describe('AnthropicModelClient.createStepBatch', () => {
  it('creates one batch with maxRetries: 0 and only the envelope settings', async () => {
    const sdk = new StubSdk();
    const client = new AnthropicModelClient(sdk);
    const handle = await client.createStepBatch({
      stepIndex: 0,
      requests: [step('run-a', 'Be brief.'), step('run-b', '')],
    });

    expect(handle).toEqual({ batchId: 'msgbatch_stub_1' });
    expect(sdk.batchCreateCalls).toHaveLength(1);
    const call = sdk.batchCreateCalls[0];
    expect(call?.options).toEqual({ maxRetries: 0 });
    const [withSystem, emptySystem] = call?.params.requests ?? [];
    expect(withSystem).toEqual({
      custom_id: 'run-a',
      params: {
        model: 'claude-sonnet-5-5',
        max_tokens: 512,
        messages: [{ role: 'user', content: 'Example step text.' }],
        output_config: { effort: 'high' },
        system: 'Be brief.',
      },
    });
    expect(emptySystem?.custom_id).toBe('run-b');
    expect(emptySystem?.params).not.toHaveProperty('system');
    for (const r of call?.params.requests ?? []) {
      for (const key of SAMPLING_KEYS) {
        expect(r.params).not.toHaveProperty(key);
      }
    }
  });

  it('reports a failed create as BatchCreateFailedError and calls create only once', async () => {
    const sdk = new StubSdk();
    sdk.batchCreateError = new Error('upstream detail that must not surface');
    const client = new AnthropicModelClient(sdk);
    const error = await client
      .createStepBatch({ stepIndex: 2, requests: [step('run-a')] })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BatchCreateFailedError);
    expect((error as Error).message).not.toContain('upstream detail');
    expect(sdk.batchCreateCalls).toHaveLength(1);
  });

  it('refuses an effort value the SDK type does not accept, before any call', async () => {
    const sdk = new StubSdk();
    const client = new AnthropicModelClient(sdk);
    const bad: StepRequest = { requestId: 'run-a', rendered: { ...rendered(), effort: 'extreme' } };
    await expect(client.createStepBatch({ stepIndex: 0, requests: [bad] })).rejects.toThrow(
      EnvelopeMismatchError,
    );
    expect(sdk.batchCreateCalls).toHaveLength(0);
  });
});

describe('AnthropicModelClient.pollBatch', () => {
  it('reports in-progress until processing ends', async () => {
    const sdk = new StubSdk();
    sdk.status = 'in_progress';
    expect(await new AnthropicModelClient(sdk).pollBatch('msgbatch_stub_1')).toEqual({
      kind: 'in-progress',
    });
  });

  it('maps succeeded, refusal, errored, expired and canceled results by custom_id', async () => {
    const sdk = new StubSdk();
    sdk.lines = [
      { custom_id: 'ok', result: { type: 'succeeded', message: message('  done\n', 'end_turn') } },
      { custom_id: 'ref', result: { type: 'succeeded', message: message('I cannot.', 'refusal') } },
      { custom_id: 'err', result: { type: 'errored' } },
      { custom_id: 'exp', result: { type: 'expired' } },
      { custom_id: 'can', result: { type: 'canceled' } },
    ];
    const status = await new AnthropicModelClient(sdk).pollBatch('msgbatch_stub_1');
    expect(status.kind).toBe('ended');
    if (status.kind !== 'ended') return;
    const usage = { inputTokens: 11, outputTokens: 7, cacheWriteTokens: 0, cacheReadTokens: 3 };
    const zero = { inputTokens: 0, outputTokens: 0, cacheWriteTokens: 0, cacheReadTokens: 0 };
    expect(status.results.get('ok')).toEqual({ kind: 'ok', text: '  done\n', usage });
    expect(status.results.get('ref')).toEqual({ kind: 'refused', text: 'I cannot.', usage });
    expect(status.results.get('err')).toEqual({ kind: 'failed', reason: 'errored', usage: zero });
    expect(status.results.get('exp')).toEqual({ kind: 'failed', reason: 'expired', usage: zero });
    expect(status.results.get('can')).toEqual({ kind: 'failed', reason: 'canceled', usage: zero });
  });
});

describe('AnthropicModelClient.sendDirect', () => {
  it('sends one message with maxRetries: 0, no sampling parameter and no empty system', async () => {
    const sdk = new StubSdk();
    sdk.directReply = message('declined', 'refusal');
    const outcome = await new AnthropicModelClient(sdk).sendDirect(step('run-a', ''));

    expect(outcome.kind).toBe('refused');
    expect(outcome.kind === 'refused' ? outcome.text : undefined).toBe('declined');
    expect(sdk.createCalls).toHaveLength(1);
    const call = sdk.createCalls[0];
    expect(call?.options).toEqual({ maxRetries: 0 });
    expect(Object.keys(call?.params ?? {}).sort()).toEqual(
      ['max_tokens', 'messages', 'model', 'output_config'].sort(),
    );
    expect(call?.params.output_config).toEqual({ effort: 'high' });
  });
});

describe('AnthropicModelClient.countTokens', () => {
  it('counts with the same model, system and messages and omits an empty system', async () => {
    const sdk = new StubSdk();
    const client = new AnthropicModelClient(sdk);
    expect(await client.countTokens(rendered('Be brief.'))).toEqual({ inputTokens: 42 });
    await client.countTokens(rendered(''));
    expect(sdk.countCalls).toEqual([
      {
        model: 'claude-sonnet-5-5',
        system: 'Be brief.',
        messages: [{ role: 'user', content: 'Example step text.' }],
      },
      { model: 'claude-sonnet-5-5', messages: [{ role: 'user', content: 'Example step text.' }] },
    ]);
    expect(sdk.createCalls).toHaveLength(0);
    expect(sdk.batchCreateCalls).toHaveLength(0);
  });
});
