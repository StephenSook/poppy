import { describe, expect, it } from 'vitest';
import { release, reserve, settle } from '../../src/budget/ledger.js';
import {
  releaseWithRetry,
  requireEnvironment,
  reserveWithRetry,
  settleWithRetry,
} from '../../src/db/transactions.js';
import { BudgetExceededError, DatabaseBusyError, MissingEnvironmentError } from '../../src/errors.js';
import { InMemoryBudgetDb, sampleRun } from '../helpers/in-memory-budget-db.js';

const CAP = 'cap-1';
const noWait = { sleepFn: () => Promise.resolve(), randomFn: () => 0 };

function dbWithCap(cap: bigint): InMemoryBudgetDb {
  const db = new InMemoryBudgetDb();
  db.seedCap(CAP, cap);
  return db;
}

describe('reserve', () => {
  it('admits a reservation exactly at the cap and locks the cap row', async () => {
    const db = dbWithCap(1000n);
    db.seedLedger(300n);
    db.seedReservation('r0', CAP, 200n);
    const { reservationId } = await reserve(db, CAP, 500n);
    expect(db.reservations.map((r) => r.id)).toContain(reservationId);
    expect(db.reservations).toHaveLength(2);
    expect(db.lockCalls).toBe(1);
  });

  it('refuses one micro-USD over the cap and inserts no row', async () => {
    const db = dbWithCap(1000n);
    db.seedLedger(300n);
    db.seedReservation('r0', CAP, 200n);
    await expect(reserve(db, CAP, 501n)).rejects.toBeInstanceOf(BudgetExceededError);
    expect(db.reservations).toHaveLength(1);
  });

  it('counts adjustments as spend', async () => {
    const db = dbWithCap(1000n);
    db.seedAdjustment(600n);
    await expect(reserve(db, CAP, 401n)).rejects.toBeInstanceOf(BudgetExceededError);
    await expect(reserve(db, CAP, 400n)).resolves.toBeDefined();
  });

  it('refuses when the cap row is missing', async () => {
    const db = new InMemoryBudgetDb();
    await expect(reserve(db, CAP, 1n)).rejects.toBeInstanceOf(BudgetExceededError);
    expect(db.reservations).toHaveLength(0);
  });

  it('refuses an amount of 0 or less', async () => {
    await expect(reserve(dbWithCap(10n), CAP, 0n)).rejects.toBeInstanceOf(RangeError);
  });
});

describe('settle and release', () => {
  it('settle writes the run, the ledger row with the environment, and one settled settlement', async () => {
    const db = dbWithCap(1000n);
    const { reservationId } = await reserve(db, CAP, 100n);
    const result = await settle(db, reservationId, sampleRun('run-1'), 42n, 'dev');
    expect(result).toBe('written');
    expect(db.runs).toHaveLength(1);
    expect(db.ledger).toHaveLength(1);
    expect(db.ledger[0]).toMatchObject({ run_id: 'run-1', amount_micro_usd: 42n, environment: 'dev' });
    expect(db.settlements).toHaveLength(1);
    expect(db.settlements[0]).toMatchObject({ reservation_id: reservationId, state: 'settled' });
    expect(db.maxRowsInTransaction).toBeLessThanOrEqual(3);
  });

  it('release writes one released settlement and no run or ledger row', async () => {
    const db = dbWithCap(1000n);
    const { reservationId } = await reserve(db, CAP, 100n);
    expect(await release(db, reservationId)).toBe('written');
    expect(db.settlements).toHaveLength(1);
    expect(db.settlements[0]?.state).toBe('released');
    expect(db.runs).toHaveLength(0);
    expect(db.ledger).toHaveLength(0);
  });

  it('a second settle or release is a no-op', async () => {
    const db = dbWithCap(1000n);
    const { reservationId } = await reserve(db, CAP, 100n);
    await settle(db, reservationId, sampleRun('run-1'), 42n, 'dev');
    expect(await settle(db, reservationId, sampleRun('run-2'), 42n, 'dev')).toBe('already-settled');
    expect(await release(db, reservationId)).toBe('already-settled');
    expect(db.runs).toHaveLength(1);
    expect(db.ledger).toHaveLength(1);
    expect(db.settlements).toHaveLength(1);
  });

  it('a unique-index violation from the database reads as already settled', async () => {
    const db = dbWithCap(1000n);
    const { reservationId } = await reserve(db, CAP, 100n);
    const racing = {
      read: db.read.bind(db),
      transaction: <T>(fn: Parameters<InMemoryBudgetDb['transaction']>[0]) =>
        db.transaction(async (tx) => {
          // Another writer settled after our hasSettlement check.
          const result = await fn({ ...tx, hasSettlement: () => Promise.resolve(false) });
          return result as T;
        }),
    };
    await settle(db, reservationId, sampleRun('run-1'), 5n, 'dev');
    const result = await settle(racing as never, reservationId, sampleRun('run-2'), 5n, 'dev');
    expect(result).toBe('already-settled');
    expect(db.runs).toHaveLength(1);
    expect(db.ledger).toHaveLength(1);
  });

  it('a zero cost settles with no ledger row', async () => {
    const db = dbWithCap(1000n);
    const { reservationId } = await reserve(db, CAP, 100n);
    await settle(db, reservationId, sampleRun('run-1'), 0n, 'dev');
    expect(db.ledger).toHaveLength(0);
    expect(db.settlements).toHaveLength(1);
  });
});

