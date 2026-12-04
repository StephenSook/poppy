import { describe, expect, it } from 'vitest';
import { MissingReferenceError } from '../../src/errors';
import { sha256Hex } from '../../src/hash';
import { computeHarnessRef, type WorkflowDefinition } from '../../src/manifest/harness-ref';
import type { Manifest } from '../../src/manifest/load';
import { FirstStepPreviousError, baselineDefinition } from '../../src/manifest/render';
import { BASELINE_LABEL, resolveRunPlan, type RunPlanDb } from '../../src/manifest/validate';

const SECRET_BODY = 'SEALED-BODY-DO-NOT-PRINT';
const definition: WorkflowDefinition = { steps: [{ system: 's', user: 'Do {{task}}' }] };
const baselineRef = computeHarnessRef(baselineDefinition());
const workflowRef = computeHarnessRef(definition);
const OPTS = { arenaKind: 'arena-a' } as const;

function manifestOf(def: WorkflowDefinition = definition, texts: Record<string, string> = { 'task.txt': SECRET_BODY }): Manifest {
  return {
    manifestHash: 'm',
    definitions: [{ file: 'wf.json', definition: def, harnessRef: computeHarnessRef(def) }],
    tasks: Object.entries(texts).map(([file, text]) => ({ file, text, commitment: sha256Hex(text) })),
  };
}

/** A fake db keyed by hash. A hash with no key has no row. */
function dbOf(
  versions: Record<string, readonly string[]>,
  tasks: Record<string, readonly string[]>,
): RunPlanDb {
  return {
    findWorkflowVersionIdsByHarnessRef: async (ref) => versions[ref] ?? [],
    findTaskIdsByCommitment: async (commitment) => tasks[commitment] ?? [],
  };
}

