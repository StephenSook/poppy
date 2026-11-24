import type { EngineError } from '../errors.js';
import { createGenerator } from '../random.js';
import type { SeededGenerator } from '../random.js';
import type { Result } from '../types.js';
import { GATE_PERCENTILES_BP, PERCENTILE_METHOD } from './constants.js';
import { drawMultiplicities } from './draw.js';
import { boundFor } from './percentile.js';
import { validateRatingInput } from './validate.js';
import type { ValidatedRatingHeader } from './validate.js';
import type {
  RatingInput,
  RatingResult,
  RatingVerdict,
  RatingWorkflowEntry,
  WinShare,
} from './types.js';
import { boundaryFlag, makeWinShare } from './winShare.js';

/** Builds a generator from a seed. computeRatingVerdict passes random.ts's createGenerator. */
export type GeneratorFactory = (seed: string) => Result<SeededGenerator, EngineError>;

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
  makeGenerator: GeneratorFactory = createGenerator,
): Result<Int32Array[], EngineError> {
  const made = makeGenerator(seed);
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

/** Freezes an object graph made of plain objects and arrays. */
function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze((value as Record<string, unknown>)[key]);
  }
  return value;
}

/**
 * Validates, scores, draws, picks each workflow's bounds from its own resample
 * numerators, applies the gate and returns a frozen verdict sorted by workflow id.
 * The generator factory is called only after validation passes. No state is kept
 * between calls and no clock is read.
 */
export function computeWith(
  input: RatingInput,
  makeGenerator: GeneratorFactory,
): Result<RatingVerdict, EngineError> {
  const checked = validateRatingInput(input);
  if (!checked.ok) return checked;
  const header = checked.value;

  const scored = scoreRatings(header);
  const drawn = drawResampleNumerators(scored, header.seed, header.resampleCount, makeGenerator);
  if (!drawn.ok) return drawn;

  const workflows: RatingWorkflowEntry[] = scored.workflowIds.map((workflowId, w) => {
    const attemptNumber = header.attemptNumbers.get(workflowId) as 1 | 2;
    const percentiles = GATE_PERCENTILES_BP[attemptNumber];
    const sorted = drawn.value[w] as Int32Array;
    const lower = boundFor(sorted, percentiles.lower, scored.denominator);
    const upper = boundFor(sorted, percentiles.upper, scored.denominator);
    return {
      workflowId,
      attemptNumber,
      lowerPercentileBp: percentiles.lower,
      upperPercentileBp: percentiles.upper,
      point: scored.point[w] as WinShare,
      lower,
      upper,
      listed: isListed(lower),
    };
  });
  workflows.sort((a, b) => compareCodeUnits(a.workflowId, b.workflowId));

  const verdict: RatingVerdict = {
    version: 1,
    percentileMethod: PERCENTILE_METHOD,
    plan: { ...header.plan },
    resampleCount: header.resampleCount,
    seed: header.seed,
    seedCommitment: header.seedCommitment,
    workflows,
  };
  return { ok: true, value: deepFreeze(verdict) };
}

/** The public entry point: computeWith with random.ts's createGenerator. */
export function computeRatingVerdict(input: RatingInput): Result<RatingVerdict, EngineError> {
  return computeWith(input, createGenerator);
}
