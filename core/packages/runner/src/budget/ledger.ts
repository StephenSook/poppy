import { randomUUID } from 'node:crypto';
import { BudgetExceededError } from '../errors.js';

/**
 * Budget ledger transitions: reserve, settle, release.
 *
 * Every function runs its writes in one transaction on the injected BudgetDb. The module does
 * inserts only: no update, delete, trigger, temporary table or DDL. A transaction writes at most
 * MAX_ROWS_PER_TRANSACTION rows, far below the 3,000-row DSQL limit. Serialization retries are
 * added by the wrappers in db/transactions.ts, not here.
 */

/** Most rows any ledger transaction writes: runs + model_budget_ledger + model_budget_settlements. */
export const MAX_ROWS_PER_TRANSACTION = 3;

/** SQLSTATE of a unique-index violation. */
const UNIQUE_VIOLATION = '23505';

/** The `runs` row the runner inserts. Mirrors the columns of the `runs` table. */
export interface NewRunRow {
  readonly id: string;
  readonly workflow_version_id: string;
  readonly task_id: string;
  readonly envelope_hash: string;
  readonly model: string;
  readonly effort: string;
  readonly harness_ref: string;
  readonly input_tokens: number;
  readonly output_tokens: number;
  readonly cost_usd_cents: number;
  /** Decimal string with 3 fractional digits, as the numeric(10,3) column takes it. */
  readonly wall_seconds: string;
  readonly output_hash: string;
  readonly output_s3_key: string;
  readonly status: 'ok' | 'model-refused' | 'upstream-error';
  readonly created_at: Date;
}

export interface NewReservationRow {
  readonly id: string;
  readonly cap_id: string;
  readonly amount_micro_usd: bigint;
  readonly created_at: Date;
}

export interface NewLedgerRow {
  readonly id: string;
  readonly run_id: string;
  readonly amount_micro_usd: bigint;
  readonly environment: string;
  readonly created_at: Date;
}

export interface NewSettlementRow {
  readonly id: string;
  readonly reservation_id: string;
  readonly state: 'settled' | 'released';
  readonly created_at: Date;
}

/** Read-only view of the budget tables. Each method is one select. */
export interface BudgetReadTx {
  /** cap_micro_usd of the cap row, or undefined when the row does not exist. */
  readCapMicroUsd(capId: string): Promise<bigint | undefined>;
  /** Sum of model_budget_ledger.amount_micro_usd. */
  sumLedgerMicroUsd(): Promise<bigint>;
  /** Sum of model_budget_adjustments.amount_micro_usd. */
  sumAdjustmentsMicroUsd(): Promise<bigint>;
  /** Sum of reservation amounts that have no settlement row. */
  sumOpenReservationsMicroUsd(): Promise<bigint>;
  /**
   * Spend (ledger plus adjustments) and open reservations, read by ONE SQL statement, so both
   * figures come from the same snapshot. Admission uses this and never the three sums above.
   */
  readSpendAndOpenMicroUsd(): Promise<{ readonly spend: bigint; readonly open: bigint }>;
  /** One reservation row and whether it has a settlement, or undefined when no such row exists. */
  readReservation(reservationId: string): Promise<ReservationView | undefined>;
}

export interface ReservationView {
  readonly id: string;
  readonly capId: string;
  readonly amountMicroUsd: bigint;
  /** True when a settlement row ('settled' or 'released') exists for it. */
  readonly settled: boolean;
}

/** Write view. Rolled back as a whole when the transaction function throws. */
export interface BudgetWriteTx extends BudgetReadTx {
  /** SELECT ... FOR UPDATE on the cap row. Returns cap_micro_usd, or undefined when absent. */
  lockCap(capId: string): Promise<bigint | undefined>;
  /**
   * SELECT ... FOR UPDATE on the cap row that owns the reservation. Returns the cap row id, or
   * undefined when the reservation does not exist. Settlement and release take the same lock as
   * admission, so a settlement cannot commit while an admission holds the cap row.
   */
  lockCapOfReservation(reservationId: string): Promise<string | undefined>;
  hasSettlement(reservationId: string): Promise<boolean>;
  insertReservation(row: NewReservationRow): Promise<void>;
  insertRun(row: NewRunRow): Promise<void>;
  insertLedger(row: NewLedgerRow): Promise<void>;
  /** Throws an error with code '23505' when the reservation already has a settlement. */
  insertSettlement(row: NewSettlementRow): Promise<void>;
}

