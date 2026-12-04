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

/**
 * Step_Worst_Case in Micro_USD at the Standard_Rate.
 * Input bound: tokens counted for the rendered request (same model, system and messages as the
 * request it bounds) plus `maxTokens` once, as the allowance for `{{previous}}`.
 * Output bound: `maxTokens`. No UTF-8 byte count is used.
 */
export async function stepWorstCase(
  maxTokens: number,
  countTokens: CountTokensFn,
  request: WorstCaseRequest,
): Promise<bigint> {
  if (!Number.isSafeInteger(maxTokens) || maxTokens < 0) {
    throw new UnpricedResponseError();
  }
  const counted = await countTokens(request);
  if (!Number.isSafeInteger(counted.inputTokens) || counted.inputTokens < 0) {
    throw new UnpricedResponseError();
  }
  return computeCost(
    {
      inputTokens: counted.inputTokens + maxTokens,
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
