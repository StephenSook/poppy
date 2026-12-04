import type {
  BudgetDb,
  BudgetReadTx,
  BudgetWriteTx,
  NewLedgerRow,
  NewReservationRow,
  NewRunRow,
  NewSettlementRow,
} from '../../src/budget/ledger.js';

/** In-memory model of the budget tables and `runs`, built to the real constraints. */
interface State {
  caps: Map<string, bigint>;
  reservations: NewReservationRow[];
  settlements: NewSettlementRow[];
  ledger: NewLedgerRow[];
  adjustments: { id: string; ledger_id: string; amount_micro_usd: bigint }[];
  runs: NewRunRow[];
}

function clone(state: State): State {
  return {
    caps: new Map(state.caps),
    reservations: [...state.reservations],
    settlements: [...state.settlements],
    ledger: [...state.ledger],
    adjustments: [...state.adjustments],
    runs: [...state.runs],
  };
}

function pgError(code: string, message: string): Error {
  return Object.assign(new Error(message), { code });
}

export class InMemoryBudgetDb implements BudgetDb {
  private state: State = {
    caps: new Map(),
    reservations: [],
    settlements: [],
    ledger: [],
    adjustments: [],
    runs: [],
  };

  /** Number of upcoming transactions that fail at commit with SQLSTATE 40001 and roll back. */
  failCommitsWith40001 = 0;
  /** Calls to lockCap, to show the FOR UPDATE read happens. */
  lockCalls = 0;
  /** Most rows any one committed or rolled-back transaction wrote. */
  maxRowsInTransaction = 0;
  /** Transactions started through `transaction`. */
  transactionCount = 0;
  /** Calls to the single-statement spend and open read. */
  singleReads = 0;
  /** Runs while a transaction holds the cap row lock, right after it was taken. */
  onLocked: (() => Promise<void>) | undefined;
  private capLock: Promise<void> = Promise.resolve();

  seedCap(id: string, capMicroUsd: bigint): void {
    this.state.caps.set(id, capMicroUsd);
  }

  seedLedger(amountMicroUsd: bigint, environment = 'test'): string {
    const runId = `seed-run-${this.state.ledger.length}`;
    this.state.ledger.push({
      id: `seed-ledger-${this.state.ledger.length}`,
      run_id: runId,
      amount_micro_usd: amountMicroUsd,
      environment,
      created_at: new Date(0),
    });
    return runId;
  }

  seedAdjustment(amountMicroUsd: bigint): void {
    this.state.adjustments.push({
      id: `seed-adj-${this.state.adjustments.length}`,
      ledger_id: 'seed',
      amount_micro_usd: amountMicroUsd,
    });
  }

  seedReservation(id: string, capId: string, amountMicroUsd: bigint): void {
    this.state.reservations.push({
      id,
      cap_id: capId,
      amount_micro_usd: amountMicroUsd,
      created_at: new Date(0),
    });
  }

  seedSettlement(reservationId: string, state: 'settled' | 'released'): void {
    this.state.settlements.push({
      id: `seed-settlement-${this.state.settlements.length}`,
      reservation_id: reservationId,
      state,
      created_at: new Date(0),
    });
  }

  get reservations(): readonly NewReservationRow[] {
    return this.state.reservations;
  }
  get settlements(): readonly NewSettlementRow[] {
    return this.state.settlements;
  }
  get ledger(): readonly NewLedgerRow[] {
    return this.state.ledger;
  }
  get runs(): readonly NewRunRow[] {
    return this.state.runs;
  }

  /** A deep-enough snapshot for before-and-after comparisons. */
  snapshot(): string {
    return JSON.stringify(this.state, (_key, value: unknown) => {
      if (typeof value === 'bigint') return `${value}n`;
      if (value instanceof Map) return [...value.entries()];
      return value;
    });
  }

