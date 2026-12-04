import { buildBudgetReport, microUsdToUsdString, type BudgetReport } from '../budget/report.js';
import type { BudgetDb } from '../budget/ledger.js';
import { loadEnvelope, type Envelope, type EnvelopeDb } from '../envelope/load.js';
import { DirectModeOverflowError } from '../errors.js';
import type { Manifest } from '../manifest/load.js';
import { buildRenderedRequest } from '../manifest/render.js';
import { resolveRunPlan, type RunPlanDb, type ValidatedRunRequest } from '../manifest/validate.js';
import type { CountTokensRequest, ModelClient } from '../model-client/types.js';
import { countPreviousPlaceholders, runWorstCase, stepWorstCase } from '../pricing/worst-case.js';

/** Most Run_Requests `--direct` accepts (Requirement 7.12). */
export const MAX_DIRECT_REQUESTS = 2;

/** One Run_Request with its worst-case figures. No task text is kept in the report. */
export interface PlannedRun {
  readonly request: ValidatedRunRequest;
  readonly stepWorstCases: readonly bigint[];
  readonly runWorstCaseMicroUsd: bigint;
}

export interface PlanInput {
  readonly manifest: Manifest;
  readonly envelopeHash: string;
  readonly capRowId: string;
  readonly direct?: boolean;
  readonly includeBaseline?: boolean;
}

/** Read-only collaborators of Plan_Mode. There is no store, no state path and no writer here. */
export interface PlanDeps {
  readonly client: ModelClient;
  readonly planDb: RunPlanDb;
  readonly envelopeDb: EnvelopeDb;
  /** Only `read` is called on it. */
  readonly budgetDb: BudgetDb;
  readonly print: (line: string) => void;
}

export interface PlanReport {
  readonly workflowSteps: readonly { readonly file: string; readonly steps: number }[];
  readonly stepBatchCount: number;
  readonly runRequestCount: number;
  readonly totalWorstCaseMicroUsd: bigint;
  readonly budget: BudgetReport;
}

/** The resolved inputs both Plan_Mode and Live_Mode build on. */
export interface ResolvedPlan {
  readonly envelope: Envelope;
  readonly envelopeHash: string;
  readonly planned: readonly PlannedRun[];
}

/**
 * Worst case of every Step of every Run_Request at the Standard_Rate. Each Step is rendered with
 * `{{previous}}` empty and counted through ModelClient.countTokens, the one call allowed here.
 */
export async function computeWorstCases(
  client: ModelClient,
  envelope: Envelope,
  requests: readonly ValidatedRunRequest[],
): Promise<readonly PlannedRun[]> {
  const planned: PlannedRun[] = [];
  for (const request of requests) {
    const steps = request.definition.steps;
    const stepWorstCases: bigint[] = [];
    for (const [index, step] of steps.entries()) {
      const rendered = buildRenderedRequest(
        envelope,
        step,
        index,
        index === steps.length - 1,
        request.taskText,
        index === 0 ? undefined : '',
      );
      const countRequest: CountTokensRequest = {
        model: rendered.model,
        ...(rendered.system === undefined ? {} : { system: rendered.system }),
        messages: rendered.messages,
      };
      stepWorstCases.push(
        await stepWorstCase(envelope.max_tokens, () => client.countTokens(countRequest), countRequest, {
          occurrences: index === 0 ? 0 : countPreviousPlaceholders(step.user),
          previousMaxTokens: envelope.max_tokens,
        }),
      );
    }
    planned.push({ request, stepWorstCases, runWorstCaseMicroUsd: runWorstCase(stepWorstCases) });
  }
  return planned;
}

/**
 * Loads the Envelope, finds the workflow versions and tasks by hash, refuses `--direct` above 2
 * Run_Requests before any model call, and computes the worst cases.
 */
export async function resolvePlan(
  deps: Pick<PlanDeps, 'client' | 'planDb' | 'envelopeDb'>,
  input: Pick<PlanInput, 'manifest' | 'envelopeHash' | 'direct' | 'includeBaseline'>,
): Promise<ResolvedPlan> {
  const { envelope, arenaKind } = await loadEnvelope(deps.envelopeDb, input.envelopeHash);
  const requests = await resolveRunPlan(deps.planDb, input.manifest, {
    arenaKind,
    ...(input.includeBaseline === undefined ? {} : { includeBaseline: input.includeBaseline }),
  });
  if (input.direct === true && requests.length > MAX_DIRECT_REQUESTS) {
    throw new DirectModeOverflowError(
      `Direct mode accepts at most ${MAX_DIRECT_REQUESTS} run requests. This plan has ${requests.length}.`,
    );
  }
  const planned = await computeWorstCases(deps.client, envelope, requests);
  return { envelope, envelopeHash: input.envelopeHash, planned };
}

/** Lines printed by Plan_Mode: counts, totals, spend and remaining cap. No task or step text. */
export function formatPlanReport(report: PlanReport): readonly string[] {
  const usd = (micro: bigint): string => `${micro} micro-USD (${microUsdToUsdString(micro)} USD)`;
  return [
    ...report.workflowSteps.map((w) => `workflow ${w.file}: ${w.steps} step(s)`),
    `step batches: ${report.stepBatchCount}`,
    `run requests: ${report.runRequestCount}`,
    `total worst case to reserve: ${usd(report.totalWorstCaseMicroUsd)}`,
    `current spend: ${usd(report.budget.spendMicroUsd)}`,
    `remaining cap: ${usd(report.budget.remainingMicroUsd)}`,
  ];
}

/**
 * Plan_Mode. Counts tokens through ModelClient.countTokens (free) and reads the budget with
 * selects. It makes no billable call and writes no database row, no object and no state file:
 * it is given no writer for any of them.
 */
export async function runPlan(deps: PlanDeps, input: PlanInput): Promise<PlanReport> {
  const resolved = await resolvePlan(deps, input);
  const budget = await buildBudgetReport(deps.budgetDb, input.capRowId);

  const byFile = new Map<string, number>();
  let maxSteps = 0;
  let total = 0n;
  for (const p of resolved.planned) {
    const steps = p.request.definition.steps.length;
    byFile.set(p.request.definitionFile, steps);
    maxSteps = Math.max(maxSteps, steps);
    total += p.runWorstCaseMicroUsd;
  }
  const report: PlanReport = {
    workflowSteps: [...byFile.entries()].map(([file, steps]) => ({ file, steps })),
    stepBatchCount: maxSteps,
    runRequestCount: resolved.planned.length,
    totalWorstCaseMicroUsd: total,
    budget,
  };
  for (const line of formatPlanReport(report)) deps.print(line);
  return report;
}
