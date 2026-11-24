import type { EngineError } from '../errors.js';
import { createGenerator } from '../random.js';
import type { Result } from '../types.js';
import { drawMultiplicities } from './draw.js';
import type { ValidatedRatingHeader } from './validate.js';
import type { RatingResult, WinShare } from './types.js';
import { boundaryFlag, makeWinShare } from './winShare.js';

/** Half_Win_Points: a workflow win is 2, a tie is 1, a baseline win is 0. */
const HALF_WIN_POINTS: Readonly<Record<RatingResult, number>> = Object.freeze({
  workflow: 2,
  tie: 1,
  baseline: 0,
});

/** UTF-16 code-unit order. Not localeCompare. */
function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

// boundaryFlag and makeWinShare live in winShare.ts so percentile.ts can use them
// without an import cycle. They are re-exported here for existing callers.
export { boundaryFlag, makeWinShare };

/** The Listed gate, from integers only: 2 x lower.numerator > lower.denominator. */
export function isListed(lower: WinShare): boolean {
  return 2 * lower.numerator > lower.denominator;
}

/** Scores from the checked header. Integer addition and multiplication only. */
export interface ScoredRatings {
  /** Workflow ids in code-unit order. */
  readonly workflowIds: readonly string[];
  /** Task ids in code-unit order. */
  readonly taskIds: readonly string[];
  /** points[w][t], indexed by the sorted workflow and task positions. */
  readonly points: readonly (readonly number[])[];
  /** The point win share per workflow, in sorted workflow order. */
  readonly point: readonly WinShare[];
  /** 2 x b x T, the same for every workflow. */
  readonly denominator: number;
}

/**
 * One Int32Array of resample numerators per workflow (sorted workflow order),
 * each sorted ascending numerically. multiplicities is [resample][task],
 * flattened. The denominator is the fixed 2 x b x T of the scored ratings.
 * Integer addition and multiplication only.
 */
export function resampleNumerators(
  scored: ScoredRatings,
  multiplicities: Int32Array,
  resampleCount: number,
): Int32Array[] {
  const taskCount = scored.taskIds.length;
  return scored.points.map((row) => {
    const numerators = new Int32Array(resampleCount);
    for (let r = 0; r < resampleCount; r++) {
      let sum = 0;
      for (let t = 0; t < taskCount; t++) {
        sum = sum + (multiplicities[r * taskCount + t] as number) * (row[t] as number);
      }
      numerators[r] = sum;
    }
    return numerators.sort();
  });
}

/**
 * Draws the resamples from a generator built through random.ts and returns the
 * sorted numerators per workflow. The seed is the only source of chance.
 */
export function drawResampleNumerators(
  scored: ScoredRatings,
  seed: string,
  resampleCount: number,
): Result<Int32Array[], EngineError> {
  const made = createGenerator(seed);
  if (!made.ok) return made;
  const mult = drawMultiplicities(made.value, scored.taskIds.length, resampleCount);
  return { ok: true, value: resampleNumerators(scored, mult, resampleCount) };
}

export function scoreRatings(header: ValidatedRatingHeader): ScoredRatings {
  const workflowIds = [...header.workflowIds].sort(compareCodeUnits);
  const taskIds = [...header.taskIds].sort(compareCodeUnits);
  const workflowIndex = new Map<string, number>();
  workflowIds.forEach((id, i) => workflowIndex.set(id, i));
  const taskIndex = new Map<string, number>();
  taskIds.forEach((id, i) => taskIndex.set(id, i));

  const points: number[][] = workflowIds.map(() => taskIds.map(() => 0));
  for (const record of header.records) {
    const w = workflowIndex.get(record.workflowId) as number;
    const t = taskIndex.get(record.taskId) as number;
    const row = points[w] as number[];
    row[t] = (row[t] as number) + HALF_WIN_POINTS[record.result];
  }

  const denominator = 2 * header.plan.countedBallotsPerTaskPerWorkflow * taskIds.length;
  const point = points.map((row) => {
    let numerator = 0;
    for (const p of row) numerator = numerator + p;
    return makeWinShare(numerator, denominator);
  });

  return Object.freeze({
    workflowIds: Object.freeze(workflowIds),
    taskIds: Object.freeze(taskIds),
    points: Object.freeze(points.map((row) => Object.freeze(row))),
    point: Object.freeze(point),
    denominator,
  });
}