  private readView(state: State): BudgetReadTx {
    const sum = (values: readonly bigint[]): bigint => values.reduce((a, b) => a + b, 0n);
    return {
      readCapMicroUsd: (capId) => Promise.resolve(state.caps.get(capId)),
      sumLedgerMicroUsd: () => Promise.resolve(sum(state.ledger.map((r) => r.amount_micro_usd))),
      sumAdjustmentsMicroUsd: () =>
        Promise.resolve(sum(state.adjustments.map((r) => r.amount_micro_usd))),
      sumOpenReservationsMicroUsd: () => {
        const settled = new Set(state.settlements.map((s) => s.reservation_id));
        return Promise.resolve(
          sum(state.reservations.filter((r) => !settled.has(r.id)).map((r) => r.amount_micro_usd)),
        );
      },
      readReservation: (reservationId) => {
        const found = state.reservations.find((r) => r.id === reservationId);
        if (found === undefined) return Promise.resolve(undefined);
        return Promise.resolve({
          id: found.id,
          capId: found.cap_id,
          amountMicroUsd: found.amount_micro_usd,
          settled: state.settlements.some((s) => s.reservation_id === found.id),
        });
      },
      readSpendAndOpenMicroUsd: () => {
        this.singleReads += 1;
        const settled = new Set(state.settlements.map((s) => s.reservation_id));
        return Promise.resolve({
          spend:
            sum(state.ledger.map((r) => r.amount_micro_usd)) +
            sum(state.adjustments.map((r) => r.amount_micro_usd)),
          open: sum(state.reservations.filter((r) => !settled.has(r.id)).map((r) => r.amount_micro_usd)),
        });
      },
    };
  }

  read<T>(fn: (tx: BudgetReadTx) => Promise<T>): Promise<T> {
    return fn(this.readView(this.state));
  }

  /** Waits for the cap row lock. One holder at a time, in arrival order. */
  private async acquireCapLock(): Promise<() => void> {
    const previous = this.capLock;
    let release!: () => void;
    this.capLock = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    return release;
  }

  async transaction<T>(fn: (tx: BudgetWriteTx) => Promise<T>): Promise<T> {
    this.transactionCount += 1;
    const working = clone(this.state);
    let rows = 0;
    let releaseLock: (() => void) | undefined;
    /**
     * Takes the cap row lock, then re-reads the committed state, as a retry after a conflict
     * would. A transaction that waited sees every settlement committed before it got the lock.
     */
    const takeLock = async (): Promise<void> => {
      if (releaseLock !== undefined) return;
      releaseLock = await this.acquireCapLock();
      Object.assign(working, clone(this.state));
      this.lockCalls += 1;
      await this.onLocked?.();
    };
    const tx: BudgetWriteTx = {
      ...this.readView(working),
      lockCap: async (capId) => {
        await takeLock();
        return working.caps.get(capId);
      },
      lockCapOfReservation: async (reservationId) => {
        await takeLock();
        return working.reservations.find((r) => r.id === reservationId)?.cap_id;
      },
      hasSettlement: (reservationId) =>
        Promise.resolve(working.settlements.some((s) => s.reservation_id === reservationId)),
      insertReservation: (row) => {
        if (row.amount_micro_usd <= 0n) throw pgError('23514', 'reservation amount check');
        working.reservations.push(row);
        rows += 1;
        return Promise.resolve();
      },
      insertRun: (row) => {
        if (working.runs.some((r) => r.id === row.id)) throw pgError('23505', 'runs pkey');
        working.runs.push(row);
        rows += 1;
        return Promise.resolve();
      },
      insertLedger: (row) => {
        if (row.amount_micro_usd <= 0n) throw pgError('23514', 'ledger amount check');
        working.ledger.push(row);
        rows += 1;
        return Promise.resolve();
      },
      insertSettlement: (row) => {
        if (working.settlements.some((s) => s.reservation_id === row.reservation_id)) {
          throw pgError('23505', 'settlements reservation unique index');
        }
        working.settlements.push(row);
        rows += 1;
        return Promise.resolve();
      },
    };
    try {
      const result = await fn(tx);
      if (this.failCommitsWith40001 > 0) {
        this.failCommitsWith40001 -= 1;
        throw pgError('40001', 'serialization failure');
      }
      this.state = working;
      return result;
    } finally {
      releaseLock?.();
      this.maxRowsInTransaction = Math.max(this.maxRowsInTransaction, rows);
    }
  }
}

export function sampleRun(id: string, overrides: Partial<NewRunRow> = {}): NewRunRow {
  return {
    id,
    workflow_version_id: 'wv-1',
    task_id: 'task-1',
    envelope_hash: 'env-hash',
    model: 'claude-sonnet-5-5',
    effort: 'medium',
    harness_ref: 'harness-ref',
    input_tokens: 10,
    output_tokens: 5,
    cost_usd_cents: 1,
    wall_seconds: '1.500',
    output_hash: 'out-hash',
    output_s3_key: 'outputs/out-hash.txt',
    status: 'ok',
    created_at: new Date(0),
    ...overrides,
  };
}
