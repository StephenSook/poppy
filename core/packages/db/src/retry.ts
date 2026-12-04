/**
 * Serialization-failure retry helper for DSQL (and plain PostgreSQL in dev).
 *
 * Retries a transaction function on SQLSTATE 40001 with full-jitter exponential backoff,
 * up to a 5-second time budget and at most 6 total attempts.
 */

export interface RetryPolicy {
  /** SQLSTATE that triggers a retry. */
  readonly triggerSqlState: '40001';
  /** Maximum total attempts (first try + retries). */
  readonly maxAttempts: number;
  /** Cap for the jitter window in milliseconds. */
  readonly maxJitterMs: number;
  /** Base for the exponential backoff before the cap in milliseconds. */
  readonly baseMs: number;
  /** Wall-clock budget from the first attempt in milliseconds. */
  readonly timeBudgetMs: number;
}

export const RETRY_POLICY: RetryPolicy = Object.freeze({
  triggerSqlState: '40001',
  maxAttempts: 6,
  maxJitterMs: 1000,
  baseMs: 20,
  timeBudgetMs: 5000,
} satisfies RetryPolicy);

export class RetryExhaustedError extends Error {
  readonly attempts: number;
  readonly elapsedMs: number;

  constructor(attempts: number, elapsedMs: number) {
    super(
      `Serialization retry exhausted after ${attempts} attempt(s) in ${elapsedMs}ms`,
    );
    this.name = 'RetryExhaustedError';
    this.attempts = attempts;
    this.elapsedMs = elapsedMs;
  }
}

/** Returns true when the error signals SQLSTATE 40001 (serialization failure). */
function isSerializationFailure(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const e = err as Record<string, unknown>;
  return e['code'] === '40001';
}

/** Resolves after `ms` milliseconds. */
function sleep(ms: number): Promise<void> {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

/**
 * Runs `fn` and retries on SQLSTATE 40001 per RETRY_POLICY.
 *
 * Throws RetryExhaustedError when the attempt limit or time budget is reached.
 * Rethrows immediately for any other error.
 *
 * The optional `overrides` parameter is used only in tests to inject a fake clock.
 */
export async function withSerializationRetry<T>(
  fn: () => Promise<T>,
  policy: RetryPolicy = RETRY_POLICY,
  overrides?: {
    now?: () => number;
    sleepFn?: (ms: number) => Promise<void>;
    randomFn?: () => number;
  },
): Promise<T> {
  const now = overrides?.now ?? Date.now.bind(Date);
  const sleepFn = overrides?.sleepFn ?? sleep;
  const randomFn = overrides?.randomFn ?? Math.random.bind(Math);

  const start = now();
  let attempts = 0;

  for (;;) {
    attempts++;
    try {
      return await fn();
    } catch (err) {
      if (!isSerializationFailure(err)) throw err;

      const elapsedMs = now() - start;

      if (attempts >= policy.maxAttempts) {
        throw new RetryExhaustedError(attempts, elapsedMs);
      }

      const cap = Math.min(policy.maxJitterMs, policy.baseMs * Math.pow(2, attempts - 1));
      const wait = randomFn() * cap;
      if (elapsedMs + wait >= policy.timeBudgetMs) {
        throw new RetryExhaustedError(attempts, elapsedMs);
      }

      await sleepFn(wait);
    }
  }
}
