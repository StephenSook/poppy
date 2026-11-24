/**
 * Timing harness for the rating recompute (Requirement 10).
 *
 * The engine reads no clock. This file reads none either: the caller passes `clock` and `date`.
 * The only runner is node.ts, which passes `performance.now` and a date from the command line.
 *
 * Every input built here is SYNTHETIC. The ids, results and seed are made up for timing and are
 * not votes and not data from any real round. The seed commitment uses a toy hash, not SHA-256.
 */
import { recomputeRatingVerdict, validatePlan } from '../../src/index.js';
import type { RatingInput, RatingRecord, RatingResult, RoundPlan } from '../../src/index.js';

export interface BenchPlan {
  readonly name: string;
  readonly plan: RoundPlan;
  readonly resampleCount: number;
}

/** The two plans of Requirement 10.2 and 10.3, both at 1,000 resamples. */
export const BENCH_PLANS: readonly BenchPlan[] = Object.freeze([
  {
    name: 'default',
    plan: {
      workflowsPerArena: 3,
      tasksPerWorkflow: 20,
      countedBallotsPerTaskPerWorkflow: 8,
      seats: 40,
      ballotsPerSeat: 12,
      tasksPerWorkflowPerSeat: 4,
    },
    resampleCount: 1000,
  },
  {
    name: 'six-workflow',
    plan: {
      workflowsPerArena: 6,
      tasksPerWorkflow: 20,
      countedBallotsPerTaskPerWorkflow: 8,
      seats: 80,
      ballotsPerSeat: 12,
      tasksPerWorkflowPerSeat: 2,
    },
    resampleCount: 1000,
  },
]);

export interface MeasurementEntry {
  readonly plan: string;
  readonly planFields: RoundPlan;
  readonly resampleCount: number;
  readonly elapsedMs: number;
  readonly date: string;
}

/** Toy hash for the synthetic seed commitment. Not SHA-256. */
function toyHash(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = (Math.imul(h, 33) ^ text.charCodeAt(i)) >>> 0;
  return `h-${h}`;
}

const RESULTS: readonly RatingResult[] = ['workflow', 'baseline', 'tie'];

