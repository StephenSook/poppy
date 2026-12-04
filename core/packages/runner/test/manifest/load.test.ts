import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { ManifestPathError, ManifestValidationError } from '../../src/errors';
import { sha256Hex } from '../../src/hash';
import { computeHarnessRef } from '../../src/manifest/harness-ref';
import { loadManifest } from '../../src/manifest/load';

const repoRoot = resolve(fileURLToPath(new URL('.', import.meta.url)), '..', '..', '..', '..', '..');
const fixture = fileURLToPath(new URL('../fixtures/manifests/valid.json', import.meta.url));
const root = mkdtempSync(join(tmpdir(), 'runner-manifest-'));
let counter = 0;

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

/** A fresh workflow dir and task dir outside the repo, filled from the given file maps. */
function setup(
  workflows: Record<string, string | Buffer>,
  tasks: Record<string, string | Buffer>,
): { wf: string; tk: string } {
  const base = join(root, `case-${counter++}`);
  const wf = join(base, 'workflows');
  const tk = join(base, 'tasks');
  mkdirSync(wf, { recursive: true });
  mkdirSync(tk, { recursive: true });
  for (const [name, content] of Object.entries(workflows)) writeFileSync(join(wf, name), content);
  for (const [name, content] of Object.entries(tasks)) writeFileSync(join(tk, name), content);
  return { wf, tk };
}

const one = { steps: [{ system: '', user: '{{task}}' }] };
const two = { steps: [{ system: 'S', user: 'Do {{task}}' }, { system: '', user: '{{previous}}' }] };

