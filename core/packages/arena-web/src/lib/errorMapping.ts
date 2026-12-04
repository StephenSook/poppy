import type { ApiProblemError, ProblemConflictRoundStateReason } from '@poppy/api-client';

/** Every problem body the generated client can hand to an ApiProblemError. */
export type ClientProblem = ApiProblemError['problem'];

/** Every problem `type` URI the generated client knows. */
export type ClientProblemType = ClientProblem['type'];

export type NextStepMessage = string;

/**
 * The next step shown under a problem, keyed by problem `type`. Typed as a full Record over the
 * generated client's problem types, so regenerating the client with a new type fails the build
 * until a next step is written for it.
 */
export const NEXT_STEP_BY_TYPE: Readonly<Record<ClientProblemType, NextStepMessage>> = {
  '/v1/problems/validation-error': 'Check the fields listed below and try again.',
  '/v1/problems/unauthorized': 'Your session has ended. Enter your invite code again.',
  '/v1/problems/forbidden': 'This action is not available for your seat.',
  '/v1/problems/not-found': 'This page or round could not be found.',
  '/v1/problems/idempotency-key-reused': 'Reload the page and try again.',
  '/v1/problems/conflict-round-state': 'See the message below for what to do next.',
  '/v1/problems/rate-limited': 'Wait for the time shown, then try again.',
  '/v1/problems/dependency-unavailable': 'The service is briefly unavailable. Try again shortly.',
  '/v1/problems/internal-error': 'Something went wrong on our side. Try again.',
};

/**
 * One message per conflict-round-state reason. The Record type makes TypeScript fail the build
 * when the generated enum gains a reason this map does not cover.
 */
export const CONFLICT_REASON_MESSAGE: Readonly<Record<ProblemConflictRoundStateReason, string>> = {
  'no-seat-available': 'No seat is open for this round right now.',
  'seat-not-assigned': 'You have not claimed a seat in this round yet.',
  'seat-not-open': 'Your seat is not open for voting.',
  'seat-not-closed': 'Your seat has not finished yet.',
  'workflow-cap-reached': 'This workflow has reached its limit for this round.',
  'task-already-shown': 'That task was already shown in your seat.',
  'not-in-seat-schedule': 'That pair is not part of your seat.',
  'round-complete': 'This round is complete.',
  'round-closed': 'This round is closed.',
  'identity-already-seated': 'You already have a seat in this round.',
  'token-recorded-with-different-choice': 'That ballot was already recorded with a different choice.',
  'token-recorded-with-different-record': 'That ballot was already recorded differently.',
};

/** Shown for an error response whose body is not a contract problem. No title or detail is invented. */
export const NON_PROBLEM_MESSAGE = 'Something went wrong and the server sent no details. Try again.';

/**
 * Seam for the "not enough votes yet" state on the verdict route.
 *
 * Today the server sends the same 404 not-found problem for a round that does not exist and for a
 * round that is not complete, so nothing in the body can tell them apart. The engine's verdict gate
 * message is never sent to clients, so no wording can be matched either.
 *
 * This returns false for every problem until the separate back-end contract spec adds an additive
 * not-complete field to the problem body. That spec then changes only this function.
 */
export function isNotCompleteProblem(_problem: ClientProblem): boolean {
  return false;
}
