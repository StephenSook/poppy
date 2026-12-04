import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';
import { scanForDisallowedColors } from '../src/lint/color-lint.ts';

const packageRoot = resolve(import.meta.dirname, '..');
const repoRoot = resolve(packageRoot, '..', '..', '..');
const scriptPath = resolve(packageRoot, 'scripts', 'lint-colors.ts');

const TOKENS = ['paper', 'ink', 'ink-2', 'ink-3', 'hairline', 'poppy', 'poppy-soft'];

describe('scanForDisallowedColors examples', () => {
  it('flags a hex literal with its line', () => {
    const text = 'a {\n  color: #123abc;\n}';
    expect(scanForDisallowedColors('x.css', text)).toEqual([
      { file: 'x.css', line: 2, value: '#123abc' },
    ]);
  });

  it('flags functional literals with their lines', () => {
    const text = 'a\nb { color: rgb(1 2 3); }\nc { fill: hsl(10 20% 30%); }\nd { color: oklch(0.5 0.1 20); }';
    expect(scanForDisallowedColors('x.css', text)).toEqual([
      { file: 'x.css', line: 2, value: 'rgb(1 2 3)' },
      { file: 'x.css', line: 3, value: 'hsl(10 20% 30%)' },
      { file: 'x.css', line: 4, value: 'oklch(0.5 0.1 20)' },
    ]);
  });

  it('flags named colors in color properties, in CSS and in TS', () => {
    const css = 'a { background: red; }\nb { border: 1px solid Blue; }';
    expect(scanForDisallowedColors('x.css', css)).toEqual([
      { file: 'x.css', line: 1, value: 'red' },
      { file: 'x.css', line: 2, value: 'Blue' },
    ]);
    const ts = "const s = {\n  backgroundColor: 'rebeccapurple',\n};";
    expect(scanForDisallowedColors('x.ts', ts)).toEqual([
      { file: 'x.ts', line: 2, value: 'rebeccapurple' },
    ]);
  });

  it('does not treat color words outside color properties as colors', () => {
    expect(scanForDisallowedColors('x.ts', 'const red = 1; // tan lines, white space')).toEqual([]);
  });

  it('flags a hex equal to a token when written outside theme.css', () => {
    const text = '.a { color: #161519; }';
    expect(scanForDisallowedColors('src/other.css', text)).toEqual([
      { file: 'src/other.css', line: 1, value: '#161519' },
    ]);
  });

  it('allows the seven declarations in theme.css only', () => {
    const decls = [
      '--color-paper: #FAFAF7;',
      '--color-ink: #161519;',
      '--color-ink-2: #55545A;',
      '--color-ink-3: #6E6D73;',
      '--color-hairline: #D9D8D3;',
      '--color-poppy: #C8143C;',
      '--color-poppy-soft: #F2A7B4;',
    ].map((d) => `  ${d}`);
    const text = `@theme {\n${decls.join('\n')}\n}`;
    expect(scanForDisallowedColors('core/packages/ui/src/theme.css', text)).toEqual([]);
    expect(scanForDisallowedColors('core/packages/ui/src/other.css', text)).toHaveLength(7);
  });

  it('flags other literals inside theme.css', () => {
    const text = '  --color-ink: #161519;\n.a { color: #fff; }\n  --color-extra: #123456;';
    expect(scanForDisallowedColors('theme.css', text)).toEqual([
      { file: 'theme.css', line: 2, value: '#fff' },
      { file: 'theme.css', line: 3, value: '#123456' },
    ]);
  });

  it('passes the seven token variables', () => {
    const text = TOKENS.map((t) => `.a { color: var(--color-${t}); }`).join('\n');
    expect(scanForDisallowedColors('x.css', text)).toEqual([]);
  });

  it('flags a variable for a color token that does not exist', () => {
    expect(scanForDisallowedColors('x.css', '.a { color: var(--color-teal-9); }')).toEqual([
      { file: 'x.css', line: 1, value: 'var(--color-teal-9)' },
    ]);
  });

  it('counts lines across CRLF endings', () => {
    expect(scanForDisallowedColors('x.css', 'a\r\nb\r\n.c { color: #fff; }')).toEqual([
      { file: 'x.css', line: 3, value: '#fff' },
    ]);
  });
});

