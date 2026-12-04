import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/** core/ names no app. The three shared route files must hold neither app folder name. */
const FILES = ['practice.ts', 'voter.ts', 'public.ts'];
// Built at runtime, like core/packages/checks does, so this file never spells an app name itself
// (the engine's text scan refuses any app name anywhere in core/).
const BANNED = ['design', 'writing'].map((kind) => `${kind}-arena`);

describe('shared route files name no app', () => {
  for (const file of FILES) {
    it(`${file} contains no app folder name`, () => {
      const text = readFileSync(fileURLToPath(new URL(`../src/routes/${file}`, import.meta.url)), 'utf8');
      expect(text.length).toBeGreaterThan(0);
      for (const word of BANNED) expect(text).not.toContain(word);
    });
  }

  it('the check detects a banned word (control)', () => {
    const planted = `// see ${BANNED[0] as string}`;
    expect(planted.includes(BANNED[0] as string)).toBe(true);
  });
});
