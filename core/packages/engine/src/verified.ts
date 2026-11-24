import { engineError } from './errors.js';
import type { EngineError } from './errors.js';

/**
 * The states transitions trust: those returned by `restoreRoundState` and those built by engine
 * functions from frozen records of plain data. There is no structural fallback, because a frozen
 * object can still hold a getter whose value changes.
 *
 * This module imports nothing but `errors`, so every other module, `release.ts` included, can
 * use it without an import cycle.
 */
const verified = new WeakSet<object>();

/** Records a state that the engine built itself. Returns it. Internal to the package. */
export function markVerified<T extends object>(state: T): T {
  verified.add(state);
  return state;
}

/** True when the state was built by the engine or returned by `restoreRoundState`. */
export function isVerified(state: unknown): boolean {
  return typeof state === 'object' && state !== null && verified.has(state);
}

/**
 * Returns a ValidationError with reason `state-not-frozen` unless the state was built by the
 * engine or returned by `restoreRoundState`. Every transition calls it first.
 */
export function checkFrozenState(state: unknown): { ok: false; error: EngineError } | null {
  if (isVerified(state)) return null;
  return {
    ok: false,
    error: engineError('ValidationError', 'The round state must be restored or produced by the engine.', {
      field: 'state',
      reason: 'state-not-frozen',
    }),
  };
}
