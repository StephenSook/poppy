import { ArenaConfigError, validateArenaConfig, type ArenaConfig } from '@poppy/arena-web';
import type { Plugin } from 'vite';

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
export function arenaConfigPlugin(config: ArenaConfig, packageName: string): Plugin {
  return {
    name: 'arena-config-validation',
    buildStart() {
      assertArenaConfig(config, packageName);
    },
  };
}