describe('resolveRunPlan', () => {
  it('takes workflowVersionId and taskId from the rows, and adds the baseline', async () => {
    const db = dbOf(
      { [workflowRef]: ['wv-1'], [baselineRef]: ['wv-base'] },
      { [sha256Hex(SECRET_BODY)]: ['task-1'] },
    );
    const plan = await resolveRunPlan(db, manifestOf(), OPTS);
    expect(plan.map((r) => [r.definitionFile, r.workflowVersionId, r.taskId, r.isBaseline])).toEqual([
      ['wf.json', 'wv-1', 'task-1', false],
      [BASELINE_LABEL, 'wv-base', 'task-1', true],
    ]);
    expect(plan[0]?.harnessRef).toBe(workflowRef);
    expect(plan[1]?.harnessRef).toBe(baselineRef);
    expect(plan[0]?.taskText).toBe(SECRET_BODY);
  });

  it('pairs every definition with every task', async () => {
    const db = dbOf(
      { [workflowRef]: ['wv-1'], [baselineRef]: ['wv-base'] },
      { [sha256Hex('a')]: ['ta'], [sha256Hex('b')]: ['tb'] },
    );
    const plan = await resolveRunPlan(db, manifestOf(definition, { 'a.txt': 'a', 'b.txt': 'b' }), OPTS);
    expect(plan).toHaveLength(4);
    expect(new Set(plan.map((r) => `${r.workflowVersionId}/${r.taskId}`)).size).toBe(4);
  });

  it('omits the baseline when asked', async () => {
    const db = dbOf({ [workflowRef]: ['wv-1'] }, { [sha256Hex(SECRET_BODY)]: ['task-1'] });
    const plan = await resolveRunPlan(db, manifestOf(), { ...OPTS, includeBaseline: false });
    expect(plan.map((r) => r.isBaseline)).toEqual([false]);
  });

  it('marks a definition file that equals the baseline instead of adding it twice', async () => {
    const db = dbOf({ [baselineRef]: ['wv-base'] }, { [sha256Hex(SECRET_BODY)]: ['task-1'] });
    const plan = await resolveRunPlan(db, manifestOf(baselineDefinition()), OPTS);
    expect(plan).toHaveLength(1);
    expect(plan[0]?.isBaseline).toBe(true);
    expect(plan[0]?.definitionFile).toBe('wf.json');
  });

  it('reports a definition with no row by file name and hash, and the baseline too', async () => {
    const db = dbOf({}, { [sha256Hex(SECRET_BODY)]: ['task-1'] });
    const err = await resolveRunPlan(db, manifestOf(), OPTS).catch((e: unknown) => e as Error);
    expect(err).toBeInstanceOf(MissingReferenceError);
    const message = (err as Error).message;
    expect(message).toContain(`wf.json: no workflow_versions row for harness_ref ${workflowRef}`);
    expect(message).toContain(`${BASELINE_LABEL}: no workflow_versions row for harness_ref ${baselineRef}`);
  });

  it('reports a task with no row by file name and hash, never by body', async () => {
    const db = dbOf({ [workflowRef]: ['wv-1'], [baselineRef]: ['wv-base'] }, {});
    const err = await resolveRunPlan(db, manifestOf(), OPTS).catch((e: unknown) => e as Error);
    expect(err).toBeInstanceOf(MissingReferenceError);
    const message = (err as Error).message;
    expect(message).toContain(`task.txt: no tasks row for commitment ${sha256Hex(SECRET_BODY)}`);
    expect(message).not.toContain(SECRET_BODY);
  });

  it('reports every missing item in one error', async () => {
    const err = await resolveRunPlan(dbOf({}, {}), manifestOf(), OPTS).catch((e: unknown) => e as Error);
    expect((err as Error).message.split('\n').filter((l) => l.includes('no '))).toHaveLength(3);
  });

  it('refuses a hash that matches more than one row', async () => {
    const db = dbOf(
      { [workflowRef]: ['wv-1', 'wv-2'], [baselineRef]: ['wv-base'] },
      { [sha256Hex(SECRET_BODY)]: ['t1', 't2'] },
    );
    const err = await resolveRunPlan(db, manifestOf(), OPTS).catch((e: unknown) => e as Error);
    expect(err).toBeInstanceOf(MissingReferenceError);
    expect((err as Error).message).toContain('matches 2 workflow_versions rows');
    expect((err as Error).message).toContain('matches 2 tasks rows');
  });

  it('refuses {{previous}} in step 0', async () => {
    const bad: WorkflowDefinition = { steps: [{ system: '', user: '{{previous}}' }] };
    const db = dbOf({ [computeHarnessRef(bad)]: ['wv'], [baselineRef]: ['b'] }, { [sha256Hex(SECRET_BODY)]: ['t'] });
    await expect(resolveRunPlan(db, manifestOf(bad), OPTS)).rejects.toThrow(FirstStepPreviousError);
  });

  it('resolves the same definition and task commitment inside the envelope arena', async () => {
    const commitment = sha256Hex(SECRET_BODY);
    const rows: Record<string, Record<string, string[]>> = {
      'arena-a': { [workflowRef]: ['wv-a'], [baselineRef]: ['base-a'], [commitment]: ['task-a'] },
      'arena-b': { [workflowRef]: ['wv-b'], [baselineRef]: ['base-b'], [commitment]: ['task-b'] },
    };
    const db: RunPlanDb = {
      findWorkflowVersionIdsByHarnessRef: async (ref, arena) => rows[arena]?.[ref] ?? [],
      findTaskIdsByCommitment: async (hash, arena) => rows[arena]?.[hash] ?? [],
    };
    const pick = async (arenaKind: string): Promise<unknown> =>
      (await resolveRunPlan(db, manifestOf(), { arenaKind })).map((r) => [r.workflowVersionId, r.taskId]);
    expect(await pick('arena-a')).toEqual([
      ['wv-a', 'task-a'],
      ['base-a', 'task-a'],
    ]);
    expect(await pick('arena-b')).toEqual([
      ['wv-b', 'task-b'],
      ['base-b', 'task-b'],
    ]);
  });

  it('refuses two matches inside one arena, naming the file and the count', async () => {
    const commitment = sha256Hex(SECRET_BODY);
    const db: RunPlanDb = {
      findWorkflowVersionIdsByHarnessRef: async (ref, arena) =>
        arena === 'arena-a' && ref === workflowRef ? ['wv-1', 'wv-2'] : ['wv-x'],
      findTaskIdsByCommitment: async (hash, arena) =>
        arena === 'arena-a' && hash === commitment ? ['t1', 't2'] : ['t-x'],
    };
    const err = await resolveRunPlan(db, manifestOf(), { arenaKind: 'arena-a' }).catch((e: unknown) => e as Error);
    expect(err).toBeInstanceOf(MissingReferenceError);
    expect((err as Error).message).toContain('Definition wf.json');
    expect((err as Error).message).toContain('matches 2 workflow_versions rows in arena arena-a');
    expect((err as Error).message).toContain('Task task.txt');
    expect((err as Error).message).toContain('matches 2 tasks rows in arena arena-a');
    await expect(resolveRunPlan(db, manifestOf(), { arenaKind: 'arena-b' })).resolves.toHaveLength(2);
  });
});
