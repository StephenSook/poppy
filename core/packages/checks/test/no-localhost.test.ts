import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';
import { LOCALHOST_ALLOWLIST } from '../src/localhostAllowlist.js';
import { scanForLocalhost } from '../src/scanLocalhost.js';

const packageRoot = resolve(import.meta.dirname, '..');

describe('scanForLocalhost', () => {
  it('finds localhost in any casing and 127.0.0.1 with line numbers', () => {
    const text = 'a\nfetch("http://localhost:3000")\nb LocalHost c\nip 127.0.0.1\nLOCALHOST';
    expect(scanForLocalhost('x.js', text)).toEqual([
      { file: 'x.js', line: 2, value: 'localhost' },
      { file: 'x.js', line: 3, value: 'LocalHost' },
      { file: 'x.js', line: 4, value: '127.0.0.1' },
      { file: 'x.js', line: 5, value: 'LOCALHOST' },
    ]);
  });

  it('reports nothing for clean text and near misses', () => {
    expect(scanForLocalhost('x.js', 'local host\n127.0.0.2\n127x0x0x1\nlocal')).toEqual([]);
  });

  it('counts lines across CRLF endings', () => {
    expect(scanForLocalhost('x.js', 'a\r\nb\r\n127.0.0.1')).toEqual([
      { file: 'x.js', line: 3, value: '127.0.0.1' },
    ]);
  });
});

const ROUTER_SNIPPET = LOCALHOST_ALLOWLIST[0]?.snippet ?? '';

describe('localhost allowlist', () => {
  it('holds exactly the router fallback entry with its package and versions', () => {
    expect(LOCALHOST_ALLOWLIST).toHaveLength(1);
    const entry = LOCALHOST_ALLOWLIST[0];
    expect(entry?.package).toBe('@tanstack/react-router');
    expect(entry?.version).toBe('1.170.46');
    expect(entry?.sourcePackage).toBe('@tanstack/router-core');
    expect(entry?.sourceVersion).toBe('1.171.39');
    expect(entry?.snippet).toBe('window.origin!==`null`?window.origin:`http://localhost`');
  });

  it('every entry holds lower-case localhost exactly once and no loopback address', () => {
    for (const entry of LOCALHOST_ALLOWLIST) {
      expect(entry.snippet.match(/localhost/gi)).toEqual(['localhost']);
      expect(entry.snippet).not.toContain('127.0.0.1');
      expect(entry.snippet.trim().length).toBeGreaterThan('localhost'.length);
    }
  });

  it('skips the exact snippet inside surrounding minified code', () => {
    const text = `this.origin||=window?.origin&&${ROUTER_SNIPPET};let n=1`;
    expect(scanForLocalhost('m.js', text, [ROUTER_SNIPPET])).toEqual([]);
  });

  it('still reports the snippet when no allowlist is passed', () => {
    expect(scanForLocalhost('m.js', ROUTER_SNIPPET)).toHaveLength(1);
  });

  it('reports the bare word and a planted fetch next to the allowed snippet', () => {
    const text = `${ROUTER_SNIPPET};fetch('http://localhost:3000/v1')\nlocalhost`;
    expect(scanForLocalhost('m.js', text, [ROUTER_SNIPPET])).toEqual([
      { file: 'm.js', line: 1, value: 'localhost' },
      { file: 'm.js', line: 2, value: 'localhost' },
    ]);
  });

  it('reports the snippet text inside a different surrounding', () => {
    const changed = [
      'window.origin!==`null`?window.origin:`http://localhost:8080`',
      'window.origin!==`null`?window.origin:`http://LOCALHOST`',
      'window.origin!=`null`?window.origin:`http://localhost`',
      '`http://localhost`',
      'http://localhost',
    ];
    for (const text of changed) {
      expect(scanForLocalhost('m.js', text, [ROUTER_SNIPPET]), text).toHaveLength(1);
    }
  });

  it('never skips 127.0.0.1', () => {
    const text = `${ROUTER_SNIPPET} 127.0.0.1`;
    expect(scanForLocalhost('m.js', text, [ROUTER_SNIPPET])).toEqual([
      { file: 'm.js', line: 1, value: '127.0.0.1' },
    ]);
  });
});

describe('scanForLocalhost properties', () => {
  it('Feature: web-foundation, Property 6: reports every file with an occurrence and no other', () => {
    // **Validates: Requirements 5.7**
    const filler = fc
      .stringMatching(/^[a-z0-9 .,;:()/\-]{0,40}$/)
      .filter((text) => !/localhost|127\.0\.0\.1/i.test(text));
    // `localhost` with a random case per character, or the literal address.
    const needle = fc.oneof(
      fc
        .array(fc.boolean(), { minLength: 9, maxLength: 9 })
        .map((upper) => [...'localhost'].map((ch, i) => (upper[i] ? ch.toUpperCase() : ch)).join('')),
      fc.constant('127.0.0.1'),
    );
    const segment = fc.oneof(
      filler.map((text) => ({ text, planted: 0 })),
      needle.map((text) => ({ text, planted: 1 })),
    );
    const file = fc.array(segment, { maxLength: 12 });
    fc.assert(
      fc.property(fc.array(file, { maxLength: 6 }), (files) => {
        files.forEach((segments, index) => {
          const text = segments.map((s) => s.text).join(' ');
          const planted = segments.reduce((sum, s) => sum + s.planted, 0);
          const hits = scanForLocalhost(`f${String(index)}.js`, text);
          // Segments are joined by a space, so no needle can form across a join.
          expect(hits.length > 0).toBe(planted > 0);
          expect(hits).toHaveLength(planted);
        });
      }),
      { numRuns: 200 },
    );
  });
});

