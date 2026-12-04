import { buildPairView } from './blinding.js';
import type { BuiltPair, IdSource } from './blinding.js';
import { engineError } from './errors.js';
import type { EngineError } from './errors.js';
import type { SeededGenerator } from './random.js';
import { assignSides } from './sides.js';
import type { Result } from './types.js';

/**
 * Supplied by the caller, so the engine imports no crypto module. It must be a pure function of
 * its text. The commitment for a task is `hash(body)`.
 */
export type HashFn = (text: string) => string;

/** The only thing the engine holds for a sealed task: its id and the hash of its body. */
export interface TaskCommitment {
  taskId: string;
  commitment: string;
}

export interface RevealedTask {
  taskId: string;
  body: string;
}

/** Claims that a Task_Set is retired and reveals every body. Valid only as `isRetired` defines. */
export interface RetirementMarker {
  taskSetId: string;
  revealed: readonly RevealedTask[];
}

export interface TaskSet {
  id: string;
  commitments: readonly TaskCommitment[];
  /** Run-time input. Sealed bodies the caller holds, used only to find quotes of them. */
  sealedBodies?: readonly string[];
  retirement?: RetirementMarker;
}

/** What the redaction returns: a fresh JSON-shaped value. */
export type CreatorFacingOutput = unknown;

export interface PracticeRequest {
  taskId: string;
  workflowId: string;
  workflowOutput: string;
  baselineOutput: string;
}

export interface PracticePair extends BuiltPair {
  /** The body of the task, from the validated retirement marker. */
  taskBody: string;
}

export const REDACTED_TEXT = '[held-out task body removed]';

/** Reads an own data property. An accessor, or a missing key, gives undefined. It never calls a getter. */
function own(obj: unknown, key: string): unknown {
  if (typeof obj !== 'object' || obj === null) return undefined;
  const d = Object.getOwnPropertyDescriptor(obj, key);
  return d !== undefined && 'value' in d ? (d.value as unknown) : undefined;
}

function ownArray(obj: unknown, key: string): unknown[] | undefined {
  const v = own(obj, key);
  if (!Array.isArray(v)) return undefined;
  const out: unknown[] = [];
  for (let i = 0; i < v.length; i++) out.push(own(v, String(i)));
  return out;
}

function nonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0;
}

