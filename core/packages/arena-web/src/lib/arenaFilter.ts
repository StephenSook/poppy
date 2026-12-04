import type { ArenaConfig } from '../arenaConfig.ts';

/**
 * The one place the item's `arenaKind` is read. Every `GET /v1/arenas` item carries it, so an app
 * shows exactly its own arena. An app config with no `arenaKind` shows every arena.
 */
export function arenaMatchesConfig(item: { readonly arenaKind: string }, config: ArenaConfig): boolean {
  return config.arenaKind === undefined || item.arenaKind === config.arenaKind;
}
