import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { ManifestPathError } from '../src/errors';
import { assertOutsideRepo } from '../src/paths';

const repoRoot = resolve(fileURLToPath(new URL('.', import.meta.url)), '..', '..', '..', '..');
const outside = mkdtempSync(join(tmpdir(), 'runner-paths-'));

afterAll(() => {
  rmSync(outside, { recursive: true, force: true });
});

describe('assertOutsideRepo', () => {
  it('refuses a path inside the repo, existing or not', () => {
    expect(() => assertOutsideRepo(join(repoRoot, 'core'), repoRoot)).toThrow(ManifestPathError);
    expect(() => assertOutsideRepo(join(repoRoot, 'not-yet', 'file.json'), repoRoot)).toThrow(ManifestPathError);
    expect(() => assertOutsideRepo(repoRoot, repoRoot)).toThrow(ManifestPathError);
  });

  it('accepts a path outside the repo', () => {
    expect(() => assertOutsideRepo(join(outside, 'manifest.json'), repoRoot)).not.toThrow();
  });

  it('refuses a path outside the repo that links into it', () => {
    const link = join(outside, 'link');
    symlinkSync(join(repoRoot, 'core'), link, 'junction');
    expect(() => assertOutsideRepo(join(link, 'file.json'), repoRoot)).toThrow(ManifestPathError);
  });

  it('accepts a sibling directory whose name starts with the repo name', () => {
    const sibling = `${repoRoot}-sibling`;
    mkdirSync(outside, { recursive: true });
    expect(() => assertOutsideRepo(join(sibling, 'x.json'), repoRoot)).not.toThrow();
  });
});
