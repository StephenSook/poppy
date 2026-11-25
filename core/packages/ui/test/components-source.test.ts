import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUTTON_TEXT_PAIRS } from '../src/components/button.tsx';
import { TEXT_TOKEN_PAIRS } from '../src/contrast/pairs.ts';
import { scanForDisallowedColors } from '../src/lint/color-lint.ts';

const packageRoot = resolve(import.meta.dirname, '..');
const componentsDir = resolve(packageRoot, 'src', 'components');
const files = readdirSync(componentsDir)
  .filter((name) => name.endsWith('.tsx'))
  .map((name) => ({ name, text: readFileSync(resolve(componentsDir, name), 'utf8') }));

describe('component source', () => {
  it('has at least one component', () => {
    expect(files.length).toBeGreaterThan(0);
  });

  for (const { name, text } of files) {
    describe(name, () => {
      it('has no hard-coded color literal', () => {
        expect(scanForDisallowedColors(name, text)).toEqual([]);
      });
      it('has no hard-coded font family', () => {
        expect(text).not.toMatch(/font-family|font-\[|font-\(/);
        expect(text).not.toMatch(/["'](Schibsted|JetBrains|Arial|Helvetica|Inter|monospace|sans-serif|serif)/i);
      });
      it('has no hard-coded font size', () => {
        expect(text).not.toMatch(/font-size|text-\[|text-\(/);
        expect(text).not.toMatch(/\btext-(xs|sm|base|lg|xl|\dxl)\b/);
      });
      it('has no px radius', () => {
        expect(text).not.toMatch(/rounded-\[|rounded-(sm|md|lg|xl|\dxl|full)\b|border-radius|\d\s*px\b/);
      });
      it('has no ms duration literal', () => {
        expect(text).not.toMatch(/duration-\d|duration-\[|\d\s*ms\b|\d\s*s\b(?!\w)/);
        expect(text).not.toMatch(/\bnew\s+Date|setTimeout/);
      });
      it('imports icons only from lucide-react', () => {
        const iconImports = [...text.matchAll(/from\s+['"]([^'"]*(icon|svg)[^'"]*)['"]/gi)].map((m) => m[1]);
        expect(iconImports.filter((spec) => spec !== 'lucide-react')).toEqual([]);
      });
    });
  }

  it('uses only text pairs published in TEXT_TOKEN_PAIRS', () => {
    for (const [variant, pair] of Object.entries(BUTTON_TEXT_PAIRS)) {
      const listed = TEXT_TOKEN_PAIRS.some(
        (p) => p.foreground === pair.foreground && p.background === pair.background,
      );
      expect(listed, `${variant} pair (${pair.foreground}, ${pair.background})`).toBe(true);
    }
  });

  it('keeps lint:colors clean', () => {
    const output = execFileSync(process.execPath, ['scripts/lint-colors.ts'], {
      cwd: packageRoot,
      encoding: 'utf8',
    });
    expect(output).toContain('lint:colors ok');
  });
});
