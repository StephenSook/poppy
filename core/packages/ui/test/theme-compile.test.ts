// @vitest-environment node
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { compile } from 'tailwindcss';
import { beforeAll, describe, expect, it } from 'vitest';
import { THEME_TOKENS } from '../src/tokens.js';

const srcDir = resolve(import.meta.dirname, '..', 'src');
const tailwindDir = dirname(createRequire(import.meta.url).resolve('tailwindcss/package.json'));

async function loadStylesheet(id: string, base: string) {
  let path: string;
  if (id === 'tailwindcss') path = resolve(tailwindDir, 'index.css');
  else if (id.startsWith('tailwindcss/')) path = resolve(tailwindDir, id.slice('tailwindcss/'.length));
  else path = resolve(base, id);
  return { path, base: dirname(path), content: await readFile(path, 'utf8') };
}

async function build(candidates: string[]): Promise<string> {
  const source = await readFile(resolve(srcDir, 'theme.css'), 'utf8');
  const compiler = await compile(source, { base: srcDir, loadStylesheet });
  return compiler.build(candidates);
}

const TOKEN_HEX = Object.entries(THEME_TOKENS)
  .filter(([name]) => name.startsWith('--color-'))
  .map(([, value]) => value.toLowerCase());

const COLOR_FUNCTION = /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix)\(/i;
const HEX = /#[0-9a-f]{3,8}\b/gi;
const NAMED = [
  'black', 'white', 'red', 'green', 'blue', 'yellow', 'orange', 'purple', 'pink', 'gray', 'grey',
  'silver', 'gold', 'brown', 'cyan', 'magenta', 'navy', 'teal', 'olive', 'lime', 'maroon', 'aqua',
  'fuchsia', 'indigo', 'violet', 'coral', 'salmon', 'tomato', 'crimson',
];

// Tailwind's own preflight dims ::placeholder with currentcolor. It adds no color of its own:
// the feature query only tests browser support and the mix uses currentcolor and transparent.
// Both are removed before scanning, and nothing else is exempt.
function withoutPreflightPlaceholder(css: string): string {
  return css
    .replace('@supports (color: color-mix(in lab, red, red))', '@supports (placeholder-query)')
    .replace('color-mix(in oklab, currentcolor 50%, transparent)', 'currentcolor');
}

function declarationValues(css: string): string[] {
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '');
  return [...stripped.matchAll(/(?:^|[;{\s])[-a-z]+\s*:\s*([^;{}]+)(?=[;}])/gi)].map((m) =>
    (m[1] ?? '').trim(),
  );
}

describe('theme.css compiled with Tailwind (2.1)', () => {
  let output = '';
  beforeAll(async () => {
    output = await build([
      'bg-red-500',
      'text-slate-700',
      'border-blue-500',
      'bg-black',
      'text-white',
      'ring-red-500',
      'shadow-md',
      'shadow',
      'shadow-red-500',
      'drop-shadow-lg',
      'drop-shadow',
      'inset-shadow-sm',
      'text-shadow-md',
      'bg-poppy',
      'text-ink',
      'bg-paper',
      'text-ink-2',
      'text-ink-3',
      'border-hairline',
      'bg-poppy-soft',
    ]);
  });

  it('emits rules for the seven tokens', () => {
    for (const rule of [
      '.bg-poppy',
      '.text-ink',
      '.bg-paper',
      '.text-ink-2',
      '.text-ink-3',
      '.border-hairline',
      '.bg-poppy-soft',
    ]) {
      expect(output, rule).toContain(`${rule} {`);
    }
  });

  it.each([
    'bg-red-500',
    'text-slate-700',
    'border-blue-500',
    'bg-black',
    'text-white',
    'ring-red-500',
    'shadow-md',
    'shadow',
    'shadow-red-500',
    'drop-shadow-lg',
    'drop-shadow',
    'inset-shadow-sm',
    'text-shadow-md',
  ])('emits no rule for %s', (candidate) => {
    expect(output).not.toMatch(new RegExp(`\\.${candidate}(?![\\w-])`));
  });

  it('contains no color value other than the seven tokens', () => {
    const scanned = withoutPreflightPlaceholder(output);
    expect(scanned).not.toMatch(COLOR_FUNCTION);
    const hexes = (scanned.match(HEX) ?? []).map((hex) => hex.toLowerCase());
    expect(hexes.length).toBeGreaterThan(0);
    for (const hex of hexes) expect(TOKEN_HEX, hex).toContain(hex);
    const values = declarationValues(scanned).join('\n');
    for (const name of NAMED) {
      expect(values, name).not.toMatch(new RegExp(`(?<![\\w-])${name}(?![\\w-])`, 'i'));
    }
  });
});
