import type { RevealContext } from '../../testids.ts';

/**
 * The one seam where per-seat reveal availability enters the UI.
 *
 * No contract response carries an availability field or a voter kind today, so this returns
 * false for every response. The back-end contract spec will add the per-seat availability
 * field and the voter kind. When it does, only this function changes: it will return that
 * boolean unchanged and false when the field is absent. The UI never computes availability
 * from dates or round state.
 */
export function revealAvailabilityFrom(response: unknown): boolean {
  void response;
  return false;
}

/** Builds the context handed to transition(). Nothing here is computed from the UI. */
export function useRevealContext(response?: unknown): RevealContext {
  return { voterKind: 'counted', availability: revealAvailabilityFrom(response) };
}
