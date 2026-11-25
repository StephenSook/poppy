import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';

/** Every file under root (recursive) mapped to its bytes as hex, plus empty folders as "dir:<path>". */
export async function snapshotTree(root: string): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  async function walk(dir: string): Promise<void> {
    const entries = await readdir(dir, { withFileTypes: true });
    if (entries.length === 0 && dir !== root) result[`dir:${relative(root, dir)}`] = '';
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else result[relative(root, full)] = (await readFile(full)).toString('hex');
    }
  }
  await walk(root);
  return result;
}
