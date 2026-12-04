import { describe, expect, it } from 'vitest';
import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import * as schema from '@poppy/db';
import {
  createBudgetDb,
  createDatabaseAdapters,
  createDbClientFromEnv,
  createEnvelopeDb,
  createRunPlanDb,
  findCapRowId,
  type DrizzleLike,
} from '../../src/db/adapters.js';
import { release, reserve, settle, type NewRunRow } from '../../src/budget/ledger.js';
import { buildBudgetReport } from '../../src/budget/report.js';
import { BudgetExceededError } from '../../src/errors.js';

const CAP = '11111111-1111-4111-8111-111111111111';
const RES = '22222222-2222-4222-8222-222222222222';
const RUN = '33333333-3333-4333-8333-333333333333';
const HASH = 'a'.repeat(64);
const ARENA = 'arena-a';

/** One statement as the Postgres driver receives it: text with $n placeholders, and the values. */
interface Rendered {
  readonly sql: string;
  readonly params: readonly unknown[];
}

type Script = (query: Rendered) => unknown;

const dialect = new PgDialect();

/** Renders every statement with Drizzle's Postgres dialect and records it. Runs no SQL. */
class RecordingDb implements DrizzleLike {
  readonly log: (Rendered | 'BEGIN' | 'COMMIT' | 'ROLLBACK')[] = [];
  private readonly script: Script;
  constructor(script: Script = () => ({ rows: [] })) {
    this.script = script;
  }

  async execute(query: SQL): Promise<unknown> {
    const { sql, params } = dialect.sqlToQuery(query);
    const rendered: Rendered = { sql, params };
    this.log.push(rendered);
    // The settlement lock finds its cap row, so these tests reach the writes they check.
    if (sql.includes('AS locked_id')) return { rows: [{ locked_id: CAP }] };
    return this.script(rendered);
  }

  async transaction<T>(fn: (tx: DrizzleLike) => Promise<T>): Promise<T> {
    this.log.push('BEGIN');
    try {
      const result = await fn(this);
      this.log.push('COMMIT');
      return result;
    } catch (err) {
      this.log.push('ROLLBACK');
      throw err;
    }
  }

  statements(): readonly Rendered[] {
    return this.log.filter((l): l is Rendered => typeof l !== 'string');
  }

  inserts(): readonly Rendered[] {
    return this.statements().filter((s) => s.sql.startsWith('INSERT'));
  }
}

function runRow(overrides: Partial<NewRunRow> = {}): NewRunRow {
  return {
    id: RUN,
    workflow_version_id: '44444444-4444-4444-8444-444444444444',
    task_id: '55555555-5555-4555-8555-555555555555',
    envelope_hash: HASH,
    model: 'claude-sonnet-5-5',
    effort: 'high',
    harness_ref: HASH,
    input_tokens: 10,
    output_tokens: 20,
    cost_usd_cents: 3,
    wall_seconds: '1.500',
    output_hash: HASH,
    output_s3_key: `outputs/${HASH}.txt`,
    status: 'ok',
    created_at: new Date('2026-01-02T03:04:05.000Z'),
    ...overrides,
  };
}

function dbError(code: string): Error {
  return Object.assign(new Error('driver error'), { code });
}

/** What Drizzle throws: a wrapper whose `cause` holds the driver error. */
function wrapped(code: string): Error {
  return Object.assign(new Error('Failed query: ...'), { cause: dbError(code) });
}

