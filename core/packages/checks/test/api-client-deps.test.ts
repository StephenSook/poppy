import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { checkManifest, findContractImports } from '../src/apiClientDeps.js';
import { scanNoMock, scanRepoNoMock } from '../src/noMock.js';

const packageRoot = resolve(import.meta.dirname, '..');
const repoRoot = resolve(packageRoot, '..', '..', '..');

const cliArgs = [
  '--import',
  pathToFileURL(resolve(packageRoot, 'scripts', 'register-ts.mjs')).href,
  '--experimental-strip-types',
  resolve(packageRoot, 'src', 'cli', 'check-api-client-deps.ts'),
];

function runCli(root: string) {
  return spawnSync(process.execPath, [...cliArgs, root], { encoding: 'utf8' });
}

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

function tree(files: Record<string, string>) {
  const dir = mkdtempSync(resolve(tmpdir(), 'apiclientdeps-'));
  dirs.push(dir);
  for (const [rel, text] of Object.entries(files)) {
    const path = resolve(dir, rel);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
  return dir;
}

const MANIFEST = 'core/packages/api-client/package.json';
const contractImport = `import { x } from '@poppy/contract';\n`;

function manifest(field: string) {
  return JSON.stringify({ name: '@poppy/api-client', [field]: { '@poppy/contract': 'workspace:*' } });
}

describe('checkManifest and findContractImports', () => {
  it.each(['dependencies', 'peerDependencies', 'optionalDependencies'])('flags %s', (field) => {
    expect(checkManifest(manifest(field)).map((f) => f.field)).toEqual([field]);
  });

  it('accepts devDependencies', () => {
    expect(checkManifest(manifest('devDependencies'))).toEqual([]);
  });

  it('finds static, subpath, dynamic and require imports with line numbers', () => {
    const text = [
      `// mentions @poppy/contract in a comment`,
      `import a from '@poppy/contract';`,
      `export * from "@poppy/contract/zod";`,
      `const b = await import('@poppy/contract');`,
      `const c = require('@poppy/contract');`,
    ].join('\n');
    expect(findContractImports('f.ts', text).map((f) => f.line)).toEqual([2, 3, 4, 5]);
  });
});

describe('check-api-client-deps CLI', () => {
  it('fails naming the field when the contract is under dependencies', () => {
    const result = runCli(tree({ [MANIFEST]: manifest('dependencies') }));
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('dependencies');
  });

  it('fails naming the file when src imports the contract', () => {
    const result = runCli(
      tree({
        [MANIFEST]: manifest('devDependencies'),
        'core/packages/api-client/src/a.ts': contractImport,
      }),
    );
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('core/packages/api-client/src/a.ts:1');
  });

  it('passes with a devDependency and an import only in test/', () => {
    const result = runCli(
      tree({
        [MANIFEST]: manifest('devDependencies'),
        'core/packages/api-client/src/a.ts': 'export const a = 1;\n',
        'core/packages/api-client/test/a.test.ts': contractImport,
      }),
    );
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });

  it('passes on the real repo', () => {
    const result = runCli(repoRoot);
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });
});

describe('no-mock scan', () => {
  it('flags a planted msw import in api-client src, naming the file', () => {
    const root = tree({
      'core/packages/api-client/src/a.ts': `import { http } from 'msw';\n`,
    });
    const findings = scanRepoNoMock(root);
    expect(findings).toEqual([
      expect.objectContaining({ file: 'core/packages/api-client/src/a.ts', line: 1, rule: 'msw' }),
    ]);
  });

  it('flags faker in an app manifest and mock settings in ui and app sources', () => {
    const root = tree({
      'apps/one/package.json': JSON.stringify({ devDependencies: { '@faker-js/faker': '1.0.0' } }),
      'apps/one/src/a.ts': `const on = import.meta.env.VITE_USE_MOCK;\n`,
      'core/packages/ui/src/b.ts': `const cfg = { mock: true };\n`,
      'core/packages/ui/src/c.ts': `const f = () => localData.response;\n`,
    });
    const rules = scanRepoNoMock(root).map((f) => `${f.file}:${f.rule}`);
    expect(rules).toEqual(
      expect.arrayContaining([
        'apps/one/package.json:faker',
        'apps/one/src/a.ts:mock-env',
        'core/packages/ui/src/b.ts:mock-flag',
        'core/packages/ui/src/c.ts:local-data-replacement',
      ]),
    );
  });

  it('allows mock set to false', () => {
    expect(scanNoMock('x.ts', `export default { mock: false };\n`)).toEqual([]);
  });

  it('ignores test folders', () => {
    const root = tree({
      'core/packages/api-client/test/a.test.ts': `import { http } from 'msw';\n`,
    });
    expect(scanRepoNoMock(root)).toEqual([]);
  });

  it('passes on the real repo', () => {
    expect(scanRepoNoMock(repoRoot)).toEqual([]);
  });
});
