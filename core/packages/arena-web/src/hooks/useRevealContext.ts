import type { RevealContext } from '../../testids.ts';
import { getSessionRole } from '../session.ts';

/**
 * The one seam where reveal availability enters the UI. It is read from the response shape
 * alone: true for `available === true` (seat reveal) or for a `reveal` object holding a
 * non-empty string `workflowOutputId` (practice ballot). Every other value is false. The UI
 * never computes availability from dates or round state.
 */
export function revealAvailabilityFrom(response: unknown): boolean {
  if (typeof response !== 'object' || response === null) return false;
  const record = response as Record<string, unknown>;
  if (record['available'] === true) return true;
  const reveal = record['reveal'];
  if (typeof reveal !== 'object' || reveal === null) return false;
  const workflowOutputId = (reveal as Record<string, unknown>)['workflowOutputId'];
  return typeof workflowOutputId === 'string' && workflowOutputId.length > 0;
}

/** Builds the context handed to transition(). Practice for a judge session, else counted. */
export function useRevealContext(response?: unknown): RevealContext {
  return {
    voterKind: getSessionRole() === 'judge' ? 'practice' : 'counted',
    availability: revealAvailabilityFrom(response),
  };
}
