import type { TokenUsage } from '../pricing/cost';

export type { TokenUsage } from '../pricing/cost';

/**
 * The provider confirmed it rejected a call before accepting it (an HTTP 4xx other than a
 * timeout or a conflict). Nothing was billed, so the reservation may be released. Any other
 * failure leaves the outcome unknown.
 */
export class ProviderRejectedError extends Error {
  constructor(message = 'The provider rejected the call before accepting it.') {
    super(message);
    this.name = 'ProviderRejectedError';
  }
}

/** The outcome of one Step of one Run_Request, as returned by the Model_Client. */
export type RunOutcome =
  | { readonly kind: 'ok'; readonly text: string; readonly usage: TokenUsage }
  | { readonly kind: 'refused'; readonly text: string; readonly usage: TokenUsage }
  | {
      readonly kind: 'failed';
      readonly reason: 'errored' | 'expired' | 'canceled';
      readonly usage: TokenUsage;
    };

/** One user turn. Every Step request holds exactly the rendered user text of that Step. */
export interface RenderedMessage {
  readonly role: 'user';
  readonly content: string;
}

/**
 * One fully rendered Step request. It carries only the Envelope settings and the Step text:
 * no sampling parameter and no other request setting (Requirement 2.5, 2.6).
 */
export interface RenderedRequest {
  readonly model: string;
  /** Sent as `output_config.effort`. */
  readonly effort: string;
  /** Sent as `max_tokens`. */
  readonly maxOutputTokens: number;
  /** Omitted entirely when the rendered system text is empty (Requirement 2.11). */
  readonly system?: string;
  readonly messages: readonly RenderedMessage[];
}

export interface StepRequest {
  /** Stable id, the same at every Step, mapping one to one to a future `runs.id` (12.5). */
  readonly requestId: string;
  readonly rendered: RenderedRequest;
}

export interface StepBatchRequest {
  readonly stepIndex: number;
  readonly requests: readonly StepRequest[];
}

export interface BatchHandle {
  readonly batchId: string;
}

export type BatchStatus =
  | { readonly kind: 'in-progress' }
  | { readonly kind: 'ended'; readonly results: ReadonlyMap<string, RunOutcome> };

export interface CountTokensRequest {
  readonly model: string;
  readonly system?: string;
  readonly messages: readonly RenderedMessage[];
}

/**
 * The one interface through which the Runner talks to Anthropic (Requirement 5.4).
 * Implementations: AnthropicModelClient (live) and FakeModelClient (tests).
 */
export interface ModelClient {
  createStepBatch(req: StepBatchRequest): Promise<BatchHandle>;
  pollBatch(batchId: string): Promise<BatchStatus>;
  sendDirect(req: StepRequest): Promise<RunOutcome>;
  /** Never billed. The only network call the Runner makes in Plan_Mode (Requirement 9.6). */
  countTokens(req: CountTokensRequest): Promise<{ readonly inputTokens: number }>;
}
