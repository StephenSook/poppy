import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

/**
 * One allowed occurrence of `localhost` in a production build.
 *
 * The no-localhost rule stops our own code or configuration from pointing at a development host.
 * A library's built-in fallback origin is not that, so it may be allowed, but only as an exact
 * snippet of surrounding code and only for the exact package versions it was read from.
 * Approved by the founder on 2026-11-24.
 */
export interface LocalhostAllowlistEntry {
  /** Why this occurrence is allowed. */
  readonly reason: string;
  /** The package the app depends on directly. */
  readonly package: string;
  readonly version: string;
  /** The package that holds the code, reached through `package`. */
  readonly sourcePackage: string;
  readonly sourceVersion: string;
  /** Exact text in the emitted file. It contains `localhost` exactly once, in lower case. */
  readonly snippet: string;
}

export const LOCALHOST_ALLOWLIST: readonly LocalhostAllowlistEntry[] = [
  {
    reason:
      'TanStack Router sets router.origin to window.origin in a browser and falls back to ' +
      'http://localhost only when window.origin is missing or "null". The app makes no request to it.',
    package: '@tanstack/react-router',
    version: '1.170.46',
    sourcePackage: '@tanstack/router-core',
    sourceVersion: '1.171.39',
    // The Vite 8 production (minified) form of router-core dist/esm/router.js line 126. The dev
    // server writes nothing to dist, so the unminified form is never scanned and is not listed.
    snippet: 'window.origin!==`null`?window.origin:`http://localhost`',
  },
];

function installedVersion(packageDir: string): string | undefined {
  const manifest = resolve(packageDir, 'package.json');
  if (!existsSync(manifest)) return undefined;
  const parsed = JSON.parse(readFileSync(manifest, 'utf8')) as { version?: unknown };
  return typeof parsed.version === 'string' ? parsed.version : undefined;
}

function packageDir(fromNodeModules: string, name: string): string {
  return resolve(fromNodeModules, ...name.split('/'));
}

export interface AllowlistStatus {
  readonly entry: LocalhostAllowlistEntry;
  readonly active: boolean;
  /** Set when the entry is inactive: what was found instead of the listed versions. */
  readonly problem?: string;
}

/**
 * Checks each entry against the versions installed for one app. An entry is active only when
 * both the direct package and its source package are installed at exactly the listed versions.
 * The source package is looked up next to the direct package's real location (pnpm layout)
 * and then in the app's own node_modules.
 */
export function allowlistStatus(
  appDir: string,
  entries: readonly LocalhostAllowlistEntry[] = LOCALHOST_ALLOWLIST,
): AllowlistStatus[] {
  const appModules = resolve(appDir, 'node_modules');
  return entries.map((entry) => {
    const direct = packageDir(appModules, entry.package);
    const directVersion = installedVersion(direct);
    if (directVersion !== entry.version) {
      return {
        entry,
        active: false,
        problem: `${entry.package} is ${directVersion ?? 'not installed'}, allowlist expects ${entry.version}`,
      };
    }
    const realDirect = realpathSync(direct);
    const scopeDepth = entry.package.split('/').length;
    let siblingModules = realDirect;
    for (let i = 0; i < scopeDepth; i += 1) siblingModules = dirname(siblingModules);
    const candidates = [
      packageDir(siblingModules, entry.sourcePackage),
      packageDir(resolve(realDirect, 'node_modules'), entry.sourcePackage),
      packageDir(appModules, entry.sourcePackage),
    ];
    const found = candidates.map(installedVersion).find((v) => v !== undefined);
    if (found !== entry.sourceVersion) {
      return {
        entry,
        active: false,
        problem: `${entry.sourcePackage} is ${found ?? 'not installed'}, allowlist expects ${entry.sourceVersion}`,
      };
    }
    return { entry, active: true };
  });
}

/** The snippets of the entries that are active for the app. */
export function activeSnippets(appDir: string): string[] {
  return allowlistStatus(appDir)
    .filter((status) => status.active)
    .map((status) => status.entry.snippet);
}
