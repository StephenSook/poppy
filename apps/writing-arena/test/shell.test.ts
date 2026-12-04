import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';
import { validateArenaConfig } from '@poppy/arena-web';
import { assertStrictErasable } from '../../../core/packages/checks/src/assertStrictErasable.ts';
import { arenaConfig } from '../arena.config.ts';

const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    return entry.isDirectory() ? sourceFiles(full) : [full];
  });
}

describe('writing shell tsconfig', () => {
  it('resolves strict and erasableSyntaxOnly', () => {
    expect(() => assertStrictErasable(resolve(appRoot, 'tsconfig.json'))).not.toThrow();
  });
});

describe('arena.config.ts', () => {
  it('passes validateArenaConfig', () => {
    expect(() => validateArenaConfig(arenaConfig)).not.toThrow();
    expect(arenaConfig.outputKind).toBe('text');
    expect(arenaConfig.arenaKind).toBe('writing');
  });

  it('states what the app is, in lowercase brand form', () => {
    expect(arenaConfig.heading.length).toBeLessThanOrEqual(80);
    expect(arenaConfig.statusLine.length).toBeLessThanOrEqual(160);
    expect(arenaConfig.statusLine).toContain('60 words');
    expect(arenaConfig.statusLine).toContain('launch-post');
  });
});

describe('import boundary lint', () => {
  const lint = async (code: string) => {
    const eslint = new ESLint({ cwd: appRoot });
    const [result] = await eslint.lintText(code, { filePath: resolve(appRoot, 'src/fixture.ts') });
    return result?.messages ?? [];
  };

  it('rejects an import from the other app folder', async () => {
    const other = ['design', 'arena'].join('-');
    const messages = await lint(`import { arenaConfig } from '../../${other}/arena.config';\nexport { arenaConfig };\n`);
    expect(messages.some((m) => m.ruleId === 'no-restricted-imports')).toBe(true);
  });

  it('accepts an import from this app', async () => {
    const messages = await lint(`import { arenaConfig } from '../arena.config';\nexport { arenaConfig };\n`);
    expect(messages).toEqual([]);
  });
});

describe('no debug panel source', () => {
  it('has no debug word in any shell source file', () => {
    const files = [...sourceFiles(join(appRoot, 'src')), join(appRoot, 'arena.config.ts')];
    for (const file of files) {
      expect(readFileSync(file, 'utf8'), file).not.toMatch(/debug/i);
    }
  });
});
