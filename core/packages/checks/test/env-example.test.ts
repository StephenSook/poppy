import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkEnvExample } from '../src/envExample.js';

const repoRoot = resolve(import.meta.dirname, '..', '..', '..', '..');

describe('checkEnvExample', () => {
  it('accepts the real .env.example', () => {
    const text = readFileSync(resolve(repoRoot, '.env.example'), 'utf8');
    expect(checkEnvExample(text)).toBeNull();
  });

  it('accepts blank lines, comments and empty assignments', () => {
    expect(checkEnvExample('# note\n\nNAME=\n')).toBeNull();
  });

  it('rejects a planted KEY=value line with its line number', () => {
    const text = readFileSync(resolve(repoRoot, '.env.example'), 'utf8');
    const lines = text.split(/\r?\n/);
    lines.splice(2, 0, 'KEY=value');
    expect(checkEnvExample(lines.join('\n'))).toBe(3);
  });

  it('rejects a line that is not an assignment', () => {
    expect(checkEnvExample('A=\nnot an assignment\n')).toBe(2);
  });
});
