import type { getV1Status } from '@poppy/api-client';
import type { SuccessBody } from './unwrap.ts';

/** The success body of GET /v1/status. */
export type StatusResponse = SuccessBody<Awaited<ReturnType<typeof getV1Status>>>;

export interface StatusLineText {
  /** e.g. "model spend $3.42 of $50 cap", or "model spend not yet measured". */
  readonly spendText: string;
  /** e.g. "128 runs completed", or "runs completed not yet measured". */
  readonly runsText: string;
}

export const SPEND_NOT_MEASURED_TEXT = 'model spend not yet measured';
export const RUNS_NOT_MEASURED_TEXT = 'runs completed not yet measured';

/**
 * Turns the status body into the two phrases of the Home status line. Numbers are printed exactly
 * as the API gave them. A null field never becomes a number: it reads "not yet measured".
 */
export function formatStatusLine(status: StatusResponse): StatusLineText {
  const used = status.modelBudget.usedUsd;
  const count = status.runsCompleted.count;
  return {
    spendText: used === null ? SPEND_NOT_MEASURED_TEXT : `model spend $${String(used)} of $${String(status.modelBudget.capUsd)} cap`,
    runsText: count === null ? RUNS_NOT_MEASURED_TEXT : `${String(count)} runs completed`,
  };
}
