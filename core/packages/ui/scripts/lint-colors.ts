import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { scanForDisallowedColors } from '../src/lint/color-lint.ts';

// Folders scanned, relative to the repo root. A missing folder is skipped.
const SCAN_DIRS = ['core/packages/ui/src', 'core/packages/arena-web/src'];
const TOKENS_MIRROR = 'core/packages/ui/src/tokens.ts';
// The only literals allowed in tokens.ts: the seven token values, by exact name and value.
const TOKEN_MIRROR_LINES: ReadonlySet<string> = new Set(
  [
    ['paper', '#FAFAF7'],
    ['ink', '#161519'],
    ['ink-2', '#55545A'],
    ['ink-3', '#6E6D73'],
    ['hairline', '#D9D8D3'],
    ['poppy', '#C8143C'],
    ['poppy-soft', '#F2A7B4'],
  ].map(([name, value]) => `'--color-${name}': '${value}',`),
);
const EXTENSIONS = ['.css', '.ts', '.tsx'];

function* walk(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue;
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) yield* walk(full);
    else if (entry.isFile() && EXTENSIONS.some((ext) => entry.name.endsWith(ext))) yield full;
  }
}

function run(root: string): string[] {
  const lines: string[] = [];
  for (const scanDir of SCAN_DIRS) {
    const dir = resolve(root, scanDir);
    if (!existsSync(dir)) continue;
    for (const file of walk(dir)) {
      const rel = relative(root, file).split('\\').join('/');
      const text = readFileSync(file, 'utf8');
      const sourceLines = text.split(/\r\n|\r|\n/);
      for (const hit of scanForDisallowedColors(rel, text)) {
        // tokens.ts is the typed mirror of theme.css. Its seven exact mirror lines are allowed.
        if (rel === TOKENS_MIRROR && TOKEN_MIRROR_LINES.has((sourceLines[hit.line - 1] ?? '').trim())) {
          continue;
        }
        lines.push(`${hit.file}:${hit.line}: disallowed color "${hit.value}"`);
      }
    }
  }
  return lines;
}

const root = process.argv[2] ?? resolve(import.meta.dirname, '..', '..', '..', '..');
const findings = run(root);
if (findings.length > 0) {
  for (const finding of findings) console.error(finding);
  process.exit(1);
}
console.log('lint:colors ok');
