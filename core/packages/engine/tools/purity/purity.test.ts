import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import tsParser from '@typescript-eslint/parser';
import { Linter } from 'eslint';
import { describe, expect, it } from 'vitest';
import { IMPURE_FIXTURES, PURE_SHADOWING_SOURCE, PURE_SOURCE } from './fixtures.js';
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

  it('classifies modules', () => {
    expect(isBannedModule('node:fs')).toBe(true);
    expect(isBannedModule('@aws-sdk/client-s3')).toBe(true);
    expect(isBannedModule('./random.js')).toBe(false);
    expect(isBannedModule('fast-check')).toBe(false);
  });

  it('finds no impurity in the real engine source', () => {
    const files = sourceFiles(srcDir);
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const messages = lint(readFileSync(file, 'utf8'), relative(srcDir, file).replaceAll('\\', '/'));
      expect(messages, file).toEqual([]);
    }
  });
});
