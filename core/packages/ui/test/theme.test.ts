import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { assertStrictErasable } from '../../checks/src/assertStrictErasable.js';
import { THEME_TOKENS } from '../src/tokens.js';

const packageRoot = resolve(import.meta.dirname, '..');
const css = readFileSync(resolve(packageRoot, 'src', 'theme.css'), 'utf8');

function themeBlock(source: string): string {
  const start = source.indexOf('@theme {');
  if (start < 0) throw new Error('no @theme block');
  const end = source.indexOf('\n}', start);
  return source.slice(start, end);
}

function parseDeclarations(block: string): Map<string, string> {
  const withoutComments = block.replace(/\/\*[\s\S]*?\*\//g, '');
  const map = new Map<string, string>();
  for (const match of withoutComments.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
    const name = match[1];
    const value = match[2];
    if (name === undefined || value === undefined) continue;
    if (map.has(name)) throw new Error(`duplicate declaration ${name}`);
    map.set(name, value.trim());
  }
  return map;
}

const declared = parseDeclarations(themeBlock(css));

describe('ui package tsconfig', () => {
  it('resolves strict and erasableSyntaxOnly', () => {
    expect(() => assertStrictErasable(resolve(packageRoot, 'tsconfig.json'))).not.toThrow();
  });
});

describe('theme.css literal values', () => {
  it('defines exactly the seven colors (2.1)', () => {
    const colors = [...declared].filter(([name]) => name.startsWith('--color-'));
    expect(Object.fromEntries(colors)).toEqual({
      '--color-paper': '#FAFAF7',
      '--color-ink': '#161519',
      '--color-ink-2': '#55545A',
      '--color-ink-3': '#6E6D73',
      '--color-hairline': '#D9D8D3',
      '--color-poppy': '#C8143C',
      '--color-poppy-soft': '#F2A7B4',
    });
    expect(colors).toHaveLength(7);
  });

  it('defines the type scale (2.2)', () => {
    expect(declared.get('--text-display')).toBe('clamp(40px, 5.2vw, 88px)');
    expect(declared.get('--font-weight-display')).toBe('700');
    expect(declared.get('--text-display--line-height')).toBe('0.95');
    expect(declared.get('--text-h2')).toBe('clamp(28px, 3vw, 48px)');
    expect(declared.get('--font-weight-h2')).toBe('600');
    expect(declared.get('--text-body')).toBe('16px');
    expect(declared.get('--text-body--line-height')).toBe('24px');
    expect(declared.get('--text-small')).toBe('14px');
    expect(declared.get('--text-small--line-height')).toBe('20px');
    expect(declared.get('--text-label')).toBe('12px');
    expect(declared.get('--text-label--line-height')).toBe('16px');
  });

  it('sets heading font and tracking (2.3)', () => {
    expect(declared.get('--font-heading')?.startsWith('"Schibsted Grotesk"')).toBe(true);
    expect(declared.get('--tracking-heading')).toBe('-0.02em');
    expect(css).toMatch(/@utility heading \{[^}]*text-transform: uppercase;[^}]*letter-spacing: var\(--tracking-heading\);/);
  });

  it('sets label font and tracking (2.4)', () => {
    expect(declared.get('--font-mono')?.startsWith('"JetBrains Mono"')).toBe(true);
    expect(declared.get('--tracking-label')).toBe('0.04em');
    expect(css).toMatch(/@utility label \{[^}]*text-transform: uppercase;[^}]*letter-spacing: var\(--tracking-label\);/);
  });

  it('defines the grid (2.5)', () => {
    expect(declared.get('--breakpoint-desktop')).toBe('768px');
    expect(declared.get('--grid-columns-desktop')).toBe('12');
    expect(declared.get('--grid-gutter-desktop')).toBe('24px');
    expect(declared.get('--grid-columns-mobile')).toBe('4');
    expect(declared.get('--grid-gutter-mobile')).toBe('16px');
    expect(declared.get('--content-max-width')).toBe('1440px');
  });

  it('defines the radii (2.6)', () => {
    expect(declared.get('--radius-control')).toBe('4px');
    expect(declared.get('--radius-panel')).toBe('0px');
  });

  it('defines the motion tokens (2.7)', () => {
    expect(declared.get('--duration-instant')).toBe('120ms');
    expect(declared.get('--duration-quick')).toBe('200ms');
    expect(declared.get('--duration-base')).toBe('320ms');
    expect(declared.get('--duration-slow')).toBe('560ms');
    expect(declared.get('--ease-out')).toBe('cubic-bezier(0.2, 0.8, 0.2, 1)');
    expect(declared.get('--ease-in-out')).toBe('cubic-bezier(0.65, 0, 0.35, 1)');
  });
});

describe('tokens.ts mirrors theme.css (2.8)', () => {
  it('has the same names as the @theme block', () => {
    expect(Object.keys(THEME_TOKENS).sort()).toEqual([...declared.keys()].sort());
  });

  it('string-matches every declaration', () => {
    for (const [name, value] of Object.entries(THEME_TOKENS)) {
      expect(declared.get(name), name).toBe(value);
    }
  });
});