describe('transaction wrappers', () => {
  const env = { RUNNER_ENVIRONMENT: 'dev' };

  it('retries one serialization conflict and leaves one set of rows', async () => {
    const db = dbWithCap(1000n);
    const { reservationId } = await reserveWithRetry(db, CAP, 100n, { env, retry: noWait });
    db.failCommitsWith40001 = 1;
    const before = db.transactionCount;
    await settleWithRetry(db, reservationId, sampleRun('run-1'), 7n, { env, retry: noWait });
    expect(db.transactionCount - before).toBe(2);
    expect(db.runs).toHaveLength(1);
    expect(db.ledger).toHaveLength(1);
    expect(db.settlements).toHaveLength(1);
  });

  it('maps retry exhaustion to DatabaseBusyError with no connection string, and leaves the reservation open', async () => {
    const db = dbWithCap(1000n);
    const { reservationId } = await reserveWithRetry(db, CAP, 100n, { env, retry: noWait });
    db.failCommitsWith40001 = 100;
    const error = await settleWithRetry(db, reservationId, sampleRun('run-1'), 7n, {
      env,
      retry: noWait,
    }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DatabaseBusyError);
    const text = `${(error as Error).name} ${(error as Error).message}`;
    expect(text).not.toMatch(/postgres(ql)?:\/\/|dsql:\/\/|password/i);
    expect(db.settlements).toHaveLength(0);
    expect(db.runs).toHaveLength(0);
  });

  it('release retries too', async () => {
    const db = dbWithCap(1000n);
    const { reservationId } = await reserveWithRetry(db, CAP, 100n, { env, retry: noWait });
    db.failCommitsWith40001 = 1;
    await releaseWithRetry(db, reservationId, { retry: noWait });
    expect(db.settlements).toHaveLength(1);
  });

  it('refuses live writes without RUNNER_ENVIRONMENT', async () => {
    const db = dbWithCap(1000n);
    await expect(reserveWithRetry(db, CAP, 1n, { env: {} })).rejects.toBeInstanceOf(MissingEnvironmentError);
    await expect(
      settleWithRetry(db, 'x', sampleRun('run-1'), 1n, { env: { RUNNER_ENVIRONMENT: ' ' } }),
    ).rejects.toBeInstanceOf(MissingEnvironmentError);
    expect(requireEnvironment({ RUNNER_ENVIRONMENT: 'prod' })).toBe('prod');
    expect(db.transactionCount).toBe(0);
  });
});
