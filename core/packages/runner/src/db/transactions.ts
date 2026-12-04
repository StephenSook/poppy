import { RetryExhaustedError, withSerializationRetry } from '@poppy/db';
import {
  release,
  reserve,
  settle,
  type BudgetDb,
  type LedgerClock,
  type NewRunRow,
  type SettlementResult,
} from '../budget/ledger.js';
import { DatabaseBusyError, MissingEnvironmentError } from '../errors.js';

/** Options for the retry-wrapped transitions. Tests inject a no-wait sleep and an environment. */
export interface TransactionOptions extends LedgerClock {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly retry?: Parameters<typeof withSerializationRetry>[2];
}

/** Returns RUNNER_ENVIRONMENT, or throws MissingEnvironmentError when it is unset or empty. */
export function requireEnvironment(env: Readonly<Record<string, string | undefined>> = process.env): string {
  const value = env['RUNNER_ENVIRONMENT'];
  if (value === undefined || value.trim() === '') throw new MissingEnvironmentError();
  return value;
}

/**
 * Runs `fn` with serialization retry. When the retry budget runs out the reservation stays open
 * and the error carries no connection string.
 */
async function withRetry<T>(fn: () => Promise<T>, options: TransactionOptions): Promise<T> {
  try {
    return await withSerializationRetry(fn, undefined, options.retry);
  } catch (err) {
    if (err instanceof RetryExhaustedError) throw new DatabaseBusyError();
    throw err;
  }
}

export async function reserveWithRetry(
  db: BudgetDb,
  capRowId: string,
  runWorstCaseMicroUsd: bigint,
  options: TransactionOptions = {},
): Promise<{ readonly reservationId: string }> {
  requireEnvironment(options.env);
  return withRetry(() => reserve(db, capRowId, runWorstCaseMicroUsd, options), options);
}

export async function settleWithRetry(
  db: BudgetDb,
  reservationId: string,
  run: NewRunRow,
  runCostMicroUsd: bigint,
  options: TransactionOptions = {},
): Promise<SettlementResult> {
  const environment = requireEnvironment(options.env);
  return withRetry(
    () => settle(db, reservationId, run, runCostMicroUsd, environment, options),
    options,
  );
}

export async function releaseWithRetry(
  db: BudgetDb,
  reservationId: string,
  options: TransactionOptions = {},
): Promise<SettlementResult> {
  return withRetry(() => release(db, reservationId, options), options);
}
