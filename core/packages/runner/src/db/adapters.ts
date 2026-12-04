import { createDbClient, type DbClient } from '@poppy/db';
import {
  arena_envelopes,
  model_budget_adjustments,
  model_budget_cap,
  model_budget_ledger,
  model_budget_reservations,
  model_budget_settlements,
  runs,
  tasks,
  task_sets,
  workflow_versions,
  workflows,
} from '@poppy/db';
import { getTableName, sql, type SQL, type Table } from 'drizzle-orm';
import type {
  BudgetDb,
  BudgetReadTx,
  BudgetWriteTx,
  NewLedgerRow,
  NewReservationRow,
  NewRunRow,
  NewSettlementRow,
} from '../budget/ledger.js';
import { BudgetExceededError } from '../errors.js';
import type { EnvelopeDb } from '../envelope/load.js';
import type { RunPlanDb } from '../manifest/validate.js';

/**
 * Drizzle-backed implementations of BudgetDb, RunPlanDb and EnvelopeDb, and the cap row lookup.
 *
 * Every query is built with drizzle-orm's `sql` template, so every value is sent as a bound
 * parameter. Table and column names come from the `@poppy/db` schema objects through
 * `sql.identifier`, so a renamed column fails here and in the test. The typed checks below refuse
 * a malformed UUID, a non-integer, a malformed decimal or an invalid date before any query is
 * built.
 *
 * Serialization retry is added around these transactions by `db/transactions.ts`, which calls
 * `withSerializationRetry` from `@poppy/db`. This file only makes the SQLSTATE visible to it.
 */

/** The part of a Drizzle Postgres database (or transaction) this file uses. */
export interface DrizzleLike {
  execute(query: SQL): Promise<unknown>;
  transaction<T>(fn: (tx: DrizzleLike) => Promise<T>): Promise<T>;
}

/** The real DbClient from `@poppy/db`, seen through the two methods used here. */
export function asDrizzleLike(db: DbClient): DrizzleLike {
  return db as unknown as DrizzleLike;
}

/**
 * Builds the client from the environment, the same way the API does: DSQL_ENDPOINT (with
 * DSQL_USER, default `admin`, and AWS_REGION) when set, else DATABASE_URL. Neither value is ever
 * put in a message. With DATABASE_URL, `createDbClient` reads `process.env` itself.
 */
export function createDbClientFromEnv(
  env: Readonly<Record<string, string | undefined>> = process.env,
): DbClient {
  const endpoint = env['DSQL_ENDPOINT'];
  if (endpoint !== undefined && endpoint !== '') {
    const region = env['AWS_REGION'];
    if (region === undefined || region === '') throw new Error('AWS_REGION is not set.');
    const user = env['DSQL_USER'];
    return createDbClient({
      host: endpoint,
      user: user !== undefined && user !== '' ? user : 'admin',
      region,
    });
  }
  const url = env['DATABASE_URL'];
  if (url === undefined || url === '') throw new Error('Neither DSQL_ENDPOINT nor DATABASE_URL is set.');
  return createDbClient();
}

// ---------------------------------------------------------------------------------------------
// Names and typed checks
// ---------------------------------------------------------------------------------------------

interface NamedColumn {
  readonly name: string;
}

function tbl(table: Table): SQL {
  return sql`${sql.identifier(getTableName(table))}`;
}

function col(column: NamedColumn): SQL {
  return sql`${sql.identifier(column.name)}`;
}

