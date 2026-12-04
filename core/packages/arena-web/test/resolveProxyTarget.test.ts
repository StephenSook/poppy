import { describe, expect, it } from 'vitest';
import { resolveProxyTarget } from '../src/vite.ts';

const DEFAULT = 'http://localhost:8787';

describe('resolveProxyTarget', () => {
  it('uses the default when the variable is absent', () => {
    expect(resolveProxyTarget(undefined)).toBe(DEFAULT);
  });

  it('uses the default when the variable is empty', () => {
    expect(resolveProxyTarget('')).toBe(DEFAULT);
  });

  it('uses the default when the variable is whitespace only', () => {
    expect(resolveProxyTarget('   \t\n')).toBe(DEFAULT);
  });

  it('returns a set value unchanged', () => {
    expect(resolveProxyTarget('http://localhost:9000')).toBe('http://localhost:9000');
  });
});
