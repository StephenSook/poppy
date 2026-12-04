import { BudgetExceededError } from '../errors.js';
import type { BudgetDb } from './ledger.js';

export interface BudgetReport {
  readonly capMicroUsd: bigint;
  readonly spendMicroUsd: bigint;
  readonly openReservationsMicroUsd: bigint;
  readonly remainingMicroUsd: bigint;
}

/** Formats micro-USD as dollars with 6 decimals, using bigint math only. */
export function microUsdToUsdString(micro: bigint): string {
  const negative = micro < 0n;
  const abs = negative ? -micro : micro;
  const whole = abs / 1_000_000n;
  const frac = (abs % 1_000_000n).toString().padStart(6, '0');
  return `${negative ? '-' : ''}${whole}.${frac}`;
}

/**
 * Recomputes the report from stored rows with selects only: cap, spend (ledger plus adjustments),
 * open reservations, and the cap left after both.
 */
export async function buildBudgetReport(db: BudgetDb, capRowId: string): Promise<BudgetReport> {
  return db.read(async (tx) => {
    const cap = await tx.readCapMicroUsd(capRowId);
    if (cap === undefined) throw new BudgetExceededError('No budget cap row was found.');
    const spend = (await tx.sumLedgerMicroUsd()) + (await tx.sumAdjustmentsMicroUsd());
    const open = await tx.sumOpenReservationsMicroUsd();
    return {
      capMicroUsd: cap,
      spendMicroUsd: spend,
      openReservationsMicroUsd: open,
      remainingMicroUsd: cap - spend - open,
    };
  });
}

/** One line per figure, in micro-USD and US dollars. */
export function formatBudgetReport(report: BudgetReport): readonly string[] {
  const line = (label: string, micro: bigint): string =>
    `${label}: ${micro} micro-USD (${microUsdToUsdString(micro)} USD)`;
  return [
    line('cap', report.capMicroUsd),
    line('spend', report.spendMicroUsd),
    line('open reservations', report.openReservationsMicroUsd),
    line('remaining', report.remainingMicroUsd),
  ];
}
