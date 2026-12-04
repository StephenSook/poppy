import Anthropic from '@anthropic-ai/sdk';
import type {
  BatchCreateParams,
  MessageBatch,
  MessageBatchResult,
} from '@anthropic-ai/sdk/resources/messages/batches';
import type {
  Message,
  MessageCountTokensParams,
  MessageCreateParamsNonStreaming,
  OutputConfig,
  Usage,
} from '@anthropic-ai/sdk/resources/messages/messages';
import type { ApiCredential } from '../db/secrets';
import { BatchCreateFailedError, EnvelopeMismatchError } from '../errors';
import { ProviderRejectedError } from './types';
import type {
  BatchHandle,
  BatchStatus,
  CountTokensRequest,
  ModelClient,
  RenderedRequest,
  RunOutcome,
  StepBatchRequest,
  StepRequest,
  TokenUsage,
} from './types';

/** The per-request options this adapter passes. Only `maxRetries` is ever set. */
export interface SdkRequestOptions {
  readonly maxRetries?: number;
}

/** The fields of an SDK Message this adapter reads. */
export type SdkMessage = Pick<Message, 'content' | 'stop_reason'> & {
  readonly usage: Pick<
    Usage,
    'input_tokens' | 'output_tokens' | 'cache_creation_input_tokens' | 'cache_read_input_tokens'
  >;
};

/** One line of a batch results stream, narrowed to the fields this adapter reads. */
export interface SdkBatchResultLine {
  readonly custom_id: string;
  readonly result:
    | { readonly type: 'succeeded'; readonly message: SdkMessage }
    | { readonly type: Exclude<MessageBatchResult['type'], 'succeeded'> };
}

/**
 * The slice of the @anthropic-ai/sdk 1.11.0 client this adapter calls. The real `Anthropic`
 * client satisfies it (checked in createAnthropicSdk); tests inject a stub.
 */
export interface AnthropicSdk {
  readonly messages: {
    create(params: MessageCreateParamsNonStreaming, options?: SdkRequestOptions): Promise<SdkMessage>;
    countTokens(params: MessageCountTokensParams): Promise<{ readonly input_tokens: number }>;
    readonly batches: {
      create(
        params: BatchCreateParams,
        options?: SdkRequestOptions,
      ): Promise<Pick<MessageBatch, 'id'>>;
      retrieve(batchId: string): Promise<Pick<MessageBatch, 'id' | 'processing_status'>>;
      results(batchId: string): Promise<AsyncIterable<SdkBatchResultLine>>;
    };
  };
}

/**
 * Builds the live SDK client from a resolved credential. With a key it passes `apiKey`; with
 * 'sdk-default' it passes no option at all, so the SDK resolves its own default credential
 * chain. Constructing the client makes no network call.
 */
export function createAnthropicSdk(credential: ApiCredential): AnthropicSdk {
  const client: AnthropicSdk =
    credential.source === 'sdk-default'
      ? new Anthropic()
      : new Anthropic({ apiKey: credential.apiKey });
  return client;
}

type SdkEffort = NonNullable<OutputConfig['effort']>;

/** The effort values the SDK 1.11.0 `OutputConfig.effort` type accepts. */
const SDK_EFFORTS: ReadonlySet<string> = new Set<SdkEffort>([
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
]);

function toEffort(effort: string): SdkEffort {
  if (!SDK_EFFORTS.has(effort)) {
    throw new EnvelopeMismatchError('The envelope effort is not a value the SDK accepts.');
  }
  return effort as SdkEffort;
}

function hasSystem(system: string | undefined): system is string {
  return system !== undefined && system !== '';
}

/**
 * Maps one rendered Step request to SDK params: model, max_tokens, messages, effort as
 * `output_config.effort`, and `system` only when non-empty. No sampling parameter and no other
 * setting is sent (Requirement 2.5, 2.6, 2.11).
 */
export function toCreateParams(rendered: RenderedRequest): MessageCreateParamsNonStreaming {
  return {
    model: rendered.model,
    max_tokens: rendered.maxOutputTokens,
    messages: rendered.messages.map((m) => ({ role: m.role, content: m.content })),
    output_config: { effort: toEffort(rendered.effort) },
    ...(hasSystem(rendered.system) ? { system: rendered.system } : {}),
  };
}

