import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import tsParser from '@typescript-eslint/parser';
import { Linter } from 'eslint';
import { describe, expect, it } from 'vitest';
import {
  EXACT_MATH_ALLOWED_SOURCE,
  EXACT_MATH_BANNED_MEMBERS,
  EXACT_MATH_FIXTURES,
  IMPURE_FIXTURES,
  PURE_DESTRUCTURING_SOURCES,
  PURE_RESTRICTED_SHADOWING_SOURCE,
  PURE_SHADOWING_SOURCE,
  PURE_SOURCE,
} from './fixtures.js';
import { isBannedModule, purityPlugin } from './rule.js';

function lint(code: string, filename = 'sample.ts') {
  const linter = new Linter({ configType: 'flat' });
  return linter.verify(
    code,
    [
      {
        files: ['**/*.ts'],
        languageOptions: { parser: tsParser as never, sourceType: 'module' },
        plugins: { purity: purityPlugin as never },
        rules: { 'purity/no-impure': 'error' },
      },
    ],
    filename,
  );
}

function lintExact(code: string) {
  const linter = new Linter({ configType: 'flat' });
  return linter.verify(
    code,
    [
      {
        files: ['**/*.ts'],
        languageOptions: { parser: tsParser as never, sourceType: 'module' },
        plugins: { purity: purityPlugin as never },
        rules: { 'purity/exact-math': 'error' },
      },
    ],
    'rating.ts',
  );
}

describe('purity/exact-math rule (synthetic fixtures)', () => {
  it('has one fixture per banned member', () => {
    expect(EXACT_MATH_BANNED_MEMBERS).toHaveLength(22);
    for (const m of EXACT_MATH_BANNED_MEMBERS) expect(EXACT_MATH_FIXTURES[`Math.${m}`]).toBeDefined();
  });

  for (const [name, code] of Object.entries(EXACT_MATH_FIXTURES)) {
    it(`fires on the failing fixture: ${name}`, () => {
      const messages = lintExact(code);
      expect(messages.length).toBeGreaterThan(0);
      expect(messages.every((m) => m.ruleId === 'purity/exact-math')).toBe(true);
    });
  }

  it('reports nothing for allowed members and shadowed Math', () => {
    expect(lintExact(EXACT_MATH_ALLOWED_SOURCE)).toEqual([]);
  });
});

const srcDir = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..', 'src');

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sourceFiles(full));
    else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')) out.push(full);
  }
  return out;
}

describe('purity guard', () => {
  for (const [name, code] of Object.entries(IMPURE_FIXTURES)) {
    it(`fires on the failing fixture: ${name}`, () => {
      const messages = lint(code);
      expect(messages.length).toBeGreaterThan(0);
      expect(messages.every((m) => m.ruleId === 'purity/no-impure')).toBe(true);
    });
  }

  it('accepts pure code, including new Date(ms)', () => {
    expect(lint(PURE_SOURCE)).toEqual([]);
  });

  it('does not flag locals or parameters that share a banned global name', () => {
    expect(lint(PURE_SHADOWING_SOURCE)).toEqual([]);
  });

  it('accepts destructuring of pure Math and Date members', () => {
    for (const [name, code] of Object.entries(PURE_DESTRUCTURING_SOURCES)) {
      expect(lint(code), name).toEqual([]);
    }
  });

  it('does not flag locals that share a restricted global name', () => {
    expect(lint(PURE_RESTRICTED_SHADOWING_SOURCE)).toEqual([]);
  });

  it('classifies modules', () => {
    expect(isBannedModule('node:fs')).toBe(true);
    expect(isBannedModule('@aws-sdk/client-s3')).toBe(true);
    expect(isBannedModule('./random.js')).toBe(false);
    expect(isBannedModule('fast-check')).toBe(false);
  });

  it('bans each new specifier with and without the node: prefix, in every import form', () => {
    const builtins = ['sqlite', 'process', 'os', 'worker_threads', 'vm', 'async_hooks'];
    const specifiers = [...builtins, ...builtins.map((b) => `node:${b}`), 'better-sqlite3'];
    for (const s of specifiers) {
      expect(isBannedModule(s), s).toBe(true);
      const forms = [
        `import x from '${s}';\nexport const a = x;\n`,
        `export { y } from '${s}';\n`,
        `export * from '${s}';\n`,
        `export const a = () => import('${s}');\n`,
        `const m = require('${s}');\nexport const a = m;\n`,
      ];
      for (const code of forms) {
        expect(lint(code).length, code).toBeGreaterThan(0);
      }
    }
  });

  it('finds no impurity in the real engine source', () => {
    const files = sourceFiles(srcDir);
    expect(files.length).toBeGreaterThanOrEqual(8);
    const normalise = (p: string) => resolve(p).replaceAll('\\', '/').toLowerCase();
    expect(files.map(normalise)).toContain(normalise(join(srcDir, 'index.ts')));
    for (const file of files) {
      const messages = lint(readFileSync(file, 'utf8'), relative(srcDir, file).replaceAll('\\', '/'));
      expect(messages, file).toEqual([]);
    }
  });
});
