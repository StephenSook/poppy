import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';

export interface NoMockRule {
  name: string;
  pattern: RegExp;
}

export interface NoMockFinding {
  file: string;
  line: number;
  rule: string;
  match: string;
}

export const NO_MOCK_RULES: readonly NoMockRule[] = [
  { name: 'msw', pattern: /\bmsw\b|@mswjs\//i },
  { name: 'faker', pattern: /\bfaker\b|@faker-js\//i },
  // `mock: false` is the only allowed flag value; any other value, or a mock CLI flag, fails.
  { name: 'mock-flag', pattern: /\bmock["']?\s*[:=]\s*(?!false\b)[^\s,;]|--mock\b|\b(?:use|enable|enabled|with)Mock\w*/i },
  // Environment settings such as a mock switch (USE_MOCK, VITE_API_MOCK, MOCK_API).
  { name: 'mock-env', pattern: /\b[A-Z][A-Z0-9_]*MOCK[A-Z0-9_]*\b/ },
  // Paths or names that swap a network response for local data.
  {
    name: 'local-data-replacement',
    pattern:
      /local[-_ ]?data|\b(?:mock|fake|stub)s?[-_ ]?(?:data|response|responses|api|server|handlers?)\b|__mocks__|(?:from|import|require)\b[^\n]*['"][^'"\n]*\/(?:mocks?|fixtures?)\//i,
  },
];

/** Pure scan of one file's text. */
export function scanNoMock(file: string, text: string): NoMockFinding[] {
  const findings: NoMockFinding[] = [];
  text.split(/\r\n|\r|\n/).forEach((lineText, index) => {
    for (const rule of NO_MOCK_RULES) {
      const hit = rule.pattern.exec(lineText);
      if (hit) findings.push({ file, line: index + 1, rule: rule.name, match: hit[0] });
    }
  });
  return findings;
}

const TEXT_EXTENSIONS = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs|json|css|html)$/;
const SKIPPED_DIRS = new Set(['node_modules', 'dist', '.turbo']);

function* walk(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIPPED_DIRS.has(entry.name)) continue;
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) yield* walk(full);
    else if (entry.isFile() && TEXT_EXTENSIONS.test(entry.name)) yield full;
  }
}

const ROOT_FILES = /^(?:package\.json|index\.html|\.env.*|[\w.-]+\.config\.(?:ts|js|mjs|cjs))$/;

function* packageFiles(pkgDir: string): Generator<string> {
  for (const entry of readdirSync(pkgDir, { withFileTypes: true })) {
    if (entry.isFile() && ROOT_FILES.test(entry.name)) yield resolve(pkgDir, entry.name);
  }
  const srcDir = resolve(pkgDir, 'src');
  if (existsSync(srcDir)) yield* walk(srcDir);
}

/** The package folders the scan covers: api-client, ui and every folder under apps. */
export function noMockTargets(root: string): string[] {
  const targets = [
    resolve(root, 'core', 'packages', 'api-client'),
    resolve(root, 'core', 'packages', 'ui'),
  ];
  const appsDir = resolve(root, 'apps');
  if (existsSync(appsDir)) {
    for (const entry of readdirSync(appsDir, { withFileTypes: true })) {
      if (entry.isDirectory()) targets.push(resolve(appsDir, entry.name));
    }
  }
  return targets.filter((dir) => existsSync(dir));
}

/** Scans manifests, root config files, env files and src for each target package. */
export function scanRepoNoMock(root: string): NoMockFinding[] {
  const findings: NoMockFinding[] = [];
  for (const pkgDir of noMockTargets(root)) {
    for (const file of packageFiles(pkgDir)) {
      const rel = relative(root, file).split('\\').join('/');
      findings.push(...scanNoMock(rel, readFileSync(file, 'utf8')));
    }
  }
  return findings;
}
