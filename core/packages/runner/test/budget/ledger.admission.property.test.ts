import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { reserve } from '../../src/budget/ledger.js';
import { BudgetExceededError } from '../../src/errors.js';
import { InMemoryBudgetDb } from '../helpers/in-memory-budget-db.js';

const CAP_ID = 'cap-1';
const amount = fc.bigInt({ min: 1n, max: 60_000_000n });

describe('ledger admission', () => {
  // Feature: model-runner, Property 2
  it('Feature: model-runner, Property 2: a reservation is admitted iff it fits the cap', async () => {
    // **Validates: Requirements 10.3, 10.4, 16.6**
    await fc.assert(
      fc.asyncProperty(
        fc.bigInt({ min: 1n, max: 100_000_000n }),
        fc.array(amount, { maxLength: 5 }),
        fc.bigInt({ min: 0n, max: 10_000_000n }),
        fc.array(amount, { maxLength: 5 }),
        fc.array(amount, { maxLength: 3 }),
        amount,
        async (cap, ledgerAmounts, adjustment, openAmounts, settledAmounts, requested) => {
          const db = new InMemoryBudgetDb();
          db.seedCap(CAP_ID, cap);
          for (const a of ledgerAmounts) db.seedLedger(a);
          if (adjustment > 0n) db.seedAdjustment(adjustment);
          openAmounts.forEach((a, i) => db.seedReservation(`open-${i}`, CAP_ID, a));
          // Settled and released reservations never count toward the open sum.
          settledAmounts.forEach((a, i) => {
            db.seedReservation(`done-${i}`, CAP_ID, a);
            db.seedSettlement(`done-${i}`, i % 2 === 0 ? 'settled' : 'released');
          });

          const spend = ledgerAmounts.reduce((s, a) => s + a, 0n) + adjustment;
          const open = openAmounts.reduce((s, a) => s + a, 0n);
          const fits = spend + open + requested <= cap;
          const before = db.reservations.length;

          const outcome = await reserve(db, CAP_ID, requested).then(
            () => 'admitted' as const,
            (e: unknown) => {
              if (e instanceof BudgetExceededError) return 'refused' as const;
              throw e;
            },
          );

          expect(outcome).toBe(fits ? 'admitted' : 'refused');
          expect(db.reservations.length).toBe(fits ? before + 1 : before);
        },
      ),
      { numRuns: 200 },
    );
  });
});
