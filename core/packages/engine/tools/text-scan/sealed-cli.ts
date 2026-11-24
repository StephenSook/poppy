/**
 * Real-tree sealed-text scan.
 *
 * Run by hand, on the machine where the sealed file lives:
 *   SEALED_TASKS_FILE=<path to local JSON array of strings> pnpm --filter @poppy/engine scan:sealed
 *
 * The sealed file never enters the repo, and CI does not run this script.
 * It fails (non-zero exit) rather than pass without checking anything.
 * Scope: the whole core/ folder, minus generated output and dependencies.
 * Runs as plain Node (type stripping, Node 22.18+ and 24), so the scan import keeps its .ts extension.
 */
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  checkSealedEntries,
  collectFiles,
  loadAppWords,
  loadSealedEntries,
  MIN_FILE_COUNT,
  MIN_SEALED_LENGTH,
  scanFiles,
  SealedFormatError,
} from './scan.ts';

function fail(message: string): never {
  process.stderr.write(`scan:sealed failed: ${message}\n`);
  process.exit(1);
}

/** The error's code (ENOENT, EACCES, EISDIR, ...) or 'unknown'. Never the message. */
function errorCode(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string' && /^[A-Z0-9_]{1,40}$/.test(code)) return code;
  }
  return 'unknown';
}

const here = fileURLToPath(new URL('.', import.meta.url));
const coreRoot = resolve(here, '..', '..', '..', '..');
const repoRoot = resolve(coreRoot, '..');

const sealedPath = process.env.SEALED_TASKS_FILE;
if (sealedPath === undefined || sealedPath.trim() === '') {
  fail('SEALED_TASKS_FILE is unset or empty. Point it at a local JSON array of sealed task strings.');
}

let sealedEntries: unknown[];
try {
  sealedEntries = loadSealedEntries(sealedPath);
} catch (error) {
  // Never print error.message: a JSON parser message can quote the private text.
  if (error instanceof SyntaxError) fail('SEALED_TASKS_FILE is not valid JSON.');
  if (error instanceof SealedFormatError) fail('SEALED_TASKS_FILE is not a JSON array of strings.');
  fail(`cannot use SEALED_TASKS_FILE: error code ${errorCode(error)}`);
}

const { usable, unusable } = checkSealedEntries(sealedEntries);
if (unusable.length > 0) {
  const lines = unusable.map((u) => `  entry at index ${u.index}: ${u.reason}, length ${u.length}`).join('\n');
  fail(
    `${unusable.length} sealed entr${unusable.length === 1 ? 'y' : 'ies'} cannot be checked (minimum length ${MIN_SEALED_LENGTH} after trimming). ` +
      `Fix or remove them.\n${lines}`,
  );
}
if (usable.length === 0) {
  fail('SEALED_TASKS_FILE holds no sealed text. Nothing would be checked.');
}

const files = ((): ReturnType<typeof collectFiles> => {
  try {
    return collectFiles(coreRoot);
  } catch (error) {
    return fail(`cannot walk core/: error code ${errorCode(error)}`);
  }
})();
if (files.length < MIN_FILE_COUNT) {
  fail(`walked only ${files.length} files under ${coreRoot}; expected at least ${MIN_FILE_COUNT}. Wrong root?`);
}

let appWords: string[];
try {
  appWords = loadAppWords(join(repoRoot, 'docs', 'text-scan', 'app-words.json'));
} catch (error) {
  fail(`cannot load the app word list: error code ${errorCode(error)}`);
}
const findings = scanFiles(files, { appWords, sealedTexts: usable });

if (findings.length > 0) {
  for (const finding of findings) {
    process.stderr.write(`${finding.kind}: ${finding.file}: ${finding.detail}\n`);
  }
  fail(`${findings.length} finding(s).`);
}

process.stdout.write(`scan:sealed ok: checked ${usable.length} sealed text(s) against ${files.length} files, no matches.\n`);
