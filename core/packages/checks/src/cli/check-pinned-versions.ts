import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  comparePinnedVersions,
  PINNED_VERSIONS,
  RESTRICTED_PACKAGES,
  validatePinnedVersion,
} from '../pinnedVersions.js';

const DEP_FIELDS = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'];

function readJson(path: string): Record<string, unknown> {
  return JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
}

function declaredVersion(manifest: Record<string, unknown>, name: string): string | undefined {
  for (const field of DEP_FIELDS) {
    const table = manifest[field];
    if (table !== null && typeof table === 'object') {
      const value = (table as Record<string, unknown>)[name];
      if (typeof value === 'string') return value;
    }
  }
  return undefined;
}

/** Relative paths of every workspace package manifest that exists under the root. */
function workspaceManifests(root: string): string[] {
  const found: string[] = [];
  if (existsSync(resolve(root, 'package.json'))) found.push('package.json');
  for (const parent of ['core/packages', 'core/services', 'apps']) {
    const dir = resolve(root, parent);
    if (!existsSync(dir)) continue;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const rel = `${parent}/${entry.name}/package.json`;
      if (entry.isDirectory() && existsSync(resolve(root, rel))) found.push(rel);
    }
  }
  if (existsSync(resolve(root, 'core/infra/package.json'))) found.push('core/infra/package.json');
  return found;
}

function installedVersion(root: string, manifestRel: string, name: string): string | undefined {
  const manifestDir = resolve(root, manifestRel, '..');
  for (const base of [manifestDir, root]) {
    const path = resolve(base, 'node_modules', name, 'package.json');
    if (existsSync(path)) {
      const version = readJson(path)['version'];
      if (typeof version === 'string') return version;
    }
  }
  return undefined;
}

function checkPinnedVersions(root: string): string[] {
  const failures: string[] = [];

  for (const row of PINNED_VERSIONS) {
    for (const manifestRel of row.manifests) {
      const manifestPath = resolve(root, manifestRel);
      if (!existsSync(manifestPath)) continue;
      const declared = declaredVersion(readJson(manifestPath), row.name);
      if (declared === undefined) continue;
      const valid = validatePinnedVersion(row.name, declared);
      if (!valid.ok) {
        failures.push(`${manifestRel}: ${valid.message}`);
        continue;
      }
      const installed = installedVersion(root, manifestRel, row.name);
      if (installed === undefined) {
        failures.push(
          `${manifestRel}: ${row.name}: declared version "${declared}" but no installed version found`,
        );
        continue;
      }
      const mismatch = comparePinnedVersions(row.name, declared, installed);
      if (mismatch !== null) failures.push(`${manifestRel}: ${mismatch}`);
    }
  }

  for (const name of RESTRICTED_PACKAGES) {
    const owners = new Set(
      PINNED_VERSIONS.filter((row) => row.name === name).flatMap((row) => row.manifests),
    );
    for (const manifestRel of workspaceManifests(root)) {
      if (owners.has(manifestRel)) continue;
      if (declaredVersion(readJson(resolve(root, manifestRel)), name) !== undefined) {
        failures.push(`${manifestRel}: ${name} is not allowed in this package`);
      }
    }
  }

  return failures;
}

const root = process.argv[2] ?? resolve(import.meta.dirname, '..', '..', '..', '..', '..');
const failures = checkPinnedVersions(root);
if (failures.length > 0) {
  for (const failure of failures) console.error(failure);
  process.exit(1);
}
console.log('check:versions ok');
