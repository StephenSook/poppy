import { ArenaConfigError, validateArenaConfig, type ArenaConfig } from './arenaConfig.ts';

/**
 * The part of a Vite plugin this module returns. It is declared here, so this build-time
 * entry point needs no Vite types. A Vite `Plugin` accepts it as is.
 */
export interface ArenaConfigPlugin {
  readonly name: string;
  buildStart(): void;
}

/**
 * Validates the Arena_Config. A failure keeps its ArenaConfigError type and field,
 * and the message gains the package name so a failed build names the app.
 */
export function assertArenaConfig(config: ArenaConfig, packageName: string): void {
  try {
    validateArenaConfig(config);
  } catch (error) {
    if (error instanceof ArenaConfigError) {
      error.message = `${packageName}: ${error.message}`;
    }
    throw error;
  }
}

/** The dev API origin used when API_PROXY_TARGET is absent or blank. */
const DEFAULT_PROXY_TARGET = 'http://localhost:8787';

/**
 * Picks the dev proxy target. A non-empty, non-whitespace value wins, else the default.
 * Used by the dev server only, never by a build.
 */
export function resolveProxyTarget(value: string | undefined): string {
  return typeof value === 'string' && value.trim() !== '' ? value : DEFAULT_PROXY_TARGET;
}

/** Vite plugin that validates the config before `vite build` and `vite dev` start. */
export function arenaConfigPlugin(config: ArenaConfig, packageName: string): ArenaConfigPlugin {
  return {
    name: 'arena-config-validation',
    buildStart() {
      assertArenaConfig(config, packageName);
    },
  };
}