const cliArgs = [
  '--import',
  pathToFileURL(resolve(packageRoot, 'scripts', 'register-ts.mjs')).href,
  '--experimental-strip-types',
  resolve(packageRoot, 'src', 'cli', 'check-no-localhost.ts'),
];

function runCli(root: string) {
  return spawnSync(process.execPath, [...cliArgs, root], { encoding: 'utf8' });
}

describe('check-no-localhost CLI', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  function tree(files: Record<string, string>) {
    const dir = mkdtempSync(resolve(tmpdir(), 'nolocalhost-'));
    dirs.push(dir);
    for (const [rel, text] of Object.entries(files)) {
      const path = resolve(dir, rel);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, text);
    }
    return dir;
  }

  it('exits 0 on a clean dist tree', () => {
    const result = runCli(
      tree({ 'apps/a/dist/index.html': '<html></html>', 'apps/a/dist/assets/m.js': 'x=1' }),
    );
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });

  it('fails and lists the file for a planted literal', () => {
    const result = runCli(
      tree({
        'apps/a/dist/index.html': '<html></html>',
        'apps/a/dist/assets/m.js': 'fetch("http://localhost:1")',
        'apps/b/dist/assets/n.js': 'host="127.0.0.1"',
      }),
    );
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('apps/a/dist/assets/m.js');
    expect(result.stderr).toContain('apps/b/dist/assets/n.js');
    expect(result.stderr).not.toContain('apps/a/dist/index.html');
  });

  it('fails when no dist folder exists', () => {
    const result = runCli(tree({ 'apps/a/src/main.ts': 'x' }));
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('no apps/*/dist folder');
  });

  it('fails when the dist folder holds no files', () => {
    const dir = tree({});
    mkdirSync(resolve(dir, 'apps', 'a', 'dist'), { recursive: true });
    const result = runCli(dir);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('nothing was scanned');
  });

  it('ignores files outside dist folders', () => {
    const result = runCli(
      tree({ 'apps/a/dist/index.html': 'ok', 'apps/a/src/dev.ts': 'http://localhost' }),
    );
    expect(result.status).toBe(0);
  });

  // An app folder with the router packages installed at the given versions (hoisted layout).
  function routerModules(direct: string, source: string): Record<string, string> {
    return {
      'apps/a/node_modules/@tanstack/react-router/package.json': JSON.stringify({ version: direct }),
      'apps/a/node_modules/@tanstack/router-core/package.json': JSON.stringify({ version: source }),
    };
  }
  const builtRouter = `this.origin||=window?.origin&&${ROUTER_SNIPPET};let n=1`;

  it('passes the router fallback when the listed versions are installed', () => {
    const result = runCli(
      tree({ ...routerModules('1.170.46', '1.171.39'), 'apps/a/dist/assets/m.js': builtRouter }),
    );
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });

  it('fails on a planted fetch to localhost beside the allowed fallback', () => {
    const result = runCli(
      tree({
        ...routerModules('1.170.46', '1.171.39'),
        'apps/a/dist/assets/m.js': `${builtRouter};fetch('http://localhost:3000/v1')`,
      }),
    );
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('apps/a/dist/assets/m.js: 1 occurrence(s) of localhost');
  });

  it('fails on the snippet text with a different surrounding', () => {
    const result = runCli(
      tree({
        ...routerModules('1.170.46', '1.171.39'),
        'apps/a/dist/assets/m.js': 'window.origin!==`null`?window.origin:`http://localhost:8080`',
      }),
    );
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('apps/a/dist/assets/m.js');
  });

  it('fails the router fallback after a router upgrade and names the inactive entry', () => {
    const upgradedDirect = runCli(
      tree({ ...routerModules('1.171.0', '1.171.39'), 'apps/a/dist/assets/m.js': builtRouter }),
    );
    expect(upgradedDirect.status).not.toBe(0);
    expect(upgradedDirect.stderr).toContain('@tanstack/react-router is 1.171.0');

    const upgradedSource = runCli(
      tree({ ...routerModules('1.170.46', '1.172.0'), 'apps/a/dist/assets/m.js': builtRouter }),
    );
    expect(upgradedSource.status).not.toBe(0);
    expect(upgradedSource.stderr).toContain('@tanstack/router-core is 1.172.0');
  });

  it('fails the router fallback when the router is not installed for that app', () => {
    const result = runCli(tree({ 'apps/a/dist/assets/m.js': builtRouter }));
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('not installed');
  });
});