/** "table"."column", for the correlated subquery. */
function qcol(table: Table, column: NamedColumn): SQL {
  return sql`${tbl(table)}.${col(column)}`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function uuid(value: string): string {
  if (!UUID.test(value)) throw new RangeError('Expected a UUID.');
  return value;
}

function int(value: number): number {
  if (!Number.isSafeInteger(value)) throw new RangeError('Expected a safe integer.');
  return value;
}

/** A bigint is sent as its decimal text, which Postgres reads into the bigint column exactly. */
function bigintParam(value: bigint): string {
  return value.toString();
}

function decimal(value: string): string {
  if (!/^-?\d+(\.\d+)?$/.test(value)) throw new RangeError('Expected a decimal string.');
  return value;
}

function timestamp(value: Date): Date {
  if (Number.isNaN(value.getTime())) throw new RangeError('Expected a valid date.');
  return value;
}

/** INSERT INTO "t" ("a", "b") VALUES ($1, $2). The values are checked before this is called. */
function insert(table: Table, columns: readonly (readonly [NamedColumn, unknown])[]): SQL {
  const names = sql.join(
    columns.map(([c]) => col(c)),
    sql`, `,
  );
  const values = sql.join(
    columns.map(([, value]) => sql`${value}`),
    sql`, `,
  );
  return sql`INSERT INTO ${tbl(table)} (${names}) VALUES (${values})`;
}

// ---------------------------------------------------------------------------------------------
// Result handling
// ---------------------------------------------------------------------------------------------

type Row = Readonly<Record<string, unknown>>;

function rowsOf(result: unknown): readonly Row[] {
  if (Array.isArray(result)) return result as readonly Row[];
  if (typeof result === 'object' && result !== null && Array.isArray((result as { rows?: unknown }).rows)) {
    return (result as { rows: readonly Row[] }).rows;
  }
  return [];
}

function sqlState(err: unknown): string | undefined {
  if (typeof err !== 'object' || err === null) return undefined;
  const code = (err as { code?: unknown }).code;
  return typeof code === 'string' ? code : undefined;
}

/**
 * Drizzle wraps a driver error in a DrizzleQueryError and keeps the SQLSTATE on `cause`. The
 * retry helper and the ledger look at `err.code`, so the driver error is rethrown instead.
 */
function unwrapDbError(err: unknown): unknown {
  if (sqlState(err) !== undefined) return err;
  const cause = typeof err === 'object' && err !== null ? (err as { cause?: unknown }).cause : undefined;
  return sqlState(cause) !== undefined ? cause : err;
}

async function run(db: DrizzleLike, query: SQL): Promise<readonly Row[]> {
  try {
    return rowsOf(await db.execute(query));
  } catch (err) {
    throw unwrapDbError(err);
  }
}

function toBigInt(value: unknown): bigint {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number' && Number.isSafeInteger(value)) return BigInt(value);
  if (typeof value === 'string' && /^-?\d+$/.test(value)) return BigInt(value);
  throw new TypeError('The database returned a value that is not an integer.');
}

// ---------------------------------------------------------------------------------------------
// BudgetDb
// ---------------------------------------------------------------------------------------------

async function sumOf(db: DrizzleLike, table: Table, column: NamedColumn): Promise<bigint> {
  const rows = await run(db, sql`SELECT COALESCE(SUM(${col(column)}), 0) AS total FROM ${tbl(table)}`);
  return toBigInt(rows[0]?.['total'] ?? 0);
}

function readTx(db: DrizzleLike, lock: boolean): BudgetReadTx & { lockCap(capId: string): Promise<bigint | undefined> } {
  const selectCap = async (capId: string, forUpdate: boolean): Promise<bigint | undefined> => {
    const id = uuid(capId);
    const tail = forUpdate ? sql` FOR UPDATE` : sql``;
    const rows = await run(
      db,
      sql`SELECT ${col(model_budget_cap.cap_micro_usd)} AS cap FROM ${tbl(model_budget_cap)} WHERE ${col(model_budget_cap.id)} = ${id}${tail}`,
    );
    const first = rows[0];
    return first === undefined ? undefined : toBigInt(first['cap']);
  };
  return {
    readCapMicroUsd: (capId) => selectCap(capId, false),
    lockCap: (capId) => {
      if (!lock) throw new Error('The cap row is locked only inside a write transaction.');
      return selectCap(capId, true);
    },
    sumLedgerMicroUsd: () => sumOf(db, model_budget_ledger, model_budget_ledger.amount_micro_usd),
    sumAdjustmentsMicroUsd: () =>
      sumOf(db, model_budget_adjustments, model_budget_adjustments.amount_micro_usd),
    sumOpenReservationsMicroUsd: async () => {
      const r = model_budget_reservations;
      const s = model_budget_settlements;
      const rows = await run(
        db,
        sql`SELECT COALESCE(SUM(${qcol(r, r.amount_micro_usd)}), 0) AS total FROM ${tbl(r)} WHERE NOT EXISTS (SELECT 1 FROM ${tbl(s)} WHERE ${qcol(s, s.reservation_id)} = ${qcol(r, r.id)})`,
      );
      return toBigInt(rows[0]?.['total'] ?? 0);
    },
    readSpendAndOpenMicroUsd: async () => {
      const r = model_budget_reservations;
      const s = model_budget_settlements;
      const l = model_budget_ledger;
      const a = model_budget_adjustments;
      const rows = await run(
        db,
        sql`SELECT (SELECT COALESCE(SUM(${qcol(l, l.amount_micro_usd)}), 0) FROM ${tbl(l)}) + (SELECT COALESCE(SUM(${qcol(a, a.amount_micro_usd)}), 0) FROM ${tbl(a)}) AS spend, (SELECT COALESCE(SUM(${qcol(r, r.amount_micro_usd)}), 0) FROM ${tbl(r)} WHERE NOT EXISTS (SELECT 1 FROM ${tbl(s)} WHERE ${qcol(s, s.reservation_id)} = ${qcol(r, r.id)})) AS open_total`,
      );
      return {
        spend: toBigInt(rows[0]?.['spend'] ?? 0),
        open: toBigInt(rows[0]?.['open_total'] ?? 0),
      };
    },
    readReservation: async (reservationId) => {
      const r = model_budget_reservations;
      const s = model_budget_settlements;
      const id = uuid(reservationId);
      const rows = await run(
        db,
        sql`SELECT ${qcol(r, r.id)} AS reservation_id, ${qcol(r, r.cap_id)} AS reservation_cap_id, ${qcol(r, r.amount_micro_usd)} AS reservation_amount, EXISTS (SELECT 1 FROM ${tbl(s)} WHERE ${qcol(s, s.reservation_id)} = ${qcol(r, r.id)}) AS is_settled FROM ${tbl(r)} WHERE ${qcol(r, r.id)} = ${id}`,
      );
      const first = rows[0];
      if (first === undefined) return undefined;
      const rowId = first['reservation_id'];
      const capId = first['reservation_cap_id'];
      if (typeof rowId !== 'string' || typeof capId !== 'string') {
        throw new TypeError('The database returned a reservation id that is not text.');
      }
      const settled = first['is_settled'];
      return {
        id: rowId,
        capId,
        amountMicroUsd: toBigInt(first['reservation_amount']),
        settled: settled === true || settled === 't' || settled === 'true',
      };
    },
  };
}

function writeTx(db: DrizzleLike): BudgetWriteTx {
  const base = readTx(db, true);
  const exec = async (query: SQL): Promise<void> => {
    await run(db, query);
  };
  return {
    ...base,
    lockCapOfReservation: async (reservationId) => {
      const r = model_budget_reservations;
      const id = uuid(reservationId);
      const rows = await run(
        db,
        sql`SELECT ${qcol(model_budget_cap, model_budget_cap.id)} AS locked_id FROM ${tbl(model_budget_cap)} JOIN ${tbl(r)} ON ${qcol(r, r.cap_id)} = ${qcol(model_budget_cap, model_budget_cap.id)} WHERE ${qcol(r, r.id)} = ${id} FOR UPDATE OF ${tbl(model_budget_cap)}`,
      );
      const capId = rows[0]?.['locked_id'];
      return typeof capId === 'string' ? capId : undefined;
    },
    hasSettlement: async (reservationId) => {
      const s = model_budget_settlements;
      const id = uuid(reservationId);
      const rows = await run(
        db,
        sql`SELECT 1 AS found FROM ${tbl(s)} WHERE ${col(s.reservation_id)} = ${id} LIMIT 1`,
      );
      return rows.length > 0;
    },
    insertReservation: async (row: NewReservationRow) => {
      const t = model_budget_reservations;
      const values = [
        [t.id, uuid(row.id)],
        [t.cap_id, uuid(row.cap_id)],
        [t.amount_micro_usd, bigintParam(row.amount_micro_usd)],
        [t.created_at, timestamp(row.created_at)],
      ] as const;
      await exec(insert(t, values));
    },
    insertRun: async (row: NewRunRow) => {
      const values = [
        [runs.id, uuid(row.id)],
        [runs.workflow_version_id, uuid(row.workflow_version_id)],
        [runs.task_id, uuid(row.task_id)],
        [runs.envelope_hash, row.envelope_hash],
        [runs.model, row.model],
        [runs.effort, row.effort],
        [runs.harness_ref, row.harness_ref],
        [runs.input_tokens, int(row.input_tokens)],
        [runs.output_tokens, int(row.output_tokens)],
        [runs.cost_usd_cents, int(row.cost_usd_cents)],
        [runs.wall_seconds, decimal(row.wall_seconds)],
        [runs.output_hash, row.output_hash],
        [runs.output_s3_key, row.output_s3_key],
        [runs.status, row.status],
        [runs.created_at, timestamp(row.created_at)],
      ] as const;
      await exec(insert(runs, values));
    },
    insertLedger: async (row: NewLedgerRow) => {
      const t = model_budget_ledger;
      const values = [
        [t.id, uuid(row.id)],
        [t.run_id, uuid(row.run_id)],
        [t.amount_micro_usd, bigintParam(row.amount_micro_usd)],
        [t.environment, row.environment],
        [t.created_at, timestamp(row.created_at)],
      ] as const;
      await exec(insert(t, values));
    },
    insertSettlement: async (row: NewSettlementRow) => {
      const t = model_budget_settlements;
      const values = [
        [t.id, uuid(row.id)],
        [t.reservation_id, uuid(row.reservation_id)],
        [t.state, row.state],
        [t.created_at, timestamp(row.created_at)],
      ] as const;
      await exec(insert(t, values));
    },
  };
}

/** BudgetDb over a Drizzle database. A transaction rolls back when its function throws. */
export function createBudgetDb(db: DrizzleLike): BudgetDb {
  return {
    transaction: async (fn) => {
      try {
        return await db.transaction((tx) => fn(writeTx(tx)));
      } catch (err) {
        throw unwrapDbError(err);
      }
    },
    read: (fn) => fn(readTx(db, false)),
  };
}

/**
 * The id of the one `model_budget_cap` row. Refuses when there is none or more than one, because
 * the lifetime cap is a single row.
 */
export async function findCapRowId(db: DrizzleLike): Promise<string> {
  const rows = await run(
    db,
    sql`SELECT ${col(model_budget_cap.id)} AS id FROM ${tbl(model_budget_cap)} LIMIT 2`,
  );
  if (rows.length === 0) throw new BudgetExceededError('No budget cap row was found.');
  if (rows.length > 1) throw new BudgetExceededError('More than one budget cap row was found.');
  const id = rows[0]?.['id'];
  if (typeof id !== 'string' || !UUID.test(id)) throw new TypeError('The cap row id is not a UUID.');
  return id;
}

// ---------------------------------------------------------------------------------------------
// RunPlanDb and EnvelopeDb
// ---------------------------------------------------------------------------------------------

function idsOf(rows: readonly Row[]): readonly string[] {
  return rows.map((row) => {
    const id = row['id'];
    if (typeof id !== 'string') throw new TypeError('The database returned an id that is not text.');
    return id;
  });
}

/** Read access to `workflow_versions` by `harness_ref` and `tasks` by `commitment`, per arena. */
export function createRunPlanDb(db: DrizzleLike): RunPlanDb {
  return {
    findWorkflowVersionIdsByHarnessRef: async (harnessRef, arenaKind) =>
      idsOf(
        await run(
          db,
          sql`SELECT ${qcol(workflow_versions, workflow_versions.id)} AS id FROM ${tbl(workflow_versions)} JOIN ${tbl(workflows)} ON ${qcol(workflows, workflows.id)} = ${qcol(workflow_versions, workflow_versions.workflow_id)} WHERE ${qcol(workflow_versions, workflow_versions.harness_ref)} = ${harnessRef} AND ${qcol(workflows, workflows.arena_kind)} = ${arenaKind}`,
        ),
      ),
    findTaskIdsByCommitment: async (commitment, arenaKind) =>
      idsOf(
        await run(
          db,
          sql`SELECT ${qcol(tasks, tasks.id)} AS id FROM ${tbl(tasks)} JOIN ${tbl(task_sets)} ON ${qcol(task_sets, task_sets.id)} = ${qcol(tasks, tasks.task_set_id)} WHERE ${qcol(tasks, tasks.commitment)} = ${commitment} AND ${qcol(task_sets, task_sets.arena_kind)} = ${arenaKind}`,
        ),
      ),
  };
}

/** Read access to `arena_envelopes.envelope` and `arena_kind` by `envelope_hash`. */
export function createEnvelopeDb(db: DrizzleLike): EnvelopeDb {
  return {
    findEnvelopeByHash: async (envelopeHash) => {
      const rows = await run(
        db,
        sql`SELECT ${col(arena_envelopes.envelope)} AS envelope, ${col(arena_envelopes.arena_kind)} AS arena_kind FROM ${tbl(arena_envelopes)} WHERE ${col(arena_envelopes.envelope_hash)} = ${envelopeHash} LIMIT 1`,
      );
      const first = rows[0];
      if (first === undefined) return undefined;
      const arenaKind = first['arena_kind'];
      if (typeof arenaKind !== 'string') throw new TypeError('The database returned an arena_kind that is not text.');
      return { envelope: first['envelope'], arenaKind };
    },
  };
}

export interface DatabaseAdapters {
  readonly budgetDb: BudgetDb;
  readonly planDb: RunPlanDb;
  readonly envelopeDb: EnvelopeDb;
  readonly findCapRowId: () => Promise<string>;
}

/** All four adapters over one connection. */
export function createDatabaseAdapters(db: DrizzleLike): DatabaseAdapters {
  return {
    budgetDb: createBudgetDb(db),
    planDb: createRunPlanDb(db),
    envelopeDb: createEnvelopeDb(db),
    findCapRowId: () => findCapRowId(db),
  };
}