/** The executor the ledger runs on. The real one wraps Drizzle. Tests inject an in-memory one. */
export interface BudgetDb {
  transaction<T>(fn: (tx: BudgetWriteTx) => Promise<T>): Promise<T>;
  read<T>(fn: (tx: BudgetReadTx) => Promise<T>): Promise<T>;
}

export interface LedgerClock {
  readonly now?: () => Date;
  readonly newId?: () => string;
}

function isUniqueViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: unknown }).code === UNIQUE_VIOLATION;
}

/**
 * Reserves `amountMicroUsd` against the cap in one transaction. Locks the cap row, adds the
 * amount to Spend (ledger plus adjustments) and to the open reservations, and refuses the whole
 * reservation with BudgetExceededError, inserting nothing, when the total passes the cap.
 */
export async function reserve(
  db: BudgetDb,
  capRowId: string,
  amountMicroUsd: bigint,
  clock: LedgerClock = {},
): Promise<{ readonly reservationId: string }> {
  if (amountMicroUsd <= 0n) throw new RangeError('A reservation amount must be greater than 0.');
  const newId = clock.newId ?? randomUUID;
  const now = clock.now ?? (() => new Date());

  return db.transaction(async (tx) => {
    const cap = await tx.lockCap(capRowId);
    if (cap === undefined) {
      throw new BudgetExceededError('No budget cap row was found. The reservation is refused.');
    }
    const { spend, open } = await tx.readSpendAndOpenMicroUsd();
    const total = spend + open + amountMicroUsd;
    if (total > cap) {
      const remaining = cap - spend - open;
      throw new BudgetExceededError(
        `The reservation would exceed the budget cap. Remaining cap: ${remaining} micro-USD.`,
      );
    }
    const reservationId = newId();
    await tx.insertReservation({
      id: reservationId,
      cap_id: capRowId,
      amount_micro_usd: amountMicroUsd,
      created_at: now(),
    });
    return { reservationId };
  });
}

export type SettlementResult = 'written' | 'already-settled';

/** Takes the cap row lock before any settlement write. A reservation with no row is refused. */
async function lockForSettlement(tx: BudgetWriteTx, reservationId: string): Promise<void> {
  if ((await tx.lockCapOfReservation(reservationId)) === undefined) {
    throw new RangeError('The reservation does not exist. Nothing is settled.');
  }
}

/**
 * Settles a reservation: the runs row, the ledger row and the 'settled' settlement in one
 * transaction. A reservation that already has a settlement is left alone. A zero run cost writes
 * no ledger row, because the ledger requires an amount above 0.
 */
export async function settle(
  db: BudgetDb,
  reservationId: string,
  run: NewRunRow,
  runCostMicroUsd: bigint,
  environment: string,
  clock: LedgerClock = {},
): Promise<SettlementResult> {
  if (runCostMicroUsd < 0n) throw new RangeError('A run cost cannot be negative.');
  const newId = clock.newId ?? randomUUID;
  const now = clock.now ?? (() => new Date());

  try {
    return await db.transaction(async (tx) => {
      await lockForSettlement(tx, reservationId);
      if (await tx.hasSettlement(reservationId)) return 'already-settled';
      await tx.insertRun(run);
      if (runCostMicroUsd > 0n) {
        await tx.insertLedger({
          id: newId(),
          run_id: run.id,
          amount_micro_usd: runCostMicroUsd,
          environment,
          created_at: now(),
        });
      }
      await tx.insertSettlement({
        id: newId(),
        reservation_id: reservationId,
        state: 'settled',
        created_at: now(),
      });
      return 'written';
    });
  } catch (err) {
    // The unique index fired, so another writer settled first. The transaction rolled back.
    if (isUniqueViolation(err)) return 'already-settled';
    throw err;
  }
}

/** Releases a reservation that never billed: one 'released' settlement, no runs or ledger row. */
export async function release(
  db: BudgetDb,
  reservationId: string,
  clock: LedgerClock = {},
): Promise<SettlementResult> {
  const newId = clock.newId ?? randomUUID;
  const now = clock.now ?? (() => new Date());

  try {
    return await db.transaction(async (tx) => {
      await lockForSettlement(tx, reservationId);
      if (await tx.hasSettlement(reservationId)) return 'already-settled';
      await tx.insertSettlement({
        id: newId(),
        reservation_id: reservationId,
        state: 'released',
        created_at: now(),
      });
      return 'written';
    });
  } catch (err) {
    if (isUniqueViolation(err)) return 'already-settled';
    throw err;
  }
}