describe('loadManifest', () => {
  it('loads every definition and task file and computes hashes, with no id', async () => {
    const { wf, tk } = setup(
      { 'b.json': JSON.stringify(two), 'a.json': JSON.stringify(one) },
      { 'one.txt': '  héllo 😀\n', 'two.txt': 'second' },
    );
    mkdirSync(join(tk, 'subdir'));
    const manifest = await loadManifest(wf, tk, repoRoot);
    expect(manifest.definitions.map((d) => d.file)).toEqual(['a.json', 'b.json']);
    expect(manifest.definitions[0]?.harnessRef).toBe(computeHarnessRef(one));
    expect(manifest.definitions[1]?.harnessRef).toBe(computeHarnessRef(two));
    expect(manifest.tasks.map((t) => t.file)).toEqual(['one.txt', 'two.txt']);
    expect(manifest.tasks[0]?.text).toBe('  héllo 😀\n');
    expect(manifest.tasks[0]?.commitment).toBe(sha256Hex('  héllo 😀\n'));
    expect(manifest.manifestHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('loads the fixture definition copied outside the repo', async () => {
    const { wf, tk } = setup({}, { 't.txt': 'x' });
    copyFileSync(fixture, join(wf, 'valid.json'));
    const manifest = await loadManifest(wf, tk, repoRoot);
    expect(manifest.definitions[0]?.definition.steps).toHaveLength(2);
  });

  it('accepts an explicit list of definition files', async () => {
    const { wf, tk } = setup({ 'a.json': JSON.stringify(one), 'b.json': JSON.stringify(two) }, { 't.txt': 'x' });
    const manifest = await loadManifest([join(wf, 'b.json')], tk, repoRoot);
    expect(manifest.definitions.map((d) => d.file)).toEqual(['b.json']);
  });

  it('refuses a workflow dir, task dir or definition file inside the repo', async () => {
    const { wf, tk } = setup({ 'a.json': JSON.stringify(one) }, { 't.txt': 'x' });
    await expect(loadManifest(join(repoRoot, 'core'), tk, repoRoot)).rejects.toThrow(ManifestPathError);
    await expect(loadManifest(wf, join(repoRoot, 'core'), repoRoot)).rejects.toThrow(ManifestPathError);
    await expect(loadManifest([join(repoRoot, 'package.json')], tk, repoRoot)).rejects.toThrow(
      ManifestPathError,
    );
  });

  it('refuses malformed JSON without echoing it', async () => {
    const { wf, tk } = setup({ 'bad.json': '{ SECRET-TEXT' }, { 't.txt': 'x' });
    const err = await loadManifest(wf, tk, repoRoot).catch((e: unknown) => e as Error);
    expect(err).toBeInstanceOf(ManifestValidationError);
    expect((err as Error).message).toContain('bad.json');
    expect((err as Error).message).not.toContain('SECRET-TEXT');
  });

  it('reports each invalid field by file name and JSON pointer', async () => {
    const { wf, tk } = setup(
      { 'x.json': JSON.stringify({ extra: 1, steps: [{ system: 1, user: 'u', more: true }] }) },
      { 't.txt': 'x' },
    );
    const err = await loadManifest(wf, tk, repoRoot).catch((e: unknown) => e as Error);
    expect(err).toBeInstanceOf(ManifestValidationError);
    const message = (err as Error).message;
    expect(message).toContain('x.json');
    expect(message).toContain('/extra');
    expect(message).toContain('/steps/0/system');
    expect(message).toContain('/steps/0/more');
  });

  it('refuses an id field in a definition, because the schema is strict', async () => {
    const { wf, tk } = setup({ 'x.json': JSON.stringify({ ...one, workflowVersionId: 'wv' }) }, { 't.txt': 'x' });
    await expect(loadManifest(wf, tk, repoRoot)).rejects.toThrow(/\/workflowVersionId/);
  });

  it('refuses a definition with no step', async () => {
    const { wf, tk } = setup({ 'x.json': JSON.stringify({ steps: [] }) }, { 't.txt': 'x' });
    await expect(loadManifest(wf, tk, repoRoot)).rejects.toThrow(ManifestValidationError);
  });

  it('refuses a task file that is not valid UTF-8', async () => {
    const { wf, tk } = setup({ 'a.json': JSON.stringify(one) }, { 'bad.txt': Buffer.from([0x61, 0xff, 0x62]) });
    await expect(loadManifest(wf, tk, repoRoot)).rejects.toThrow(/bad\.txt is not valid UTF-8/);
  });

  it('refuses an empty task dir and an empty definition list', async () => {
    const empty = setup({ 'a.json': JSON.stringify(one) }, {});
    await expect(loadManifest(empty.wf, empty.tk, repoRoot)).rejects.toThrow(ManifestValidationError);
    const { tk } = setup({}, { 't.txt': 'x' });
    await expect(loadManifest([], tk, repoRoot)).rejects.toThrow(ManifestValidationError);
  });

  it('refuses two identical task files and two identical definition files, naming both files', async () => {
    const tasks = setup({ 'a.json': JSON.stringify(one) }, { 'p.txt': 'same', 'q.txt': 'same' });
    await expect(loadManifest(tasks.wf, tasks.tk, repoRoot)).rejects.toThrow(/p\.txt and q\.txt/);
    const defs = setup({ 'p.json': JSON.stringify(one), 'q.json': JSON.stringify(one) }, { 't.txt': 'x' });
    await expect(loadManifest(defs.wf, defs.tk, repoRoot)).rejects.toThrow(/p\.json and q\.json/);
  });

  it('gives a manifest hash that ignores file names and changes with the content', async () => {
    const a = setup({ 'a.json': JSON.stringify(one) }, { 't.txt': 'x' });
    const b = setup({ 'renamed.json': JSON.stringify(one) }, { 'other-name.txt': 'x' });
    const c = setup({ 'a.json': JSON.stringify(one) }, { 't.txt': 'y' });
    const hashA = (await loadManifest(a.wf, a.tk, repoRoot)).manifestHash;
    expect((await loadManifest(b.wf, b.tk, repoRoot)).manifestHash).toBe(hashA);
    expect((await loadManifest(c.wf, c.tk, repoRoot)).manifestHash).not.toBe(hashA);
  });
});
