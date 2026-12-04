import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  comparePinnedVersions,
  PINNED_VERSIONS,
  validatePinnedVersion,
} from '../src/pinnedVersions.js';

const packageRoot = resolve(import.meta.dirname, '..');
const repoRoot = resolve(packageRoot, '..', '..', '..');

describe('validatePinnedVersion', () => {
  it('accepts every exact version in the table', () => {
    for (const row of PINNED_VERSIONS) {
      expect(validatePinnedVersion(row.name, row.version)).toEqual({ ok: true });
    }
  });

  it.each([
    '^1.0.0',
    '~1',
    '>=1',
    '1.x',
    '1.X.0',
    '*',
    '',
    '1',
    '1.0',
    'latest',
    '1.2.3 || 1.2.4',
    'v1.2.3',
    '=1.2.3',
    '1.2.3 - 1.2.4',
    'workspace:1.2.3',
    'npm:pkg@1.2.3',
    ' 1.2.3',
    '1.2.3 ',
    '1.2.3\n',
    '1.2.3.4',
    // Decision: prerelease and build tags are not exact pins, so they are rejected.
    '1.2.3-rc.1',
    '1.2.3+build.5',
  ])('rejects %j and names the package', (declared) => {
    const result = validatePinnedVersion('left-pad', declared);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain('left-pad');
  });
});

describe('comparePinnedVersions', () => {
  it('returns null on a match', () => {
    expect(comparePinnedVersions('zod', '4.6.7', '4.6.7')).toBeNull();
  });

  it('names package, declared and installed versions on a mismatch', () => {
    const message = comparePinnedVersions('zod', '4.6.7', '4.6.6');
    expect(message).toContain('zod');
    expect(message).toContain('4.6.7');
    expect(message).toContain('4.6.6');
  });
});

const cliArgs = [
  '--import',
  pathToFileURL(resolve(packageRoot, 'scripts', 'register-ts.mjs')).href,
  '--experimental-strip-types',
  resolve(packageRoot, 'src', 'cli', 'check-pinned-versions.ts'),
];

function runCli(root: string) {
  return spawnSync(process.execPath, [...cliArgs, root], { encoding: 'utf8' });
}

describe('check-pinned-versions CLI', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  function tree(declared: string, installed: string, extra?: { rel: string; deps: object }) {
    const dir = mkdtempSync(resolve(tmpdir(), 'pinned-'));
    dirs.push(dir);
    const write = (rel: string, value: object) => {
      const path = resolve(dir, rel);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, JSON.stringify(value));
    };
    write('core/packages/api-client/package.json', { dependencies: { zod: declared } });
    write('core/packages/api-client/node_modules/zod/package.json', { version: installed });
    if (extra) write(extra.rel, { devDependencies: extra.deps });
    return dir;
  }

  it('exits 0 for a good manifest', () => {
    const result = runCli(tree('4.6.7', '4.6.7'));
    expect(result.status).toBe(0);
  });

  it('exits non-zero naming the package for a caret range', () => {
    const result = runCli(tree('^4.6.7', '4.6.7'));
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('zod');
  });

  it('exits non-zero naming all three on an installed mismatch', () => {
    const result = runCli(tree('4.6.7', '4.6.6'));
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('zod');
    expect(result.stderr).toContain('4.6.7');
    expect(result.stderr).toContain('4.6.6');
  });

  it('rejects jsdom in a package the table does not name', () => {
    const result = runCli(
      tree('4.6.7', '4.6.7', {
        rel: 'core/packages/other/package.json',
        deps: { jsdom: '31.0.0' },
      }),
    );
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('jsdom');
  });

  it('passes on the real repo', () => {
    const result = runCli(repoRoot);
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });
});
