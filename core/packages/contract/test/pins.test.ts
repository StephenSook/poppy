import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/** The three direct dependencies pinned exactly. Transitive packages are not checked. */
export const EXPECTED_PINS: Readonly<Record<string, string>> = {
  zod: '4.6.7',
  '@hono/zod-openapi': '1.6.3',
  hono: '4.13.21',
};

const IMPORTER = 'core/packages/contract';

/** Returns one message per drifted pin. An empty list means every pin holds. */
export function checkManifest(manifestText: string): string[] {
  const manifest = JSON.parse(manifestText) as { dependencies?: Record<string, string> };
  const problems: string[] = [];
  for (const [name, expected] of Object.entries(EXPECTED_PINS)) {
    const specifier = manifest.dependencies?.[name];
    if (specifier !== expected) {
      problems.push(
        `${name}: expected exact specifier ${expected}, manifest has ${specifier ?? 'nothing'}`,
      );
    }
  }
  return problems;
}

function unquote(key: string): string {
  return key.replace(/^'(.*)'$/, '$1').replace(/^"(.*)"$/, '$1');
}

/** Reads the resolved version of each direct dependency from the importers section. */
export function resolvedVersions(lockText: string): Record<string, string> {
  const lines = lockText.split(/\r?\n/);
  const start = lines.findIndex((l) => l.trimEnd() === `  ${IMPORTER}:`);
  const found: Record<string, string> = {};
  if (start === -1) return found;
  let inDependencies = false;
  let current: string | undefined;
  for (const line of lines.slice(start + 1)) {
    if (/^ {0,2}\S/.test(line)) break; // next importer or next top-level section
    const section = /^ {4}(\w+):\s*$/.exec(line);
    if (section) {
      inDependencies = section[1] === 'dependencies';
      current = undefined;
      continue;
    }
    if (!inDependencies) continue;
    const pkg = /^ {6}(\S.*):\s*$/.exec(line);
    if (pkg) {
      current = unquote(pkg[1] ?? '');
      continue;
    }
    const ver = /^ {8}version:\s*(\S+)\s*$/.exec(line);
    if (ver && current !== undefined) {
      // Drop the peer suffix, for example 1.6.3(hono@4.13.21)(zod@4.6.7).
      found[current] = unquote(ver[1] ?? '').replace(/\(.*$/, '');
    }
  }
  return found;
}

export function checkLock(lockText: string): string[] {
  const resolved = resolvedVersions(lockText);
  const problems: string[] = [];
  for (const [name, expected] of Object.entries(EXPECTED_PINS)) {
    const actual = resolved[name];
    if (actual !== expected) {
      problems.push(
        `${name}: expected resolved version ${expected}, lockfile resolves ${actual ?? 'nothing'}`,
      );
    }
  }
  return problems;
}

const manifestUrl = new URL('../package.json', import.meta.url);
const lockUrl = new URL('../../../../pnpm-lock.yaml', import.meta.url);

describe('dependency pins', () => {
  it('pins zod, @hono/zod-openapi and hono exactly in the manifest', () => {
    const text = readFileSync(fileURLToPath(manifestUrl), 'utf8');
    expect(checkManifest(text)).toEqual([]);
  });

  it('resolves zod, @hono/zod-openapi and hono to the pinned versions in the lockfile', () => {
    const text = readFileSync(fileURLToPath(lockUrl), 'utf8');
    expect(checkLock(text)).toEqual([]);
  });
});

describe('dependency pin check fires on drift (synthetic fixtures)', () => {
  const driftedManifest = JSON.stringify({
    dependencies: { zod: '^4.6.7', '@hono/zod-openapi': '1.6.3', hono: '4.13.21' },
  });
  const driftedLock = [
    'importers:',
    '',
    `  ${IMPORTER}:`,
    '    dependencies:',
    "      '@hono/zod-openapi':",
    '        specifier: 1.6.3',
    '        version: 1.6.3(hono@4.13.21)(zod@4.6.7)',
    '      hono:',
    '        specifier: 4.13.21',
    '        version: 4.13.20',
    '      zod:',
    '        specifier: 4.6.7',
    '        version: 4.6.7',
    '    devDependencies:',
    '      vitest:',
    '        specifier: ^3.2.0',
    '        version: 3.2.7',
    '',
    'packages:',
    '',
  ].join('\n');

  it('names the package, expected and found specifier for a range in the manifest', () => {
    const problems = checkManifest(driftedManifest);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('zod');
    expect(problems[0]).toContain('4.6.7');
    expect(problems[0]).toContain('^4.6.7');
  });

  it('names the package, expected and resolved version for another lock version', () => {
    const problems = checkLock(driftedLock);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('hono');
    expect(problems[0]).toContain('4.13.21');
    expect(problems[0]).toContain('4.13.20');
  });

  it('reports a missing dependency by name', () => {
    expect(checkManifest('{}')).toHaveLength(3);
    expect(checkLock('importers:\n')).toHaveLength(3);
  });

  it('accepts a lock block that holds the pinned versions and strips peer suffixes', () => {
    const ok = driftedLock.replace('4.13.20', '4.13.21');
    expect(resolvedVersions(ok)['@hono/zod-openapi']).toBe('1.6.3');
    expect(checkLock(ok)).toEqual([]);
  });
});
