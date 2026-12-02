import { describe, it, expect, vi } from 'vitest';
import fc from 'fast-check';
import { withSerializationRetry, RETRY_POLICY, RetryExhaustedError } from './retry.js';

/** Creates a serialization-failure error (SQLSTATE 40001). */
function serializationError(): Error {
  const e = new Error('serialization failure') as Error & { code: string };
  e.code = '40001';
  return e;
}

/** Creates a non-retriable error. */
function otherError(code: string): Error {
  const e = new Error('other error') as Error & { code: string };
  e.code = code;
  return e;
}

/** Overrides that make sleep instant and time advance per attempt. */
const instantOverrides = {
  sleepFn: (_ms: number) => Promise.resolve(),
  now: (() => {
    // Advance by 1 ms per call so elapsed time stays well under 5 s.
    let t = 0;
    return () => t++;
  })(),
  randomFn: () => 0,
};

describe('withSerializationRetry', () => {
  it('succeeds on first try with no retry', async () => {
    const fn = vi.fn().mockResolvedValue(42);
    const result = await withSerializationRetry(fn, RETRY_POLICY, instantOverrides);
    expect(result).toBe(42);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('succeeds on a later attempt', async () => {
    let calls = 0;
    const fn = vi.fn().mockImplementation(async () => {
      calls++;
      if (calls < 3) throw serializationError();
      return 'ok';
    });
    const result = await withSerializationRetry(fn, RETRY_POLICY, instantOverrides);
    expect(result).toBe('ok');
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('throws RetryExhaustedError after maxAttempts on constant 40001', async () => {
    const fn = vi.fn().mockRejectedValue(serializationError());
    await expect(
      withSerializationRetry(fn, RETRY_POLICY, instantOverrides),
    ).rejects.toBeInstanceOf(RetryExhaustedError);
    expect(fn).toHaveBeenCalledTimes(RETRY_POLICY.maxAttempts);
  });

  it('never retries on a non-40001 code', async () => {
    const err = otherError('23505');
    const fn = vi.fn().mockRejectedValue(err);
    await expect(
      withSerializationRetry(fn, RETRY_POLICY, instantOverrides),
    ).rejects.toBe(err);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('RetryExhaustedError exposes attempts and elapsedMs', async () => {
    const fn = vi.fn().mockRejectedValue(serializationError());
    try {
      await withSerializationRetry(fn, RETRY_POLICY, instantOverrides);
      expect.fail('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(RetryExhaustedError);
      const e = err as RetryExhaustedError;
      expect(e.attempts).toBe(RETRY_POLICY.maxAttempts);
      expect(typeof e.elapsedMs).toBe('number');
    }
  });

  it('RETRY_POLICY is frozen', () => {
    expect(Object.isFrozen(RETRY_POLICY)).toBe(true);
  });
});

describe('withSerializationRetry property tests', () => {
  it('never exceeds maxAttempts on constant 40001', async () => {
    await fc.assert(
      fc.asyncProperty(fc.constant(undefined), async () => {
        let callCount = 0;
        const fn = async () => {
          callCount++;
          throw serializationError();
        };
        try {
          await withSerializationRetry(fn, RETRY_POLICY, {
            sleepFn: () => Promise.resolve(),
            now: (() => { let t = 0; return () => t++; })(),
            randomFn: () => 0,
          });
        } catch (err) {
          expect(err).toBeInstanceOf(RetryExhaustedError);
        }
        expect(callCount).toBeLessThanOrEqual(RETRY_POLICY.maxAttempts);
      }),
      { numRuns: 20 },
    );
  });

  it('never retries on a non-40001 code (property)', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.string({ minLength: 1, maxLength: 10 }).filter((s) => s !== '40001'),
        async (code) => {
          let callCount = 0;
          const fn = async (): Promise<never> => {
            callCount++;
            throw otherError(code);
          };
          try {
            await withSerializationRetry(fn, RETRY_POLICY, instantOverrides);
          } catch {
            // expected
          }
          expect(callCount).toBe(1);
        },
      ),
      { numRuns: 50 },
    );
  });

  it('always throws RetryExhaustedError when fn always throws 40001 (property)', async () => {
    await fc.assert(
      fc.asyncProperty(fc.constant(undefined), async () => {
        const fn = async (): Promise<never> => {
          throw serializationError();
        };
        await expect(
          withSerializationRetry(fn, RETRY_POLICY, {
            sleepFn: () => Promise.resolve(),
            now: (() => { let t = 0; return () => t++; })(),
            randomFn: () => 0,
          }),
        ).rejects.toBeInstanceOf(RetryExhaustedError);
      }),
      { numRuns: 20 },
    );
  });

  it('succeeds when fn eventually succeeds (property)', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 0, max: RETRY_POLICY.maxAttempts - 1 }),
        async (failCount) => {
          let calls = 0;
          const fn = async () => {
            calls++;
            if (calls <= failCount) throw serializationError();
            return 'done';
          };
          const result = await withSerializationRetry(fn, RETRY_POLICY, {
            sleepFn: () => Promise.resolve(),
            now: (() => { let t = 0; return () => t++; })(),
            randomFn: () => 0,
          });
          expect(result).toBe('done');
          expect(calls).toBe(failCount + 1);
        },
      ),
      { numRuns: 50 },
    );
  });
});
