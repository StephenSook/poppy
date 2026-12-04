import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/** core/ names no app. The three shared route files must hold neither app folder name. */
const FILES = ['practice.ts', 'voter.ts', 'public.ts'];
const BANNED = ['design-arena', 'writing-arena'];

describe('shared route files name no app', () => {
  for (const file of FILES) {
    it(`${file} contains neither design-arena nor writing-arena`, () => {
      const text = readFileSync(fileURLToPath(new URL(`../src/routes/${file}`, import.meta.url)), 'utf8');
      expect(text.length).toBeGreaterThan(0);
      for (const word of BANNED) expect(text).not.toContain(word);
    });
  }

  it('the scan detects a banned word (control)', () => {
    expect('// see design-arena'.includes(BANNED[0] as string)).toBe(true);
  });
});
