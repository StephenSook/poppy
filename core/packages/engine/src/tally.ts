import { engineError } from './errors.js';
import type { EngineError } from './errors.js';
import type { RoundState } from './ballots.js';
import { selectVerdictBallots } from './evidence.js';
import { translateBallotRecord } from './translate.js';
import type { PrivateMapping, Result } from './types.js';

/**
 * One item of the history passed to `tally`: a ballot token and the private mapping of its pair.
 * The mapping says which side was the workflow and which was the plain model. Server-only. The
 * ballot itself is read from the state, so a history entry cannot add or change a ballot.
 */
export interface TallyHistoryEntry {
  readonly ballotToken: string;
  readonly mapping: PrivateMapping;
}

/** Counts of the Counted_Ballots of Filled_Seats for one workflow, or one workflow and task. */
export interface TallyCounts {
  /** Ballots whose choice was left, right or tie. These three add up to `total`. */
  readonly left: number;
  readonly right: number;
  readonly tie: number;
  /** Ballots that picked the workflow output. */
  readonly workflowWins: number;
  /** Ballots that picked the plain-model output. */
  readonly baselineWins: number;
  /** Ballots counted. Equals left + right + tie, and workflowWins + baselineWins + tie. */
  readonly total: number;
}

export interface WorkflowTally {
  readonly workflowId: string;
  readonly counts: TallyCounts;
}

export interface TaskTally {
  readonly workflowId: string;
  readonly taskId: string;
  readonly counts: TallyCounts;
}

/** Entries are sorted by id (code-unit order), so the result does not depend on ballot order. */
export interface Tally {
  readonly perWorkflow: readonly WorkflowTally[];
  readonly perTask: readonly TaskTally[];
}

interface Acc {
  left: number;
  right: number;
  tie: number;
  workflowWins: number;
  baselineWins: number;
}

function fail(message: string, reason: string): { ok: false; error: EngineError } {
  return { ok: false, error: engineError('ValidationError', message, { field: 'history', reason }) };
}

/** Marks a field read through a getter or setter, which `tally` refuses without calling it. */
class AccessorField {}

/**
 * Reads one own property as a plain data value, without ever calling a getter. A missing own
 * property reads as undefined. A getter or setter throws AccessorField, which `tally` turns into
 * `mapping-invalid`.
 */
function dataValue(target: object, key: string): unknown {
  const d = Object.getOwnPropertyDescriptor(target, key);
  if (d === undefined) return undefined;
  if (!('value' in d)) throw new AccessorField();
  return d.value;
}

/**
 * Copies a mapping into a plain frozen object, reading each of its five fields once as an own
 * data property, or returns undefined when it is not an object whose id and arm fields are
 * strings. Arm values are checked at translation, on this same copy.
 */
function copyMapping(m: unknown): PrivateMapping | undefined {
  if (typeof m !== 'object' || m === null) return undefined;
  const pairId = dataValue(m, 'pairId');
  const left = dataValue(m, 'left');
  const right = dataValue(m, 'right');
  const workflowId = dataValue(m, 'workflowId');
  const taskId = dataValue(m, 'taskId');
  if (
    typeof pairId !== 'string' ||
    typeof left !== 'string' ||
    typeof right !== 'string' ||
    typeof workflowId !== 'string' ||
    typeof taskId !== 'string'
  ) {
    return undefined;
  }
  return Object.freeze({ pairId, left, right, workflowId, taskId } as PrivateMapping);
}

function freezeCounts(a: Acc): TallyCounts {
  return Object.freeze({ ...a, total: a.left + a.right + a.tie });
}

function byKey<T>(rows: readonly [string, T][]): T[] {
  return [...rows].sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0)).map((r) => r[1]);
}