describe('scanForDisallowedColors properties', () => {
  it('Feature: web-foundation, Property 3: flags every disallowed literal and passes the seven tokens', () => {
    // **Validates: Requirements 2.10**
    const hexDigits = fc.constantFrom(...'0123456789abcdefABCDEF'.split(''));
    const hex = fc
      .constantFrom(3, 4, 6, 8)
      .chain((n) => fc.array(hexDigits, { minLength: n, maxLength: n }))
      .map((digits) => `#${digits.join('')}`);
    const int = fc.integer({ min: 0, max: 255 });
    const rgb = fc.tuple(int, int, int).map(([r, g, b]) => `rgb(${r} ${g} ${b})`);
    const hsl = fc
      .tuple(fc.integer({ min: 0, max: 360 }), fc.integer({ min: 0, max: 100 }))
      .map(([h, s]) => `hsl(${h} ${s}% 50%)`);
    const oklch = fc
      .tuple(fc.integer({ min: 0, max: 9 }), fc.integer({ min: 0, max: 360 }))
      .map(([l, h]) => `oklch(0.${l} 0.1 ${h})`);
    const named = fc.constantFrom('red', 'blue', 'white', 'black', 'rebeccapurple', 'tomato', 'gold');
    const literal = fc.oneof(hex, rgb, hsl, oklch, named);
    const token = fc.constantFrom(...TOKENS).map((t) => `var(--color-${t})`);
    const line = fc.oneof(
      token.map((value) => ({ text: `.a { color: ${value}; }`, expected: null as string | null })),
      fc.constantFrom('', '/* note */', '.b { margin: 0; }').map((text) => ({ text, expected: null })),
      literal.map((value) => ({ text: `.c { color: ${value}; }`, expected: value as string | null })),
    );
    fc.assert(
      fc.property(fc.array(line, { maxLength: 30 }), (lines) => {
        const text = lines.map((l) => l.text).join('\n');
        const expected = lines.flatMap((l, i) =>
          l.expected === null ? [] : [{ file: 'p.css', line: i + 1, value: l.expected }],
        );
        expect(scanForDisallowedColors('p.css', text)).toEqual(expected);
      }),
      { numRuns: 200 },
    );
  });
});

function runScript(root?: string) {
  const args = ['--no-warnings', scriptPath, ...(root === undefined ? [] : [root])];
  return spawnSync(process.execPath, args, { encoding: 'utf8' });
}

describe('lint-colors script', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  function tree(files: Record<string, string>) {
    const dir = mkdtempSync(resolve(tmpdir(), 'lintcolors-'));
    dirs.push(dir);
    for (const [rel, text] of Object.entries(files)) {
      const path = resolve(dir, rel);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, text);
    }
    return dir;
  }

  it('exits 0 on a clean tree and skips a missing arena-web folder', () => {
    const dir = tree({ 'core/packages/ui/src/a.css': '.a { color: var(--color-ink); }\n' });
    const result = runScript(dir);
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });

  it('exits non-zero and prints path:line for a planted literal', () => {
    const dir = tree({
      'core/packages/ui/src/a.css': '.a { color: var(--color-ink); }\n',
      'core/packages/arena-web/src/b.tsx': 'const a = 1;\nconst s = { color: "#abcdef" };\n',
      'core/packages/arena-web/src/notes.md': '#abcdef is ignored here\n',
    });
    const result = runScript(dir);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('core/packages/arena-web/src/b.tsx:2: disallowed color "#abcdef"');
    expect(result.stderr).not.toContain('notes.md');
  });

  it('allows only the seven exact mirror lines in tokens.ts', () => {
    const dir = tree({
      'core/packages/ui/src/tokens.ts':
        "export const T = {\n  '--color-ink': '#161519',\n  '--other': '#161519',\n  '--color-ink-2': '#000000',\n  '--color-poppy': '#c8143c',\n};\n",
    });
    const result = runScript(dir);
    expect(result.status).not.toBe(0);
    expect(result.stderr).not.toContain('tokens.ts:2');
    expect(result.stderr).toContain('core/packages/ui/src/tokens.ts:3: disallowed color "#161519"');
    expect(result.stderr).toContain('core/packages/ui/src/tokens.ts:4: disallowed color "#000000"');
    expect(result.stderr).toContain('core/packages/ui/src/tokens.ts:5: disallowed color "#c8143c"');
  });

  it('does not extend the tokens.ts exception to another file', () => {
    const dir = tree({
      'core/packages/ui/src/other.ts': "export const T = {\n  '--color-ink': '#161519',\n};\n",
    });
    const result = runScript(dir);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('core/packages/ui/src/other.ts:2: disallowed color "#161519"');
  });

  it('passes on the real tree', () => {
    const result = runScript(repoRoot);
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });
});
