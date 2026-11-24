import { engineError } from './errors.js';
import type { EngineError } from './errors.js';
import type { RecordedBallot, RoundState } from './ballots.js';
import type { Arm, Choice, PrivateMapping, Result } from './types.js';

/**
 * Server-only. Which Arm a Choice picked, or a tie. Never put this in a voter-facing type,
 * a PairView, or a browser entry point.
 */
export type ArmResult = Arm | 'tie';

const ARMS: readonly string[] = ['workflow', 'baseline'] satisfies readonly Arm[];
const CHOICES: readonly string[] = ['left', 'right', 'tie'] satisfies readonly Choice[];

function invalid(message: string, field: string, reason: string): { ok: false; error: EngineError } {
  return { ok: false, error: engineError('ValidationError', message, { field, reason }) };
}

/** Checks that left and right are the two different Arms. Names the field, never the value. */
function checkMapping(mapping: PrivateMapping): { ok: false; error: EngineError } | undefined {
  if (typeof mapping !== 'object' || mapping === null) {
    return invalid('A mapping is required.', 'mapping', 'missing');
  }
  const { left, right } = mapping as unknown as Record<string, unknown>;
  if (typeof left !== 'string' || !ARMS.includes(left)) {
    return invalid('mapping.left must be an Arm.', 'left', left === undefined ? 'missing' : 'unknown');
  }
  if (typeof right !== 'string' || !ARMS.includes(right)) {
    return invalid('mapping.right must be an Arm.', 'right', right === undefined ? 'missing' : 'unknown');
  }
  if (left === right) {
    return invalid('mapping.left and mapping.right must be different Arms.', 'right', 'same-arm-on-both-sides');
  }
  return undefined;
}

/**
 * Translates a Choice into an ArmResult using the private mapping. 'left' gives mapping.left,
 * 'right' gives mapping.right, 'tie' gives 'tie'. Pure. Internal to the package: the entry point
 * exports only translateRecordedBallot, so translation runs only after the ballot is recorded.
 * recordBallot never takes a mapping.
 */
export function translateChoice(mapping: PrivateMapping, choice: Choice): Result<ArmResult, EngineError> {
  const bad = checkMapping(mapping);
  if (bad !== undefined) return bad;
  if (typeof choice !== 'string' || !CHOICES.includes(choice)) {
    return invalid('choice must be left, right or tie.', 'choice', choice === undefined ? 'missing' : 'unknown');
  }
  if (choice === 'tie') return { ok: true, value: 'tie' };
  return { ok: true, value: choice === 'left' ? mapping.left : mapping.right };
}

/** The inverse of translateChoice for the same mapping. Internal to the package. */
export function armResultToChoice(mapping: PrivateMapping, result: ArmResult): Result<Choice, EngineError> {
  const bad = checkMapping(mapping);
  if (bad !== undefined) return bad;
  if (result === 'tie') return { ok: true, value: 'tie' };
  if (result === mapping.left) return { ok: true, value: 'left' };
  if (result === mapping.right) return { ok: true, value: 'right' };
  return invalid('result must be an Arm of the mapping or tie.', 'result', result === undefined ? 'missing' : 'unknown');
}

function present(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0;
}

/**
 * Looks up the recorded ballot by token and translates its Choice with the mapping. The
 * ballot must already be in the state, so translation cannot run before recording. The result
 * is returned, not stored. ValidationError when no recorded ballot has the token, or when the
 * mapping's pairId (and workflowId and taskId, where both sides carry them) differs.
 */
export function translateRecordedBallot(
  state: RoundState,
  ballotToken: string,
  mapping: PrivateMapping,
): Result<ArmResult, EngineError> {
  const found = state.ballots.find((r) => r.ballot.ballotToken === ballotToken);
  if (found === undefined) {
    return invalid('No recorded ballot has this token.', 'ballotToken', 'not-recorded');
  }
  return translateBallotRecord(found, mapping);
}

/**
 * Translates the given recorded ballot itself with the mapping, after checking that the mapping
 * belongs to it. Does not look the token up again. Internal to the package.
 */
export function translateBallotRecord(
  found: RecordedBallot,
  mapping: PrivateMapping,
): Result<ArmResult, EngineError> {
  const bad = checkMapping(mapping);
  if (bad !== undefined) return bad;
  const { ballot } = found;
  if (mapping.pairId !== ballot.pairId) {
    return invalid('The mapping does not belong to this ballot.', 'pairId', 'mismatch');
  }
  if (present(mapping.workflowId) && present(ballot.workflowId) && mapping.workflowId !== ballot.workflowId) {
    return invalid('The mapping does not belong to this ballot.', 'workflowId', 'mismatch');
  }
  if (present(mapping.taskId) && present(ballot.taskId) && mapping.taskId !== ballot.taskId) {
    return invalid('The mapping does not belong to this ballot.', 'taskId', 'mismatch');
  }
  return translateChoice(mapping, ballot.choice);
}
