import { UnpricedResponseError } from '../errors';
import { computeCost } from './cost';
import { lookupRate } from './rate-table';

/** Structural shape of one rendered request, with every `{{previous}}` already replaced by ''. */
export interface WorstCaseRequest {
  readonly model: string;
  readonly system?: string;
  readonly messages: readonly unknown[];
}

/** Structural count-tokens function, so this file imports nothing from the model-client files. */
export type CountTokensFn = (req: WorstCaseRequest) => Promise<{ readonly inputTokens: number }>;

/** What `{{previous}}` can add to a step: one previous reply of up to `maxTokens` per occurrence. */
export interface PreviousAllowance {
  /** Number of `{{previous}}` placeholders in the step's user text. 0 for the first step. */
  readonly occurrences: number;
  /** max_tokens of the previous step, the longest reply it can return. */
  readonly previousMaxTokens: number;
}

/** Counts the `{{previous}}` placeholders in a step's user text. Only the user text is rendered. */
export function countPreviousPlaceholders(userText: string): number {
  return userText.split('{{previous}}').length - 1;
}

/**
 * Step_Worst_Case in Micro_USD at the Standard_Rate.
 * Input bound: tokens counted for the rendered request (same model, system and messages as the
 * request it bounds, with every `{{previous}}` replaced by '') plus, for every `{{previous}}`
 * occurrence, the previous step's max_tokens. Each occurrence is replaced by a full reply.
 * Output bound: `maxTokens`. No UTF-8 byte count is used.
 */
export async function stepWorstCase(
  maxTokens: number,
  countTokens: CountTokensFn,
  request: WorstCaseRequest,
  previous: PreviousAllowance,
): Promise<bigint> {
  if (!Number.isSafeInteger(maxTokens) || maxTokens < 0) {
    throw new UnpricedResponseError();
  }
  if (
    !Number.isSafeInteger(previous.occurrences) ||
    previous.occurrences < 0 ||
    !Number.isSafeInteger(previous.previousMaxTokens) ||
    previous.previousMaxTokens < 0
  ) {
    throw new UnpricedResponseError();
  }
  const counted = await countTokens(request);
  if (!Number.isSafeInteger(counted.inputTokens) || counted.inputTokens < 0) {
    throw new UnpricedResponseError();
  }
  return computeCost(
    {
      inputTokens: counted.inputTokens + previous.occurrences * previous.previousMaxTokens,
      outputTokens: maxTokens,
      cacheWriteTokens: 0,
      cacheReadTokens: 0,
    },
    lookupRate(request.model),
    'standard',
  );
}

/** Run_Worst_Case: the sum of the Step_Worst_Case values of every Step. */
export function runWorstCase(stepValues: readonly bigint[]): bigint {
  return stepValues.reduce((total, value) => total + value, 0n);
}
