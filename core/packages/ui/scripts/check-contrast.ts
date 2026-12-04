import { readdirSync, readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { checkPairs, type UsedPair } from '../src/contrast/checkPairs.ts';
import { TEXT_TOKEN_PAIRS } from '../src/contrast/pairs.ts';
import type { ColorToken } from '../src/tokens.ts';

const CALL = /textTokenPairClass\(\s*'([^']+)'\s*,\s*'([^']+)'\s*,\s*'([^']+)'/g;

function* walk(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue;
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) yield* walk(full);
    else if (entry.isFile() && (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx'))) {
      yield full;
    }
  }
}

function findUsed(srcDir: string): UsedPair[] {
  const used: UsedPair[] = [];
  for (const file of walk(srcDir)) {
    const text = readFileSync(file, 'utf8');
    for (const match of text.matchAll(CALL)) {
      used.push({
        component: `${match[1] ?? ''} (${relative(srcDir, file).split('\\').join('/')})`,
        foreground: (match[2] ?? '') as ColorToken,
        background: (match[3] ?? '') as ColorToken,
      });
    }
  }
  return used;
}

const srcDir = resolve(process.argv[2] ?? resolve(import.meta.dirname, '..', 'src'));
const findings = checkPairs(TEXT_TOKEN_PAIRS, findUsed(srcDir));
if (findings.length > 0) {
  for (const finding of findings) console.error(finding);
  process.exit(1);
}
console.log(`check:contrast ok (${TEXT_TOKEN_PAIRS.length} pairs)`);
