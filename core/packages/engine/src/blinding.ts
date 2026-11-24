import { engineError } from './errors.js';
import type { EngineError } from './errors.js';
import type { Arm, PairView, PrivateMapping, Result } from './types.js';

/**
 * Supplied by the caller. Each call returns a new unguessable id. The server backs it with a
 * cryptographically secure random source. The engine never makes ids itself, and never derives
 * one from the Seeded_Generator.
 */
export type IdSource = () => string;

/**
 * What buildPairView needs and nothing more: which Arm sits on each side and the two output
 * texts. Internal output ids and workflow indexes are not accepted, so they cannot reach the view.
 */
export interface PairOutputs {
  left: Arm;
  right: Arm;
  leftOutput: string;
  rightOutput: string;
  /** Server-only. The caller's own workflow id. Written only into the mapping. */
  workflowId: string;
  /** Server-only. The caller's own task id. Written only into the mapping. */
  taskId: string;
}

export interface BuiltPair {
  /** Voter-facing. */
  view: PairView;
  /** Server-only. */
  mapping: PrivateMapping;
  /** The ids passed in plus the three issued by this call. Pass it to the next call in the round. */
  issuedIds: ReadonlySet<string>;
}

function invalid(message: string, details: Record<string, unknown>): { ok: false; error: EngineError } {
  return { ok: false, error: engineError('ValidationError', message, details) };
}

function isArm(value: unknown): value is Arm {
  return value === 'workflow' || value === 'baseline';
}

const ID_FIELDS = ['pairId', 'leftOutputId', 'rightOutputId'] as const;

/**
 * Builds the voter-facing view and the separate private mapping for one pair.
 *
 * Ids are drawn from `idSource` in this order: pairId, leftOutputId, rightOutputId. The function
 * takes no seed and no generator.
 *
 * Uniqueness within a round: the caller passes the ids issued so far in `issuedIds` and passes
 * the returned `issuedIds` to the next call. An id that is not a non-empty string, repeats within
 * the call, or is already in `issuedIds` is rejected. The id source is not called again after a
 * collision: a source that repeats is broken or not random, and retrying would hide that. The
 * error names the field and the reason, never the id value.
 *
 * Output text is not changed. An output text that contains the pair's workflowId or taskId is
 * rejected (reason 'contains-private-id'), checked left first. Other self-description in the
 * text is out of scope for the engine.
 *
 * `outputs` is read once: the two Arms, the two output texts and the two private ids are copied
 * into a snapshot before any check and before the IdSource is called. The checks, the view and
 * the mapping use only that snapshot, so an IdSource or a getter that changes `outputs` cannot
 * change what is returned.
 */
export function buildPairView(
  outputs: PairOutputs,
  idSource: IdSource,
  issuedIds: ReadonlySet<string> = new Set<string>(),
): Result<BuiltPair, EngineError> {
  const snap = {
    left: outputs.left as unknown,
    right: outputs.right as unknown,
    leftOutput: outputs.leftOutput as unknown,
    rightOutput: outputs.rightOutput as unknown,
    workflowId: outputs.workflowId as unknown,
    taskId: outputs.taskId as unknown,
  };
  const { left, right, leftOutput, rightOutput } = snap;
  if (!isArm(left) || !isArm(right)) {
    return invalid('left and right must each be an Arm', { reason: 'invalid-arm' });
  }
  if (left === right) {
    return invalid('a pair needs one workflow output and one baseline output', {
      reason: 'arms-not-distinct',
    });
  }
  if (typeof leftOutput !== 'string' || typeof rightOutput !== 'string') {
    return invalid('outputs must be strings', { reason: 'output-not-string' });
  }
  for (const field of ['workflowId', 'taskId'] as const) {
    const value = snap[field];
    if (typeof value !== 'string' || value.length === 0) {
      return invalid('workflowId and taskId must be non-empty strings', {
        field,
        reason: 'not-a-non-empty-string',
      });
    }
  }
  const workflowId = snap.workflowId as string;
  const taskId = snap.taskId as string;
  // The view must not carry the pair's private ids, so an output text that contains either one
  // is rejected before any id is drawn. The error names the field, never the text or the id.
  const texts = { leftOutput, rightOutput };
  for (const field of ['leftOutput', 'rightOutput'] as const) {
    const text = texts[field];
    if (text.includes(workflowId) || text.includes(taskId)) {
      return invalid('an output text contains a private id of its pair', {
        field,
        reason: 'contains-private-id',
      });
    }
  }

  const next = new Set<string>(issuedIds);
  const drawn: string[] = [];
  for (const field of ID_FIELDS) {
    const id: unknown = idSource();
    if (typeof id !== 'string' || id.length === 0) {
      return invalid('id source returned something that is not a non-empty string', {
        field,
        reason: 'not-a-non-empty-string',
      });
    }
    if (next.has(id)) {
      return invalid('id source returned an id that was already issued in this round', {
        field,
        reason: drawn.includes(id) ? 'repeated-in-pair' : 'already-issued',
      });
    }
    next.add(id);
    drawn.push(id);
  }
  const [pairId, leftOutputId, rightOutputId] = drawn as [string, string, string];

  return {
    ok: true,
    value: {
      view: {
        pairId,
        leftOutputId,
        rightOutputId,
        leftOutput,
        rightOutput,
      },
      mapping: {
        pairId,
        left,
        right,
        workflowId,
        taskId,
      },
      issuedIds: next,
    },
  };
}

/** Writes exactly the five PairView fields in a fixed key order. */
export function serializePairView(view: PairView): string {
  return JSON.stringify({
    pairId: view.pairId,
    leftOutputId: view.leftOutputId,
    rightOutputId: view.rightOutputId,
    leftOutput: view.leftOutput,
    rightOutput: view.rightOutput,
  });
}

const VIEW_KEYS = ['pairId', 'leftOutputId', 'rightOutputId', 'leftOutput', 'rightOutput'] as const;

/**
 * Parses text written by serializePairView. Rejects invalid JSON, a non-object, a missing field,
 * a field of the wrong type, any extra field, and an empty pairId, leftOutputId or rightOutputId
 * (reason 'empty-id', the same length-0 test buildPairView applies). The two output texts may be
 * empty. The error never holds the input text or a parser message.
 */
export function parsePairView(text: string): Result<PairView, EngineError> {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return invalid('pair view is not valid JSON', { reason: 'invalid-json' });
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return invalid('pair view must be an object', { reason: 'not-an-object' });
  }
  const record = raw as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!(VIEW_KEYS as readonly string[]).includes(key)) {
      return invalid('pair view has a field it must not have', { reason: 'extra-field' });
    }
  }
  for (const key of VIEW_KEYS) {
    if (!Object.hasOwn(record, key)) {
      return invalid('pair view is missing a field', { field: key, reason: 'missing-field' });
    }
    if (typeof record[key] !== 'string') {
      return invalid('pair view field has the wrong type', { field: key, reason: 'wrong-type' });
    }
  }
  // Same definition as buildPairView: empty means length 0. A whitespace-only id is not empty.
  for (const key of ID_FIELDS) {
    if ((record[key] as string).length === 0) {
      return invalid('pair view id must not be empty', { field: key, reason: 'empty-id' });
    }
  }
  return {
    ok: true,
    value: {
      pairId: record['pairId'] as string,
      leftOutputId: record['leftOutputId'] as string,
      rightOutputId: record['rightOutputId'] as string,
      leftOutput: record['leftOutput'] as string,
      rightOutput: record['rightOutput'] as string,
    },
  };
}
