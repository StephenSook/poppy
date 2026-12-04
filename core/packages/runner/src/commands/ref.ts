import { readFile } from 'node:fs/promises';
import { ManifestValidationError } from '../errors.js';
import { sha256Hex } from '../hash.js';
import { computeHarnessRef } from '../manifest/harness-ref.js';
import { parseWorkflowDefinition } from '../manifest/schema.js';
import { assertOutsideRepo } from '../paths.js';

export interface RefResult {
  readonly harnessRef: string;
  /** Present only when a task file was given. */
  readonly taskCommitment?: string;
}

async function read(path: string, what: string): Promise<string> {
  try {
    return await readFile(path, 'utf8');
  } catch {
    throw new ManifestValidationError(`The ${what} cannot be read.`);
  }
}

/**
 * Prints-ready result of `ref`: the Harness_Ref of the definition file and, with a task file, the
 * SHA-256 of its exact UTF-8 text. Touches no key, database, network or output file, and returns
 * no definition or task text.
 */
export async function runRef(
  definitionPath: string,
  taskPath: string | undefined,
  repoRoot: string,
): Promise<RefResult> {
  assertOutsideRepo(definitionPath, repoRoot);
  if (taskPath !== undefined) assertOutsideRepo(taskPath, repoRoot);

  const raw = await read(definitionPath, 'definition file');
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new ManifestValidationError('The definition file is not valid JSON.');
  }
  const definition = parseWorkflowDefinition(json);
  const harnessRef = computeHarnessRef(definition);

  if (taskPath === undefined) return { harnessRef };
  const taskText = await read(taskPath, 'task file');
  return { harnessRef, taskCommitment: sha256Hex(taskText) };
}

/** The two output lines of `ref`. Nothing else is printed. */
export function formatRefResult(result: RefResult): string {
  const lines = [`harnessRef: ${result.harnessRef}`];
  if (result.taskCommitment !== undefined) lines.push(`taskCommitment: ${result.taskCommitment}`);
  return lines.join('\n');
}
