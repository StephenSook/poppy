import type {
  BatchHandle,
  BatchStatus,
  CountTokensRequest,
  ModelClient,
  RunOutcome,
  StepBatchRequest,
  StepRequest,
} from './types';

/**
 * Script for FakeModelClient. Every value is supplied by the test; the fake invents nothing.
 *
 * - `outcomes`: per requestId, the outcomes of that Run_Request's Steps in call order. The nth
 *   batch or direct call that holds a requestId gets the nth outcome listed for it.
 * - `pollsBeforeEnd`: how many polls of each batch report in-progress before it ends (default 0).
 * - `countTokens`: the scripted token count for one count request.
 * - `createStepBatchError`: when it returns an Error for a batch request, createStepBatch throws
 *   it and no batch is created.
 */
export interface FakeScript {
  readonly outcomes: Readonly<Record<string, readonly RunOutcome[]>>;
  readonly pollsBeforeEnd?: number;
  readonly countTokens?: (req: CountTokensRequest) => number;
  readonly createStepBatchError?: (req: StepBatchRequest) => Error | undefined;
  /** When it returns an Error for a direct request, sendDirect throws it and bills nothing. */
  readonly sendDirectError?: (req: StepRequest) => Error | undefined;
}

export type FakeCall =
  | { readonly kind: 'createStepBatch'; readonly request: StepBatchRequest }
  | { readonly kind: 'pollBatch'; readonly batchId: string }
  | { readonly kind: 'sendDirect'; readonly request: StepRequest }
  | { readonly kind: 'countTokens'; readonly request: CountTokensRequest };

interface FakeBatch {
  readonly results: ReadonlyMap<string, RunOutcome>;
  pollsLeft: number;
}

export class FakeScriptError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FakeScriptError';
  }
}

/** Scripted, in-memory Model_Client for tests. It makes no network call and records every call. */
export class FakeModelClient implements ModelClient {
  readonly calls: FakeCall[] = [];
  readonly #script: FakeScript;
  readonly #served = new Map<string, number>();
  readonly #batches = new Map<string, FakeBatch>();

  constructor(script: FakeScript) {
    this.#script = script;
  }

  async createStepBatch(req: StepBatchRequest): Promise<BatchHandle> {
    this.calls.push({ kind: 'createStepBatch', request: req });
    const error = this.#script.createStepBatchError?.(req);
    if (error !== undefined) {
      throw error;
    }
    const results = new Map<string, RunOutcome>();
    for (const item of req.requests) {
      results.set(item.requestId, this.#next(item.requestId));
    }
    const batchId = `fake_batch_${this.#batches.size + 1}`;
    this.#batches.set(batchId, { results, pollsLeft: this.#script.pollsBeforeEnd ?? 0 });
    return { batchId };
  }

  async pollBatch(batchId: string): Promise<BatchStatus> {
    this.calls.push({ kind: 'pollBatch', batchId });
    const batch = this.#batches.get(batchId);
    if (batch === undefined) {
      throw new FakeScriptError(`Unknown batch ${batchId}.`);
    }
    if (batch.pollsLeft > 0) {
      batch.pollsLeft -= 1;
      return { kind: 'in-progress' };
    }
    return { kind: 'ended', results: batch.results };
  }

  async sendDirect(req: StepRequest): Promise<RunOutcome> {
    this.calls.push({ kind: 'sendDirect', request: req });
    const error = this.#script.sendDirectError?.(req);
    if (error !== undefined) {
      throw error;
    }
    return this.#next(req.requestId);
  }

  async countTokens(req: CountTokensRequest): Promise<{ readonly inputTokens: number }> {
    this.calls.push({ kind: 'countTokens', request: req });
    const count = this.#script.countTokens;
    if (count === undefined) {
      throw new FakeScriptError('No countTokens response is scripted.');
    }
    return { inputTokens: count(req) };
  }

  /** Calls that can bill: batch creates and direct sends. Polls and token counts never bill. */
  billableCallCount(): number {
    return this.calls.filter((c) => c.kind === 'createStepBatch' || c.kind === 'sendDirect')
      .length;
  }

  countTokensCallCount(): number {
    return this.calls.filter((c) => c.kind === 'countTokens').length;
  }

  #next(requestId: string): RunOutcome {
    const served = this.#served.get(requestId) ?? 0;
    const outcome = this.#script.outcomes[requestId]?.[served];
    if (outcome === undefined) {
      throw new FakeScriptError(`No outcome is scripted for call ${served + 1} of ${requestId}.`);
    }
    this.#served.set(requestId, served + 1);
    return outcome;
  }
}
