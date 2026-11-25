import { spawnSync } from 'node:child_process';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { diffDirectories, isEmptyDiff } from '../scripts/check-drift.ts';
import { regenerate } from '../scripts/regenerate.ts';
import { withSiblingOutDir } from './helpers/siblingOutDir.ts';

const PACKAGES = fileURLToPath(new URL('../../', import.meta.url));
const REAL_CONTRACT = join(PACKAGES, 'contract', 'openapi.json');

const SKIP = new Set(['node_modules', '.turbo', 'dist']);

let temp = '';
let tempContract = '';
let tempGenerated = '';
let realContractBefore = '';

beforeAll(async () => {
  realContractBefore = await readFile(REAL_CONTRACT, 'utf8');
  temp = await mkdtemp(join(tmpdir(), 'poppy-drift-'));
  for (const name of ['contract', 'api-client']) {
    await cp(join(PACKAGES, name), join(temp, name), {
      recursive: true,
      filter: (source) => !SKIP.has(source.split(/[\\/]/).pop() ?? ''),
    });
  }
  tempContract = join(temp, 'contract', 'openapi.json');
  tempGenerated = join(temp, 'api-client', 'src', 'generated');
});

afterAll(async () => {
  if (temp !== '') await rm(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe('diffDirectories', () => {
  it('reports added, modified and deleted files', async () => {
    const a = await mkdtemp(join(tmpdir(), 'poppy-diff-a-'));
    const b = await mkdtemp(join(tmpdir(), 'poppy-diff-b-'));
    try {
      await writeFile(join(a, 'same.ts'), 'x');
      await writeFile(join(b, 'same.ts'), 'x');
      await writeFile(join(a, 'changed.ts'), '1');
      await writeFile(join(b, 'changed.ts'), '2');
      await writeFile(join(a, 'gone.ts'), 'g');
      await writeFile(join(b, 'new.ts'), 'n');
      expect(await diffDirectories(a, b)).toEqual({
        added: ['new.ts'],
        modified: ['changed.ts'],
        deleted: ['gone.ts'],
      });
    } finally {
      await rm(a, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      await rm(b, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });
});

describe('client drift check', () => {
  it('gives an empty diff when the contract copy is unchanged', { timeout: 300_000 }, async () => {
    const diff = await withSiblingOutDir(async (outDir) => {
      await regenerate({ contractPath: tempContract, outDir });
      return diffDirectories(tempGenerated, outDir);
    });
    expect(isEmptyDiff(diff)).toBe(true);
  });

  it('gives a non-empty diff when a field is planted in the temp openapi.json', { timeout: 300_000 }, async () => {
    const doc = JSON.parse(await readFile(tempContract, 'utf8')) as {
      components: { schemas: Record<string, { properties: Record<string, unknown> }> };
    };
    const target = doc.components.schemas['ArenaListResponse'];
    expect(target).toBeDefined();
    target!.properties['plantedDriftField'] = { type: 'string' };
    await writeFile(tempContract, JSON.stringify(doc, null, 2), 'utf8');

    const diff = await withSiblingOutDir(async (outDir) => {
      await regenerate({ contractPath: tempContract, outDir });
      return diffDirectories(tempGenerated, outDir);
    });
    expect(isEmptyDiff(diff)).toBe(false);
    expect(diff.modified.length).toBeGreaterThan(0);
    // The real contract was never touched.
    expect(await readFile(REAL_CONTRACT, 'utf8')).toBe(realContractBefore);
  });

  it('pnpm --filter @poppy/api-client check:drift passes on the clean real tree', { timeout: 300_000 }, () => {
    const result = spawnSync('pnpm --filter @poppy/api-client check:drift', {
      cwd: PACKAGES,
      encoding: 'utf8',
      shell: true,
    });
    expect(`${result.stdout}${result.stderr}`).toContain('client drift check passed');
    expect(result.status).toBe(0);
  });
});
