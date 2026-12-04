import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, normalize, sep } from 'node:path';
import { OutputDirUnsafeError, OutputIntegrityError } from '../errors';
import { sha256Hex } from '../hash';
import { deriveOutputKey } from './key';
import type { OutputStore, StoredOutputRef } from './types';

/**
 * Stores outputs as files under an absolute directory. The API's DirectoryOutputStore reads
 * join(root, key), so the key is the relative path used here.
 */
export class DirOutputStore implements OutputStore {
  readonly #root: string;

  constructor(root: string) {
    if (!isAbsolute(root)) {
      throw new OutputDirUnsafeError();
    }
    this.#root = normalize(root);
  }

  #pathOf(key: string): string {
    const path = normalize(join(this.#root, key));
    if (!path.startsWith(this.#root + sep)) {
      throw new OutputIntegrityError('An output key resolves outside the output directory.');
    }
    return path;
  }

  async write(text: string, hash: string): Promise<{ key: string }> {
    if (sha256Hex(text) !== hash) {
      throw new OutputIntegrityError('The text does not match the hash given for it.');
    }
    const key = deriveOutputKey(hash);
    const path = this.#pathOf(key);
    await mkdir(dirname(path), { recursive: true });
    try {
      await writeFile(path, Buffer.from(text, 'utf8'), { flag: 'wx' });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
        throw error;
      }
      const existing = await readFile(path, 'utf8');
      if (sha256Hex(existing) !== hash) {
        throw new OutputIntegrityError('An object with a different content exists under this key.');
      }
    }
    return { key };
  }

  async read(ref: StoredOutputRef): Promise<string> {
    const text = await readFile(this.#pathOf(ref.key), 'utf8');
    if (sha256Hex(text) !== ref.hash) {
      throw new OutputIntegrityError();
    }
    return text;
  }
}
