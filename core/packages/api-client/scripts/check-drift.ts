// Client drift check: regenerate the client, then fail when anything under src/generated differs
// from what is committed (modified, deleted or brand-new untracked files).
// Each git command runs on its own with its own checked exit code. No pipe is used.
// Erasable syntax only.
import { spawnSync } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const GENERATED = 'src/generated';

export interface DirectoryDiff {
  /** Files only in b. */
  readonly added: string[];
  /** Files in both with different bytes. */
  readonly modified: string[];
  /** Files only in a. */
  readonly deleted: string[];
}

async function readTree(root: string): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  async function walk(dir: string): Promise<void> {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else files.set(relative(root, full).split('\\').join('/'), (await readFile(full)).toString('hex'));
    }
  }
  await walk(root);
  return files;
}

/** Compares two folders by relative path and bytes. Empty result lists mean no difference. */
export async function diffDirectories(a: string, b: string): Promise<DirectoryDiff> {
  const left = await readTree(a);
  const right = await readTree(b);
  const added: string[] = [];
  const modified: string[] = [];
  const deleted: string[] = [];
  for (const [path, bytes] of right) {
    const before = left.get(path);
    if (before === undefined) added.push(path);
    else if (before !== bytes) modified.push(path);
  }
  for (const path of left.keys()) if (!right.has(path)) deleted.push(path);
  return { added: added.sort(), modified: modified.sort(), deleted: deleted.sort() };
}

export function isEmptyDiff(diff: DirectoryDiff): boolean {
  return diff.added.length === 0 && diff.modified.length === 0 && diff.deleted.length === 0;
}

interface StepResult {
  readonly ok: boolean;
  readonly message: string;
}

function run(command: string, args: readonly string[]): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(command, args, { cwd: PACKAGE_ROOT, encoding: 'utf8' });
  if (result.error) throw result.error;
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function checkedGenerate(): StepResult {
  const result = run(process.execPath, ['--experimental-strip-types', 'scripts/regenerate.ts']);
  if (result.status !== 0) {
    return { ok: false, message: `generator failed (exit ${String(result.status)}): ${result.stderr.trim()}` };
  }
  return { ok: true, message: '' };
}

function checkedDiff(): StepResult {
  const result = run('git', ['diff', '--exit-code', '--', GENERATED]);
  if (result.status !== 0) {
    return { ok: false, message: `git diff reports changes in ${GENERATED} (exit ${String(result.status)}):\n${result.stdout}${result.stderr}` };
  }
  return { ok: true, message: '' };
}

function checkedStatus(): StepResult {
  const result = run('git', ['status', '--porcelain', '--', GENERATED]);
  if (result.status !== 0) {
    return { ok: false, message: `git status failed (exit ${String(result.status)}): ${result.stderr.trim()}` };
  }
  if (result.stdout.trim() !== '') {
    return { ok: false, message: `git status lists changed or untracked files in ${GENERATED}:\n${result.stdout}` };
  }
  return { ok: true, message: '' };
}

/** Returns the failure messages. An empty list means the committed client is current. */
export function checkDrift(): string[] {
  const failures: string[] = [];
  for (const step of [checkedGenerate, checkedDiff, checkedStatus]) {
    const result = step();
    if (!result.ok) {
      failures.push(result.message);
      if (step === checkedGenerate) break;
    }
  }
  return failures;
}

const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(resolve(entry)).href) {
  const failures = checkDrift();
  if (failures.length > 0) {
    for (const failure of failures) console.error(failure);
    console.error('client drift check failed: run "pnpm --filter @poppy/api-client generate:client" and commit the result');
    process.exitCode = 1;
  } else {
    console.log('client drift check passed');
  }
}
