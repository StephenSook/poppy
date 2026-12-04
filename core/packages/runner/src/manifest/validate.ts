import { MissingReferenceError } from '../errors.js';
import { computeHarnessRef, type WorkflowDefinition } from './harness-ref.js';
import type { Manifest } from './load.js';
import { assertFirstStepHasNoPrevious, baselineDefinition } from './render.js';

/** Read access to `workflow_versions` and `tasks`, by hash. The real one wraps Drizzle. */
export interface RunPlanDb {
  /**
   * The `workflow_versions.id` of every row with this `harness_ref` whose workflow has this
   * `arena_kind`. Empty when none.
   */
  findWorkflowVersionIdsByHarnessRef(harnessRef: string, arenaKind: string): Promise<readonly string[]>;
  /**
   * The `tasks.id` of every row with this `commitment` whose task set has this `arena_kind`.
   * Empty when none.
   */
  findTaskIdsByCommitment(commitment: string, arenaKind: string): Promise<readonly string[]>;
}

/** Label used in place of a file name for the plain-model baseline. */
export const BASELINE_LABEL = '(baseline)';

/** One run to execute: one workflow version on one task. Both ids come from database rows. */
export interface ValidatedRunRequest {
  readonly workflowVersionId: string;
  readonly taskId: string;
  readonly definition: WorkflowDefinition;
  /** The verified Harness_Ref, recorded in `runs.harness_ref` (3.8). */
  readonly harnessRef: string;
  /** The sealed task text. Never logged and never placed in an error message. */
  readonly taskText: string;
  readonly commitment: string;
  readonly isBaseline: boolean;
  /** File names, for reports only. */
  readonly definitionFile: string;
  readonly taskFile: string;
}

export interface ResolveOptions {
  /** The envelope's `arena_kind`. Versions and tasks are looked up inside this arena only. */
  readonly arenaKind: string;
  /** Add the plain-model baseline to every task. Default true. */
  readonly includeBaseline?: boolean;
}

interface ResolvedDefinition {
  readonly file: string;
  readonly definition: WorkflowDefinition;
  readonly harnessRef: string;
  readonly isBaseline: boolean;
  readonly workflowVersionId: string;
}

/**
 * Finds the database rows for the loaded inputs and returns one request per workflow (and the
 * baseline) per task. A workflow version is found by `harness_ref`, a task by `commitment`. Every
 * definition without a row and every task without a row is reported, by file name and hash, never
 * by body. A hash that matches more than one row is refused too, because the row would be a guess.
 */
export async function resolveRunPlan(
  db: RunPlanDb,
  manifest: Manifest,
  options: ResolveOptions,
): Promise<readonly ValidatedRunRequest[]> {
  const { arenaKind } = options;
  const includeBaseline = options.includeBaseline ?? true;

  const wanted: { file: string; definition: WorkflowDefinition; harnessRef: string; isBaseline: boolean }[] =
    manifest.definitions.map((d) => ({
      file: d.file,
      definition: d.definition,
      harnessRef: d.harnessRef,
      isBaseline: false,
    }));
  if (includeBaseline) {
    const definition = baselineDefinition();
    const harnessRef = computeHarnessRef(definition);
    const present = wanted.find((w) => w.harnessRef === harnessRef);
    if (present !== undefined) present.isBaseline = true;
    else wanted.push({ file: BASELINE_LABEL, definition, harnessRef, isBaseline: true });
  }
  for (const w of wanted) assertFirstStepHasNoPrevious(w.definition);

  const problems: string[] = [];

  const definitions: ResolvedDefinition[] = [];
  for (const w of wanted) {
    const ids = await db.findWorkflowVersionIdsByHarnessRef(w.harnessRef, arenaKind);
    const [id] = ids;
    if (id === undefined) {
      problems.push(
        `Definition ${w.file}: no workflow_versions row for harness_ref ${w.harnessRef} in arena ${arenaKind}.`,
      );
    } else if (ids.length > 1) {
      problems.push(
        `Definition ${w.file}: harness_ref ${w.harnessRef} matches ${ids.length} workflow_versions rows in arena ${arenaKind}.`,
      );
    } else {
      definitions.push({ ...w, workflowVersionId: id });
    }
  }

  const tasks: { file: string; text: string; commitment: string; taskId: string }[] = [];
  for (const t of manifest.tasks) {
    const ids = await db.findTaskIdsByCommitment(t.commitment, arenaKind);
    const [id] = ids;
    if (id === undefined) {
      problems.push(`Task ${t.file}: no tasks row for commitment ${t.commitment} in arena ${arenaKind}.`);
    } else if (ids.length > 1) {
      problems.push(
        `Task ${t.file}: commitment ${t.commitment} matches ${ids.length} tasks rows in arena ${arenaKind}.`,
      );
    } else {
      tasks.push({ file: t.file, text: t.text, commitment: t.commitment, taskId: id });
    }
  }

  if (problems.length > 0) {
    throw new MissingReferenceError(`The run plan cannot be resolved:\n${problems.join('\n')}`);
  }

  const requests: ValidatedRunRequest[] = [];
  for (const task of tasks) {
    for (const d of definitions) {
      requests.push({
        workflowVersionId: d.workflowVersionId,
        taskId: task.taskId,
        definition: d.definition,
        harnessRef: d.harnessRef,
        taskText: task.text,
        commitment: task.commitment,
        isBaseline: d.isBaseline,
        definitionFile: d.file,
        taskFile: task.file,
      });
    }
  }
  return requests;
}
