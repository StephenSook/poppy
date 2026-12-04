import { spawnSync } from 'node:child_process';
import {
  cpSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  LOCALHOST_ALLOWLIST,
  activeSnippets,
  allowlistStatus,
} from '../../../core/packages/checks/src/localhostAllowlist.ts';
import { scanForLocalhost } from '../../../core/packages/checks/src/scanLocalhost.ts';
import { arenaConfig } from '../arena.config.ts';

const appRoot = resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const appsRoot = resolve(appRoot, '..');
const viteBin = resolve(appRoot, 'node_modules', 'vite', 'bin', 'vite.js');
const BUILD_TIMEOUT_MS = 180_000;

const STATIC_EXTENSIONS = new Set(['.js', '.css', '.woff', '.woff2', '.svg', '.png', '.ico']);

const ANALYTICS_HOSTS = [
  'google-analytics.com',
  'googletagmanager.com',
  'segment.com',
  'segment.io',
  'plausible.io',
  'mixpanel.com',
  'posthog.com',
  'hotjar.com',
  'amplitude.com',
  'fullstory.com',
  'clarity.ms',
  'matomo',
  'datadoghq.com',
  'sentry.io',
];

const DEBUG_PANEL_PATTERNS = [/debug[-_ ]?panel/i, /debug[-_ ]?overlay/i, /data-testid="debug/i];

const TEST_DOUBLE_PATTERNS = [
  /\bmsw\b/i,
  /mockServiceWorker/i,
  /@faker-js/i,
  /\bfaker\b/i,
  /__mocks__/,
  /\bvi\.(?:fn|mock|spyOn)\b/,
  /\bjest\.(?:fn|mock|spyOn)\b/,
  /\bmock(?:ed|s)?(?:Data|Response|Server|Handler|Api)\b/i,
];

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
}

function extension(file: string): string {
  const index = file.lastIndexOf('.');
  return index === -1 ? '' : file.slice(index);
}

function runBuild(root: string, outDir: string) {
  return spawnSync(
    process.execPath,
    [viteBin, 'build', '--outDir', outDir, '--emptyOutDir', '--logLevel', 'error'],
    { cwd: root, encoding: 'utf8' },
  );
}

const temps: string[] = [];
function makeTemp(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
}

afterAll(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe('writing-arena build output', () => {
  let outDir = '';
  let files: string[] = [];

  beforeAll(() => {
    outDir = join(makeTemp('writing-build-'), 'dist');
    const result = runBuild(appRoot, outDir);
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    files = walk(outDir);
  }, BUILD_TIMEOUT_MS);

  it('contains index.html and static assets only', () => {
    expect(files.length).toBeGreaterThan(1);
    const rels = files.map((file) => relative(outDir, file).split('\\').join('/'));
    expect(rels).toContain('index.html');
    for (const rel of rels) {
      if (rel === 'index.html') continue;
      expect(rel.startsWith('assets/'), rel).toBe(true);
      expect(STATIC_EXTENSIONS.has(extension(rel)), rel).toBe(true);
    }
    expect(rels.some((rel) => rel.endsWith('.js'))).toBe(true);
    expect(rels.some((rel) => rel.endsWith('.css'))).toBe(true);
  });

  it('contains zero localhost or 127.0.0.1 literals outside the approved allowlist', () => {
    const statuses = allowlistStatus(appRoot);
    for (const status of statuses) expect(status.problem, status.entry.package).toBeUndefined();
    const snippets = activeSnippets(appRoot);
    expect(snippets).toHaveLength(LOCALHOST_ALLOWLIST.length);
    for (const file of files) {
      expect(scanForLocalhost(file, readFileSync(file, 'utf8'), snippets), file).toEqual([]);
    }
  });

  it('contains no dev proxy port or target text', () => {
    // The dev proxy lives in server.proxy only, so a build must not carry it.
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      expect(text.includes('8787'), `${file} mentions 8787`).toBe(false);
      expect(text.includes('API_PROXY_TARGET'), `${file} mentions API_PROXY_TARGET`).toBe(false);
    }
  });

  it('references no analytics host', () => {
    for (const file of files) {
      const text = readFileSync(file, 'utf8').toLowerCase();
      for (const host of ANALYTICS_HOSTS) {
        expect(text.includes(host), `${file} mentions ${host}`).toBe(false);
      }
    }
  });

  it('contains no debug panel strings', () => {
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      for (const pattern of DEBUG_PANEL_PATTERNS) {
        expect(pattern.test(text), `${file} matches ${String(pattern)}`).toBe(false);
      }
    }
  });

  it('contains no test double or mock strings', () => {
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      for (const pattern of TEST_DOUBLE_PATTERNS) {
        expect(pattern.test(text), `${file} matches ${String(pattern)}`).toBe(false);
      }
    }
  });

  it('bundles its own arena config heading', () => {
    const scripts = files.filter((file) => file.endsWith('.js'));
    const joined = scripts.map((file) => readFileSync(file, 'utf8')).join('\n');
    expect(joined).toContain(arenaConfig.heading);
  });
});

describe('the two apps build to separate dist folders', () => {
  it('resolves distinct, non-nested dist folders under each app root', () => {
    const writingDist = resolve(appsRoot, 'writing-arena', 'dist');
    const designDist = resolve(appsRoot, 'design-arena', 'dist');
    expect(writingDist).not.toBe(designDist);
    expect(writingDist.startsWith(designDist + sep)).toBe(false);
    expect(designDist.startsWith(writingDist + sep)).toBe(false);
    expect(writingDist).toBe(resolve(appRoot, 'dist'));
    const config = readFileSync(join(appRoot, 'vite.config.ts'), 'utf8');
    expect(config).toContain("outDir: 'dist'");
  });
});

describe('writing-arena build with an invalid config', () => {
  it(
    'fails non-zero and names the package for an empty heading',
    () => {
      const copy = makeTemp('writing-copy-');
      for (const name of [
        'index.html',
        'vite.config.ts',
        'package.json',
        'tsconfig.json',
      ]) {
        cpSync(join(appRoot, name), join(copy, name));
      }
      cpSync(join(appRoot, 'src'), join(copy, 'src'), { recursive: true });
      symlinkSync(join(appRoot, 'node_modules'), join(copy, 'node_modules'), 'junction');
      writeFileSync(
        join(copy, 'arena.config.ts'),
        "import type { ArenaConfig } from '@poppy/arena-web';\n" +
          "export const arenaConfig: ArenaConfig = { heading: '', statusLine: 'A status line', outputKind: 'text' };\n",
      );
      const outDir = join(makeTemp('writing-copy-out-'), 'dist');
      const result = runBuild(copy, outDir);
      expect(result.status).not.toBe(0);
      const output = `${result.stdout}${result.stderr}`;
      expect(output).toContain('@poppy/app-writing');
      expect(output).toContain('"heading"');
    },
    BUILD_TIMEOUT_MS,
  );
});