/** SYNTHETIC input for one plan: workflows x tasks x counted ballots, results from a fixed pattern. */
export function buildSyntheticInput(bench: BenchPlan): RatingInput {
  const { plan } = bench;
  const workflowIds = Array.from({ length: plan.workflowsPerArena }, (_v, i) => `synthetic-wf-${i}`);
  const taskIds = Array.from({ length: plan.tasksPerWorkflow }, (_v, i) => `synthetic-task-${i}`);
  const records: RatingRecord[] = [];
  workflowIds.forEach((workflowId, w) => {
    taskIds.forEach((taskId, t) => {
      for (let k = 0; k < plan.countedBallotsPerTaskPerWorkflow; k++) {
        const result = RESULTS[(w * 7 + t * 3 + k) % RESULTS.length] as RatingResult;
        records.push({ workflowId, taskId, result });
      }
    });
  });
  const seed = `synthetic-bench-seed-${bench.name}`;
  return {
    plan,
    workflowIds,
    taskIds,
    records,
    attempts: workflowIds.map((workflowId) => ({ workflowId, attemptNumber: 1 })),
    resampleCount: bench.resampleCount,
    seed,
    seedCommitment: toyHash(seed),
    hash: toyHash,
  };
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * Checks every plan with validatePlan first. A refused plan stops the run with an error naming
 * the plan and the failed check, before the clock is read for any plan.
 * Then, per plan, times one recompute with `clock`, recomputes a second time, and requires
 * identical bytes. Returns one entry per plan.
 */
export function measure(
  clock: () => number,
  date: string,
  plans: readonly BenchPlan[] = BENCH_PLANS,
): MeasurementEntry[] {
  for (const bench of plans) {
    const checked = validatePlan(bench.plan);
    if (!checked.ok) {
      const check = String(checked.error.details.check ?? checked.error.code);
      throw new Error(`plan "${bench.name}" refused by validatePlan: failed check ${check}`);
    }
  }

  const entries: MeasurementEntry[] = [];
  for (const bench of plans) {
    const input = buildSyntheticInput(bench);
    const start = clock();
    const first = recomputeRatingVerdict(input);
    const end = clock();
    if (!first.ok) throw new Error(`plan "${bench.name}" refused by recompute: ${first.error.code}`);
    const second = recomputeRatingVerdict(input);
    if (!second.ok) throw new Error(`plan "${bench.name}" refused by recompute: ${second.error.code}`);
    if (!sameBytes(first.value, second.value)) {
      throw new Error(`plan "${bench.name}": two recomputes gave different bytes`);
    }
    entries.push({
      plan: bench.name,
      planFields: bench.plan,
      resampleCount: bench.resampleCount,
      elapsedMs: end - start,
      date,
    });
  }
  return entries;
}

export interface RunnerInfo {
  readonly engine: string;
  readonly machine: string;
}

/**
 * Renders docs/rating-engine/verify-timing.json: the entries and runner info the doc is rendered
 * from. Key order is fixed here, and the text ends with one newline.
 */
export function renderTimingJson(entries: readonly MeasurementEntry[], info: RunnerInfo): string {
  const body = {
    info: { engine: info.engine, machine: info.machine },
    entries: entries.map((e) => ({
      plan: e.plan,
      planFields: {
        workflowsPerArena: e.planFields.workflowsPerArena,
        tasksPerWorkflow: e.planFields.tasksPerWorkflow,
        countedBallotsPerTaskPerWorkflow: e.planFields.countedBallotsPerTaskPerWorkflow,
        seats: e.planFields.seats,
        ballotsPerSeat: e.planFields.ballotsPerSeat,
        tasksPerWorkflowPerSeat: e.planFields.tasksPerWorkflowPerSeat,
      },
      resampleCount: e.resampleCount,
      elapsedMs: e.elapsedMs,
      date: e.date,
    })),
  };
  return `${JSON.stringify(body, null, 2)}\n`;
}

function planLabel(bench: BenchPlan): string {
  const p = bench.plan;
  return `${bench.name} (${p.workflowsPerArena} workflows, ${p.tasksPerWorkflow} tasks per workflow, ${p.countedBallotsPerTaskPerWorkflow} counted ballots per task per workflow, ${p.seats} seats, ${p.ballotsPerSeat} ballots per seat, ${p.tasksPerWorkflowPerSeat} tasks per workflow per seat)`;
}

function cell(text: string): string {
  return text.replace(/\|/g, '/');
}

/**
 * Renders docs/rating-engine/verify-timing.md. A plan with no entry is PLANNED and states no time.
 * A plan with an entry is MEASURED and states the recorded values.
 */
export function renderTimingDoc(
  entries: readonly MeasurementEntry[],
  info?: RunnerInfo,
  plans: readonly BenchPlan[] = BENCH_PLANS,
): string {
  const rows = plans.map((bench) => {
    const entry = entries.find((e) => e.plan === bench.name);
    if (entry === undefined || info === undefined) {
      return `| ${planLabel(bench)} | ${bench.resampleCount} | PLANNED | - | - | - | - |`;
    }
    return `| ${planLabel(bench)} | ${entry.resampleCount} | MEASURED | ${entry.elapsedMs} | ${cell(info.engine)} | ${cell(info.machine)} | ${entry.date} |`;
  });
  return [
    '# Rating engine: Verify timing',
    '',
    'Target: under 2 seconds on a laptop. This is a target, not a result, and no test asserts a wall-clock bound.',
    '',
    'Each row is one recompute of the rating verdict at the stated plan and resample count, run in Node.js only. A row stays PLANNED, with no time stated, until the harness has run and written a measurement. Inputs are synthetic, and no real votes are used.',
    '',
    'To record a measurement: `pnpm --filter @poppy/engine bench:node --date <YYYY-MM-DD>`.',
    '',
    '| Plan | Resample count | Status | Elapsed ms | Engine | Machine | Date |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...rows,
    '',
  ].join('\n');
}
