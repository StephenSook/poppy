import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatRefResult, runRef } from '../../src/commands/ref';
import { ManifestPathError, ManifestValidationError } from '../../src/errors';
import { sha256Hex } from '../../src/hash';
import { computeHarnessRef } from '../../src/manifest/harness-ref';

// If `ref` touched the database package or the key resolver, these stubs would record a call.
const touched = vi.hoisted(() => ({ calls: [] as string[] }));
vi.mock('@poppy/db', () => ({
  createDbClient: () => {
    touched.calls.push('db');
    throw new Error('db touched');
  },
}));
vi.mock('../../src/db/secrets', () => ({
  resolveApiKey: () => {
    touched.calls.push('key');
    throw new Error('key touched');
  },
}));

const repoRoot = resolve(fileURLToPath(new URL('.', import.meta.url)), '..', '..', '..', '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'runner-ref-'));
const definition = { steps: [{ system: 'S', user: 'Do {{task}}' }, { system: '', user: '{{previous}}' }] };
const definitionPath = join(dir, 'def.json');
const taskPath = join(dir, 'task.txt');
const TASK = 'Invented task body\n';
writeFileSync(definitionPath, JSON.stringify(definition), 'utf8');
writeFileSync(taskPath, TASK, 'utf8');

beforeEach(() => {
  touched.calls.length = 0;
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('runRef', () => {
  it('returns the harness ref and the task commitment and prints nothing else', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('network touched'));
    const before = readdirSync(dir).sort();
    const result = await runRef(definitionPath, taskPath, repoRoot);
    expect(result).toEqual({
      harnessRef: computeHarnessRef(definition),
      taskCommitment: sha256Hex(TASK),
    });
    const text = formatRefResult(result);
    expect(text.split('\n')).toHaveLength(2);
    expect(text).not.toContain('Invented task body');
    expect(text).not.toContain('Do {{task}}');
    expect(touched.calls).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(readdirSync(dir).sort()).toEqual(before);
    fetchSpy.mockRestore();
  });

  it('omits the commitment without --task', async () => {
    const result = await runRef(definitionPath, undefined, repoRoot);
    expect(result.taskCommitment).toBeUndefined();
    expect(formatRefResult(result).split('\n')).toHaveLength(1);
  });

  it('refuses a definition or task path inside the repo', async () => {
    const inside = join(repoRoot, 'package.json');
    await expect(runRef(inside, undefined, repoRoot)).rejects.toThrow(ManifestPathError);
    await expect(runRef(definitionPath, inside, repoRoot)).rejects.toThrow(ManifestPathError);
  });

  it('reports invalid fields by JSON pointer', async () => {
    const bad = join(dir, 'bad.json');
    writeFileSync(bad, JSON.stringify({ steps: [{ system: 'S' }], extra: 1 }), 'utf8');
    const err = await runRef(bad, undefined, repoRoot).catch((e: unknown) => e as Error);
    expect(err).toBeInstanceOf(ManifestValidationError);
    expect((err as Error).message).toContain('/steps/0/user');
    expect((err as Error).message).toContain('/extra');
  });
});
