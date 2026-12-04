/** The request header that carries a seat-claim key. */
export const IDEMPOTENCY_KEY_HEADER = 'Idempotency-Key';

/**
 * Starts one seat claim. The returned function yields the same key on every call, so every retry
 * of that claim sends the same Idempotency-Key. A different claim calls this again for a fresh key.
 * The key lives only in the closure. It is never persisted.
 */
export function createClaimKey(): () => string {
  let key: string | undefined;
  return () => {
    key ??= crypto.randomUUID();
    return key;
  };
}
