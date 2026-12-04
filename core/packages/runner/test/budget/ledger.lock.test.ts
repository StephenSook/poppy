import { describe, expect, it } from 'vitest';
import { release, reserve, settle } from '../../src/budget/ledger.js';
import { BudgetExceededError } from '../../src/errors.js';
import { InMemoryBudgetDb, sampleRun } from '../helpers/in-memory-budget-db.js';

const CAP = 'cap-1';

/** Lets every queued microtask and timer callback run, so a blocked transaction can show it is blocked. */
const settleTimers = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 5));

function dbWithOpenReservation(cap: bigint, reservation: bigint): InMemoryBudgetDb {
  const db = new InMemoryBudgetDb();
  db.seedCap(CAP, cap);
  db.seedReservation('r0', CAP, reservation);
  return db;
}

describe('admission under the cap lock', () => {
  it('reads spend and open reservations in one statement, after the lock', async () => {
    const db = dbWithOpenReservation(1000n, 600n);
    await reserve(db, CAP, 400n);
    expect(db.lockCalls).toBe(1);
    expect(db.singleReads).toBe(1);
  });

  it('a settlement started while admission holds the cap lock cannot commit until admission ends', async () => {
    const db = dbWithOpenReservation(1000n, 600n);
    let settling: Promise<unknown> | undefined;
    let settlementsDuringAdmission = -1;
    db.onLocked = async () => {
      db.onLocked = undefined;
      settling = settle(db, 'r0', sampleRun('run-1'), 600n, 'dev');
      await settleTimers();
      settlementsDuringAdmission = db.settlements.length;
    };

    await reserve(db, CAP, 400n);
    await settling;

    expect(settlementsDuringAdmission).toBe(0);
    expect(db.reservations.map((r) => r.amount_micro_usd)).toEqual([600n, 400n]);
    expect(db.settlements).toHaveLength(1);
    // Spend plus open reservations never passes the cap after both commits.
    const spend = db.ledger.reduce((s, l) => s + l.amount_micro_usd, 0n);
    const settled = new Set(db.settlements.map((s) => s.reservation_id));
    const open = db.reservations.filter((r) => !settled.has(r.id)).reduce((s, r) => s + r.amount_micro_usd, 0n);
    expect(spend + open).toBeLessThanOrEqual(1000n);
  });

  it('an admission that waited for a settlement sees that settlement, not a stale snapshot', async () => {
    const db = dbWithOpenReservation(1000n, 600n);
    let admission: Promise<unknown> | undefined;
    let reservationsDuringSettlement = -1;
    db.onLocked = async () => {
      db.onLocked = undefined;
      admission = reserve(db, CAP, 900n).then(
        () => 'admitted',
        (e: unknown) => (e instanceof BudgetExceededError ? 'refused' : 'error'),
      );
      await settleTimers();
      reservationsDuringSettlement = db.reservations.length;
    };

    // The run cost 100 of its 600 reservation. After it settles, 100 spent and 900 more fit.
    await settle(db, 'r0', sampleRun('run-1'), 100n, 'dev');

    expect(reservationsDuringSettlement).toBe(1);
    expect(await admission).toBe('admitted');
    expect(db.reservations).toHaveLength(2);
  });

  it('an admission that waited for a settlement is refused when the settled spend leaves no room', async () => {
    const db = dbWithOpenReservation(1000n, 600n);
    let admission: Promise<unknown> | undefined;
    db.onLocked = async () => {
      db.onLocked = undefined;
      admission = reserve(db, CAP, 401n).then(
        () => 'admitted',
        (e: unknown) => (e instanceof BudgetExceededError ? 'refused' : 'error'),
      );
      await settleTimers();
    };

    await settle(db, 'r0', sampleRun('run-1'), 600n, 'dev');

    expect(await admission).toBe('refused');
    expect(db.reservations).toHaveLength(1);
  });

  it('settle and release take the cap lock before any write', async () => {
    const db = dbWithOpenReservation(1000n, 600n);
    db.seedReservation('r1', CAP, 100n);
    await settle(db, 'r0', sampleRun('run-1'), 5n, 'dev');
    await release(db, 'r1');
    expect(db.lockCalls).toBe(2);
  });

  it('settle and release refuse a reservation that does not exist and write nothing', async () => {
    const db = dbWithOpenReservation(1000n, 600n);
    const before = db.snapshot();
    await expect(settle(db, 'missing', sampleRun('run-1'), 5n, 'dev')).rejects.toBeInstanceOf(RangeError);
    await expect(release(db, 'missing')).rejects.toBeInstanceOf(RangeError);
    expect(db.snapshot()).toBe(before);
  });
});
