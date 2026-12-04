// Regenerates the client: Orval into a scratch folder, Prettier over it, then a per-file atomic
// rename into the output folder. Any failure before the move leaves the output folder untouched.
// Erasable syntax only. No import from @poppy/contract.
import { mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Options } from 'orval';
import { buildOrvalConfig, CONTRACT_PATH, GENERATED_DIR } from '../orval.config.ts';

const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export type RegenerateProblem =
  | 'contract-missing'
  | 'contract-unreadable'
  | 'contract-invalid-json'
  | 'contract-invalid-openapi'
  | 'generator-failed'
  | 'format-failed'
  | 'move-failed';

export class RegenerateError extends Error {
  readonly problem: RegenerateProblem;
  constructor(problem: RegenerateProblem, message: string) {
    super(`regenerate failed (${problem}): ${message}`);
    this.name = 'RegenerateError';
    this.problem = problem;
  }
}

/** Runs one Orval project. Injectable so tests can make the generator throw. */
export type RunOrval = (options: Options, workspace: string) => Promise<void>;

export interface RegenerateOptions {
  /** Defaults to ../contract/openapi.json next to this package. */
  readonly contractPath?: string;
  /** Defaults to src/generated in this package. */
  readonly outDir?: string;
  readonly runOrval?: RunOrval;
}

const defaultRunOrval: RunOrval = async (options, workspace) => {
  const { generate } = await import('orval');
  await generate(options, workspace, { throwOnError: true, logLevel: 'warn' });
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Returns a description of the first structural problem, or undefined when the shape is usable. */
export function describeOpenApiProblem(doc: unknown): string | undefined {
  if (!isRecord(doc)) return 'the document is not a JSON object';
  const version = doc['openapi'];
  if (typeof version !== 'string' || !/^3\.\d+\.\d+/.test(version)) {
    return '"openapi" must be a 3.x version string';
  }
  const info = doc['info'];
  if (!isRecord(info) || typeof info['title'] !== 'string' || typeof info['version'] !== 'string') {
    return '"info" must be an object with string "title" and "version"';
  }
  const paths = doc['paths'];
  if (!isRecord(paths)) return '"paths" must be an object';
  for (const [route, item] of Object.entries(paths)) {
    if (!isRecord(item)) return `path item "${route}" must be an object`;
  }
  const components = doc['components'];
  if (components !== undefined && !isRecord(components)) return '"components" must be an object';
  return undefined;
}

async function readContract(contractPath: string): Promise<void> {
  let text: string;
  try {
    text = await readFile(contractPath, 'utf8');
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') {
      throw new RegenerateError('contract-missing', `contract file not found: ${contractPath}`);
    }
    throw new RegenerateError('contract-unreadable', `cannot read contract file ${contractPath}`);
  }
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    throw new RegenerateError('contract-invalid-json', `contract is not valid JSON: ${contractPath}`);
  }
  const problem = describeOpenApiProblem(doc);
  if (problem !== undefined) {
    throw new RegenerateError(
      'contract-invalid-openapi',
      `contract is not a valid OpenAPI document: ${problem}`,
    );
  }
}

async function listFiles(root: string, dir = root): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...(await listFiles(root, full)));
    else found.push(relative(root, full));
  }
  return found.sort();
}

async function formatAll(scratch: string, files: readonly string[]): Promise<void> {
  const prettier = await import('prettier');
  for (const file of files) {
    const path = join(scratch, file);
    // Resolve options against the canonical output location so the result never depends on where
    // the scratch folder or a test output folder lives.
    const canonical = join(PACKAGE_ROOT, GENERATED_DIR, file);
    const config = (await prettier.resolveConfig(canonical)) ?? {};
    const source = await readFile(path, 'utf8');
    const formatted = await prettier.format(source, { ...config, filepath: canonical });
    await writeFile(path, formatted, 'utf8');
  }
}

/**
 * Generates both Orval outputs and installs them into outDir. Returns the relative file names
 * written. Throws RegenerateError and moves nothing when anything fails before the move.
 */
export async function regenerate(options: RegenerateOptions = {}): Promise<string[]> {
  const contractPath = resolve(PACKAGE_ROOT, options.contractPath ?? CONTRACT_PATH);
  const outDir = resolve(PACKAGE_ROOT, options.outDir ?? GENERATED_DIR);
  const runOrval = options.runOrval ?? defaultRunOrval;

  await readContract(contractPath);

  // The scratch folder is a sibling of the output folder, so relative imports Orval writes (the
  // mutator path) are the same as from the final location, and rename never crosses a device.
  await mkdir(dirname(outDir), { recursive: true });
  const scratch = await mkdtemp(join(dirname(outDir), `.${basename(outDir)}-scratch-`));
  try {
    const projects = buildOrvalConfig({ contract: contractPath, outDir: scratch });
    for (const [name, project] of Object.entries(projects)) {
      try {
        await runOrval(project, PACKAGE_ROOT);
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        throw new RegenerateError('generator-failed', `Orval "${name}" output failed: ${detail}`);
      }
    }
    const files = await listFiles(scratch);
    if (files.length === 0) {
      throw new RegenerateError('generator-failed', 'Orval produced no files');
    }
    try {
      await formatAll(scratch, files);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new RegenerateError('format-failed', `Prettier failed: ${detail}`);
    }
    try {
      for (const file of files) {
        const destination = join(outDir, file);
        await mkdir(dirname(destination), { recursive: true });
        await rename(join(scratch, file), destination);
      }
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new RegenerateError('move-failed', `could not move generated files: ${detail}`);
    }
    return files;
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

function parseArgs(argv: readonly string[]): { contractPath?: string; outDir?: string } {
  const parsed: { contractPath?: string; outDir?: string } = {};
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i];
    const value = argv[i + 1];
    if ((flag !== '--contract' && flag !== '--out') || value === undefined || value === '') {
      throw new Error(`usage: regenerate.ts [--contract <openapi.json>] [--out <dir>] (got "${flag}")`);
    }
    if (flag === '--contract') parsed.contractPath = value;
    else parsed.outDir = value;
  }
  return parsed;
}

async function main(): Promise<void> {
  try {
    const files = await regenerate(parseArgs(process.argv.slice(2)));
    console.log(`regenerated ${files.length} file(s): ${files.join(', ')}`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(resolve(entry)).href) {
  await main();
}
