import type { TokenUsage } from '../pricing/cost.js';
import type { RunRequestState, StepResult } from '../state/schema.js';

/**
 * The failed-run rule (Requirement 11), applied to the recorded Steps of one Run_Request.
 *
 * - The Final_Step ended `ok` with usable text: record `ok`.
 * - The Final_Step ended as a Refusal: record `model-refused` with the text as returned.
 * - Anything else that ends the run (a failed, expired, canceled or refused Step before the
 *   Final_Step, a Step with no usable text, or a Final_Step with no usable text and no Refusal):
 *   record `upstream-error` when any Step billed tokens, with the last reply the run has (or the
 *   empty string); otherwise release the Reservation and record no run.
 *
 * A reply is "usable" when it holds at least one non-whitespace character. The stored text is
 * never trimmed; this test only decides whether the Step produced anything.
 */

export type RunStatus = 'ok' | 'model-refused' | 'upstream-error';

export type RunDisposition =
  | { readonly action: 'release' }
  | { readonly action: 'record'; readonly status: RunStatus; readonly text: string };

/** True when the reply holds at least one non-whitespace character. */
export function hasUsableText(reply: string | undefined): reply is string {
  return reply !== undefined && reply.trim() !== '';
}

/** True when the Step reported any billed token in any class. */
export function isBilled(usage: TokenUsage): boolean {
  return (
    usage.inputTokens > 0 ||
    usage.outputTokens > 0 ||
    usage.cacheWriteTokens > 0 ||
    usage.cacheReadTokens > 0
  );
}

/** True when a Step ended `ok` with usable text, so the next Step can be built from it. */
export function stepAllowsNext(step: StepResult): boolean {
  return step.outcome === 'ok' && hasUsableText(step.reply);
}

/** The Final_Step result, when every Step has a recorded result. */
function finalStep(request: RunRequestState): StepResult | undefined {
  return request.steps.length === request.stepCount ? request.steps[request.stepCount - 1] : undefined;
}

/**
 * True when the Run_Request needs no further Step: the Final_Step has a result, or a Step ended
 * in a way that stops the run (not `ok`, or `ok` with no usable text).
 */
export function runHasEnded(request: RunRequestState): boolean {
  if (request.steps.length >= request.stepCount) return true;
  const last = request.steps[request.steps.length - 1];
  return last !== undefined && !stepAllowsNext(last);
}

/** The last Step_Reply the run has, or the empty string when no Step returned any text. */
export function lastReplyOf(request: RunRequestState): string {
  for (let i = request.steps.length - 1; i >= 0; i -= 1) {
    const reply = request.steps[i]?.reply;
    if (reply !== undefined) return reply;
  }
  return '';
}

/** Decides what to record for an ended Run_Request. Throws when the run has not ended. */
export function classifyRun(request: RunRequestState): RunDisposition {
  if (!runHasEnded(request)) {
    throw new RangeError('classifyRun was called for a run that has not ended.');
  }
  const final = finalStep(request);
  if (final !== undefined) {
    if (final.outcome === 'refused') {
      return { action: 'record', status: 'model-refused', text: final.reply ?? '' };
    }
    if (final.outcome === 'ok' && hasUsableText(final.reply)) {
      return { action: 'record', status: 'ok', text: final.reply };
    }
  }
  const billed = request.steps.some((step) => isBilled(step.usage));
  if (!billed) return { action: 'release' };
  return { action: 'record', status: 'upstream-error', text: lastReplyOf(request) };
}
