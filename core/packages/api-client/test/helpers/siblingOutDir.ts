import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SRC_DIR = fileURLToPath(new URL('../../src/', import.meta.url));
export const COMMITTED_DIR = join(SRC_DIR, 'generated');

/**
 * Orval writes the mutator import relative to the output folder, so an output folder that can be
 * compared with src/generated must be a direct child of src/. It is removed after each use.
 */
export async function withSiblingOutDir<T>(use: (outDir: string) => Promise<T>): Promise<T> {
  const outDir = await mkdtemp(join(SRC_DIR, '.idem-'));
  try {
    return await use(outDir);
  } finally {
    await rm(outDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}