/**
 * Computes tallies from the full history, per workflow and per task (Requirements 9.1, 9.2, 9.7).
 *
 * Every call recounts from the arguments. Nothing is kept between calls. The ballots counted are
 * those of `selectVerdictBallots(state)`: Counted_Ballots of Filled_Seats, once per ballotToken.
 * So judge and guest ballots, and ballots of open, released, excluded or unknown seats, are not
 * counted, and the order of the state's ballots does not change the result.
 *
 * `history` supplies the private mapping of each counted ballot. Repeated entries for one token
 * (duplicates) are the same as one entry. Entries for tokens that are not counted are ignored
 * entirely: their mappings are not read or checked, even if they conflict. Each entry's
 * ballotToken and mapping, and each of a selected mapping's five fields, are read once as own
 * data properties, so no getter is ever called: a getter or setter on any of them is refused with
 * `mapping-invalid`. Each selected mapping is copied once into a plain frozen object, and the
 * shape check, the duplicate comparison and the translation all use that copy. Each counted ballot is
 * translated as the exact record `selectVerdictBallots` selected, not looked up again by token.
 * Each result separates the plain-model and workflow picks: `workflowWins`, `baselineWins`, and
 * `tie`, next to the left, right and tie counts.
 *
 * ValidationError, reason `state-not-frozen` for a state the engine did not build. ValidationError
 * on field `history` for a counted ballot with no entry (`mapping-missing`), for a mapping of a
 * counted token that is not an object with string ids and arms (`mapping-invalid`), for two
 * different mappings under one counted token (`mapping-conflict`), or for a mapping that does not
 * belong to the ballot (the translate error is passed on). Details never hold a choice or an Arm.
 */
export function tally(history: readonly TallyHistoryEntry[], state: RoundState): Result<Tally, EngineError> {
  const selected = selectVerdictBallots(state);
  if (!selected.ok) return selected;
  if (!Array.isArray(history)) return fail('history must be an array.', 'invalid');

  const counted = new Set<string>();
  for (const rec of selected.value.ballots) counted.add(rec.ballot.ballotToken);

  const mappings = new Map<string, PrivateMapping>();
  try {
    for (const entry of history) {
      if (typeof entry !== 'object' || entry === null) {
        return fail('Each history entry needs a ballotToken and a mapping.', 'entry-invalid');
      }
      // The token and the mapping are each read once, as own data properties; no getter is called.
      const token = dataValue(entry, 'ballotToken');
      if (typeof token !== 'string') {
        return fail('Each history entry needs a ballotToken and a mapping.', 'entry-invalid');
      }
      // Only the tokens of the selected Counted_Ballots are read. Other entries are ignored.
      if (!counted.has(token)) continue;
      const m = copyMapping(dataValue(entry, 'mapping'));
      if (m === undefined) return fail('A history mapping has the wrong shape.', 'mapping-invalid');
      const seen = mappings.get(token);
      if (seen === undefined) {
        mappings.set(token, m);
      } else if (
        seen.pairId !== m.pairId ||
        seen.left !== m.left ||
        seen.right !== m.right ||
        seen.workflowId !== m.workflowId ||
        seen.taskId !== m.taskId
      ) {
        return fail('One ballotToken has two different mappings.', 'mapping-conflict');
      }
    }
  } catch (e) {
    if (!(e instanceof AccessorField)) throw e;
    return fail('A history entry or mapping field is a getter or setter.', 'mapping-invalid');
  }

  const perWorkflow = new Map<string, Acc>();
  const perTask = new Map<string, { workflowId: string; taskId: string; acc: Acc }>();
  const blank = (): Acc => ({ left: 0, right: 0, tie: 0, workflowWins: 0, baselineWins: 0 });

  for (const rec of selected.value.ballots) {
    const b = rec.ballot;
    const mapping = mappings.get(b.ballotToken);
    if (mapping === undefined) return fail('A counted ballot has no mapping in the history.', 'mapping-missing');
    const arm = translateBallotRecord(rec, mapping);
    if (!arm.ok) return arm;

    const taskKey = JSON.stringify([b.workflowId, b.taskId]);
    const wf = perWorkflow.get(b.workflowId) ?? blank();
    const tk = perTask.get(taskKey) ?? { workflowId: b.workflowId, taskId: b.taskId, acc: blank() };
    perWorkflow.set(b.workflowId, wf);
    perTask.set(taskKey, tk);
    for (const acc of [wf, tk.acc]) {
      acc[b.choice] += 1;
      if (arm.value === 'workflow') acc.workflowWins += 1;
      else if (arm.value === 'baseline') acc.baselineWins += 1;
    }
  }

  const workflows = byKey([...perWorkflow].map(([id, a]): [string, WorkflowTally] => [
    id,
    Object.freeze({ workflowId: id, counts: freezeCounts(a) }),
  ]));
  const tasks = byKey([...perTask.values()].map((t): [string, TaskTally] => [
    JSON.stringify([t.workflowId, t.taskId]),
    Object.freeze({ workflowId: t.workflowId, taskId: t.taskId, counts: freezeCounts(t.acc) }),
  ]));
  return { ok: true, value: Object.freeze({ perWorkflow: Object.freeze(workflows), perTask: Object.freeze(tasks) }) };
}
