import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkPairs } from '../src/contrast/checkPairs.ts';
import { contrastRatio, roundRatio, tokenHex, tokenRatio } from '../src/contrast/contrast.ts';
import { TEXT_TOKEN_PAIRS } from '../src/contrast/pairs.ts';

const uiRoot = resolve(import.meta.dirname, '..');

describe('contrast computation', () => {
  it('gives 21 for black on white and 1 for equal colors', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 5);
    expect(contrastRatio('#808080', '#808080')).toBeCloseTo(1, 5);
  });

  it('gives the known ratio for ink on paper, in both directions', () => {
    expect(roundRatio(tokenRatio('ink', 'paper'))).toBe(17.38);
    expect(roundRatio(tokenRatio('paper', 'ink'))).toBe(17.38);
  });

  it('reads token hex values from the theme mirror', () => {
    expect(tokenHex('ink')).toBe('#161519');
  });
});

describe('checkPairs', () => {
  it('passes the real published list', () => {
    expect(checkPairs(TEXT_TOKEN_PAIRS, [])).toEqual([]);
  });

  it('fails a planted low pair and names it', () => {
    const low = { foreground: 'ink-3', background: 'ink', ratio: roundRatio(tokenRatio('ink-3', 'ink')) } as const;
    const findings = checkPairs([...TEXT_TOKEN_PAIRS, low], []);
    expect(findings.some((f) => f.includes('(ink-3, ink)') && f.includes('below 4.5'))).toBe(true);
  });

  it('fails a published ratio that disagrees with the computed one', () => {
    const wrong = { foreground: 'ink', background: 'paper', ratio: 12 } as const;
    const findings = checkPairs([wrong], []);
    expect(findings.some((f) => f.includes('(ink, paper)') && f.includes('disagrees'))).toBe(true);
  });

  it('fails a used pair that is missing and names it with the component', () => {
    const findings = checkPairs(TEXT_TOKEN_PAIRS, [
      { component: 'Badge', foreground: 'ink-3', background: 'ink' },
    ]);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toContain('Badge');
    expect(findings[0]).toContain('(ink-3, ink)');
    expect(findings[0]).toContain('missing');
  });

  it('fails (poppy, ink) and names the component', () => {
    const findings = checkPairs(TEXT_TOKEN_PAIRS, [
      { component: 'Banner', foreground: 'poppy', background: 'ink' },
    ]);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toContain('Banner');
    expect(findings[0]).toContain('(poppy, ink)');
  });

  it('fails a published (poppy, ink) pair even with a correct ratio', () => {
    const entry = { foreground: 'poppy', background: 'ink', ratio: roundRatio(tokenRatio('poppy', 'ink')) } as const;
    const findings = checkPairs([entry], []);
    expect(findings.some((f) => f.includes('(poppy, ink)') && f.includes('banned'))).toBe(true);
  });

  it('does not publish (poppy, ink) or any hairline pair', () => {
    expect(TEXT_TOKEN_PAIRS.some((p) => p.foreground === 'poppy' && p.background === 'ink')).toBe(false);
    expect(TEXT_TOKEN_PAIRS.some((p) => (p.foreground as string) === 'hairline' || (p.background as string) === 'hairline')).toBe(false);
  });
});

describe('check:contrast script', () => {
  const script = join(uiRoot, 'scripts', 'check-contrast.ts');

  it('passes on the real source tree', () => {
    const result = spawnSync(process.execPath, [script], { cwd: uiRoot, encoding: 'utf8' });
    expect(result.status).toBe(0);
  });

  it('fails on a planted (poppy, ink) call and names the component', () => {
    const dir = mkdtempSync(join(tmpdir(), 'contrast-'));
    mkdirSync(join(dir, 'components'));
    writeFileSync(
      join(dir, 'components', 'bad.tsx'),
      "export const x = () => textTokenPairClass('Banner', 'poppy', 'ink');\n",
    );
    const result = spawnSync(process.execPath, [script, dir], { cwd: uiRoot, encoding: 'utf8' });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('Banner');
    expect(result.stderr).toContain('(poppy, ink)');
  });

  it('fails on a planted unlisted pair and names it', () => {
    const dir = mkdtempSync(join(tmpdir(), 'contrast-'));
    writeFileSync(join(dir, 'bad.ts'), "textTokenPairClass('Tag', 'ink-3', 'ink');\n");
    const result = spawnSync(process.execPath, [script, dir], { cwd: uiRoot, encoding: 'utf8' });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('Tag');
    expect(result.stderr).toContain('(ink-3, ink)');
  });
});
