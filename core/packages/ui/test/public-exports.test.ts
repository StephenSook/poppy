import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as ui from '../src/index.ts';

const packageRoot = resolve(import.meta.dirname, '..');

describe('public exports', () => {
  it('exports tokens, pairs, helpers and components', () => {
    expect(Object.keys(ui).sort()).toEqual(
      [
        'BUTTON_TEXT_PAIRS',
        'Button',
        'PageFrame',
        'TEXT_TOKEN_PAIRS',
        'THEME_TOKENS',
        'cn',
        'gutterFor',
        'textTokenPairClass',
      ].sort(),
    );
    expect(typeof ui.Button).toBe('function');
    expect(typeof ui.cn).toBe('function');
    expect(typeof ui.textTokenPairClass).toBe('function');
    expect(ui.TEXT_TOKEN_PAIRS.length).toBeGreaterThan(0);
    expect(ui.THEME_TOKENS['--color-poppy']).toBe('#C8143C');
  });

  it('cn merges conflicting utilities', () => {
    expect(ui.cn('px-2', false, 'px-4')).toBe('px-4');
  });

  it('declares package exports that point at existing files', () => {
    const manifest = JSON.parse(readFileSync(resolve(packageRoot, 'package.json'), 'utf8')) as {
      exports: Record<string, string>;
      scripts: Record<string, string>;
    };
    expect(Object.keys(manifest.exports).sort()).toEqual(['.', './fonts.css', './motion.css', './theme.css']);
    for (const target of Object.values(manifest.exports)) {
      expect(existsSync(resolve(packageRoot, target)), target).toBe(true);
    }
    expect(manifest.scripts.build).toBe('tsc --noEmit -p tsconfig.json');
  });
});
