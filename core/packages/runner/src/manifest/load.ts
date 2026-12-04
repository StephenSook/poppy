import { readdir, readFile, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { ManifestValidationError } from '../errors.js';
import { canonicalJson, sha256Hex } from '../hash.js';
import { assertOutsideRepo } from '../paths.js';
import { computeHarnessRef, type WorkflowDefinition } from './harness-ref.js';
import { describeIssues, workflowDefinitionSchema } from './schema.js';

/** One definition file, read and validated. */
export interface LoadedDefinition {
  /** The file's base name, used in reports. */
  readonly file: string;
  readonly definition: WorkflowDefinition;
  readonly harnessRef: string;
}

/** One task file, read exactly. */
export interface LoadedTask {
  /** The file's base name, used in reports. */
  readonly file: string;
  /** The sealed task text. Never logged and never placed in an error message. */
  readonly text: string;
  /** `sha256Hex` of the exact UTF-8 text, to match `tasks.commitment`. */
  readonly commitment: string;
}

/**
 * The inputs of a run: every definition file and every task file. It holds no id; the database
 * rows are found later by `harnessRef` and `commitment` (see `resolveRunPlan`).
 */
export interface Manifest {
  readonly definitions: readonly LoadedDefinition[];
  readonly tasks: readonly LoadedTask[];
  /**
   * SHA-256 hex of the canonical JSON of the sorted Harness_Refs and Task_Commitments. It holds
   * no text, so it can go in the State_File. It does not depend on file names or order.
   */
  readonly manifestHash: string;
}

/** A directory of definition files, or an explicit list of definition files. */
export type WorkflowSource = string | readonly string[];

async function readBytes(path: string, what: string): Promise<Buffer> {
  try {
    return await readFile(path);
  } catch {
    // The error text names no path and no content.
    throw new ManifestValidationError(`The ${what} ${basename(path)} cannot be read.`);
  }
}

/** Every regular file directly in the directory, sorted by name. Subdirectories are skipped. */
async function listFiles(dir: string, what: string, repoRoot: string): Promise<readonly string[]> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    throw new ManifestValidationError(`The ${what} directory cannot be read.`);
  }
  const regular: string[] = [];
  for (const name of [...names].sort()) {
    const path = join(dir, name);
    // A symbolic link that points inside the repo is refused here, after it is resolved.
    assertOutsideRepo(path, repoRoot);
    try {
      if ((await stat(path)).isFile()) regular.push(path);
    } catch {
      throw new ManifestValidationError(`The ${what} file ${name} cannot be read.`);
    }
  }
  return regular;
}

function decodeUtf8(bytes: Buffer, file: string, what: string): string {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new ManifestValidationError(`The ${what} file ${file} is not valid UTF-8.`);
  }
}

function parseDefinitionFile(file: string, text: string): WorkflowDefinition {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new ManifestValidationError(`The definition file ${file} is not valid JSON.`);
  }
  const parsed = workflowDefinitionSchema.safeParse(json);
  if (!parsed.success) {
    throw new ManifestValidationError(
      `Invalid definition file ${file}:\n${describeIssues(parsed.error).join('\n')}`,
    );
  }
  return parsed.data;
}

function refuseDuplicates(
  items: readonly { readonly file: string; readonly hash: string }[],
  what: string,
): void {
  const seen = new Map<string, string>();
  for (const { file, hash } of items) {
    const first = seen.get(hash);
    if (first !== undefined) {
      throw new ManifestValidationError(`The ${what} files ${first} and ${file} are identical (${hash}).`);
    }
    seen.set(hash, file);
  }
}

/**
 * Reads every definition file and every task file. Refuses the workflow directory, the task
 * directory and every file path that resolves inside the repo. Definitions are validated
 * strictly; each invalid field is reported by file name and JSON pointer. Computes the Harness_Ref
 * of each definition and the Task_Commitment of each task. Takes no id from any file.
 */
export async function loadManifest(
  workflows: WorkflowSource,
  taskDir: string,
  repoRoot: string,
): Promise<Manifest> {
  let definitionPaths: readonly string[];
  if (typeof workflows === 'string') {
    assertOutsideRepo(workflows, repoRoot);
    definitionPaths = await listFiles(workflows, 'workflow', repoRoot);
  } else {
    for (const path of workflows) assertOutsideRepo(path, repoRoot);
    definitionPaths = workflows;
  }
  assertOutsideRepo(taskDir, repoRoot);
  const taskPaths = await listFiles(taskDir, 'task', repoRoot);

  if (definitionPaths.length === 0) {
    throw new ManifestValidationError('No workflow definition file was given.');
  }
  if (taskPaths.length === 0) {
    throw new ManifestValidationError('The task directory holds no task file.');
  }

  const definitions: LoadedDefinition[] = [];
  for (const path of definitionPaths) {
    const file = basename(path);
    const text = decodeUtf8(await readBytes(path, 'definition file'), file, 'definition');
    const definition = parseDefinitionFile(file, text);
    definitions.push({ file, definition, harnessRef: computeHarnessRef(definition) });
  }

  const tasks: LoadedTask[] = [];
  for (const path of taskPaths) {
    const file = basename(path);
    const text = decodeUtf8(await readBytes(path, 'task file'), file, 'task');
    tasks.push({ file, text, commitment: sha256Hex(text) });
  }

  refuseDuplicates(definitions.map((d) => ({ file: d.file, hash: d.harnessRef })), 'definition');
  refuseDuplicates(tasks.map((t) => ({ file: t.file, hash: t.commitment })), 'task');

  const manifestHash = sha256Hex(
    canonicalJson({
      harnessRefs: definitions.map((d) => d.harnessRef).sort(),
      commitments: tasks.map((t) => t.commitment).sort(),
    }),
  );
  return { definitions, tasks, manifestHash };
}
