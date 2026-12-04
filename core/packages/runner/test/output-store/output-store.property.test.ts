import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import fc from 'fast-check';
import { afterAll, describe, expect, it } from 'vitest';
import { sha256Hex } from '../../src/hash';
import { DirOutputStore } from '../../src/output-store/dir-store';
import { deriveOutputKey } from '../../src/output-store/key';

const root = mkdtempSync(join(tmpdir(), 'runner-prop-store-'));

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

// Valid scalar values only: a lone surrogate cannot round-trip through UTF-8.
const scalar = fc
  .integer({ min: 0, max: 0x10ffff })
  .filter((n) => n < 0xd800 || n > 0xdfff)
  .map((n) => String.fromCodePoint(n));
const body = fc.oneof(fc.string({ unit: scalar }), fc.string({ unit: 'grapheme' }));
const edge = fc.constantFrom('', ' ', '\n', '\t', '\r\n', '  \n ');
const text = fc.oneof(
  fc.constant(''),
  fc.tuple(edge, body, edge).map(([a, b, c]) => a + b + c),
);

describe('output store', () => {
  // Feature: model-runner, Property 5
  it('Feature: model-runner, Property 5: stored output matches its hash exactly', async () => {
    const store = new DirOutputStore(root);
    await fc.assert(
      fc.asyncProperty(text, async (t) => {
        const hash = sha256Hex(t);
        const { key } = await store.write(t, hash);
        expect(key).toBe(deriveOutputKey(hash));
        expect(readFileSync(join(root, key)).equals(Buffer.from(t, 'utf8'))).toBe(true);
        expect(sha256Hex(readFileSync(join(root, key), 'utf8'))).toBe(hash);
        await expect(store.read({ runId: 'r', key, hash })).resolves.toBe(t);
        // Equal text gives an equal key.
        const again = await store.write(t, sha256Hex(t));
        expect(again.key).toBe(key);
      }),
      { numRuns: 100 },
    );
  });

  it('Feature: model-runner, Property 5: different text gives a different key', () => {
    fc.assert(
      fc.property(text, text, (a, b) => {
        fc.pre(a !== b);
        expect(deriveOutputKey(sha256Hex(a))).not.toBe(deriveOutputKey(sha256Hex(b)));
      }),
      { numRuns: 100 },
    );
  });
});
// **Validates: Requirements 13.1, 13.2, 13.3, 16.9**
