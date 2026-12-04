import { describe, expect, it } from 'vitest';
import { regenerate } from '../scripts/regenerate.ts';
import { COMMITTED_DIR, withSiblingOutDir } from './helpers/siblingOutDir.ts';
import { snapshotTree } from './helpers/snapshot.ts';

describe('client generation idempotence', () => {
  it('two runs give byte-identical files equal to the committed src/generated', {
    timeout: 300_000,
  }, async () => {
    const first = await withSiblingOutDir(async (outDir) => {
      await regenerate({ outDir });
      return snapshotTree(outDir);
    });
    const second = await withSiblingOutDir(async (outDir) => {
      await regenerate({ outDir });
      return snapshotTree(outDir);
    });
    expect(Object.keys(first).sort()).toEqual(['hooks.ts', 'zod.ts']);
    expect(second).toEqual(first);
    expect(first).toEqual(await snapshotTree(COMMITTED_DIR));
  });
});
