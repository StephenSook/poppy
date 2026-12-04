import { describe, expect, it } from 'vitest';
import { buildBudgetReport, formatBudgetReport, microUsdToUsdString } from '../../src/budget/report.js';
import { runBudget } from '../../src/commands/budget.js';
import { BudgetExceededError } from '../../src/errors.js';
import { InMemoryBudgetDb } from '../helpers/in-memory-budget-db.js';

const CAP = 'cap-1';

function seeded(): InMemoryBudgetDb {
  const db = new InMemoryBudgetDb();
  db.seedCap(CAP, 50_000_000n);
  db.seedLedger(1_500_000n);
  db.seedLedger(500_000n);
  db.seedAdjustment(-100_000n);
  db.seedReservation('open-1', CAP, 2_000_000n);
  db.seedReservation('settled-1', CAP, 700_000n);
  db.seedSettlement('settled-1', 'settled');
  db.seedReservation('released-1', CAP, 900_000n);
  db.seedSettlement('released-1', 'released');
  return db;
}

describe('budget report', () => {
  it('recomputes cap, spend, open reservations and remaining cap from stored rows', async () => {
    const report = await buildBudgetReport(seeded(), CAP);
    expect(report).toEqual({
      capMicroUsd: 50_000_000n,
      spendMicroUsd: 1_900_000n,
      openReservationsMicroUsd: 2_000_000n,
      remainingMicroUsd: 46_100_000n,
    });
  });

  it('prints both units', async () => {
    const { lines } = await runBudget(seeded(), CAP);
    expect(lines).toEqual([
      'cap: 50000000 micro-USD (50.000000 USD)',
      'spend: 1900000 micro-USD (1.900000 USD)',
      'open reservations: 2000000 micro-USD (2.000000 USD)',
      'remaining: 46100000 micro-USD (46.100000 USD)',
    ]);
    expect(formatBudgetReport(await buildBudgetReport(seeded(), CAP))).toEqual(lines);
  });

  it('an open reservation reduces the remaining cap and a released one does not', async () => {
    const db = new InMemoryBudgetDb();
    db.seedCap(CAP, 1000n);
    db.seedReservation('a', CAP, 400n);
    expect((await buildBudgetReport(db, CAP)).remainingMicroUsd).toBe(600n);
    db.seedSettlement('a', 'released');
    expect((await buildBudgetReport(db, CAP)).remainingMicroUsd).toBe(1000n);
  });

  it('the command leaves every table unchanged and opens no write transaction', async () => {
    const db = seeded();
    const before = db.snapshot();
    await runBudget(db, CAP);
    expect(db.snapshot()).toBe(before);
    expect(db.transactionCount).toBe(0);
    expect(db.lockCalls).toBe(0);
  });

  it('refuses when no cap row exists', async () => {
    await expect(buildBudgetReport(new InMemoryBudgetDb(), CAP)).rejects.toBeInstanceOf(BudgetExceededError);
  });

  it('formats small and negative amounts', () => {
    expect(microUsdToUsdString(1n)).toBe('0.000001');
    expect(microUsdToUsdString(-1_500_000n)).toBe('-1.500000');
  });
});
