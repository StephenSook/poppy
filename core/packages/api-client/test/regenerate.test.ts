import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RegenerateError, regenerate } from '../scripts/regenerate.ts';
import { snapshotTree } from './helpers/snapshot.ts';

const script = fileURLToPath(new URL('../scripts/regenerate.ts', import.meta.url));
const realContract = fileURLToPath(new URL('../../contract/openapi.json', import.meta.url));

let root: string;
let outDir: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'poppy-regen-'));
  outDir = join(root, 'generated');
  await mkdir(outDir);
  await writeFile(join(outDir, 'hooks.ts'), 'export const existing = 1;\n');
  await writeFile(join(outDir, 'zod.ts'), 'export const existingZod = 2;\n');
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

function runCli(args: string[]) {
  return spawnSync(process.execPath, ['--experimental-strip-types', script, ...args], {
    encoding: 'utf8',
  });
}

describe('regenerate CLI failure paths', () => {
  it('exits non-zero naming a missing contract and leaves the output untouched', async () => {
    const before = await snapshotTree(root);
    const result = runCli(['--contract', join(root, 'absent.json'), '--out', outDir]);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('contract-missing');
    expect(result.stderr).toContain('contract file not found');
    expect(await snapshotTree(root)).toEqual(before);
  });

  it('exits non-zero naming invalid JSON and leaves the output untouched', async () => {
    const contract = join(root, 'contract.json');
    await writeFile(contract, '{ "openapi": ');
    const before = await snapshotTree(root);
    const result = runCli(['--contract', contract, '--out', outDir]);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('contract-invalid-json');
    expect(result.stderr).toContain('not valid JSON');
    expect(await snapshotTree(root)).toEqual(before);
  });

  it('exits non-zero naming an invalid OpenAPI document and leaves the output untouched', async () => {
    const contract = join(root, 'contract.json');
    await writeFile(contract, JSON.stringify({ openapi: '2.0', paths: {} }));
    const before = await snapshotTree(root);
    const result = runCli(['--contract', contract, '--out', outDir]);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('contract-invalid-openapi');
    expect(await snapshotTree(root)).toEqual(before);
  });
});

describe('regenerate with the real contract into a temp folder', () => {
  it('writes hooks.ts and zod.ts, formatted, with no mock code and no @poppy/contract import', {
    timeout: 120_000,
  }, async () => {
    const written = await regenerate({ contractPath: realContract, outDir });
    expect(written).toEqual(['hooks.ts', 'zod.ts']);
    const hooks = await readFile(join(outDir, 'hooks.ts'), 'utf8');
    const zod = await readFile(join(outDir, 'zod.ts'), 'utf8');
    for (const text of [hooks, zod]) {
      expect(text).not.toMatch(/msw|faker/i);
      expect(text).not.toContain('@poppy/contract');
    }
    expect(hooks).toContain('poppyFetch');
    expect(zod).toMatch(/from ['"]zod['"]/);
    // Scratch folder removed.
    expect((await snapshotTree(root))['dir:']).toBeUndefined();
  });

  it('throws a RegenerateError naming the generator when Orval fails', async () => {
    const before = await snapshotTree(root);
    await expect(
      regenerate({
        contractPath: realContract,
        outDir,
        runOrval: async () => {
          throw new Error('boom');
        },
      }),
    ).rejects.toThrow(RegenerateError);
    expect(await snapshotTree(root)).toEqual(before);
  });
});