/** Every value is a $n placeholder: the text holds no quoted literal and no number. */
function expectNoInlineValues(statement: Rendered): void {
  expect(statement.sql, statement.sql).not.toMatch(/'/);
  const placeholders = [...statement.sql.matchAll(/\$(\d+)/g)].map((m) => Number(m[1]));
  expect(placeholders).toEqual(statement.params.map((_, i) => i + 1));
}

describe('schema names', () => {
  it('uses only table and column names that exist in @poppy/db', async () => {
    const db = new RecordingDb((q) => {
      if (q.sql.includes('SUM(')) return { rows: [{ total: '0' }] };
      if (q.sql.includes('"cap_micro_usd" AS cap')) return { rows: [{ cap: '100' }] };
      return { rows: [] };
    });
    const budget = createBudgetDb(db);
    await buildBudgetReport(budget, CAP);
    await budget.transaction(async (tx) => {
      await tx.lockCap(CAP);
      await tx.lockCapOfReservation(RES);
      await tx.readSpendAndOpenMicroUsd();
      await tx.readReservation(RES);
      await tx.hasSettlement(RES);
      await tx.insertReservation({ id: RES, cap_id: CAP, amount_micro_usd: 5n, created_at: new Date(0) });
      await tx.insertRun(runRow());
      await tx.insertLedger({
        id: RES,
        run_id: RUN,
        amount_micro_usd: 5n,
        environment: 'dev',
        created_at: new Date(0),
      });
      await tx.insertSettlement({ id: RES, reservation_id: RES, state: 'settled', created_at: new Date(0) });
    });
    const planDb = createRunPlanDb(db);
    await planDb.findWorkflowVersionIdsByHarnessRef(HASH, 'arena-a');
    await planDb.findTaskIdsByCommitment(HASH, 'arena-a');
    await createEnvelopeDb(db).findEnvelopeByHash(HASH);
    const tables = new Map<string, Set<string>>();
    for (const value of Object.values(schema) as unknown[]) {
      const record = value as Record<string | symbol, unknown> | null;
      const name = record?.[Symbol.for('drizzle:Name')];
      if (typeof name !== 'string') continue;
      const cols = new Set<string>();
      for (const c of Object.values(record as Record<string, unknown>)) {
        const colName = (c as { name?: unknown } | null)?.name;
        if (typeof c === 'object' && typeof colName === 'string') cols.add(colName);
      }
      tables.set(name, cols);
    }
    const statements = db.statements();
    expect(statements.length).toBeGreaterThan(5);
    for (const { sql: statement } of statements) {
      const main = /(?:FROM|INTO) "([a-z_]+)"/.exec(statement)?.[1] as string;
      expect(tables.has(main), main).toBe(true);
      for (const [, t, c] of statement.matchAll(/"([a-z_]+)"\."([a-z_]+)"/g)) {
        expect(tables.get(t as string)?.has(c as string), `${t}.${c}`).toBe(true);
      }
      const unqualified = statement.replace(/"[a-z_]+"\."[a-z_]+"/g, '');
      for (const [, name] of unqualified.matchAll(/"([a-z_]+)"/g)) {
        if (tables.has(name as string)) continue;
        expect(tables.get(main)?.has(name as string), `${main}.${name}`).toBe(true);
      }
    }
  });
});

describe('bound parameters', () => {
  it('sends every value as a parameter in every statement', async () => {
    const db = new RecordingDb((q) => {
      if (q.sql.includes('AS cap')) return { rows: [{ cap: '1000' }] };
      if (q.sql.includes('SUM(')) return { rows: [{ total: '0' }] };
      return { rows: [] };
    });
    const budget = createBudgetDb(db);
    await reserve(budget, CAP, 100n, { newId: () => RES });
    await settle(budget, RES, runRow(), 7n, 'dev', { newId: () => '66666666-6666-4666-8666-666666666666' });
    await createRunPlanDb(db).findTaskIdsByCommitment(HASH, 'arena-a');
    await createEnvelopeDb(db).findEnvelopeByHash(HASH);
    for (const statement of db.statements()) expectNoInlineValues(statement);
  });
});

describe('BudgetDb', () => {
  it('locks the cap row with SELECT ... FOR UPDATE inside a transaction on reserve', async () => {
    const db = new RecordingDb((q) => {
      if (q.sql.includes('AS cap')) return { rows: [{ cap: '1000' }] };
      if (q.sql.includes('SUM(')) return { rows: [{ total: '0' }] };
      return { rows: [] };
    });
    const { reservationId } = await reserve(createBudgetDb(db), CAP, 100n, { newId: () => RES });
    expect(reservationId).toBe(RES);
    expect(db.log[0]).toBe('BEGIN');
    expect(db.log[1]).toEqual({
      sql: 'SELECT "cap_micro_usd" AS cap FROM "model_budget_cap" WHERE "id" = $1 FOR UPDATE',
      params: [CAP],
    });
    expect(db.log.at(-1)).toBe('COMMIT');
    const inserts = db.inserts();
    expect(inserts).toHaveLength(1);
    expect(inserts[0]?.sql).toBe(
      'INSERT INTO "model_budget_reservations" ("id", "cap_id", "amount_micro_usd", "created_at") VALUES ($1, $2, $3, $4)',
    );
    expect(inserts[0]?.params.slice(0, 3)).toEqual([RES, CAP, '100']);
    expect(inserts[0]?.params[3]).toBeInstanceOf(Date);
  });

  it('refuses over the cap with no insert and a rolled back transaction', async () => {
    const db = new RecordingDb((q) => {
      if (q.sql.includes('AS cap')) return { rows: [{ cap: '50' }] };
      if (q.sql.includes('SUM(')) return { rows: [{ total: '0' }] };
      return { rows: [] };
    });
    await expect(reserve(createBudgetDb(db), CAP, 51n)).rejects.toBeInstanceOf(BudgetExceededError);
    expect(db.inserts()).toHaveLength(0);
    expect(db.log.at(-1)).toBe('ROLLBACK');
  });

  it('writes the runs, ledger and settlement rows in one transaction on settle', async () => {
    const db = new RecordingDb();
    const settlementId = '66666666-6666-4666-8666-666666666666';
    const result = await settle(createBudgetDb(db), RES, runRow(), 7n, 'dev', { newId: () => settlementId });
    expect(result).toBe('written');
    const inserts = db.inserts();
    expect(inserts.map((l) => /INTO "([a-z_]+)"/.exec(l.sql)?.[1])).toEqual([
      'runs',
      'model_budget_ledger',
      'model_budget_settlements',
    ]);
    const row = runRow();
    expect(inserts[0]?.params).toEqual([
      row.id,
      row.workflow_version_id,
      row.task_id,
      row.envelope_hash,
      row.model,
      row.effort,
      row.harness_ref,
      10,
      20,
      3,
      '1.500',
      row.output_hash,
      row.output_s3_key,
      'ok',
      row.created_at,
    ]);
    expect(inserts[1]?.params.slice(1, 4)).toEqual([RUN, '7', 'dev']);
    expect(inserts[2]?.params.slice(1, 3)).toEqual([RES, 'settled']);
    expect(db.log.indexOf('BEGIN')).toBe(0);
    expect(db.log.at(-1)).toBe('COMMIT');
  });

  it('writes one released settlement and nothing else on release', async () => {
    const db = new RecordingDb();
    await release(createBudgetDb(db), RES);
    const inserts = db.inserts();
    expect(inserts).toHaveLength(1);
    expect(inserts[0]?.sql).toContain('"model_budget_settlements"');
    expect(inserts[0]?.params.slice(1, 3)).toEqual([RES, 'released']);
  });

  it('treats a wrapped unique violation as already settled', async () => {
    const db = new RecordingDb((q) => {
      if (q.sql.startsWith('INSERT INTO "model_budget_settlements"')) throw wrapped('23505');
      return { rows: [] };
    });
    expect(await release(createBudgetDb(db), RES)).toBe('already-settled');
    expect(db.log.at(-1)).toBe('ROLLBACK');
  });

  it('surfaces the SQLSTATE of a wrapped serialization failure', async () => {
    const db = new RecordingDb(() => {
      throw wrapped('40001');
    });
    await expect(release(createBudgetDb(db), RES)).rejects.toMatchObject({ code: '40001' });
  });

  it('sums open reservations as reservations with no settlement', async () => {
    const db = new RecordingDb((q) =>
      q.sql.includes('NOT EXISTS') ? { rows: [{ total: '42' }] } : { rows: [{ total: '0' }] },
    );
    const total = await createBudgetDb(db).read((tx) => tx.sumOpenReservationsMicroUsd());
    expect(total).toBe(42n);
    expect(db.statements()[0]?.sql).toContain(
      'WHERE NOT EXISTS (SELECT 1 FROM "model_budget_settlements" WHERE "model_budget_settlements"."reservation_id" = "model_budget_reservations"."id")',
    );
  });

  it('reads with selects only and never locks outside a transaction', async () => {
    const db = new RecordingDb((q) =>
      q.sql.includes('AS cap') ? { rows: [{ cap: '5000000' }] } : { rows: [{ total: '0' }] },
    );
    const report = await buildBudgetReport(createBudgetDb(db), CAP);
    expect(report.remainingMicroUsd).toBe(5_000_000n);
    expect(db.statements().every((l) => l.sql.startsWith('SELECT'))).toBe(true);
    expect(db.statements().some((l) => l.sql.includes('FOR UPDATE'))).toBe(false);
    expect(db.log).not.toContain('BEGIN');
  });

  it('accepts bigint, number and array row shapes from the driver', async () => {
    const arrays = new RecordingDb(() => [{ total: 9n }]);
    expect(await createBudgetDb(arrays).read((tx) => tx.sumLedgerMicroUsd())).toBe(9n);
    const numbers = new RecordingDb(() => ({ rows: [{ total: 4 }] }));
    expect(await createBudgetDb(numbers).read((tx) => tx.sumLedgerMicroUsd())).toBe(4n);
  });

  it('refuses values outside their type before any statement is built', async () => {
    const db = new RecordingDb();
    await expect(
      settle(createBudgetDb(db), RES, runRow({ id: "x'; DROP TABLE runs; --" }), 1n, 'dev'),
    ).rejects.toBeInstanceOf(RangeError);
    await expect(
      settle(createBudgetDb(db), RES, runRow({ wall_seconds: "1'; --" }), 1n, 'dev'),
    ).rejects.toBeInstanceOf(RangeError);
    await expect(
      settle(createBudgetDb(db), RES, runRow({ input_tokens: 1.5 }), 1n, 'dev'),
    ).rejects.toBeInstanceOf(RangeError);
    await expect(
      settle(createBudgetDb(db), RES, runRow({ created_at: new Date(Number.NaN) }), 1n, 'dev'),
    ).rejects.toBeInstanceOf(RangeError);
    await expect(createBudgetDb(db).read((tx) => tx.readCapMicroUsd('not-a-uuid'))).rejects.toBeInstanceOf(
      RangeError,
    );
    expect(db.inserts()).toHaveLength(0);
  });

  it('passes text with quotes and backslashes unchanged as a parameter', async () => {
    const db = new RecordingDb();
    await settle(createBudgetDb(db), RES, runRow({ effort: "a'b\\c" }), 1n, 'dev');
    const runsInsert = db.inserts().find((l) => l.sql.startsWith('INSERT INTO "runs"'));
    expect(runsInsert?.params[5]).toBe("a'b\\c");
    expect(runsInsert?.sql).not.toContain("a'b");
  });
});

describe('findCapRowId', () => {
  it('returns the single cap row id', async () => {
    const db = new RecordingDb(() => ({ rows: [{ id: CAP }] }));
    expect(await findCapRowId(db)).toBe(CAP);
    expect(db.log[0]).toEqual({ sql: 'SELECT "id" AS id FROM "model_budget_cap" LIMIT 2', params: [] });
  });

  it('refuses no row and more than one row', async () => {
    await expect(findCapRowId(new RecordingDb(() => ({ rows: [] })))).rejects.toBeInstanceOf(BudgetExceededError);
    await expect(
      findCapRowId(new RecordingDb(() => ({ rows: [{ id: CAP }, { id: RES }] }))),
    ).rejects.toBeInstanceOf(BudgetExceededError);
  });
});

describe('RunPlanDb and EnvelopeDb', () => {
  it('finds workflow versions by harness_ref and tasks by commitment', async () => {
    const db = new RecordingDb(() => ({ rows: [{ id: RUN }] }));
    const planDb = createRunPlanDb(db);
    expect(await planDb.findWorkflowVersionIdsByHarnessRef(HASH, ARENA)).toEqual([RUN]);
    expect(await planDb.findTaskIdsByCommitment(HASH, ARENA)).toEqual([RUN]);
    expect(db.log).toEqual([
      {
        sql: 'SELECT "workflow_versions"."id" AS id FROM "workflow_versions" JOIN "workflows" ON "workflows"."id" = "workflow_versions"."workflow_id" WHERE "workflow_versions"."harness_ref" = $1 AND "workflows"."arena_kind" = $2',
        params: [HASH, ARENA],
      },
      {
        sql: 'SELECT "tasks"."id" AS id FROM "tasks" JOIN "task_sets" ON "task_sets"."id" = "tasks"."task_set_id" WHERE "tasks"."commitment" = $1 AND "task_sets"."arena_kind" = $2',
        params: [HASH, ARENA],
      },
    ]);
  });

  it('reads the envelope and its arena_kind by envelope_hash, or undefined when none', async () => {
    const envelope = { model: 'claude-sonnet-5-5' };
    const found = createEnvelopeDb(new RecordingDb(() => ({ rows: [{ envelope, arena_kind: ARENA }] })));
    expect(await found.findEnvelopeByHash(HASH)).toEqual({ envelope, arenaKind: ARENA });
    const db = new RecordingDb();
    expect(await createEnvelopeDb(db).findEnvelopeByHash(HASH)).toBeUndefined();
    expect(db.log[0]).toEqual({
      sql: 'SELECT "envelope" AS envelope, "arena_kind" AS arena_kind FROM "arena_envelopes" WHERE "envelope_hash" = $1 LIMIT 1',
      params: [HASH],
    });
  });

  it('bundles the adapters over one connection', async () => {
    const db = new RecordingDb(() => ({ rows: [{ id: CAP }] }));
    const adapters = createDatabaseAdapters(db);
    expect(await adapters.findCapRowId()).toBe(CAP);
  });
});

describe('admission and settlement locking', () => {
  it('reads spend and open reservations in one statement between the lock and the insert', async () => {
    const db = new RecordingDb((q) => {
      if (q.sql.includes('AS cap')) return { rows: [{ cap: '1000' }] };
      if (q.sql.includes('AS spend')) return { rows: [{ spend: '10', open_total: '20' }] };
      return { rows: [] };
    });
    await reserve(createBudgetDb(db), CAP, 100n, { newId: () => RES });
    const statements = db.statements();
    expect(statements.map((s) => s.sql.split(' ')[0])).toEqual(['SELECT', 'SELECT', 'INSERT']);
    const read = statements[1]?.sql ?? '';
    for (const table of ['model_budget_ledger', 'model_budget_adjustments', 'model_budget_reservations', 'model_budget_settlements']) {
      expect(read).toContain(`"${table}"`);
    }
    expect(read).not.toContain('FOR UPDATE');
    expectNoInlineValues(statements[1] as Rendered);
  });

  it('refuses when the one-statement totals leave no room', async () => {
    const db = new RecordingDb((q) => {
      if (q.sql.includes('"cap_micro_usd" AS cap')) return { rows: [{ cap: '100' }] };
      if (q.sql.includes('AS spend')) return { rows: [{ spend: '60', open_total: '40' }] };
      return { rows: [] };
    });
    await expect(reserve(createBudgetDb(db), CAP, 1n)).rejects.toBeInstanceOf(BudgetExceededError);
    expect(db.inserts()).toHaveLength(0);
  });

  it('settle and release lock the cap row of the reservation before any other statement', async () => {
    for (const act of [
      (b: ReturnType<typeof createBudgetDb>) => settle(b, RES, runRow(), 7n, 'dev'),
      (b: ReturnType<typeof createBudgetDb>) => release(b, RES),
    ]) {
      const db = new RecordingDb();
      await act(createBudgetDb(db));
      const first = db.statements()[0];
      expect(first?.sql).toBe(
        'SELECT "model_budget_cap"."id" AS locked_id FROM "model_budget_cap" JOIN "model_budget_reservations" ON "model_budget_reservations"."cap_id" = "model_budget_cap"."id" WHERE "model_budget_reservations"."id" = $1 FOR UPDATE OF "model_budget_cap"',
      );
      expect(first?.params).toEqual([RES]);
      expect(db.log[0]).toBe('BEGIN');
      expect(db.log[1]).toBe(first);
    }
  });

  it('reads a reservation and whether it has a settlement with bound parameters', async () => {
    const db = new RecordingDb(() => ({
      rows: [{ reservation_id: RES, reservation_cap_id: CAP, reservation_amount: '77', is_settled: false }],
    }));
    const view = await createBudgetDb(db).read((tx) => tx.readReservation(RES));
    expect(view).toEqual({ id: RES, capId: CAP, amountMicroUsd: 77n, settled: false });
    expectNoInlineValues(db.statements()[0] as Rendered);
    const settled = new RecordingDb(() => ({
      rows: [{ reservation_id: RES, reservation_cap_id: CAP, reservation_amount: '77', is_settled: true }],
    }));
    expect((await createBudgetDb(settled).read((tx) => tx.readReservation(RES)))?.settled).toBe(true);
    const none = new RecordingDb(() => ({ rows: [] }));
    expect(await createBudgetDb(none).read((tx) => tx.readReservation(RES))).toBeUndefined();
  });

  it('refuses to settle a reservation with no cap row and writes nothing', async () => {
    const db = new RecordingDb();
    const quiet: DrizzleLike = {
      execute: (query: SQL) =>
        dialect.sqlToQuery(query).sql.includes('AS locked_id') ? Promise.resolve({ rows: [] }) : db.execute(query),
      transaction: <T>(fn: (tx: DrizzleLike) => Promise<T>) => fn(quiet),
    };
    await expect(settle(createBudgetDb(quiet), RES, runRow(), 7n, 'dev')).rejects.toBeInstanceOf(RangeError);
    expect(db.inserts()).toHaveLength(0);
  });
});

describe('createDbClientFromEnv', () => {
  it('refuses with neither source and names no value', () => {
    expect(() => createDbClientFromEnv({})).toThrow('Neither DSQL_ENDPOINT nor DATABASE_URL is set.');
  });

  it('refuses DSQL without a region', () => {
    expect(() => createDbClientFromEnv({ DSQL_ENDPOINT: 'abc.dsql.us-east-1.on.aws' })).toThrow(
      'AWS_REGION is not set.',
    );
  });
});
