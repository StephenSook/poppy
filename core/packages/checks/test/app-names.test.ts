import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';
import { scanBannedWords } from '../src/scanBannedWords.js';

const packageRoot = resolve(import.meta.dirname, '..');
const repoRoot = resolve(packageRoot, '..', '..', '..');

// Built from parts so this file does not spell the app names.
const A = 'design' + '-arena';
const B = 'writing' + '-arena';
const WORDS = [A, B];

describe('scanBannedWords', () => {
  it('finds both words with line numbers', () => {
    const text = `first\nuse ${A} here\nnothing\n${B}\nboth ${B} and ${A}`;
    const hits = scanBannedWords('x.ts', text, WORDS);
    expect(hits).toEqual([
      { file: 'x.ts', line: 2, word: A },
      { file: 'x.ts', line: 4, word: B },
      { file: 'x.ts', line: 5, word: B },
      { file: 'x.ts', line: 5, word: A },
    ]);
  });

  it('finds mixed-case and upper-case spellings and reports the listed word', () => {
    const mixed = 'Design' + '-Arena';
    const upper = 'WRITING' + '-ARENA';
    const text = `one ${mixed}\ntwo ${upper}\nthree ${A.toUpperCase()}`;
    expect(scanBannedWords('x.ts', text, WORDS)).toEqual([
      { file: 'x.ts', line: 1, word: A },
      { file: 'x.ts', line: 2, word: B },
      { file: 'x.ts', line: 3, word: A },
    ]);
  });

  it('ignores words joined to other word characters', () => {
    const text = [`my${A}`, `${A}s`, `pre-${B}`, `${B}-post`, `${A}_x`].join('\n');
    expect(scanBannedWords('x.ts', text, WORDS)).toEqual([]);
  });

  it('ignores words broken by a space', () => {
    const text = ['design', ' arena\n', 'writing', ' arena\n', 'design', '-\narena'].join('');
    expect(scanBannedWords('x.ts', text, WORDS)).toEqual([]);
  });

  it('counts lines across CRLF endings', () => {
    const hits = scanBannedWords('x.ts', `a\r\nb\r\n${A}`, WORDS);
    expect(hits).toEqual([{ file: 'x.ts', line: 3, word: A }]);
  });
});

describe('scanBannedWords properties', () => {
  it('Feature: web-foundation, Property 2: finds every planted occurrence', () => {
    // **Validates: Requirements 1.8, 7.18**
    const filler = fc.stringMatching(/^[a-z0-9 .,;:()/]{0,30}$/);
    const separator = fc.constantFrom('', ' ', '.', ',', '(', ')', '/', ':');
    // Picks a listed word and spells it with a random case per character.
    const cased = fc.constantFrom(...WORDS).chain((word) =>
      fc
        .array(fc.boolean(), { minLength: word.length, maxLength: word.length })
        .map((upper) => ({
          word,
          spelled: [...word].map((ch, i) => (upper[i] ? ch.toUpperCase() : ch)).join(''),
        })),
    );
    const line = fc.oneof(
      filler.map((text) => ({ text, planted: [] as string[] })),
      fc
        .record({
          before: filler,
          sepL: separator,
          found: cased,
          sepR: separator,
          after: filler,
        })
        .map(({ before, sepL, found, sepR, after }) => ({
          text: `${before} ${sepL}${found.spelled}${sepR} ${after}`,
          planted: [found.word],
        })),
    );
    fc.assert(
      fc.property(fc.array(line, { maxLength: 20 }), (lines) => {
        const text = lines.map((l) => l.text).join('\n');
        const expected = lines.flatMap((l, index) =>
          l.planted.map((word) => ({ file: 'f.txt', line: index + 1, word })),
        );
        expect(scanBannedWords('f.txt', text, WORDS)).toEqual(expected);
      }),
      { numRuns: 200 },
    );
  });
});

const cliArgs = [
  '--import',
  pathToFileURL(resolve(packageRoot, 'scripts', 'register-ts.mjs')).href,
  '--experimental-strip-types',
  resolve(packageRoot, 'src', 'cli', 'check-no-app-names.ts'),
];

function runCli(root: string) {
  return spawnSync(process.execPath, [...cliArgs, root], { encoding: 'utf8' });
}

describe('check-no-app-names CLI', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  function tree(files: Record<string, string>, words: string[] = WORDS) {
    const dir = mkdtempSync(resolve(tmpdir(), 'appnames-'));
    dirs.push(dir);
    const all = { 'docs/text-scan/app-words.json': JSON.stringify({ words }), ...files };
    for (const [rel, text] of Object.entries(all)) {
      const path = resolve(dir, rel);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, text);
    }
    return dir;
  }

  it('exits 0 on a clean tree', () => {
    expect(runCli(tree({ 'core/a.ts': 'clean\n' })).status).toBe(0);
  });

  it('fails and lists file and line for a planted word', () => {
    const result = runCli(tree({ 'core/sub/a.ts': `ok\n// ${A}\n` }));
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('core/sub/a.ts:2');
  });

  it('ignores node_modules and files outside core', () => {
    const result = runCli(
      tree({ 'core/node_modules/p/i.js': A, 'apps/x/a.ts': B, 'core/a.ts': 'ok' }),
    );
    expect(result.status).toBe(0);
  });

  it('fails when the word list lacks a required entry', () => {
    const result = runCli(tree({ 'core/a.ts': 'ok' }, [A]));
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain(B);
  });

  it('passes on the real core', () => {
    const result = runCli(repoRoot);
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });
});
