import type { ValidatedRatingHeader } from './validate.js';
import type { BoundaryFlag, RatingResult, WinShare } from './types.js';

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

/** The flag comes from the two integers alone. */
export function boundaryFlag(numerator: number, denominator: number): BoundaryFlag {
  if (numerator === 0) return 'lower';
  if (numerator === denominator) return 'upper';
  return 'none';
}

export function makeWinShare(numerator: number, denominator: number): WinShare {
  return Object.freeze({ numerator, denominator, flag: boundaryFlag(numerator, denominator) });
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
