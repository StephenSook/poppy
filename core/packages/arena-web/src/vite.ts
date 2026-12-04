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

/** Vite plugin that validates the config before `vite build` and `vite dev` start. */
export function arenaConfigPlugin(config: ArenaConfig, packageName: string): ArenaConfigPlugin {
  return {
    name: 'arena-config-validation',
    buildStart() {
      assertArenaConfig(config, packageName);
    },
  };
}
