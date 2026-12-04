import { existsSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { ManifestPathError } from './errors';

/** Resolves symbolic links in the longest existing prefix, then appends the missing tail. */
function realResolve(path: string): string {
  const absolute = resolve(path);
  const tail: string[] = [];
  let current = absolute;
  while (!existsSync(current)) {
    const parent = dirname(current);
    if (parent === current) {
      break;
    }
    tail.unshift(basename(current));
    current = parent;
  }
  const base = existsSync(current) ? realpathSync.native(current) : current;
  return join(base, ...tail);
}

function normalizeCase(path: string): string {
  return process.platform === 'win32' || process.platform === 'darwin' ? path.toLowerCase() : path;
}

/** True when the fully resolved path equals the repo root or lies under it. */
export function isInsideRepo(path: string, repoRoot: string): boolean {
  const rel = relative(normalizeCase(realResolve(repoRoot)), normalizeCase(realResolve(path)));
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/**
 * Throws ManifestPathError when the path, after following symbolic links, lies under the repo
 * root. The error message never names the path.
 */
export function assertOutsideRepo(path: string, repoRoot: string): void {
  if (isInsideRepo(path, repoRoot)) {
    throw new ManifestPathError();
  }
}
