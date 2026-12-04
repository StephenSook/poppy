import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { release, reserve, settle } from '../../src/budget/ledger.js';
import { InMemoryBudgetDb, sampleRun } from '../helpers/in-memory-budget-db.js';

const CAP_ID = 'cap-1';

describe('ledger settlement', () => {
  it('Feature: model-runner, Property 3: at most one settlement per reservation', async () => {
    // **Validates: Requirements 10.7, 12.3, 12.4, 16.7**
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.constantFrom('settle', 'release'), { minLength: 1, maxLength: 10 }),
        async (ops) => {
          const db = new InMemoryBudgetDb();
          db.seedCap(CAP_ID, 1_000_000n);
          const { reservationId } = await reserve(db, CAP_ID, 1000n);
          const other = await reserve(db, CAP_ID, 1000n);

          for (const [i, op] of ops.entries()) {
            if (op === 'settle') {
              await settle(db, reservationId, sampleRun(`run-${i}`), 10n, 'test');
            } else {
              await release(db, reservationId);
            }
          }

          const own = db.settlements.filter((s) => s.reservation_id === reservationId);
          expect(own).toHaveLength(1);
          // The first call decides the state, and its side rows exist exactly once.
          const first = ops[0];
          expect(own[0]?.state).toBe(first === 'settle' ? 'settled' : 'released');
          expect(db.runs).toHaveLength(first === 'settle' ? 1 : 0);
          expect(db.ledger).toHaveLength(first === 'settle' ? 1 : 0);
          // The untouched reservation stays open.
          expect(db.settlements.some((s) => s.reservation_id === other.reservationId)).toBe(false);
        },
      ),
      { numRuns: 200 },
    );
  });
});
