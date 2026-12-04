import { existsSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const packageRoot = resolve(import.meta.dirname, '..');
const repoRoot = resolve(packageRoot, '..', '..', '..');
const read = (...parts: string[]): string => readFileSync(resolve(packageRoot, ...parts), 'utf8');
const requireFromUi = createRequire(resolve(packageRoot, 'package.json'));

const fontsCss = read('src', 'fonts.css');
const themeCss = read('src', 'theme.css');
const motionCss = read('src', 'motion.css');

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

function importedSpecifiers(css: string): string[] {
  return [...css.matchAll(/@import\s+["']([^"']+)["']\s*;/g)].map((m) => m[1] ?? '');
}

describe('fonts.css', () => {
  const specifiers = importedSpecifiers(fontsCss);

  it('imports exactly the weights named in design.md', () => {
    expect(specifiers).toEqual([
      '@fontsource/schibsted-grotesk/400.css',
      '@fontsource/schibsted-grotesk/600.css',
      '@fontsource/schibsted-grotesk/700.css',
      '@fontsource/jetbrains-mono/400.css',
      '@fontsource/jetbrains-mono/500.css',
    ]);
  });

  it('resolves every import to a local file inside this package install', () => {
    for (const specifier of specifiers) {
      expect(specifier).not.toMatch(/^[a-z]+:\/\//i);
      const file = requireFromUi.resolve(specifier);
      expect(existsSync(file)).toBe(true);
      expect(file).toContain('node_modules');
    }
  });

  it('has font-display: swap in every @font-face of the imported face files', () => {
    for (const specifier of specifiers) {
      const css = readFileSync(requireFromUi.resolve(specifier), 'utf8');
      const faces = css.match(/@font-face\s*\{[^}]*\}/g) ?? [];
      expect(faces.length).toBeGreaterThan(0);
      for (const face of faces) {
        expect(face).toMatch(/font-display:\s*swap/);
      }
    }
  });

  it('references only relative font files in the imported face files', () => {
    for (const specifier of specifiers) {
      const file = requireFromUi.resolve(specifier);
      const css = readFileSync(file, 'utf8');
      for (const match of css.matchAll(/url\(([^)]+)\)/g)) {
        const target = (match[1] ?? '').replace(/["']/g, '');
        expect(target).toMatch(/^\.\/files\//);
        expect(existsSync(resolve(dirname(file), target))).toBe(true);
      }
    }
  });

  it('names no http(s):// host in fonts.css or theme.css', () => {
    expect(fontsCss).not.toMatch(/https?:\/\//i);
    expect(themeCss).not.toMatch(/https?:\/\//i);
  });
});

describe('licenses', () => {
  it.each(['SIL-OFL-Schibsted-Grotesk.txt', 'SIL-OFL-JetBrains-Mono.txt'])(
    '%s exists and is non-empty OFL text',
    (name) => {
      const file = resolve(packageRoot, 'licenses', name);
      expect(existsSync(file)).toBe(true);
      expect(statSync(file).size).toBeGreaterThan(0);
      expect(readFileSync(file, 'utf8')).toContain('SIL OPEN FONT LICENSE Version 1.1');
    },
  );
});

describe('font stacks in theme.css', () => {
  function stack(name: string): string {
    const match = new RegExp(`${name}\\s*:\\s*([^;]+);`).exec(stripComments(themeCss));
    if (match?.[1] === undefined) throw new Error(`missing ${name}`);
    return match[1].trim();
  }

  it('--font-heading ends in the generic sans-serif fallback', () => {
    expect(stack('--font-heading')).toMatch(/,\s*sans-serif$/);
  });

  it('--font-mono ends in the generic monospace fallback', () => {
    expect(stack('--font-mono')).toMatch(/,\s*monospace$/);
  });
});

describe('motion.css', () => {
  const css = stripComments(motionCss);

  function reducedBlock(): string {
    const start = css.indexOf('@media (prefers-reduced-motion: reduce)');
    if (start < 0) throw new Error('no reduced-motion block');
    const open = css.indexOf('{', start);
    let depth = 0;
    for (let i = open; i < css.length; i += 1) {
      if (css[i] === '{') depth += 1;
      if (css[i] === '}') {
        depth -= 1;
        if (depth === 0) return css.slice(open + 1, i);
      }
    }
    throw new Error('unterminated reduced-motion block');
  }

  const allowed = new Set(['transform', 'opacity']);

  it('transitions only transform or opacity', () => {
    const values = [...css.matchAll(/(?<![\w-])transition(?:-property)?\s*:\s*([^;]+);/g)];
    expect(values.length).toBeGreaterThan(0);
    for (const match of values) {
      const first = (match[1] ?? '').trim().split(/\s+/)[0] ?? '';
      expect(allowed.has(first)).toBe(true);
    }
  });

  it('animates only transform or opacity inside any @keyframes', () => {
    const keyframes = [...css.matchAll(/@keyframes\s+[\w-]+\s*\{/g)];
    for (const match of keyframes) {
      const open = (match.index ?? 0) + match[0].length - 1;
      let depth = 0;
      let end = open;
      for (let i = open; i < css.length; i += 1) {
        if (css[i] === '{') depth += 1;
        if (css[i] === '}') {
          depth -= 1;
          if (depth === 0) {
            end = i;
            break;
          }
        }
      }
      const body = css.slice(open + 1, end);
      for (const decl of body.matchAll(/([a-z-]+)\s*:/g)) {
        expect(allowed.has(decl[1] ?? '')).toBe(true);
      }
    }
  });

  it('turns smooth scroll off and collapses animation under reduced motion', () => {
    expect(css).toMatch(/html\s*\{\s*scroll-behavior:\s*smooth;\s*\}/);
    const block = reducedBlock();
    expect(block).toMatch(/scroll-behavior:\s*auto/);
    expect(block).toMatch(/animation-duration:\s*0\.001ms/);
    expect(block).toMatch(/animation-iteration-count:\s*1/);
    expect(block).toMatch(/transition-duration:\s*0\.001ms/);
  });

  it('caps the page fade at 120ms', () => {
    const block = reducedBlock();
    const fade = /\.fade-transition\s*\{([^}]*)\}/.exec(block);
    expect(fade).not.toBeNull();
    const duration = /transition-duration:\s*(\d+(?:\.\d+)?)ms/.exec(fade?.[1] ?? '');
    expect(Number(duration?.[1])).toBeLessThanOrEqual(120);
    expect(css).toContain('--duration-instant');
    expect(themeCss).toMatch(/--duration-instant:\s*120ms;/);
  });

  it('ships no keyframes, so every animation is covered by the global still rule', () => {
    expect(css).not.toContain('@keyframes');
  });
});

describe('no WebGL, GSAP or three.js', () => {
  const banned = /webgl|gsap|three/i;

  it('ui manifest lists none', () => {
    const manifest = JSON.parse(read('package.json')) as Record<string, unknown>;
    expect(JSON.stringify(manifest)).not.toMatch(banned);
  });

  it('lockfile entries for the ui package list none', () => {
    const lock = readFileSync(resolve(repoRoot, 'pnpm-lock.yaml'), 'utf8');
    const start = lock.indexOf('\n  core/packages/ui:\n');
    expect(start).toBeGreaterThan(-1);
    const rest = lock.slice(start + 1);
    const next = rest.slice(1).search(/\n {2}\S[^\n]*:\n/);
    const block = next < 0 ? rest : rest.slice(0, next + 1);
    expect(block).toContain('@fontsource/schibsted-grotesk');
    expect(block).not.toMatch(banned);
  });
});
