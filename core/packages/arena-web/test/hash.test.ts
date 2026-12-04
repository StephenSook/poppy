import { createHash } from 'node:crypto';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { sha256Hex } from '../src/index.ts';

const nodeHex = (s: string): string => createHash('sha256').update(s, 'utf8').digest('hex');

describe('sha256Hex', () => {
  it.each([
    ['empty string', ''],
    ['ascii', 'abc'],
    ['accented', 'caf\u00e9'],
    ['japanese', '\u65e5\u672c\u8a9e\u306e\u30c6\u30ad\u30b9\u30c8'],
    ['emoji', 'ghost \u{1f47b} and \u{1f33a}'],
    ['newlines and quotes', 'a\n"b"\t\\'],
  ])('equals Node SHA-256 hex for %s', (_label, text) => {
    expect(sha256Hex(text)).toBe(nodeHex(text));
  });

  it('matches the known SHA-256 of the empty string', () => {
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  });

  it('equals Node SHA-256 hex for any string', () => {
    fc.assert(
      fc.property(fc.oneof(fc.string({ unit: 'binary' }), fc.string({ unit: 'grapheme' })), (s) => {
        expect(sha256Hex(s)).toBe(nodeHex(s));
      }),
      { numRuns: 200 },
    );
  });
});