function toUsage(usage: SdkMessage['usage']): TokenUsage {
  return {
    inputTokens: usage.input_tokens,
    outputTokens: usage.output_tokens,
    cacheWriteTokens: usage.cache_creation_input_tokens ?? 0,
    cacheReadTokens: usage.cache_read_input_tokens ?? 0,
  };
}

const ZERO_USAGE: TokenUsage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheWriteTokens: 0,
  cacheReadTokens: 0,
};

/**
 * Maps a Message to a RunOutcome. The text is the concatenation of the text blocks exactly as
 * returned. A `refusal` stop reason maps to 'refused'; every other stop reason maps to 'ok', and
 * judging whether the text is usable is left to the caller.
 */
export function toOutcome(message: SdkMessage): RunOutcome {
  let text = '';
  for (const block of message.content) {
    if (block.type === 'text') {
      text += block.text;
    }
  }
  const usage = toUsage(message.usage);
  return message.stop_reason === 'refusal'
    ? { kind: 'refused', text, usage }
    : { kind: 'ok', text, usage };
}

function toBatchOutcome(line: SdkBatchResultLine): RunOutcome {
  const result = line.result;
  if (result.type === 'succeeded') {
    return toOutcome(result.message);
  }
  return { kind: 'failed', reason: result.type, usage: ZERO_USAGE };
}

/**
 * True only when the provider answered with an HTTP 4xx, so the call was refused before it was
 * accepted. 408 (timeout) and 409 (conflict) do not prove that, and a call with no status at all
 * (network drop, abort) proves nothing. Those stay unknown.
 */
export function isConfirmedRejection(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const status = (err as { status?: unknown }).status;
  return typeof status === 'number' && status >= 400 && status <= 499 && status !== 408 && status !== 409;
}

/** Live Model_Client over @anthropic-ai/sdk. The only file that imports the SDK. */
export class AnthropicModelClient implements ModelClient {
  readonly #sdk: AnthropicSdk;

  constructor(sdk: AnthropicSdk) {
    this.#sdk = sdk;
  }

  /** One batch create call with maxRetries: 0 (Requirement 7.6). A failure is never retried. */
  async createStepBatch(req: StepBatchRequest): Promise<BatchHandle> {
    const params: BatchCreateParams = {
      requests: req.requests.map((r) => ({
        custom_id: r.requestId,
        params: toCreateParams(r.rendered),
      })),
    };
    let batch: Pick<MessageBatch, 'id'>;
    try {
      batch = await this.#sdk.messages.batches.create(params, { maxRetries: 0 });
    } catch (err) {
      if (isConfirmedRejection(err)) throw new ProviderRejectedError();
      throw new BatchCreateFailedError(
        `The batch create call for step ${req.stepIndex} failed. It is not retried.`,
      );
    }
    return { batchId: batch.id };
  }

  async pollBatch(batchId: string): Promise<BatchStatus> {
    const batch = await this.#sdk.messages.batches.retrieve(batchId);
    if (batch.processing_status !== 'ended') {
      return { kind: 'in-progress' };
    }
    const results = new Map<string, RunOutcome>();
    for await (const line of await this.#sdk.messages.batches.results(batchId)) {
      results.set(line.custom_id, toBatchOutcome(line));
    }
    return { kind: 'ended', results };
  }

  /**
   * One direct Messages API call. maxRetries: 0 here as well, so a retried request can never be
   * billed twice for one Step.
   */
  async sendDirect(req: StepRequest): Promise<RunOutcome> {
    let message: SdkMessage;
    try {
      message = await this.#sdk.messages.create(toCreateParams(req.rendered), { maxRetries: 0 });
    } catch (err) {
      if (isConfirmedRejection(err)) throw new ProviderRejectedError();
      throw err;
    }
    return toOutcome(message);
  }

  /** Wraps messages.countTokens with the same model, system text and messages as the request. */
  async countTokens(req: CountTokensRequest): Promise<{ readonly inputTokens: number }> {
    const params: MessageCountTokensParams = {
      model: req.model,
      messages: req.messages.map((m) => ({ role: m.role, content: m.content })),
      ...(hasSystem(req.system) ? { system: req.system } : {}),
    };
    const counted = await this.#sdk.messages.countTokens(params);
    return { inputTokens: counted.input_tokens };
  }
}
