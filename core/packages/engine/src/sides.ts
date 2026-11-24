import { engineError } from './errors.js';
import type { EngineError } from './errors.js';
import type { SeededGenerator } from './random.js';
import type { Arm, Result } from './types.js';

/** One pair of a seat, before sides are chosen. Outputs are referenced by id, never by text. */
export interface SeatPairInput {
  /** Which workflow of the seat this pair belongs to (non-negative integer). */
  workflowIndex: number;
  /** Opaque output id of the workflow's output. Not output text. */
  workflowOutputId: string;
  /** Opaque output id of the baseline's output. Not output text. */
  baselineOutputId: string;
}

/** Server-only placement of one pair. Never put this in a PairView. */
export interface SidePlacement {
  /** Index of the pair in the input list. */
  pairIndex: number;
  workflowIndex: number;
  left: Arm;
  right: Arm;
  /** Opaque output id shown on the left. Not output text. */
  leftOutputId: string;
  /** Opaque output id shown on the right. Not output text. */
  rightOutputId: string;
}

/** Placements in input order. Server-only. */
export interface SideAssignment {
  placements: readonly SidePlacement[];
}

function invalid(message: string, details: Record<string, unknown>): { ok: false; error: EngineError } {
  return { ok: false, error: engineError('ValidationError', message, details) };
}

/** Fisher-Yates shuffle of a fresh array, drawing only from the passed-in generator. */
function shuffled<T>(items: readonly T[], generator: SeededGenerator): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = generator.nextInt(i + 1);
    const a = out[i] as T;
    out[i] = out[j] as T;
    out[j] = a;
  }
  return out;
}

/**
 * Assigns left and right for the pairs of one seat. Only the generator decides sides.
 *
 * Inputs the spec cannot balance are a ValidationError: an empty list (a seat has at least one
 * pair), a workflowIndex that is not a non-negative integer, and a pair whose two output ids
 * are equal (the same output would be used twice). Two different ids are always valid, even if
 * the outputs they name have the same text.
 * A missing generator is a ValidationError (Requirement 2.7).
 *
 * Construction (exact, no retries). Group pairs by workflow. A workflow with n pairs gets
 * floor(n/2) "workflow on left" slots and floor(n/2) "workflow on right" slots. If n is odd it
 * also gets one extra slot, whose side is fixed below. The slots are shuffled with the
 * generator and dealt to that workflow's pairs in input order.
 *
 * Per workflow bound: left count is floor(n/2) (even n) or floor(n/2) + e, e in {0,1} (odd n),
 * and right count is n minus that, so the counts differ by 0 for even n and exactly 1 for odd n.
 *
 * Seat bound: let m be the number of workflows with an odd count. Their extra slots are the
 * only unpaired slots, so (left - right) over the seat equals the sum of the extras' signs
 * (+1 left, -1 right). The odd workflows are put in an order drawn from the generator, a first
 * extra side is drawn, and the extra sides then alternate. So the signs alternate and their sum
 * is 0 for even m and +-1 for odd m. The seat difference is therefore at most 1.
 */
export function assignSides(
  pairs: readonly SeatPairInput[],
  generator: SeededGenerator | undefined,
): Result<SideAssignment, EngineError> {
  if (generator === undefined || generator === null) {
    return invalid('A generator is required to assign sides.', { field: 'generator' });
  }
  const g = generator;

  if (pairs.length === 0) {
    return invalid('At least one pair is required to assign sides.', { field: 'pairs' });
  }
  const groups = new Map<number, number[]>();
  for (let i = 0; i < pairs.length; i++) {
    const p = pairs[i] as SeatPairInput;
    if (!Number.isInteger(p.workflowIndex) || p.workflowIndex < 0) {
      return invalid('workflowIndex must be a non-negative integer.', {
        field: 'workflowIndex',
        pairIndex: i,
      });
    }
    if (p.workflowOutputId === p.baselineOutputId) {
      return invalid('The workflow and baseline output ids of a pair are equal.', {
        field: 'outputIds',
        pairIndex: i,
        reason: 'equal-ids',
      });
    }
    const list = groups.get(p.workflowIndex);
    if (list === undefined) groups.set(p.workflowIndex, [i]);
    else list.push(i);
  }

  // Fixed order (by workflow index) so the draw sequence depends only on the inputs and the seed.
  const workflowIds = [...groups.keys()].sort((a, b) => a - b);
  const oddWorkflows = workflowIds.filter((w) => (groups.get(w) as number[]).length % 2 === 1);
  const oddOrder = shuffled(oddWorkflows, g);
  const firstExtraLeft = oddOrder.length > 0 ? g.nextInt(2) === 0 : false;
  const extraLeft = new Map<number, boolean>();
  oddOrder.forEach((w, k) => extraLeft.set(w, k % 2 === 0 ? firstExtraLeft : !firstExtraLeft));

  const workflowOnLeft: boolean[] = new Array<boolean>(pairs.length).fill(false);
  for (const w of workflowIds) {
    const indices = groups.get(w) as number[];
    const half = Math.floor(indices.length / 2);
    const slots: boolean[] = [];
    for (let k = 0; k < half; k++) slots.push(true, false);
    if (indices.length % 2 === 1) slots.push(extraLeft.get(w) === true);
    const dealt = shuffled(slots, g);
    indices.forEach((pairIndex, k) => {
      workflowOnLeft[pairIndex] = dealt[k] as boolean;
    });
  }

  const placements: SidePlacement[] = pairs.map((p, i) => {
    const wl = workflowOnLeft[i] as boolean;
    return {
      pairIndex: i,
      workflowIndex: p.workflowIndex,
      left: wl ? 'workflow' : 'baseline',
      right: wl ? 'baseline' : 'workflow',
      leftOutputId: wl ? p.workflowOutputId : p.baselineOutputId,
      rightOutputId: wl ? p.baselineOutputId : p.workflowOutputId,
    };
  });
  return { ok: true, value: { placements } };
}