function safeHash(hash: unknown, text: string): string | undefined {
  if (typeof hash !== 'function') return undefined;
  try {
    const out: unknown = (hash as HashFn)(text);
    return typeof out === 'string' ? out : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Reads the revealed tasks of a marker as id and body pairs, or undefined if the marker is not
 * shaped as a marker. Used both by validation and by redaction.
 */
function readRevealed(taskSet: unknown): Array<{ taskId: unknown; body: unknown }> | undefined {
  const marker = own(taskSet, 'retirement');
  const list = ownArray(marker, 'revealed');
  if (list === undefined) return undefined;
  return list.map((r) => ({ taskId: own(r, 'taskId'), body: own(r, 'body') }));
}

function readCommitments(taskSet: unknown): Array<{ taskId: string; commitment: string }> | undefined {
  const list = ownArray(taskSet, 'commitments');
  if (list === undefined || list.length === 0) return undefined;
  const out: Array<{ taskId: string; commitment: string }> = [];
  const seen = new Set<string>();
  for (const c of list) {
    const taskId = own(c, 'taskId');
    const commitment = own(c, 'commitment');
    if (!nonEmptyString(taskId) || !nonEmptyString(commitment) || seen.has(taskId)) return undefined;
    seen.add(taskId);
    out.push({ taskId, commitment });
  }
  return out;
}

/**
 * A Task_Set is retired only when its retirement marker is valid (Requirements 10.2, 10.7):
 *
 * 1. The set has an id and at least one commitment, each commitment with a distinct task id.
 * 2. The marker names this set: `marker.taskSetId === taskSet.id`.
 * 3. The marker reveals a body for every committed task, and for no other task, once each.
 * 4. Every revealed body is a non-empty string whose `hash(body)` equals the commitment the
 *    engine holds for that task.
 *
 * Anything else is not retired: no marker, a marker for another set, a missing or extra or
 * repeated body, a hash mismatch, a hash that throws or returns a non-string, or a malformed
 * value. Fields are read as own data properties, so no getter is called.
 */
export function isRetired(taskSet: TaskSet, hash: HashFn): boolean {
  const id = own(taskSet, 'id');
  if (!nonEmptyString(id)) return false;
  const commitments = readCommitments(taskSet);
  if (commitments === undefined) return false;
  const marker = own(taskSet, 'retirement');
  if (own(marker, 'taskSetId') !== id) return false;
  const revealed = readRevealed(taskSet);
  if (revealed === undefined || revealed.length !== commitments.length) return false;
  const byId = new Map(commitments.map((c) => [c.taskId, c.commitment]));
  const seen = new Set<string>();
  for (const r of revealed) {
    if (!nonEmptyString(r.taskId) || !nonEmptyString(r.body)) return false;
    const expected = byId.get(r.taskId);
    if (expected === undefined || seen.has(r.taskId)) return false;
    seen.add(r.taskId);
    if (safeHash(hash, r.body) !== expected) return false;
  }
  return seen.size === byId.size;
}

interface Normalized {
  norm: string;
  starts: number[];
  ends: number[];
}

/**
 * Folds case and whitespace for matching, and keeps a map back to the text. Each code point is
 * folded as `toLowerCase()`, then `toUpperCase()`, then `toLowerCase()`, so a capital, a
 * lower-case letter, a final sigma, a sharp s and a capital sharp s match each other ("ΤΕΛΟΣ" and
 * "τελος" and "τελοσ", "STRASSE" and "straße" and "STRAẞE"). Each run of whitespace becomes one space. It does not apply other Unicode
 * normalization, so look-alike characters and differently composed accents do not match.
 */
function normalize(text: string): Normalized {
  const norm: string[] = [];
  const starts: number[] = [];
  const ends: number[] = [];
  let i = 0;
  for (const cp of text) {
    const end = i + cp.length;
    if (/\s/u.test(cp)) {
      if (norm.length > 0 && norm[norm.length - 1] === ' ') {
        ends[ends.length - 1] = end;
      } else {
        norm.push(' ');
        starts.push(i);
        ends.push(end);
      }
    } else {
      for (const unit of cp.toLowerCase().toUpperCase().toLowerCase()) {
        for (let k = 0; k < unit.length; k++) {
          norm.push(unit[k] as string);
          starts.push(i);
          ends.push(end);
        }
      }
    }
    i = end;
  }
  return { norm: norm.join(''), starts, ends };
}

function normalizedBody(body: string): string {
  return normalize(body).norm.trim();
}

/**
 * Returns the case-and-whitespace-folded form of a task body. Used to compute fold_hash and
 * by redactForCreator. This is the single algorithm for body normalization; no copy lives
 * elsewhere.
 */
export function normalizeTaskBody(body: string): string {
  return normalizedBody(body);
}

function redactText(text: string, bodies: readonly string[]): string {
  if (bodies.length === 0 || text.length === 0) return text;
  const n = normalize(text);
  const spans: Array<[number, number]> = [];
  for (const body of bodies) {
    let from = 0;
    for (;;) {
      const at = n.norm.indexOf(body, from);
      if (at < 0) break;
      spans.push([n.starts[at] as number, n.ends[at + body.length - 1] as number]);
      from = at + 1;
    }
  }
  if (spans.length === 0) return text;
  spans.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let out = '';
  let pos = 0;
  let curStart = spans[0]![0];
  let curEnd = spans[0]![1];
  const flush = (): void => {
    out += text.slice(pos, curStart) + REDACTED_TEXT;
    pos = curEnd;
  };
  for (let s = 1; s < spans.length; s++) {
    const [a, b] = spans[s] as [number, number];
    if (a < curEnd) {
      curEnd = Math.max(curEnd, b);
    } else {
      flush();
      curStart = a;
      curEnd = b;
    }
  }
  flush();
  return out + text.slice(pos);
}

interface Walk {
  bodies: readonly string[];
  heldTaskIds: ReadonlySet<string>;
}

function walk(value: unknown, ctx: Walk, ancestors: Set<object>): unknown {
  switch (typeof value) {
    case 'string':
      return redactText(value, ctx.bodies);
    case 'bigint':
      return redactText(String(value), ctx.bodies);
    case 'number':
    case 'boolean':
      return value;
    case 'object':
      break;
    default:
      return undefined;
  }
  if (value === null) return null;
  if (ancestors.has(value)) return null;
  ancestors.add(value);
  let result: unknown;
  if (Array.isArray(value)) {
    const arr: unknown[] = [];
    for (let i = 0; i < value.length; i++) {
      const v = walk(own(value, String(i)), ctx, ancestors);
      arr.push(v === undefined ? null : v);
    }
    result = arr;
  } else {
    const taskId = own(value, 'taskId');
    const dropBody = typeof taskId === 'string' && ctx.heldTaskIds.has(taskId);
    const obj: Record<string, unknown> = {};
    const kept: Array<{ key: string; newKey: string; v: unknown }> = [];
    for (const key of Object.keys(value)) {
      if (dropBody && key === 'body') continue;
      const d = Object.getOwnPropertyDescriptor(value, key);
      if (d === undefined || !('value' in d)) continue;
      const v = walk(d.value, ctx, ancestors);
      if (v === undefined) continue;
      kept.push({ key, newKey: redactText(key, ctx.bodies), v });
    }
    // Every key that redaction leaves unchanged is reserved first, so a generated suffix never
    // takes its name and an unchanged key always keeps its own value.
    const reserved = new Set<string>();
    for (const k of kept) if (k.newKey === k.key) reserved.add(k.key);
    let n = 0;
    for (const k of kept) {
      let newKey = k.newKey;
      if (newKey === k.key) {
        n++;
      } else if (reserved.has(newKey) || Object.hasOwn(obj, newKey)) {
        // Keep adding to the suffix until the name is free, so no field is overwritten.
        const base = newKey;
        do {
          newKey = `${base}#${n}`;
          n++;
        } while (reserved.has(newKey) || Object.hasOwn(obj, newKey));
      } else {
        n++;
      }
      Object.defineProperty(obj, newKey, { value: k.v, enumerable: true, writable: true, configurable: true });
    }
    result = obj;
  }
  ancestors.delete(value);
  return result;
}

/**
 * True if any string, key or kept primitive (a number or boolean by `String(value)`, null as
 * "null") in the walked result still
 * holds a body, under the same normalization as the redaction. Primitives stay as they are in the output. The result is JSON-shaped and has no cycle.
 */
function holdsBody(value: unknown, bodies: readonly string[]): boolean {
  const found = (text: string): boolean => {
    const norm = normalize(text).norm;
    return bodies.some((b) => norm.includes(b));
  };
  if (typeof value === 'string') return found(value);
  // A primitive kept as it is can still spell a body by its text: a number, a boolean or null.
  if (typeof value === 'number' || typeof value === 'boolean') return found(String(value));
  if (value === null) return found('null');
  if (typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some((v) => holdsBody(v, bodies));
  for (const [key, v] of Object.entries(value)) {
    if (found(key) || holdsBody(v, bodies)) return true;
  }
  return false;
}

function redactionIncomplete(): { ok: false; error: EngineError } {
  // Never a body, a commitment or an id.
  return {
    ok: false,
    error: engineError('HeldOutError', 'The redacted output did not pass the final check.', {
      reason: 'redaction-incomplete',
    }),
  };
}

function sealedBodiesError(reason: 'sealed-bodies-missing' | 'sealed-bodies-mismatch'): {
  ok: false;
  error: EngineError;
} {
  // Never a body, a commitment or an id.
  return {
    ok: false,
    error: engineError('HeldOutError', 'Sealed bodies must cover every commitment of a set that is not retired.', {
      reason,
    }),
  };
}

/**
 * Returns a fresh copy of `output` that holds no task body of a Task_Set that is not retired
 * (Requirements 10.1, 10.2, 10.6, 10.7). `taskSet` may be one set or a list of sets. A set is
 * retired only by `isRetired(set, hash)`. A body of a retired set is left as it is.
 *
 * The output is walked as JSON-shaped data: strings, numbers, booleans, null, arrays and plain
 * objects. Accessors are skipped, never called. `undefined`, functions and symbols are dropped
 * (null in an array), a bigint becomes its text, and a cycle becomes null.
 *
 * How a body is matched. The bodies to keep out of a set that is not retired are its
 * `sealedBodies` (run-time input) and the bodies named by its retirement marker, even a marker
 * that is not valid. Every string in the output, every object key included, is searched for
 * each body. Matching ignores case (each code point is folded through lower, upper and lower case
 * again, so a final sigma, a sharp s and a capital sharp s match their capitals) and treats each
 * run of whitespace as one space, and the matched span is replaced by `REDACTED_TEXT`. A `body` key on an object whose `taskId` is a
 * task of a set that is not retired is dropped.
 *
 * Limits. The engine finds a body that is quoted word for word, up to case and whitespace. It
 * does not find a paraphrase, a translation, a quote with changed punctuation, spelling or
 * look-alike characters, a part of a body, or a body split across two strings. It cannot find a
 * body it was not given, which is why a set without covering `sealedBodies` is an error. A body that is empty is ignored. Those cases are out of scope.
 *
 * Fails closed. For every set that is not retired, `hash(body)` of each `sealedBodies` entry must
 * be a commitment of that set, and together they must cover every commitment of the set. No
 * `sealedBodies` (absent or empty) gives a HeldOutError with details `{ reason:
 * 'sealed-bodies-missing' }`. Sealed bodies that are given but do not cover the commitments (a
 * body that hashes to no commitment, only some commitments covered, a hash that throws or
 * returns a non-string, or a set with no valid commitments) give `{ reason:
 * 'sealed-bodies-mismatch' }`. After the walk, every string and every key of the result, and the text of every number, is
 * searched again for every body, with the same matching. Text the redaction adds, such as
 * `REDACTED_TEXT` or a `#n` suffix on a renamed key, can rebuild a body, so if any body is still
 * found the result is a HeldOutError with details `{ reason: 'redaction-incomplete' }` and no
 * output, never a partly redacted one. The details never hold a body, a commitment or an id. A
 * number, a boolean and null are checked by their JSON text (`1`, `true`, `null`).
 */
export function redactForCreator(
  taskSet: TaskSet | readonly TaskSet[],
  output: unknown,
  hash: HashFn,
): Result<CreatorFacingOutput, EngineError> {
  const sets: readonly unknown[] = Array.isArray(taskSet) ? (taskSet as readonly unknown[]) : [taskSet];
  const bodies = new Set<string>();
  const heldTaskIds = new Set<string>();
  for (const set of sets) {
    if (typeof set === 'object' && set !== null && isRetired(set as TaskSet, hash)) continue;
    const sealed = ownArray(set, 'sealedBodies');
    if (sealed === undefined || sealed.length === 0) return sealedBodiesError('sealed-bodies-missing');
    const commitments = readCommitments(set);
    if (commitments === undefined) return sealedBodiesError('sealed-bodies-mismatch');
    const committed = new Set(commitments.map((c) => c.commitment));
    const covered = new Set<string>();
    for (const b of sealed) {
      const h = typeof b === 'string' ? safeHash(hash, b) : undefined;
      if (h === undefined || !committed.has(h)) return sealedBodiesError('sealed-bodies-mismatch');
      covered.add(h);
    }
    if (covered.size !== committed.size) return sealedBodiesError('sealed-bodies-mismatch');
    for (const b of sealed) {
      if (typeof b === 'string') bodies.add(normalizedBody(b));
    }
    for (const r of readRevealed(set) ?? []) {
      if (typeof r.body === 'string') bodies.add(normalizedBody(r.body));
      if (typeof r.taskId === 'string') heldTaskIds.add(r.taskId);
    }
    for (const c of ownArray(set, 'commitments') ?? []) {
      const id = own(c, 'taskId');
      if (typeof id === 'string') heldTaskIds.add(id);
    }
  }
  bodies.delete('');
  const list = [...bodies];
  const v = walk(output, { bodies: list, heldTaskIds }, new Set<object>());
  const value = v === undefined ? null : v;
  // The redaction adds text (REDACTED_TEXT, a `#n` key suffix) that can rebuild a body, so the
  // whole result is checked again and a result that still holds a body is never returned.
  if (holdsBody(value, list)) return redactionIncomplete();
  return { ok: true, value };
}

function heldOut(reason: string): { ok: false; error: EngineError } {
  // Never the task body, the commitment or an id.
  return {
    ok: false,
    error: engineError('HeldOutError', 'A practice pair needs a task from a retired task set.', { reason }),
  };
}

/**
 * Builds a Practice_Pair for a task of a Retired_Task_Set only (Requirements 10.3, 10.4). A set
 * that is not retired, including one whose marker is not valid, gives a HeldOutError with
 * reason `task-set-not-retired`. That check runs first, so a set that is not retired does not
 * say whether it holds the task. A task that is not in a retired set gives `task-not-in-set`.
 * The details never hold a body, a commitment or an id.
 *
 * Sides come from `generator` through `assignSides`. Ids come from `idSource` through
 * `buildPairView`. Other failures are the ValidationErrors of those two functions.
 */
export function buildPracticePair(
  request: PracticeRequest,
  taskSet: TaskSet,
  generator: SeededGenerator,
  idSource: IdSource,
  hash: HashFn,
  issuedIds: ReadonlySet<string> = new Set<string>(),
): Result<PracticePair, EngineError> {
  if (!isRetired(taskSet, hash)) return heldOut('task-set-not-retired');
  const taskId = own(request, 'taskId');
  const workflowId = own(request, 'workflowId');
  const workflowOutput = own(request, 'workflowOutput');
  const baselineOutput = own(request, 'baselineOutput');
  const revealed = (readRevealed(taskSet) ?? []).find((r) => r.taskId === taskId);
  if (revealed === undefined || typeof revealed.body !== 'string') return heldOut('task-not-in-set');
  if (typeof workflowOutput !== 'string' || typeof baselineOutput !== 'string') {
    return {
      ok: false,
      error: engineError('ValidationError', 'outputs must be strings', { reason: 'output-not-string' }),
    };
  }
  const sides = assignSides(
    [{ workflowIndex: 0, workflowOutputId: 'workflow', baselineOutputId: 'baseline' }],
    generator,
  );
  if (!sides.ok) return sides;
  const placement = sides.value.placements[0]!;
  const workflowLeft = placement.left === 'workflow';
  const built = buildPairView(
    {
      left: placement.left,
      right: placement.right,
      leftOutput: workflowLeft ? workflowOutput : baselineOutput,
      rightOutput: workflowLeft ? baselineOutput : workflowOutput,
      workflowId: workflowId as string,
      taskId: taskId as string,
    },
    idSource,
    issuedIds,
  );
  if (!built.ok) return built;
  return { ok: true, value: { ...built.value, taskBody: revealed.body } };
}
