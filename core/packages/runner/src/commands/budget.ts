import type { BudgetDb } from '../budget/ledger.js';
import { buildBudgetReport, formatBudgetReport, type BudgetReport } from '../budget/report.js';

export interface BudgetCommandResult {
  readonly report: BudgetReport;
  readonly lines: readonly string[];
}

/** The `budget` command. Select statements only. It writes no row. */
export async function runBudget(db: BudgetDb, capRowId: string): Promise<BudgetCommandResult> {
  const report = await buildBudgetReport(db, capRowId);
  return { report, lines: formatBudgetReport(report) };
}
