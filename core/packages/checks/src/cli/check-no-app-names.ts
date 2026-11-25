import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { scanBannedWords } from '../scanBannedWords.js';

// The word list is read from docs/text-scan/app-words.json, the same file the
// engine text scan uses. Only the two app folder names are taken from it.
const REQUIRED_SUFFIXES = ['design', 'writing'].map((prefix) => `${prefix}-arena`);

function loadWords(root: string): string[] {
  const listPath = resolve(root, 'docs', 'text-scan', 'app-words.json');
  const parsed = JSON.parse(readFileSync(listPath, 'utf8')) as { words?: unknown };
  const all = Array.isArray(parsed.words) ? parsed.words.filter((w) => typeof w === 'string') : [];
  const missing = REQUIRED_SUFFIXES.filter((word) => !all.includes(word));
  if (missing.length > 0) {
    throw new Error(`${listPath}: missing required entries: ${missing.join(', ')}`);
  }
  return [...REQUIRED_SUFFIXES];
}

function* walk(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue;
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) yield* walk(full);
    else if (entry.isFile()) yield full;
  }
}

function run(root: string): string[] {
  const words = loadWords(root);
  const coreDir = resolve(root, 'core');
  const findings: string[] = [];
  if (!existsSync(coreDir)) return findings;
  for (const file of walk(coreDir)) {
    const text = readFileSync(file, 'utf8');
    const rel = relative(root, file).split('\\').join('/');
    for (const hit of scanBannedWords(rel, text, words)) {
      findings.push(`${hit.file}:${hit.line}: app name "${hit.word}"`);
    }
  }
  return findings;
}

const root = process.argv[2] ?? resolve(import.meta.dirname, '..', '..', '..', '..', '..');
let findings: string[];
try {
  findings = run(root);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
if (findings.length > 0) {
  for (const finding of findings) console.error(finding);
  process.exit(1);
}
console.log('check:app-names ok');
