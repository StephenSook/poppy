import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { OutputDirUnsafeError, OutputIntegrityError } from '../../src/errors';
import { sha256Hex } from '../../src/hash';
import { DirOutputStore } from '../../src/output-store/dir-store';
import { deriveOutputKey } from '../../src/output-store/key';
import { selectOutputStore } from '../../src/output-store/select';

const repoRoot = resolve(fileURLToPath(new URL('.', import.meta.url)), '..', '..', '..', '..', '..');
const root = mkdtempSync(join(tmpdir(), 'runner-dir-store-'));

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('DirOutputStore', () => {
  it('stores exact text under outputs/<hash>.txt and reads it back', async () => {
    const store = new DirOutputStore(root);
    const text = '  Exact text\r\nwith  spaces \n';
    const hash = sha256Hex(text);
    const { key } = await store.write(text, hash);
    expect(key).toBe(`outputs/${hash}.txt`);
    expect(readFileSync(join(root, key), 'utf8')).toBe(text);
    await expect(store.read({ runId: 'r', key, hash })).resolves.toBe(text);
  });

  it('accepts a second write of identical text', async () => {
    const store = new DirOutputStore(root);
    const hash = sha256Hex('same');
    await store.write('same', hash);
    await expect(store.write('same', hash)).resolves.toEqual({ key: deriveOutputKey(hash) });
  });

  it('refuses an existing file with different content and does not overwrite it', async () => {
    const store = new DirOutputStore(root);
    const hash = sha256Hex('real');
    mkdirSync(join(root, 'outputs'), { recursive: true });
    writeFileSync(join(root, deriveOutputKey(hash)), 'tampered');
    await expect(store.write('real', hash)).rejects.toBeInstanceOf(OutputIntegrityError);
    expect(readFileSync(join(root, deriveOutputKey(hash)), 'utf8')).toBe('tampered');
  });

  it('refuses text that does not match the given hash', async () => {
    await expect(new DirOutputStore(root).write('a', sha256Hex('b'))).rejects.toBeInstanceOf(OutputIntegrityError);
  });

  it('refuses a read whose bytes do not match the hash', async () => {
    const store = new DirOutputStore(root);
    const hash = sha256Hex('x');
    await store.write('x', hash);
    await expect(
      store.read({ runId: 'r', key: deriveOutputKey(hash), hash: sha256Hex('y') }),
    ).rejects.toBeInstanceOf(OutputIntegrityError);
  });

  it('refuses a non-hash key derivation input', () => {
    expect(() => deriveOutputKey('../x')).toThrow(OutputIntegrityError);
  });
});

describe('selectOutputStore', () => {
  it('refuses a relative OUTPUT_DIR', () => {
    expect(() => selectOutputStore({ env: { OUTPUT_DIR: 'out' }, repoRoot })).toThrow(OutputDirUnsafeError);
  });

  it('refuses an OUTPUT_DIR inside the repo', () => {
    expect(() => selectOutputStore({ env: { OUTPUT_DIR: join(repoRoot, 'out') }, repoRoot })).toThrow(
      OutputDirUnsafeError,
    );
  });

  it('selects the directory store for an absolute OUTPUT_DIR outside the repo', () => {
    expect(selectOutputStore({ env: { OUTPUT_DIR: root }, repoRoot })).toBeInstanceOf(DirOutputStore);
  });
});
