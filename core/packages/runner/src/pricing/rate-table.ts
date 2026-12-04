/**
 * The single source of model prices.
 *
 * Source: Anthropic pricing, cached 2026-11-03. The rates are founder-given and are not read
 * from the network. Unit: Micro_USD (one millionth of a US dollar) per million tokens.
 * The Batch_Rate is 50 percent of these figures and is applied in cost.ts, not stored here.
 */

export interface Rate {
  readonly inputMicroUsdPerMtok: bigint;
  readonly outputMicroUsdPerMtok: bigint;
  readonly cacheReadMicroUsdPerMtok: bigint;
  readonly cacheWriteMicroUsdPerMtok: bigint;
}

export const RATE_TABLE: Readonly<Record<string, Rate>> = Object.freeze({
  'claude-sonnet-5-5': Object.freeze({
    inputMicroUsdPerMtok: 2_000_000n, // 2.00 USD
    outputMicroUsdPerMtok: 10_000_000n, // 10.00 USD
    cacheReadMicroUsdPerMtok: 100_000n, // 0.10 USD
    cacheWriteMicroUsdPerMtok: 2_500_000n, // 2.50 USD
  }),
});

/** Returns the Standard_Rate of a model, or undefined when the model is not priced. */
export function lookupRate(model: string): Rate | undefined {
  return Object.hasOwn(RATE_TABLE, model) ? RATE_TABLE[model] : undefined;
}
