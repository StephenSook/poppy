import { StateMismatchError } from '../errors.js';
import type { RunRequestState } from '../state/schema.js';
import type { BudgetDb } from './ledger.js';

/**
 * Before any paid call: every run request being resumed must own an open reservation in this
 * database. The check refuses when the reservation row is missing (a state file from another
 * database), already has a settlement (the run was settled elsewhere), or is named by another run
 * request in the same state. Selects only; nothing is written. Messages carry run ids, never
 * reservation amounts or connection details.
 */
export async function assertReservationsOpen(
  db: BudgetDb,
  requests: readonly RunRequestState[],
): Promise<void> {
  const owners = new Map<string, string>();
  for (const request of requests) {
    const other = owners.get(request.reservationId);
    if (other !== undefined) {
      throw new StateMismatchError(`Run ${request.runId} shares its reservation with run ${other}.`);
    }
    owners.set(request.reservationId, request.runId);
  }
  for (const request of requests) {
    const row = await db.read((tx) => tx.readReservation(request.reservationId));
    if (row === undefined) {
      throw new StateMismatchError(`Run ${request.runId} has no reservation row in this database.`);
    }
    if (row.settled) {
      throw new StateMismatchError(`The reservation of run ${request.runId} is not open.`);
    }
  }
}
